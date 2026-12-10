import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  createRazorpayClient,
  verifyRazorpayPaymentSignature,
} from "@/lib/razorpay";
import {
  isValidIndianPincode,
  roundMoney,
  type PackagingSelection,
} from "@/lib/shipping";
import {
  calculateServerShipping,
  verifyCouponDiscount,
  verifyProductsFromDatabase,
} from "@/lib/shipping-store";
import {
  validateOrderFinancials,
  validateRazorpayPaymentIntegrity,
} from "@/lib/order-validation";
import {
  canTransitionOrderStatus,
  normalizeOrderStatus,
  requiresDispatchProofForStatus,
} from "@/lib/order-lifecycle";
import {
  initiateIdempotentRazorpayRefund,
  REFUND_TIMELINE_MESSAGE,
  type RazorpayRefundClient,
} from "@/lib/refunds";
import { createSupabaseRefundAdapter } from "@/lib/refund-db";
import { dispatchNotification } from "@/lib/notifications";
import {
  notifyAdminAlertWhatsapp,
  notifyOrderConfirmedWhatsapp,
  notifyPaymentUpdateWhatsapp,
  notifyReferrerEventWhatsapp,
  notifySellerSuborderWhatsapp,
  notifyShippingUpdateWhatsapp,
  resolveUserWhatsappContact,
  sendOrderInvoicePdfWhatsapp,
} from "@/lib/notifications/whatsapp-service";
import {
  notifyAdminNewPaidOrder,
  notifyAdminOrderProcessingError,
  notifyCustomerOrderCancelled,
  notifyCustomerOrderConfirmed,
  notifyCustomerOrderDelivered,
  notifyCustomerOrderShipped,
  notifyCustomerPaymentSuccessful,
  notifySellerNewSuborder,
} from "@/lib/whatsapp-notifications";
import {
  notifyCancellationOrRefundSms,
  notifyOrderPlacedSms,
  notifyOrderStatusSms,
  notifyPaymentStatusSms,
  notifyShippingUpdateSms,
} from "@/lib/notifications/sms-service";
import { createInvoiceToken } from "@/lib/invoice-token";
import { getFeatureControls } from "@/lib/feature-controls";
import {
  DEFAULT_COMMISSION_SETTINGS,
  type CommissionSettings,
  type PricingModelType,
} from "@/lib/marketplace-commission";
import { buildSellerSuborders } from "@/lib/multi-seller-orders";
import { getMarketplacePolicies } from "@/lib/marketplace-policy-controls";
import { buildNewOrderAlertDrafts } from "@/lib/partner-order-alerts";
import {
  resolveDiscountStacking,
  selectHighestPriorityOffer,
  type OfferRecord,
} from "@/lib/offers";
import {
  confirmWalletReservation,
  getWalletReservationByRazorpayOrderId,
  handleOrderDeliveryForReferral,
  handleOrderRefundOrCancellationForReferral,
  parseRewardPaiseFromQuoteMeta,
  recordPendingFirstOrderReward,
  releaseWalletReservation,
} from "@/lib/referrals-store";
import { paiseToRupees } from "@/lib/referrals";
import { syncSubordersAndAlertsOnOrderStatusChange } from "@/lib/order-suborders-sync";

const CUSTOMER_SAFE_SUBORDER_COLUMNS =
  "id, order_id, seller_name, is_first_party, items, item_count, fulfillment_status, courier_name, awb_code, tracking_url, dispatched_at, delivered_at, created_at, updated_at";

function sanitizeCustomerOrderRow<T extends Record<string, unknown>>(row: T): T {
  const sanitized = { ...row } as Record<string, unknown>;
  delete sanitized.razorpay_signature;
  delete sanitized.commission_snapshot;
  delete sanitized.seller_funded_discount;
  delete sanitized.platform_funded_discount;
  delete sanitized.gateway_fee_amount;
  return sanitized as T;
}

async function attachSellerSuborders<T extends { id?: string | number }>(
  rows: T[],
  scope: "mine" | "admin" = "mine"
): Promise<Array<T & { seller_suborders?: Array<Record<string, unknown>> }>> {
  const orderIds = rows
    .map((r) => (r?.id != null ? String(r.id) : ""))
    .filter(Boolean);
  if (orderIds.length === 0) return rows;

  try {
    const selectCols = scope === "admin" ? "*" : CUSTOMER_SAFE_SUBORDER_COLUMNS;
    const { data, error } = await supabaseAdmin
      .from("sf_seller_suborders")
      .select(selectCols)
      .in("order_id", orderIds)
      .order("created_at", { ascending: true });

    if (error || !Array.isArray(data) || data.length === 0) {
      return rows;
    }

    const byOrderId = new Map<string, Array<Record<string, unknown>>>();
    for (const sub of data as unknown as Array<Record<string, unknown>>) {
      const oid = String(sub.order_id || "");
      if (!oid) continue;
      const list = byOrderId.get(oid) || [];
      if (scope === "admin") {
        list.push(sub);
      } else {
        // Explicit allowlist projection for customers: zero seller margins, commissions, or payouts
        list.push({
          id: sub.id ?? null,
          order_id: sub.order_id ?? null,
          seller_name: sub.seller_name ?? null,
          is_first_party: Boolean(sub.is_first_party),
          items: Array.isArray(sub.items) ? sub.items : [],
          item_count: Number(sub.item_count ?? 0),
          fulfillment_status: sub.fulfillment_status ?? null,
          courier_name: sub.courier_name ?? null,
          awb_code: sub.awb_code ?? null,
          tracking_url: sub.tracking_url ?? null,
          dispatched_at: sub.dispatched_at ?? null,
          delivered_at: sub.delivered_at ?? null,
          created_at: sub.created_at ?? null,
          updated_at: sub.updated_at ?? null,
        });
      }
      byOrderId.set(oid, list);
    }

    return rows.map((row) => {
      const id = row?.id != null ? String(row.id) : "";
      const subs = byOrderId.get(id);
      return subs ? { ...row, seller_suborders: subs } : row;
    });
  } catch {
    return rows;
  }
}

function attachInvoiceUrls<T extends { id?: string | number }>(rows: T[]): Array<T & { invoice_url: string | null }> {
  const hasSecret = Boolean(process.env.INVOICE_SECRET);
  return rows.map((row) => {
    const id = row?.id != null ? String(row.id) : "";
    let invoice_url: string | null = null;
    if (hasSecret && id) {
      try {
        invoice_url = `/invoice/${encodeURIComponent(id)}?token=${encodeURIComponent(createInvoiceToken(id))}`;
      } catch {
        invoice_url = null;
      }
    }
    return { ...row, invoice_url };
  });
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);

  return match?.[1]?.trim() || null;
}

function isRpcMissingError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    (code === "42883" || code === "PGRST202") &&
    (msg.includes("sf_record_paid_order_with_shipping") ||
      msg.includes("could not find the function"))
  );
}

function isMissingTableError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  return code === "42P01" || code === "PGRST205";
}

/**
 * GET /api/orders
 *
 * Customer Data Isolation:
 * - By default (`scope !== "admin"`), returns ONLY the authenticated user's own
 *   orders (`eq("user_id", user.id)`), even if the signed-in account is an Admin.
 *   This guarantees `/orders` ("My Orders") never displays store-wide totals.
 * - With `?scope=admin`, strictly verifies an active Admin on the server and
 *   returns store-wide orders ONLY to authorized Admin accounts (HTTP 403 otherwise).
 */
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const url = new URL(request.url);
    const scope = (url.searchParams.get("scope") || "mine").trim().toLowerCase();

    if (scope === "admin") {
      const auth = await requireAdmin(request);

      if (!auth.user) {
        return NextResponse.json(
          { success: false, error: auth.error || "Admin permission required." },
          { status: auth.status }
        );
      }

      const { data, error } = await supabaseAdmin
        .from("orders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000);

      if (error) {
        console.error("Admin orders fetch failed:", error.message);

        return NextResponse.json(
          {
            success: false,
            error: "Unable to load orders. Check the orders table schema.",
          },
          { status: 503 }
        );
      }

      const ordersWithInvoices = attachInvoiceUrls(
        (data || []) as Array<Record<string, unknown> & { id?: string | number }>
      );
      const ordersWithSuborders = await attachSellerSuborders(
        ordersWithInvoices,
        "admin"
      );

      return NextResponse.json({
        success: true,
        scope: "admin",
        orders: ordersWithSuborders,
      });
    }

    const token = getBearerToken(request);

    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: "Please sign in to view your orders.",
        },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        {
          success: false,
          error: "Your session is invalid. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) {
      console.error("Customer orders fetch failed:", error.message);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to load orders. Please try again.",
        },
        { status: 503 }
      );
    }

    const sanitizedCustomerRows = (
      (data || []) as Array<Record<string, unknown> & { id?: string | number }>
    ).map((row) => sanitizeCustomerOrderRow(row));
    const ordersWithInvoices = attachInvoiceUrls(sanitizedCustomerRows);
    const ordersWithSuborders = await attachSellerSuborders(
      ordersWithInvoices,
      "mine"
    );

    return NextResponse.json({
      success: true,
      scope: "mine",
      orders: ordersWithSuborders,
    });
  } catch (error) {
    console.error(
      "Orders GET API failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { success: false, error: "Orders service unavailable." },
      { status: 503 }
    );
  }
}

/**
 * POST /api/orders
 *
 * Requires a valid Supabase session.
 * Verifies the Razorpay payment & server shipping charges.
 * Saves the order and shipping breakdown against the authenticated user.
 */
export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const token = getBearerToken(request);

    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: "Please sign in before placing an order.",
        },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        {
          success: false,
          error: "Your session has expired. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const body = await request.json();

    const orderId = String(body.razorpay_order_id || "");
    const paymentId = String(body.razorpay_payment_id || "");
    const signature = String(body.razorpay_signature || "");

    const { razorpay, config: razorpayConfig } = createRazorpayClient();

    if (
      !orderId ||
      !paymentId ||
      !signature ||
      !verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature,
        keySecret: razorpayConfig.keySecret,
      })
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Payment signature verification failed. If money was deducted, contact support before trying again.",
        },
        { status: 400 }
      );
    }

    const [fetchedPayment, razorpayOrder] = await Promise.all([
      razorpay.payments.fetch(paymentId),
      razorpay.orders.fetch(orderId),
    ]);

    let payment = fetchedPayment;

    // In Razorpay Live Mode, payments may briefly be in 'authorized' status
    // before auto-capture settles or if manual capture is enabled.
    // Attempt server-side capture only when order_id, currency (INR), and amount match exactly.
    if (
      payment &&
      razorpayOrder &&
      String(payment.status || "").toLowerCase() === "authorized" &&
      String(payment.order_id || "") === orderId &&
      String(payment.currency || "").toUpperCase() === "INR" &&
      String(razorpayOrder.currency || "").toUpperCase() === "INR" &&
      Number(payment.amount) === Number(razorpayOrder.amount) &&
      Number.isInteger(Number(payment.amount)) &&
      Number(payment.amount) > 0
    ) {
      try {
        const captured = await razorpay.payments.capture(
          paymentId,
          Number(payment.amount),
          "INR"
        );
        if (captured) {
          payment = captured;
        }
      } catch {
        // Payment may have been auto-captured concurrently by Razorpay; re-fetch authoritative status.
        try {
          payment = await razorpay.payments.fetch(paymentId);
        } catch {
          // Keep previously fetched payment status so integrity check responds safely.
        }
      }
    }

    const paymentCheck = validateRazorpayPaymentIntegrity({
      orderId,
      paymentId,
      payment,
      razorpayOrder,
    });

    if (!paymentCheck.ok) {
      return NextResponse.json(
        {
          success: false,
          paymentPending: Boolean(paymentCheck.pending),
          paymentStatus: paymentCheck.paymentStatus || "unknown",
          error: paymentCheck.error,
        },
        { status: paymentCheck.pending ? 202 : 400 }
      );
    }

    // Idempotent duplicate-payment guard BEFORE stock/availability checks
    // (so a legitimate retry after the last item in stock was bought succeeds cleanly).
    const { data: existingOrder, error: existingOrderError } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("razorpay_payment_id", paymentId)
      .maybeSingle();

    if (existingOrderError) {
      console.error("Order idempotency check failed:", existingOrderError.message);
      return NextResponse.json(
        {
          success: false,
          error:
            "Unable to verify existing order status. If money was deducted, do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 503 }
      );
    }

    if (existingOrder) {
      if (existingOrder.user_id && existingOrder.user_id !== user.id) {
        return NextResponse.json(
          {
            success: false,
            error: "This payment reference belongs to a different account.",
          },
          { status: 403 }
        );
      }

      return NextResponse.json({
        success: true,
        message: "This payment was already recorded. Stock was not decremented again.",
        duplicate: true,
        order: existingOrder,
        order_id: existingOrder.id,
      });
    }

    const customer_name = String(body.customer_name || "").trim();
    const customer_mobile = String(body.customer_mobile || "").trim();

    const address = String(
      body.address || body.customer_address || ""
    ).trim();

    const city = String(
      body.city || body.customer_city || ""
    ).trim();

    const state = String(
      body.state || body.customer_state || ""
    ).trim();

    const pincode = String(
      body.pincode || body.customer_pincode || ""
    ).trim();

    const items = Array.isArray(body.items) ? body.items : [];

    if (
      !customer_name ||
      !customer_mobile ||
      !address ||
      !city ||
      !state ||
      !pincode ||
      items.length === 0 ||
      items.length > 50
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Delivery details or cart items are missing. If payment was captured, contact support before retrying.",
        },
        { status: 400 }
      );
    }

    if (!/^[0-9]{10}$/.test(customer_mobile)) {
      return NextResponse.json(
        { success: false, error: "Invalid 10-digit mobile number." },
        { status: 400 }
      );
    }

    if (!isValidIndianPincode(pincode)) {
      return NextResponse.json(
        { success: false, error: "Invalid 6-digit Indian PIN code." },
        { status: 400 }
      );
    }

    let verifiedCart;
    try {
      verifiedCart = await verifyProductsFromDatabase(items, {
        checkAvailability: true,
      });
    } catch (verifyErr) {
      return NextResponse.json(
        {
          success: false,
          error:
            (verifyErr instanceof Error
              ? verifyErr.message
              : "Order products could not be verified.") +
            " If payment was captured, contact support before retrying.",
        },
        { status: 400 }
      );
    }

    const calculatedSubtotal = verifiedCart.subtotal;

    // Server-authored notes saved on the Razorpay order during /api/razorpay/order.
    // Never trust subtotal, discount, weight, or shipping fees sent by the browser.
    const orderNotes = (razorpayOrder.notes || {}) as Record<string, unknown>;
    const noteUserId = String(orderNotes.user_id ?? "").trim();
    const noteSubtotal = Number(orderNotes.subtotal);
    const noteDiscount = Number(orderNotes.discount ?? 0);
    const noteShipping = Number(orderNotes.shipping_amount ?? 0);
    const notePackagingCharge = Number(orderNotes.packaging_charge ?? 0);
    const noteCodCharge = Number(orderNotes.cod_charge ?? 0);
    const noteDestinationPincode = String(
      orderNotes.destination_pincode ?? ""
    ).trim();
    const packagingType: PackagingSelection =
      orderNotes.packaging_type === "gift" ? "gift" : "standard";
    const couponCode = String(orderNotes.coupon_code ?? "")
      .trim()
      .toUpperCase();

    if (noteUserId && noteUserId !== user.id) {
      return NextResponse.json(
        {
          success: false,
          error:
            "This payment order belongs to a different account. Contact support with Payment ID: " +
            paymentId,
        },
        { status: 403 }
      );
    }

    if (
      body.packaging_type !== undefined &&
      body.packaging_type !== null &&
      String(body.packaging_type).trim() !== "" &&
      (String(body.packaging_type).trim() === "gift" ? "gift" : "standard") !==
        packagingType
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Packaging selection changed after payment creation. Do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 409 }
      );
    }

    if (
      !Number.isFinite(calculatedSubtotal) ||
      calculatedSubtotal <= 0 ||
      !Number.isFinite(noteSubtotal) ||
      Math.round(noteSubtotal * 100) !== Math.round(calculatedSubtotal * 100) ||
      !Number.isFinite(noteDiscount) ||
      noteDiscount < 0 ||
      Math.round(noteDiscount * 100) > Math.round(calculatedSubtotal * 100) ||
      !Number.isFinite(noteShipping) ||
      noteShipping < 0 ||
      !Number.isFinite(notePackagingCharge) ||
      notePackagingCharge < 0 ||
      !Number.isFinite(noteCodCharge) ||
      noteCodCharge < 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Order subtotal, discount, or shipping could not be verified. If payment was captured, do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 409 }
      );
    }

    const { map: featureControls } = await getFeatureControls();

    let verifiedCouponResult: {
      couponId: string | null;
      couponCode: string | null;
      displayName: string | null;
      discount: number;
      discountedSubtotal: number;
      stackableWithOffers: boolean;
    } = {
      couponId: null,
      couponCode: null,
      displayName: null,
      discount: 0,
      discountedSubtotal: calculatedSubtotal,
      stackableWithOffers: false,
    };

    if (couponCode) {
      try {
        verifiedCouponResult = await verifyCouponDiscount(
          couponCode,
          calculatedSubtotal,
          {
            userId: user.id,
            items: verifiedCart.snapshots,
          }
        );
      } catch (couponErr) {
        return NextResponse.json(
          {
            success: false,
            error:
              (couponErr instanceof Error
                ? couponErr.message
                : "Coupon verification failed.") +
              " If payment was captured, do not pay again; contact support with Payment ID: " +
              paymentId,
          },
          { status: 409 }
        );
      }
    }

    const noteDiscountPaise = Math.round(noteDiscount * 100);
    const rewardDiscountPaise = parseRewardPaiseFromQuoteMeta(orderNotes.quote_meta);
    const rewardDiscountRupees = paiseToRupees(rewardDiscountPaise);

    if (rewardDiscountPaise > 0) {
      if (rewardDiscountPaise > noteDiscountPaise) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Rewards wallet discount exceeds recorded order discount. Contact support with Payment ID: " +
              paymentId,
          },
          { status: 409 }
        );
      }

      const reservation = await getWalletReservationByRazorpayOrderId(orderId);
      if (reservation) {
        if (reservation.user_id !== user.id) {
          return NextResponse.json(
            {
              success: false,
              error:
                "Rewards wallet reservation belongs to a different account. Contact support with Payment ID: " +
                paymentId,
            },
            { status: 403 }
          );
        }
        if (reservation.reserved_paise !== rewardDiscountPaise) {
          return NextResponse.json(
            {
              success: false,
              error:
                "Rewards wallet reservation amount mismatch. Contact support with Payment ID: " +
                paymentId,
            },
            { status: 409 }
          );
        }
      }
    }

    const couponAndOfferNoteDiscountPaise = Math.max(
      0,
      noteDiscountPaise - rewardDiscountPaise
    );
    const couponAndOfferDiscountRupees = paiseToRupees(
      couponAndOfferNoteDiscountPaise
    );

    // Customer optional coupon/offer policy:
    // If the customer chose NO coupon and paid with coupon/offer discount = ₹0, always accept ₹0
    // even if optional promotional offers exist in sf_offers.
    // Otherwise (coupon applied OR opted-in offer discount > 0), verify exact server parity.
    if (couponCode || couponAndOfferNoteDiscountPaise > 0) {
      let activeOffers: OfferRecord[] = [];
      if (featureControls.offers_enabled) {
        const offersRes = await supabaseAdmin
          .from("sf_offers")
          .select("*")
          .eq("is_active", true)
          .order("priority", { ascending: true });
        if (!offersRes.error && Array.isArray(offersRes.data)) {
          activeOffers = offersRes.data as OfferRecord[];
        }
      }

      const bestOffer =
        activeOffers.length > 0
          ? selectHighestPriorityOffer({
              offers: activeOffers,
              items: verifiedCart.snapshots.map((s) => ({
                id: s.id,
                name: s.name,
                price: s.price,
                quantity: s.quantity,
                weight_grams: s.weight_grams,
                category: s.category ?? null,
              })),
              subtotal: calculatedSubtotal,
            })
          : null;

      const discountStacking = resolveDiscountStacking({
        subtotal: calculatedSubtotal,
        offer: bestOffer,
        couponDiscount: verifiedCouponResult.discount,
        couponStackableWithOffers: verifiedCouponResult.stackableWithOffers,
        couponDisplayName: verifiedCouponResult.displayName,
      });

      const expectedDiscountPaise = Math.round(
        discountStacking.finalDiscount * 100
      );

      if (couponAndOfferNoteDiscountPaise !== expectedDiscountPaise) {
        return NextResponse.json(
          {
            success: false,
            error:
              (couponAndOfferNoteDiscountPaise > 0 && !couponCode
                ? "Promotional or coupon discount could not be verified for this payment."
                : "Coupon or promotional discount mismatch.") +
              " If payment was captured, do not pay again; contact support with Payment ID: " +
              paymentId,
          },
          { status: 409 }
        );
      }
    }

    // Prevent destination PIN tampering (and reject missing destination PIN notes)
    if (!noteDestinationPincode || noteDestinationPincode !== pincode) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Delivery PIN code changed or could not be verified against payment creation. Do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 409 }
      );
    }

    const discountAmount = roundMoney(noteDiscount);

    const shippingQuote = await calculateServerShipping({
      items: verifiedCart.weightedInputs,
      destinationPincode: pincode,
      packagingType,
      paymentType: "prepaid",
      subtotal: calculatedSubtotal,
      discount: discountAmount,
    });

    const noteRateSource = String(orderNotes.rate_source ?? "").trim() || null;
    const noteCourierName = String(orderNotes.courier_name ?? "").trim() || null;

    // Cross-check against server-persisted sf_payment_intents when installed.
    let paymentIntentSnapshot: {
      subtotal_amount?: number | string | null;
      discount_amount?: number | string | null;
      shipping_amount?: number | string | null;
      packaging_charge?: number | string | null;
      total_amount?: number | string | null;
      courier_name?: string | null;
      rate_source?: string | null;
      destination_pincode?: string | null;
    } | null = null;

    const { data: intentRow, error: intentLookupError } = await supabaseAdmin
      .from("sf_payment_intents")
      .select(
        "user_id,destination_pincode,subtotal_amount,discount_amount,shipping_amount,packaging_charge,total_amount,shipping_details"
      )
      .eq("razorpay_order_id", orderId)
      .maybeSingle();

    if (intentLookupError && !isMissingTableError(intentLookupError)) {
      console.error(
        "Payment intent lookup failed:",
        intentLookupError.message
      );
      return NextResponse.json(
        {
          success: false,
          error:
            "Unable to verify payment intent. If payment was captured, do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 503 }
      );
    }

    if (intentRow) {
      if (intentRow.user_id && String(intentRow.user_id) !== user.id) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Payment intent belongs to a different account. Contact support with Payment ID: " +
              paymentId,
          },
          { status: 403 }
        );
      }
      if (
        intentRow.destination_pincode &&
        String(intentRow.destination_pincode).trim() !== pincode
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Delivery PIN code does not match the verified payment intent. Contact support with Payment ID: " +
              paymentId,
          },
          { status: 409 }
        );
      }

      const intentDetails =
        intentRow.shipping_details &&
        typeof intentRow.shipping_details === "object"
          ? (intentRow.shipping_details as Record<string, unknown>)
          : {};

      paymentIntentSnapshot = {
        subtotal_amount: intentRow.subtotal_amount,
        discount_amount: intentRow.discount_amount,
        shipping_amount: intentRow.shipping_amount,
        packaging_charge: intentRow.packaging_charge,
        total_amount: intentRow.total_amount,
        courier_name:
          typeof intentDetails.courier_name === "string"
            ? intentDetails.courier_name
            : null,
        rate_source:
          typeof intentDetails.rate_source === "string"
            ? intentDetails.rate_source
            : null,
        destination_pincode: intentRow.destination_pincode,
      };
    }

    const financials = validateOrderFinancials({
      calculatedSubtotal,
      discountAmount,
      shippingQuote,
      noteShipping,
      notePackagingCharge,
      noteCodCharge,
      noteRateSource,
      noteCourierName,
      paymentIntent: paymentIntentSnapshot,
      razorpayOrderAmountPaise: Number(razorpayOrder.amount),
      clientSuppliedShipping: body.shipping_amount ?? body.shippingCharge,
      clientSuppliedPackagingCharge:
        body.packaging_charge ?? body.packagingCharge,
      clientSuppliedCodCharge: body.cod_charge ?? body.codCharge,
      clientSuppliedTotal: body.total_amount ?? body.payableTotal,
    });

    if (!financials.ok) {
      return NextResponse.json(
        {
          success: false,
          error:
            `${financials.error} If payment was captured, do not pay again; contact support with Payment ID: ` +
            paymentId,
        },
        { status: 409 }
      );
    }

    const { shippingAmount, packagingCharge, codCharge, payableTotal } =
      financials;

    // Enrich canonical items with resolved weights, seller identity, and bulk slab metadata
    const canonicalItems = verifiedCart.snapshots.map((snap) => {
      const weightInfo = shippingQuote.itemWeights.find(
        (w) => w.id === snap.id
      );
      const unitWeight = weightInfo?.unitWeightGrams ?? snap.weight_grams;
      const lineWeight = weightInfo?.lineWeightGrams ?? snap.line_weight_grams;
      return {
        id: snap.id,
        product_id: snap.id,
        name: snap.name,
        price: snap.price,
        base_unit_price: snap.base_unit_price ?? snap.price,
        applied_bulk_slab_label: snap.applied_bulk_slab_label ?? null,
        quantity: snap.quantity,
        image_url: snap.image_url,
        category: snap.category ?? null,
        owner_id: snap.owner_id ?? null,
        seller_id: snap.owner_id ?? null,
        seller_name: snap.seller_name ?? "SWAMY FOODS",
        commission_rate_pct: snap.commission_rate_pct ?? null,
        sf_weight_grams: snap.sf_weight_grams ?? unitWeight,
        weight_grams: unitWeight,
        line_weight_grams: lineWeight,
        weight: unitWeight ? `${unitWeight} g` : undefined,
        packaging: snap.sf_packaging || undefined,
      };
    });

    const shippingDetailsPayload = {
      payment_mode: razorpayConfig.mode,
      payment_type: shippingQuote.paymentType,
      rate_source:
        noteRateSource === "verified_courier_api"
          ? "verified_courier_api"
          : shippingQuote.rateSource,
      rate_source_label:
        noteRateSource === "verified_courier_api"
          ? "Shiprocket Live"
          : shippingQuote.rateSourceLabel,
      courier_name: noteCourierName || shippingQuote.courierName,
      fallback_notice: shippingQuote.fallbackNotice,
      pickup_pincode: shippingQuote.pickupPincode,
      destination_pincode: pincode,
      product_weight_grams: shippingQuote.productWeightGrams,
      standard_packaging_weight_grams:
        shippingQuote.standardPackagingWeightGrams,
      additional_packaging_weight_grams:
        shippingQuote.additionalPackagingWeightGrams,
      gift_packaging_extra_grams: shippingQuote.giftPackagingExtraGrams,
      packaging_weight_grams: shippingQuote.packagingWeightGrams,
      total_weight_grams: shippingQuote.totalWeightGrams,
      dimensions: shippingQuote.dimensions,
      dimensions_source: shippingQuote.dimensionsSource,
      volumetric_divisor: shippingQuote.volumetricDivisor,
      volumetric_weight_grams: shippingQuote.volumetricWeightGrams,
      chargeable_weight_grams: shippingQuote.chargeableWeightGrams,
      billable_weight_grams: shippingQuote.billableWeightGrams,
      packaging_type: shippingQuote.packagingType,
      packaging_charge: packagingCharge,
      cod_charge: codCharge,
      base_shipping_charge:
        noteRateSource === "verified_courier_api"
          ? Number(orderNotes.base_shipping_amount ?? shippingAmount)
          : shippingQuote.baseShippingCharge,
      shipping_charge: shippingAmount,
      free_shipping_enabled: shippingQuote.freeShippingEnabled,
      free_shipping_applied: shippingQuote.freeShippingApplied,
      free_shipping_threshold: shippingQuote.freeShippingThreshold,
      merchant_shipping_subsidy: shippingQuote.merchantShippingSubsidy,
      estimated_days: shippingQuote.estimatedDays,
      zone_code: shippingQuote.zone?.code || null,
      zone_name: shippingQuote.zone?.name || null,
      slab_label: shippingQuote.slab?.label || null,
      reward_discount_amount: rewardDiscountRupees,
      coupon_and_offer_discount_amount: couponAndOfferDiscountRupees,
    };

    // 1) Try shipping-aware RPC first
    let { data: result, error: rpcError } = await supabaseAdmin.rpc(
      "sf_record_paid_order_with_shipping",
      {
        p_customer_name: customer_name,
        p_customer_mobile: customer_mobile,
        p_address: address,
        p_city: city,
        p_state: state,
        p_pincode: pincode,
        p_items: canonicalItems,
        p_total_amount: payableTotal,
        p_razorpay_order_id: orderId,
        p_razorpay_payment_id: paymentId,
        p_razorpay_signature: signature,
        p_user_id: user.id,
        p_subtotal_amount: calculatedSubtotal,
        p_discount_amount: discountAmount,
        p_coupon_code: couponCode || null,
        p_shipping_amount: shippingAmount,
        p_product_weight_grams: shippingQuote.productWeightGrams,
        p_packaging_weight_grams: shippingQuote.packagingWeightGrams,
        p_total_weight_grams: shippingQuote.totalWeightGrams,
        p_pickup_pincode: shippingQuote.pickupPincode,
        p_destination_pincode: pincode,
        p_shipping_zone: shippingQuote.zone?.name || null,
        p_shipping_details: shippingDetailsPayload,
      }
    );

    // 2) Graceful fallback if only the legacy pre-shipping 15-argument RPC is deployed in DB.
    //    CRITICAL: The legacy `sf_record_paid_order_and_decrement_stock` RPC has NO `p_shipping_amount`
    //    parameter and enforces `p_total_amount = p_subtotal_amount - p_discount_amount`.
    //    Passing the shipping-inclusive `payableTotal` causes it to fail with
    //    "Discount or final payment amount does not match." and trigger unnecessary auto-refunds.
    //    We pass the verified net product total (`calculatedSubtotal - discountAmount`) to the legacy RPC
    //    for atomic stock decrement & idempotent insert, then immediately persist `total_amount = payableTotal`
    //    and shipping metadata on the saved order row below.
    let usedLegacyRpc = false;
    if (rpcError && isRpcMissingError(rpcError)) {
      usedLegacyRpc = true;
      const legacyProductNetTotal = roundMoney(
        calculatedSubtotal - discountAmount
      );
      const legacyRes = await supabaseAdmin.rpc(
        "sf_record_paid_order_and_decrement_stock",
        {
          p_customer_name: customer_name,
          p_customer_mobile: customer_mobile,
          p_address: address,
          p_city: city,
          p_state: state,
          p_pincode: pincode,
          p_items: canonicalItems,
          p_total_amount: legacyProductNetTotal,
          p_razorpay_order_id: orderId,
          p_razorpay_payment_id: paymentId,
          p_razorpay_signature: signature,
          p_user_id: user.id,
          p_subtotal_amount: calculatedSubtotal,
          p_discount_amount: discountAmount,
          p_coupon_code: couponCode || null,
        }
      );
      result = legacyRes.data;
      rpcError = legacyRes.error;
    }

    if (rpcError) {
      console.error(
        "Paid order database transaction failed:",
        rpcError.message
      );

      void notifyAdminOrderProcessingError({
        paymentRef: paymentId,
        stage: "order_db_rpc_failed",
        amount: payableTotal,
        summary: `Payment ${paymentId} verified at Razorpay, but saving the order in database failed (${rpcError.message.slice(0, 120)}).`,
      });

      return NextResponse.json(
        {
          success: false,
          error:
            "Payment was verified, but order saving or stock update failed. Do not pay again. Contact support with Payment ID: " +
            paymentId,
        },
        { status: 503 }
      );
    }

    if (!result || result.success !== true) {
      const failureReason = String(
        result?.error || "Order could not be saved due to stock or validation failure."
      );
      console.error("Paid order was not recorded:", failureReason);

      // SCENARIO A: Payment is verified CAPTURED at Razorpay, but order creation failed unrecoverably
      // (e.g., stock ran out concurrently or coupon limit reached).
      // Release any reserved store credit immediately and initiate an automatic idempotent Razorpay refund.
      if (rewardDiscountPaise > 0) {
        await releaseWalletReservation({
          razorpayOrderId: orderId,
          reason: `Order creation failed after capture: ${failureReason.slice(0, 120)}`,
        }).catch(() => {});
      }
      const autoRefund = await initiateIdempotentRazorpayRefund({
        paymentId,
        razorpayOrderId: orderId,
        orderId: null,
        userId: user.id,
        scenario: "payment_captured_order_failed",
        reason: `Automatic refund: order creation failed after payment capture (${failureReason})`,
        amountPaise: paymentCheck.paidAmountPaise,
        initiatedBy: null,
        db: createSupabaseRefundAdapter(),
        razorpayClient: razorpay as unknown as RazorpayRefundClient,
      });

      await supabaseAdmin
        .from("sf_payment_intents")
        .update({
          status: autoRefund.ok ? "refund_initiated" : "refund_failed",
          razorpay_payment_id: paymentId,
          last_error: failureReason.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq("razorpay_order_id", orderId)
        .then(() => {});

      const adminAlertEmail =
        String(process.env.ADMIN_ALERT_EMAIL || "").trim() || null;

      await dispatchNotification({
        eventType: autoRefund.ok
          ? "refund_initiated"
          : "payment_order_failure_admin_alert",
        userId: autoRefund.ok ? user.id : null,
        recipientEmail: autoRefund.ok ? user.email || null : adminAlertEmail,
        recipientPhone: autoRefund.ok ? customer_mobile : null,
        idempotencyKey: autoRefund.ok
          ? `refund_initiated:payment:${paymentId}`
          : `payment_order_failure_admin_alert:${paymentId}`,
        subject: autoRefund.ok
          ? "Swamy Foods: Order could not be fulfilled — Refund Initiated"
          : "Swamy Foods ALERT: Captured payment requires refund retry",
        bodyText: autoRefund.ok
          ? `Your payment (${paymentId}) was captured, but your order could not be confirmed (${failureReason}). An automatic Razorpay refund (${autoRefund.refundId || autoRefund.idempotencyKey}) for ₹${autoRefund.amountRupees.toFixed(2)} has been initiated. ${REFUND_TIMELINE_MESSAGE}`
          : `Payment ${paymentId} was captured, order creation failed (${failureReason}), and automatic refund requires Admin retry (${autoRefund.error}).`,
        metadata: {
          razorpay_payment_id: paymentId,
          razorpay_order_id: orderId,
          refund_id: autoRefund.ok ? autoRefund.refundId : null,
          failure_reason: failureReason,
        },
      });

      if (autoRefund.ok) {
        void notifyPaymentUpdateWhatsapp({
          orderId: orderId,
          orderNumber: orderId.slice(0, 12).toUpperCase(),
          userId: user.id,
          customerPhone: customer_mobile,
          customerName: customer_name,
          amountRupees: autoRefund.amountRupees,
          status: "refund_initiated",
          refundReference: autoRefund.refundId || autoRefund.idempotencyKey,
          idempotencySuffix: paymentId,
        });
      }
      void notifyCancellationOrRefundSms({
        stage: autoRefund.ok ? "refund_initiated" : "refund_failed",
        orderId,
        orderNumber: orderId.slice(0, 12).toUpperCase(),
        userId: user.id,
        customerPhone: customer_mobile,
        amountRupees: autoRefund.ok ? autoRefund.amountRupees : payableTotal,
        refundReference: autoRefund.ok
          ? autoRefund.refundId || autoRefund.idempotencyKey
          : paymentId,
      });
      void notifyAdminAlertWhatsapp({
        alertType: autoRefund.ok ? "refund_event" : "system_error",
        orderNumber: orderId.slice(0, 12).toUpperCase(),
        amountRupees: autoRefund.ok ? autoRefund.amountRupees : payableTotal,
        summary: autoRefund.ok
          ? `Order creation failed after payment ${paymentId}; auto-refund initiated.`
          : `URGENT: Payment ${paymentId} captured but order creation & auto-refund failed.`,
        details: failureReason,
        idempotencyKey: `admin_capture_fail:${paymentId}`,
      });
      void notifyAdminOrderProcessingError({
        paymentRef: paymentId,
        stage: autoRefund.ok
          ? "captured_payment_order_failed_refund_initiated"
          : "captured_payment_order_failed_refund_failed",
        amount: payableTotal,
        summary: autoRefund.ok
          ? `Payment ${paymentId} captured but order save failed (${failureReason.slice(0, 90)}). Automatic Razorpay refund initiated.`
          : `Payment ${paymentId} captured, order save failed (${failureReason.slice(0, 80)}), and automatic refund FAILED — Admin retry required.`,
      });

      return NextResponse.json(
        {
          success: false,
          orderCreationFailedAfterCapture: true,
          autoRefund: autoRefund.ok
            ? {
                initiated: true,
                duplicate: autoRefund.duplicate,
                refundId: autoRefund.refundId,
                status: autoRefund.status,
                amountRupees: autoRefund.amountRupees,
                timelineMessage: autoRefund.timelineMessage,
              }
            : {
                initiated: false,
                retryable: autoRefund.retryable,
                idempotencyKey: autoRefund.idempotencyKey,
                error: autoRefund.error,
              },
          error: autoRefund.ok
            ? `${failureReason} Your payment (${paymentId}) could not be converted into an order, so an automatic refund (${autoRefund.refundId || "logged"}) has been initiated with Razorpay. ${REFUND_TIMELINE_MESSAGE}`
            : `${failureReason} Automatic refund retry is queued for Admin review. Do not pay again. Payment ID: ${paymentId}`,
        },
        { status: 409 }
      );
    }

    // If legacy pre-shipping RPC was used, reconcile `total_amount` to the verified
    // shipping-inclusive `payableTotal` and persist shipping columns when available.
    let savedOrder = result.order;
    if (usedLegacyRpc && savedOrder?.id && !result.duplicate) {
      const { data: updatedOrder, error: fullUpdateErr } = await supabaseAdmin
        .from("orders")
        .update({
          total_amount: payableTotal,
          shipping_amount: shippingAmount,
          product_weight_grams: shippingQuote.productWeightGrams,
          packaging_weight_grams: shippingQuote.packagingWeightGrams,
          total_weight_grams: shippingQuote.totalWeightGrams,
          pickup_pincode: shippingQuote.pickupPincode,
          destination_pincode: pincode,
          shipping_zone: shippingQuote.zone?.name || null,
          shipping_details: shippingDetailsPayload,
        })
        .eq("id", savedOrder.id)
        .select("*")
        .maybeSingle();

      if (!fullUpdateErr && updatedOrder) {
        savedOrder = updatedOrder;
      } else if (fullUpdateErr) {
        // Shipping columns may not exist on `orders` yet; still update `total_amount`
        // so the stored paid amount matches Razorpay's exact captured total.
        const { data: totalOnlyOrder, error: totalOnlyErr } = await supabaseAdmin
          .from("orders")
          .update({ total_amount: payableTotal })
          .eq("id", savedOrder.id)
          .select("*")
          .maybeSingle();

        if (!totalOnlyErr && totalOnlyOrder) {
          savedOrder = totalOnlyOrder;
        } else if (totalOnlyErr) {
          console.error(
            "LEGACY ORDER TOTAL RECONCILIATION FAILED:",
            totalOnlyErr.message,
            { orderId: savedOrder.id, paymentId, payableTotal }
          );
        }
      }
    }

    // Update payment intent record, coupon redemption audit, and immutable order event log
    if (savedOrder?.id) {
      await supabaseAdmin
        .from("sf_payment_intents")
        .update({
          status: "completed",
          razorpay_payment_id: paymentId,
          order_id: savedOrder.id,
          updated_at: new Date().toISOString(),
        })
        .eq("razorpay_order_id", orderId)
        .then(() => {});

      if (!result.duplicate) {
        // Persist isolated seller suborders with immutable commission/pricing snapshots
        // AND dispatch isolated idempotent real-time order alerts to involved Seller(s) + Admin
        try {
          const sellerUserIds = Array.from(
            new Set(
              canonicalItems
                .map((item) => (item.owner_id ? String(item.owner_id).trim() : ""))
                .filter(Boolean)
            )
          );
          const productIds = Array.from(
            new Set(canonicalItems.map((item) => String(item.id)).filter(Boolean))
          );

          const [
            { map: controls },
            { summary: policySummary },
            commSettingsRes,
            partnersRes,
            categoriesRes,
            productsPricingRes,
            couponFundingRes,
          ] = await Promise.all([
            getFeatureControls(),
            getMarketplacePolicies(),
            supabaseAdmin
              .from("sf_commission_settings")
              .select("*")
              .eq("id", "default")
              .maybeSingle(),
            sellerUserIds.length > 0
              ? supabaseAdmin
                  .from("sf_partners")
                  .select("*")
                  .in("user_id", sellerUserIds)
              : Promise.resolve({ data: [], error: null }),
            supabaseAdmin.from("categories").select("*"),
            productIds.length > 0
              ? supabaseAdmin
                  .from("products")
                  .select("id, agreed_seller_payout, pricing_model")
                  .in("id", productIds)
              : Promise.resolve({ data: [], error: null }),
            couponCode
              ? supabaseAdmin
                  .from("sf_coupons")
                  .select("id, funding_source")
                  .ilike("code", couponCode)
                  .maybeSingle()
              : Promise.resolve({ data: null, error: null }),
          ]);

          const rawComm =
            !commSettingsRes.error && commSettingsRes.data
              ? (commSettingsRes.data as Record<string, unknown>)
              : null;

          const commissionSettings: CommissionSettings = rawComm
            ? {
                id: "default",
                default_commission_pct: Number(
                  rawComm.default_commission_pct ??
                    DEFAULT_COMMISSION_SETTINGS.default_commission_pct
                ),
                min_commission_amount:
                  rawComm.min_commission_amount != null
                    ? Number(rawComm.min_commission_amount)
                    : null,
                max_commission_amount:
                  rawComm.max_commission_amount != null
                    ? Number(rawComm.max_commission_amount)
                    : null,
                commission_on_shipping: rawComm.commission_on_shipping === true,
                settlement_schedule: String(
                  rawComm.settlement_schedule || "weekly"
                ) as CommissionSettings["settlement_schedule"],
                settlement_hold_days: Number(rawComm.settlement_hold_days ?? 7),
                min_settlement_amount: Number(
                  rawComm.min_settlement_amount ?? 500
                ),
                deduct_refunds: rawComm.deduct_refunds !== false,
                adjust_cancellations: rawComm.adjust_cancellations !== false,
                default_pricing_model:
                  rawComm.default_pricing_model === "admin_final_price"
                    ? "admin_final_price"
                    : "commission",
              }
            : DEFAULT_COMMISSION_SETTINGS;

          const partnerByUserId = new Map<string, Record<string, unknown>>();
          if (!partnersRes.error && Array.isArray(partnersRes.data)) {
            for (const p of partnersRes.data as Array<Record<string, unknown>>) {
              if (p.user_id) partnerByUserId.set(String(p.user_id), p);
            }
          }

          const categoryByName = new Map<string, Record<string, unknown>>();
          if (!categoriesRes.error && Array.isArray(categoriesRes.data)) {
            for (const c of categoriesRes.data as Array<Record<string, unknown>>) {
              const nameKey = String(c.name || "").trim().toLowerCase();
              if (nameKey) categoryByName.set(nameKey, c);
            }
          }

          const productPricingById = new Map<
            string,
            { agreed_seller_payout: number | null; pricing_model: PricingModelType | null }
          >();
          if (!productsPricingRes.error && Array.isArray(productsPricingRes.data)) {
            for (const pr of productsPricingRes.data as Array<Record<string, unknown>>) {
              productPricingById.set(String(pr.id), {
                agreed_seller_payout:
                  pr.agreed_seller_payout != null && Number.isFinite(Number(pr.agreed_seller_payout))
                    ? Number(pr.agreed_seller_payout)
                    : null,
                pricing_model:
                  pr.pricing_model === "admin_final_price"
                    ? "admin_final_price"
                    : pr.pricing_model === "commission"
                      ? "commission"
                      : null,
              });
            }
          }

          const couponFundingSource: "platform" | "seller" =
            !couponFundingRes.error &&
            couponFundingRes.data &&
            String((couponFundingRes.data as Record<string, unknown>).funding_source || "").toLowerCase() ===
              "seller"
              ? "seller"
              : "platform";

          const rawGatewayFeePaise = Number(
            (payment as { fee?: number } | null)?.fee ?? 0
          );
          const gatewayFeeAmount =
            Number.isFinite(rawGatewayFeePaise) && rawGatewayFeePaise > 0
              ? Math.round(rawGatewayFeePaise) / 100
              : 0;

          const suborderDrafts = buildSellerSuborders({
            parentOrderId: String(savedOrder.id),
            items: canonicalItems.map((item) => {
              const partnerRow = item.owner_id
                ? partnerByUserId.get(String(item.owner_id))
                : undefined;
              const catRow = item.category
                ? categoryByName.get(String(item.category).trim().toLowerCase())
                : undefined;
              const prodPricing = productPricingById.get(String(item.id));

              return {
                id: item.id,
                name: item.name,
                price: item.price,
                base_unit_price: item.base_unit_price,
                applied_bulk_slab_label: item.applied_bulk_slab_label,
                quantity: item.quantity,
                image_url: item.image_url,
                category: item.category,
                weight_grams: item.weight_grams,
                line_weight_grams: item.line_weight_grams,
                owner_id: item.owner_id,
                seller_name: item.seller_name,
                product_commission_pct: item.commission_rate_pct,
                partner_commission_pct:
                  partnerRow && partnerRow.commission_rate_pct != null
                    ? Number(partnerRow.commission_rate_pct)
                    : null,
                partner_commission_override_active:
                  partnerRow ? partnerRow.commission_override_active !== false : false,
                partner_min_commission:
                  partnerRow && partnerRow.min_commission_amount != null
                    ? Number(partnerRow.min_commission_amount)
                    : null,
                partner_max_commission:
                  partnerRow && partnerRow.max_commission_amount != null
                    ? Number(partnerRow.max_commission_amount)
                    : null,
                category_commission_pct:
                  catRow && catRow.commission_rate_pct != null
                    ? Number(catRow.commission_rate_pct)
                    : null,
                category_rule_active:
                  catRow ? catRow.commission_rule_active !== false : false,
                category_min_commission:
                  catRow && catRow.min_commission_amount != null
                    ? Number(catRow.min_commission_amount)
                    : null,
                category_max_commission:
                  catRow && catRow.max_commission_amount != null
                    ? Number(catRow.max_commission_amount)
                    : null,
                pricing_model: prodPricing?.pricing_model ?? null,
                seller_pricing_model:
                  partnerRow?.pricing_model === "admin_final_price"
                    ? "admin_final_price"
                    : partnerRow?.pricing_model === "commission"
                      ? "commission"
                      : null,
                category_pricing_model:
                  catRow?.pricing_model === "admin_final_price"
                    ? "admin_final_price"
                    : catRow?.pricing_model === "commission"
                      ? "commission"
                      : null,
                agreed_seller_payout: prodPricing?.agreed_seller_payout ?? null,
              };
            }),
            totalShippingAmount: shippingAmount,
            couponFundingSource,
            // CRITICAL ACCOUNTING RULE: Referral store credit is a SWAMY FOODS platform-funded
            // marketing expense and MUST NEVER reduce Seller earnings or Seller commission.
            totalDiscountAmount: couponAndOfferDiscountRupees,
            gatewayFeeAmount,
            paymentStatus: "paid",
            fulfillmentStatus: "pending_acceptance",
            commissionSettings,
            platformCommissionEnabled:
              controls.platform_commission_enabled !== false,
          });

          if (suborderDrafts.length > 0) {
            const timeoutMinutes = Number(
              policySummary.orderAcceptanceTimeoutMinutes ?? 15
            );
            const acceptanceDeadlineIso = new Date(
              Date.now() + Math.max(5, timeoutMinutes) * 60_000
            ).toISOString();

            const fullSuborderRows = suborderDrafts.map((sub) => ({
              order_id: sub.parent_order_id,
              seller_key: sub.seller_key,
              seller_user_id: sub.seller_user_id,
              seller_name: sub.seller_name,
              is_first_party: sub.is_first_party,
              items: sub.items,
              item_count: sub.item_count,
              total_weight_grams: sub.total_weight_grams,
              subtotal_amount: sub.subtotal_amount,
              allocated_shipping_amount: sub.allocated_shipping_amount,
              pricing_model: sub.pricing_model,
              agreed_seller_payout_total: sub.agreed_seller_payout_total,
              platform_margin_amount: sub.platform_margin_amount,
              seller_funded_discount: sub.seller_funded_discount,
              platform_funded_discount: sub.platform_funded_discount,
              eligible_commission_amount: sub.eligible_commission_amount,
              commission_rate_pct: sub.commission_rate_pct,
              commission_rule_source: sub.commission_rule_source,
              commission_rule_label: sub.commission_rule_label,
              commission_amount: sub.commission_amount,
              net_seller_payable: sub.net_seller_payable,
              gateway_fee_amount: sub.gateway_fee_amount,
              refund_adjustment_amount: sub.refund_adjustment_amount,
              commission_refund_adjustment: sub.commission_refund_adjustment,
              settlement_status: sub.settlement_status,
              commission_snapshot_json: sub.commission_snapshot_json,
              payment_status: sub.payment_status,
              fulfillment_status: sub.is_first_party
                ? "confirmed"
                : sub.fulfillment_status,
              acceptance_status: sub.is_first_party
                ? "accepted"
                : sub.acceptance_status,
              acceptance_deadline_at: sub.is_first_party
                ? null
                : acceptanceDeadlineIso,
            }));

            let insertedSuborders: Array<{ id?: string; seller_user_id?: string | null }> = [];
            const fullUpsert = await supabaseAdmin
              .from("sf_seller_suborders")
              .upsert(fullSuborderRows, { onConflict: "order_id,seller_key" })
              .select("id, seller_user_id");

            if (!fullUpsert.error && Array.isArray(fullUpsert.data)) {
              insertedSuborders = fullUpsert.data as Array<{
                id?: string;
                seller_user_id?: string | null;
              }>;
            } else {
              // Graceful fallback when migration 20261128 columns are not yet applied
              const legacyUpsert = await supabaseAdmin
                .from("sf_seller_suborders")
                .upsert(
                  suborderDrafts.map((sub) => ({
                    order_id: sub.parent_order_id,
                    seller_key: sub.seller_key,
                    seller_user_id: sub.seller_user_id,
                    seller_name: sub.seller_name,
                    is_first_party: sub.is_first_party,
                    items: sub.items,
                    item_count: sub.item_count,
                    total_weight_grams: sub.total_weight_grams,
                    subtotal_amount: sub.subtotal_amount,
                    allocated_shipping_amount: sub.allocated_shipping_amount,
                    commission_rate_pct: sub.commission_rate_pct,
                    commission_amount: sub.commission_amount,
                    net_seller_payable: sub.net_seller_payable,
                    payment_status: sub.payment_status,
                    fulfillment_status: sub.is_first_party
                      ? "confirmed"
                      : "confirmed",
                  })),
                  { onConflict: "order_id,seller_key" }
                )
                .select("id, seller_user_id");
              if (!legacyUpsert.error && Array.isArray(legacyUpsert.data)) {
                insertedSuborders = legacyUpsert.data as Array<{
                  id?: string;
                  seller_user_id?: string | null;
                }>;
              }
            }

            // Persist parent order financial summary snapshot only when 20261128 schema is active
            if (!fullUpsert.error && insertedSuborders.length > 0) {
              const totalSellerDisc = roundMoney(
                suborderDrafts.reduce((s, x) => s + x.seller_funded_discount, 0)
              );
              const totalPlatformDisc = roundMoney(
                suborderDrafts.reduce((s, x) => s + x.platform_funded_discount, 0) +
                  rewardDiscountRupees
              );
              await supabaseAdmin
                .from("orders")
                .update({
                  seller_funded_discount: totalSellerDisc,
                  platform_funded_discount: totalPlatformDisc,
                  gateway_fee_amount: gatewayFeeAmount,
                  commission_snapshot: {
                    captured_at: new Date().toISOString(),
                    coupon_funding_source: couponFundingSource,
                    reward_discount_platform_funded: rewardDiscountRupees,
                    gateway_fee_amount: gatewayFeeAmount,
                    suborder_count: suborderDrafts.length,
                  },
                })
                .eq("id", savedOrder.id)
                .then(() => {});
            }

            // Create isolated idempotent real-time order alerts for relevant Seller(s) + Admin
            if (
              policySummary.flags.new_order_sound_enabled !== false ||
              policySummary.flags.web_push_notifications_enabled !== false ||
              policySummary.flags.admin_escalation_alerts_enabled !== false
            ) {
              const subIdBySeller = new Map<string, string>();
              for (const row of insertedSuborders) {
                if (row.seller_user_id && row.id) {
                  subIdBySeller.set(String(row.seller_user_id), String(row.id));
                }
              }

              const alertDrafts = buildNewOrderAlertDrafts({
                orderId: String(savedOrder.id),
                suborders: suborderDrafts.map((sub) => ({
                  id: sub.seller_user_id
                    ? subIdBySeller.get(String(sub.seller_user_id)) || null
                    : null,
                  seller_user_id: sub.seller_user_id,
                  seller_name: sub.seller_name,
                  is_first_party: sub.is_first_party,
                  item_count: sub.item_count,
                  subtotal_amount: sub.subtotal_amount,
                })),
                acceptanceTimeoutMinutes: timeoutMinutes,
              });

              if (alertDrafts.length > 0) {
                await supabaseAdmin
                  .from("sf_partner_order_alerts")
                  .upsert(alertDrafts, {
                    onConflict: "idempotency_key",
                    ignoreDuplicates: true,
                  })
                  .then(() => {});
              }

              // Privacy-safe Seller WhatsApp alerts (ONLY seller's own suborder items, ZERO customer PII)
              for (const sub of suborderDrafts) {
                if (sub.is_first_party || !sub.seller_user_id) continue;
                const sellerSubId =
                  subIdBySeller.get(String(sub.seller_user_id)) ||
                  `${savedOrder.id}:${sub.seller_key}`;
                const sellerItems = Array.isArray(sub.items)
                  ? sub.items.map((item) => ({
                      name: String(item.name || "Product"),
                      quantity: Number(item.quantity || 1),
                    }))
                  : [];

                void notifySellerNewSuborder({
                  sellerUserId: String(sub.seller_user_id),
                  sellerBusinessName: sub.seller_name || null,
                  orderId: String(savedOrder.id),
                  suborderId: sellerSubId,
                  items: sellerItems,
                  itemCount: sub.item_count,
                  fulfillmentStatus: "pending_acceptance",
                  customerPiiGuardHints: {
                    customerPhone: customer_mobile,
                    customerEmail: user.email || null,
                    customerAddress: address || null,
                  },
                });
              }
            }
          }
        } catch {
          // Graceful no-op before migrations 20261126/20261128 are installed
        }

        if (couponCode) {
          const { data: couponRow } = await supabaseAdmin
            .from("sf_coupons")
            .select("id")
            .ilike("code", couponCode)
            .maybeSingle();

          if (couponRow?.id) {
            await supabaseAdmin
              .from("sf_coupon_redemptions")
              .upsert(
                {
                  coupon_id: couponRow.id,
                  coupon_code: couponCode,
                  user_id: user.id,
                  order_id: String(savedOrder.id),
                  discount_amount: discountAmount,
                  eligible_weight_grams: shippingQuote.productWeightGrams,
                  status: "redeemed",
                },
                { onConflict: "order_id" }
              )
              .then(() => {});
          }
        }

        await supabaseAdmin
          .from("sf_order_events")
          .insert({
            order_id: String(savedOrder.id),
            event_type: "order_confirmed",
            actor_id: user.id,
            actor_role: "customer",
            message: `Order confirmed after Razorpay payment capture (${paymentId}).`,
            metadata: {
              razorpay_order_id: orderId,
              razorpay_payment_id: paymentId,
              total_amount: payableTotal,
              coupon_code: couponCode || null,
              courier_name: shippingDetailsPayload.courier_name || null,
            },
          })
          .then(() => {});

        // Confirm reserved store credit deduction & persist explicit reward_discount_amount (best-effort additive column)
        if (rewardDiscountPaise > 0) {
          await confirmWalletReservation({
            razorpayOrderId: orderId,
            orderId: String(savedOrder.id),
          }).catch(() => {});

          await supabaseAdmin
            .from("orders")
            .update({ reward_discount_amount: rewardDiscountRupees })
            .eq("id", savedOrder.id)
            .then(() => {});
        }

        // Create PENDING first-order referral bonus if buyer was referred (strictly idempotent; never released until delivery + wait window)
        await recordPendingFirstOrderReward({
          orderId: String(savedOrder.id),
          buyerUserId: user.id,
          items: canonicalItems.map((i) => ({
            id: String(i.id),
            name: i.name,
            category: i.category ?? null,
            price: i.price,
            quantity: i.quantity,
          })),
          orderSubtotalRupees: calculatedSubtotal,
          paymentStatus: "paid",
        }).catch(() => {});

        void dispatchNotification({
          eventType: "order_confirmed",
          orderId: savedOrder.id,
          userId: user.id,
          recipientEmail: user.email || null,
          recipientPhone: customer_mobile,
          idempotencyKey: `order_confirmed:${savedOrder.id}`,
          subject: `Swamy Foods Order #${savedOrder.id} Confirmed`,
          bodyText: `Thank you for ordering from SWAMY FOODS — Madugula Halwa. Order #${savedOrder.id} (₹${payableTotal.toFixed(2)}) has been confirmed.`,
          metadata: { order_id: savedOrder.id, total_amount: payableTotal },
        });

        const waItems = canonicalItems.map((i) => ({
          name: i.name,
          quantity: i.quantity,
        }));
        const totalItemUnits = canonicalItems.reduce(
          (sum, i) => sum + Math.max(1, Number(i.quantity || 1)),
          0
        );

        void notifyCustomerOrderConfirmed({
          orderId: String(savedOrder.id),
          customerMobile: customer_mobile,
          customerName: customer_name,
          items: waItems,
          totalAmount: payableTotal,
          paymentStatus: "paid",
        });

        void notifyCustomerPaymentSuccessful({
          orderId: String(savedOrder.id),
          razorpayPaymentId: paymentId,
          customerMobile: customer_mobile,
          customerName: customer_name,
          paidAmount: payableTotal,
          paymentMethod: "Razorpay",
        });

        void notifyAdminNewPaidOrder({
          orderId: String(savedOrder.id),
          customerName: customer_name,
          totalAmount: payableTotal,
          itemCount: totalItemUnits,
          paymentMethod: "Razorpay",
          city: typeof city === "string" ? city : null,
          state: typeof state === "string" ? state : null,
        });

        // Non-blocking SMS notifications (only after verified Razorpay payment)
        void notifyOrderPlacedSms({
          orderId: String(savedOrder.id),
          orderNumber:
            typeof savedOrder.order_number === "string"
              ? savedOrder.order_number
              : null,
          userId: user.id,
          customerPhone: customer_mobile,
          totalAmountRupees: payableTotal,
        });

        void notifyPaymentStatusSms({
          status: "success",
          orderId: String(savedOrder.id),
          orderNumber:
            typeof savedOrder.order_number === "string"
              ? savedOrder.order_number
              : null,
          userId: user.id,
          customerPhone: customer_mobile,
          amountRupees: payableTotal,
          paymentId,
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: result.duplicate
        ? "This payment was already recorded. Stock was not decremented again."
        : "Payment verified, order saved, and stock updated.",
      duplicate: Boolean(result.duplicate),
      paymentMode: razorpayConfig.mode,
      order: savedOrder,
      order_id: savedOrder?.id,
    });
  } catch (error) {
    console.error(
      "Order API failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error:
          "Order verification failed. If money was deducted, do not pay again. Contact support before retrying.",
      },
      { status: 503 }
    );
  }
}

/**
 * PATCH /api/orders
 *
 * Updates an order's status only for a verified, active Admin.
 */
export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const token = getBearerToken(request);

    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin login required. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        {
          success: false,
          error: "Your session has expired. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const {
      data: profile,
      error: profileError,
    } = await supabaseAdmin
      .from("sf_profiles")
      .select("role, is_active")
      .eq("user_id", user.id)
      .maybeSingle();

    if (profileError) {
      console.error("Admin profile check failed:", profileError.message);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to verify Admin permission.",
        },
        { status: 503 }
      );
    }

    if (profile?.role !== "admin" || profile?.is_active !== true) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin permission required.",
        },
        { status: 403 }
      );
    }

    const body = await request.json();

    const order_id = String(body.order_id || "").trim();
    const targetStatus = normalizeOrderStatus(body.order_status);
    const statusNote = String(body.note || "").trim().slice(0, 400);
    const awbCodeInput = String(body.awb_code || "").trim();
    const courierNameInput = String(body.courier_name || "").trim();

    if (!order_id || !targetStatus) {
      return NextResponse.json(
        {
          success: false,
          error: "Valid order ID and lifecycle status are required.",
        },
        { status: 400 }
      );
    }

    const { data: existingOrder, error: existingErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", order_id)
      .maybeSingle();

    if (existingErr || !existingOrder) {
      return NextResponse.json(
        {
          success: false,
          error: existingErr ? "Unable to load order." : "Order not found.",
        },
        { status: existingErr ? 503 : 404 }
      );
    }

    const transition = canTransitionOrderStatus(
      existingOrder.order_status,
      targetStatus
    );
    if (!transition.ok) {
      return NextResponse.json(
        {
          success: false,
          error: transition.reason,
        },
        { status: 400 }
      );
    }

    // Enforce shipping/AWB verification before marking an order as shipped or out_for_delivery
    let verifiedAwbCode: string | null = awbCodeInput || null;
    let verifiedCourierName: string | null = courierNameInput || null;
    let verifiedTrackingUrl: string | null = null;

    if (requiresDispatchProofForStatus(targetStatus)) {
      let hasShipmentProof = Boolean(awbCodeInput && courierNameInput);

      if (!hasShipmentProof || !verifiedTrackingUrl) {
        const { data: shipmentRows } = await supabaseAdmin
          .from("sf_shipments")
          .select("awb_code, courier_name, tracking_url, shiprocket_shipment_id, status")
          .eq("order_id", String(order_id))
          .order("created_at", { ascending: false });

        if (Array.isArray(shipmentRows)) {
          const activeRow = (
            shipmentRows as Array<Record<string, unknown>>
          ).find((row) => {
            const rowStatus = String(row.status || "").trim().toLowerCase();
            return (
              rowStatus !== "cancelled" &&
              typeof row.awb_code === "string" &&
              row.awb_code.trim().length > 0
            );
          });
          if (activeRow) {
            hasShipmentProof = true;
            if (!verifiedAwbCode && typeof activeRow.awb_code === "string") {
              verifiedAwbCode = activeRow.awb_code.trim();
            }
            if (!verifiedCourierName && typeof activeRow.courier_name === "string") {
              verifiedCourierName = activeRow.courier_name.trim();
            }
            if (typeof activeRow.tracking_url === "string" && activeRow.tracking_url.trim()) {
              verifiedTrackingUrl = activeRow.tracking_url.trim();
            }
          }
        }
      }

      if (!hasShipmentProof || !verifiedAwbCode) {
        const details =
          existingOrder.shipping_details &&
          typeof existingOrder.shipping_details === "object"
            ? (existingOrder.shipping_details as Record<string, unknown>)
            : {};
        const detailStatus = String(details.shipment_status || "")
          .trim()
          .toLowerCase();
        if (
          typeof details.awb_code === "string" &&
          details.awb_code.trim() &&
          detailStatus !== "cancelled"
        ) {
          hasShipmentProof = true;
          if (!verifiedAwbCode) verifiedAwbCode = details.awb_code.trim();
          if (!verifiedCourierName && typeof details.courier_name === "string") {
            verifiedCourierName = details.courier_name.trim();
          }
          if (!verifiedTrackingUrl && typeof details.tracking_url === "string") {
            verifiedTrackingUrl = details.tracking_url.trim();
          }
        }
      }

      if (!hasShipmentProof) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Cannot mark order as Shipped / Out for Delivery without a Shiprocket AWB number or recorded courier tracking details. Create a Shiprocket shipment & assign AWB first (or enter AWB + courier name).",
          },
          { status: 400 }
        );
      }
    }

    const updatePayload: Record<string, unknown> = {
      order_status: targetStatus,
    };

    if (awbCodeInput || courierNameInput) {
      const existingDetails =
        existingOrder.shipping_details &&
        typeof existingOrder.shipping_details === "object"
          ? (existingOrder.shipping_details as Record<string, unknown>)
          : {};
      updatePayload.shipping_details = {
        ...existingDetails,
        ...(awbCodeInput ? { awb_code: awbCodeInput } : {}),
        ...(courierNameInput ? { courier_name: courierNameInput } : {}),
        ...(targetStatus === "shipped"
          ? { dispatched_at: new Date().toISOString() }
          : {}),
      };
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .update(updatePayload)
      .eq("id", order_id)
      .select()
      .single();

    if (error || !data) {
      console.error(
        "Order status update failed:",
        error?.message || "Order not found"
      );

      return NextResponse.json(
        {
          success: false,
          error: "Unable to update order status.",
        },
        { status: error ? 503 : 404 }
      );
    }

    await supabaseAdmin
      .from("sf_order_events")
      .insert({
        order_id: String(order_id),
        event_type: `status_${targetStatus}`,
        actor_id: user.id,
        actor_role: "admin",
        message:
          statusNote ||
          `Admin updated order status from "${existingOrder.order_status || "unknown"}" to "${targetStatus}".`,
        metadata: {
          previous_status: existingOrder.order_status,
          new_status: targetStatus,
          awb_code: awbCodeInput || null,
          courier_name: courierNameInput || null,
        },
      })
      .then(() => {});

    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: user.id,
        event_type: "admin_order_status_updated",
        route: "/api/orders",
        details: {
          order_id,
          from: existingOrder.order_status,
          to: targetStatus,
        },
      })
      .then(() => {});

    if (targetStatus === "delivered") {
      await syncSubordersAndAlertsOnOrderStatusChange({
        orderId: String(order_id),
        targetStatus: "delivered",
        reason: statusNote || "Order marked delivered by Admin",
      }).catch(() => {});
      await handleOrderDeliveryForReferral({
        orderId: String(order_id),
        deliveredAtIso: new Date().toISOString(),
      }).catch(() => {});
    } else if (targetStatus === "cancelled") {
      await syncSubordersAndAlertsOnOrderStatusChange({
        orderId: String(order_id),
        targetStatus: "cancelled",
        reason: statusNote || "Order cancelled by Admin",
      }).catch(() => {});
      await handleOrderRefundOrCancellationForReferral({
        orderId: String(order_id),
        eventType: "cancelled",
        reason: statusNote || "Order cancelled by Admin",
      }).catch(() => {});
    }

    if (targetStatus === "shipped" || targetStatus === "delivered") {
      void dispatchNotification({
        eventType: targetStatus === "shipped" ? "order_shipped" : "order_delivered",
        orderId: order_id,
        userId: existingOrder.user_id || null,
        recipientPhone: existingOrder.customer_mobile || null,
        idempotencyKey:
          targetStatus === "shipped"
            ? `order_shipped:${order_id}:${verifiedAwbCode || awbCodeInput || "manual"}`
            : `order_delivered:${order_id}`,
        subject:
          targetStatus === "shipped"
            ? `Swamy Foods Order #${order_id} Shipped`
            : `Swamy Foods Order #${order_id} Delivered`,
        bodyText:
          targetStatus === "shipped"
            ? `Your Swamy Foods order #${order_id} has been dispatched.${verifiedAwbCode ? ` AWB: ${verifiedAwbCode}.` : ""}`
            : `Your Swamy Foods order #${order_id} has been delivered. Thank you for choosing Madugula Halwa!`,
        metadata: { order_id, targetStatus, awb_code: verifiedAwbCode || null },
      });
    }

    const previousNormalizedStatus = normalizeOrderStatus(existingOrder.order_status);
    if (previousNormalizedStatus !== targetStatus) {
      if (targetStatus === "shipped" && verifiedAwbCode) {
        void notifyCustomerOrderShipped({
          orderId: String(order_id),
          customerMobile: existingOrder.customer_mobile || null,
          customerName: existingOrder.customer_name || null,
          courierName: verifiedCourierName || "Courier Partner",
          awbCode: verifiedAwbCode,
          trackingUrl: verifiedTrackingUrl,
        });
      } else if (targetStatus === "delivered") {
        void notifyCustomerOrderDelivered({
          orderId: String(order_id),
          customerMobile: existingOrder.customer_mobile || null,
          customerName: existingOrder.customer_name || null,
          verifiedDeliveredStatus: targetStatus,
        });
      } else if (targetStatus === "cancelled") {
        void notifyCustomerOrderCancelled({
          orderId: String(order_id),
          customerMobile: existingOrder.customer_mobile || null,
          customerName: existingOrder.customer_name || null,
          reason: statusNote || null,
        });
      }

      // Non-blocking customer SMS status updates (completely independent of WhatsApp)
      const smsOrderNum =
        typeof (existingOrder as Record<string, unknown>).order_number === "string"
          ? String((existingOrder as Record<string, unknown>).order_number)
          : null;
      if (targetStatus === "confirmed") {
        void notifyOrderStatusSms({
          stage: "confirmed",
          orderId: String(order_id),
          orderNumber: smsOrderNum,
          userId: existingOrder.user_id || null,
          customerPhone: existingOrder.customer_mobile || null,
          amountRupees: Number(existingOrder.total_amount || 0),
        });
      } else if (targetStatus === "packed") {
        void notifyOrderStatusSms({
          stage: "packed",
          orderId: String(order_id),
          orderNumber: smsOrderNum,
          userId: existingOrder.user_id || null,
          customerPhone: existingOrder.customer_mobile || null,
        });
      } else if (targetStatus === "shipped" && verifiedAwbCode) {
        void notifyShippingUpdateSms({
          stage: "shipped",
          orderId: String(order_id),
          orderNumber: smsOrderNum,
          userId: existingOrder.user_id || null,
          customerPhone: existingOrder.customer_mobile || null,
          courierName: verifiedCourierName || "Courier Partner",
          awbCode: verifiedAwbCode,
        });
      } else if (targetStatus === "out_for_delivery") {
        void notifyShippingUpdateSms({
          stage: "out_for_delivery",
          orderId: String(order_id),
          orderNumber: smsOrderNum,
          userId: existingOrder.user_id || null,
          customerPhone: existingOrder.customer_mobile || null,
          awbCode: verifiedAwbCode || awbCodeInput || null,
        });
      } else if (targetStatus === "delivered") {
        void notifyShippingUpdateSms({
          stage: "delivered",
          orderId: String(order_id),
          orderNumber: smsOrderNum,
          userId: existingOrder.user_id || null,
          customerPhone: existingOrder.customer_mobile || null,
        });
      } else if (targetStatus === "cancelled") {
        void notifyCancellationOrRefundSms({
          stage: "order_cancelled",
          orderId: String(order_id),
          orderNumber: smsOrderNum,
          userId: existingOrder.user_id || null,
          customerPhone: existingOrder.customer_mobile || null,
          reason: statusNote || "Order cancelled",
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: "Order status updated successfully.",
      order: data,
    });
  } catch (error) {
    console.error(
      "Order status update failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error: "Invalid order update. Please try again.",
      },
      { status: 400 }
    );
  }
}
