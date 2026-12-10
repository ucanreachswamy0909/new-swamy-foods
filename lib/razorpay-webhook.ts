import { createHash } from "node:crypto";
import {
  createRazorpayClient,
  verifyRazorpayWebhookSignature,
  type RazorpayMode,
} from "./razorpay";
import { validateRazorpayPaymentIntegrity } from "./order-validation";

export type RazorpayWebhookPayload = {
  event?: string;
  account_id?: string;
  created_at?: number;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        status?: string;
        amount?: number;
        currency?: string;
        error_code?: string | null;
        error_description?: string | null;
      };
    };
    order?: {
      entity?: {
        id?: string;
        status?: string;
        amount?: number;
        currency?: string;
        notes?: Record<string, unknown>;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        speed_processed?: string;
        speed_requested?: string;
        receipt?: string;
        notes?: Record<string, unknown>;
      };
    };
  };
};

export type WebhookEventStatus =
  | "received"
  | "processed"
  | "duplicate"
  | "ignored"
  | "failed";

type DbError = { code?: string; message?: string } | null;

type RazorpayLikeOrder = {
  id?: unknown;
  currency?: unknown;
  amount?: unknown;
  status?: unknown;
  notes?: Record<string, unknown>;
};

type RazorpayLikePayment = {
  id?: unknown;
  order_id?: unknown;
  status?: unknown;
  currency?: unknown;
  amount?: unknown;
};

export type RazorpayWebhookClient = {
  payments: {
    fetch: (paymentId: string) => Promise<RazorpayLikePayment>;
  };
  orders: {
    fetch: (orderId: string) => Promise<RazorpayLikeOrder>;
    fetchPayments?: (orderId: string) => Promise<{
      items?: RazorpayLikePayment[];
    }>;
  };
};

export type WebhookIntentRecord = {
  razorpay_order_id: string;
  user_id: string;
  payment_mode?: string | null;
  customer_name: string;
  customer_mobile: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  packaging_type?: string | null;
  items: unknown;
  subtotal_amount: number | string;
  discount_amount?: number | string | null;
  coupon_code?: string | null;
  shipping_amount?: number | string | null;
  packaging_charge?: number | string | null;
  total_amount: number | string;
  product_weight_grams?: number | string | null;
  packaging_weight_grams?: number | string | null;
  total_weight_grams?: number | string | null;
  pickup_pincode?: string | null;
  destination_pincode?: string | null;
  shipping_zone?: string | null;
  shipping_details?: Record<string, unknown> | null;
  status?: string | null;
};

export type WebhookDbAdapter = {
  insertWebhookEvent: (row: {
    event_key: string;
    event_type: string;
    razorpay_order_id: string | null;
    razorpay_payment_id: string | null;
    status: "received";
    payload: Record<string, unknown>;
  }) => Promise<{ error: DbError }>;
  getWebhookEvent: (eventKey: string) => Promise<{
    data: {
      status?: string | null;
      received_at?: string | null;
      processed_at?: string | null;
      error_message?: string | null;
    } | null;
    error: DbError;
  }>;
  updateWebhookEvent: (
    eventKey: string,
    patch: {
      status?: WebhookEventStatus;
      razorpay_order_id?: string | null;
      razorpay_payment_id?: string | null;
      error_message?: string | null;
      processed_at?: string | null;
      received_at?: string;
    }
  ) => Promise<{ error: DbError }>;
  findOrderByPaymentId: (paymentId: string) => Promise<{
    data: { id: string | number; payment_status?: string | null } | null;
    error: DbError;
  }>;
  getPaymentIntent: (orderId: string) => Promise<{
    data: WebhookIntentRecord | null;
    error: DbError;
  }>;
  markPaymentIntentFailed: (
    orderId: string,
    patch: {
      razorpay_payment_id: string | null;
      last_error: string;
      updated_at: string;
    }
  ) => Promise<{ error: DbError }>;
  markPaymentIntentCompleted: (
    orderId: string,
    patch: {
      razorpay_payment_id: string;
      order_id: string | null;
      updated_at: string;
    }
  ) => Promise<{ error: DbError }>;
  recordPaidOrderWithShipping: (
    params: Record<string, unknown>
  ) => Promise<{
    data: {
      success?: boolean;
      duplicate?: boolean;
      error?: string;
      order?: { id?: string | number };
    } | null;
    error: DbError;
  }>;
  syncRefundWebhook?: (params: {
    eventName: "refund.created" | "refund.processed" | "refund.failed";
    refundId: string;
    paymentId: string;
    amountPaise: number;
    status: "initiated" | "processed" | "failed";
    speedProcessed?: string | null;
    receipt?: string | null;
    nowIso: string;
  }) => Promise<{ orderId?: string | number | null; error: DbError }>;
};

export type ProcessRazorpayWebhookParams = {
  rawBody: string;
  signature: string;
  eventIdHeader?: string | null;
  webhookSecret: string;
  isDbConfigured: boolean;
  db: WebhookDbAdapter;
  createRazorpay?: () => {
    razorpay: RazorpayWebhookClient;
    config: { mode: RazorpayMode };
  };
  nowMs?: number;
};

export type ProcessRazorpayWebhookResult = {
  status: number;
  body: Record<string, unknown>;
};

const IN_FLIGHT_STALE_WINDOW_MS = 2 * 60 * 1000;

/**
 * Only treats genuine missing-relation errors (PostgreSQL 42P01 / PostgREST PGRST205)
 * as a missing table. Never matches generic "does not exist" text, which would hide
 * column-name or schema mismatches.
 */
export function isMissingTableError(error: DbError): boolean {
  if (!error) return false;
  const code = String(error.code || "").trim().toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

function roundPaise(amount: unknown): number {
  const num = Number(amount);
  if (!Number.isFinite(num)) return Number.NaN;
  return Math.round((num + Number.EPSILON) * 100);
}

function buildSanitizedEventPayload(
  payload: RazorpayWebhookPayload,
  orderId: string,
  paymentId: string
): Record<string, unknown> {
  const payment = payload.payload?.payment?.entity;
  const order = payload.payload?.order?.entity;
  return {
    event: String(payload.event || "").trim() || "unknown",
    account_id: payload.account_id ? String(payload.account_id) : null,
    created_at:
      typeof payload.created_at === "number" ? payload.created_at : null,
    order_id: orderId || null,
    payment_id: paymentId || null,
    payment_status: payment?.status ? String(payment.status) : null,
    order_status: order?.status ? String(order.status) : null,
    amount:
      typeof payment?.amount === "number"
        ? payment.amount
        : typeof order?.amount === "number"
          ? order.amount
          : null,
    currency: payment?.currency || order?.currency || null,
  };
}

export function deriveWebhookEventKey(params: {
  eventIdHeader?: string | null;
  eventName: string;
  orderId: string;
  paymentId: string;
  createdAt?: number;
  rawBody: string;
}): string {
  const headerEventId = String(params.eventIdHeader || "").trim();
  if (headerEventId) {
    return headerEventId;
  }

  const fingerprint =
    params.orderId || params.paymentId || params.createdAt
      ? `${params.eventName}|${params.orderId}|${params.paymentId}|${params.createdAt ?? ""}`
      : `${params.eventName}|${params.rawBody}`;

  return createHash("sha256").update(fingerprint).digest("hex");
}

function validatePaymentIntentAgainstOrder(params: {
  intent: WebhookIntentRecord;
  paidAmountPaise: number;
  razorpayOrder: RazorpayLikeOrder;
  activeMode: RazorpayMode;
}): { ok: true; shippingDetails: Record<string, unknown> } | { ok: false; reason: string } {
  const { intent, paidAmountPaise, razorpayOrder, activeMode } = params;

  if (
    !intent.user_id ||
    !String(intent.customer_name || "").trim() ||
    !String(intent.customer_mobile || "").trim() ||
    !String(intent.address || "").trim() ||
    !String(intent.city || "").trim() ||
    !String(intent.state || "").trim() ||
    !String(intent.pincode || "").trim() ||
    !Array.isArray(intent.items) ||
    intent.items.length === 0
  ) {
    return {
      ok: false,
      reason: "Stored payment intent is missing required order details.",
    };
  }

  const intentMode = String(intent.payment_mode || "")
    .trim()
    .toLowerCase();
  if (intentMode && intentMode !== activeMode) {
    return {
      ok: false,
      reason: "Payment mode mismatch between payment intent and server configuration.",
    };
  }

  const orderNotes =
    razorpayOrder.notes && typeof razorpayOrder.notes === "object"
      ? (razorpayOrder.notes as Record<string, unknown>)
      : {};

  const noteUserId = String(orderNotes.user_id ?? "").trim();
  if (noteUserId && String(intent.user_id).trim() !== noteUserId) {
    return {
      ok: false,
      reason: "Payment intent user does not match Razorpay order user.",
    };
  }

  const noteDestinationPincode = String(
    orderNotes.destination_pincode ?? ""
  ).trim();
  const intentDestinationPincode = String(
    intent.destination_pincode || intent.pincode || ""
  ).trim();
  if (
    noteDestinationPincode &&
    intentDestinationPincode !== noteDestinationPincode
  ) {
    return {
      ok: false,
      reason: "Payment intent destination PIN does not match Razorpay order PIN.",
    };
  }

  const intentTotalPaise = roundPaise(intent.total_amount);
  if (
    !Number.isInteger(intentTotalPaise) ||
    intentTotalPaise <= 0 ||
    intentTotalPaise !== paidAmountPaise
  ) {
    return {
      ok: false,
      reason: "Intent amount mismatch.",
    };
  }

  const subtotalPaise = roundPaise(intent.subtotal_amount);
  const discountPaise = roundPaise(intent.discount_amount ?? 0);
  const shippingPaise = roundPaise(intent.shipping_amount ?? 0);
  const packagingPaise = roundPaise(intent.packaging_charge ?? 0);

  if (
    !Number.isInteger(subtotalPaise) ||
    subtotalPaise <= 0 ||
    !Number.isInteger(discountPaise) ||
    discountPaise < 0 ||
    discountPaise > subtotalPaise ||
    !Number.isInteger(shippingPaise) ||
    shippingPaise < 0 ||
    !Number.isInteger(packagingPaise) ||
    packagingPaise < 0
  ) {
    return {
      ok: false,
      reason: "Intent financial breakdown is invalid.",
    };
  }

  const expectedTotalPaise =
    subtotalPaise - discountPaise + shippingPaise + packagingPaise;

  if (expectedTotalPaise !== intentTotalPaise) {
    return {
      ok: false,
      reason: "Intent total does not match subtotal, discount, shipping, and packaging charges.",
    };
  }

  const existingDetails =
    intent.shipping_details && typeof intent.shipping_details === "object"
      ? intent.shipping_details
      : {};

  // Ensure sf_record_paid_order_with_shipping sees the exact packaging_charge inside p_shipping_details
  const normalizedShippingDetails: Record<string, unknown> = {
    ...existingDetails,
    packaging_charge: Number(intent.packaging_charge ?? 0),
  };

  return { ok: true, shippingDetails: normalizedShippingDetails };
}

/**
 * Core Razorpay webhook processor aligned strictly with:
 * - public.sf_razorpay_webhook_events (event_key, event_type, status in received/processed/duplicate/ignored/failed, payload, error_message, processed_at)
 * - public.sf_payment_intents
 * - public.orders
 * - public.sf_record_paid_order_with_shipping (23-parameter atomic RPC)
 */
export async function processRazorpayWebhook(
  params: ProcessRazorpayWebhookParams
): Promise<ProcessRazorpayWebhookResult> {
  const {
    rawBody,
    signature,
    eventIdHeader,
    webhookSecret,
    isDbConfigured,
    db,
    createRazorpay = () => createRazorpayClient(),
    nowMs = Date.now(),
  } = params;

  const trimmedSecret = String(webhookSecret || "").trim();
  if (!trimmedSecret) {
    return {
      status: 503,
      body: {
        success: false,
        error: "Webhook verification is not configured on the server.",
      },
    };
  }

  if (!isDbConfigured) {
    return {
      status: 503,
      body: {
        success: false,
        error: "Database is not configured.",
      },
    };
  }

  if (
    !verifyRazorpayWebhookSignature({
      rawBody,
      signature: String(signature || ""),
      webhookSecret: trimmedSecret,
    })
  ) {
    return {
      status: 400,
      body: {
        success: false,
        error: "Invalid webhook signature.",
      },
    };
  }

  let payload: RazorpayWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as RazorpayWebhookPayload;
    if (!payload || typeof payload !== "object") {
      throw new Error("Empty payload");
    }
  } catch {
    return {
      status: 400,
      body: {
        success: false,
        error: "Malformed JSON webhook payload.",
      },
    };
  }

  const eventName = String(payload.event || "").trim();
  const paymentEntity = payload.payload?.payment?.entity;
  const orderEntity = payload.payload?.order?.entity;
  const refundEntity = payload.payload?.refund?.entity;
  let paymentId = String(
    paymentEntity?.id || refundEntity?.payment_id || ""
  ).trim();
  let orderId = String(
    paymentEntity?.order_id || orderEntity?.id || ""
  ).trim();
  const refundId = String(refundEntity?.id || "").trim();

  const eventKey = deriveWebhookEventKey({
    eventIdHeader,
    eventName,
    orderId: orderId || refundId,
    paymentId,
    createdAt: payload.created_at,
    rawBody,
  });

  // 1. Event deduplication & retry coordination via sf_razorpay_webhook_events
  let eventTableAvailable = true;
  const { error: insertEventError } = await db.insertWebhookEvent({
    event_key: eventKey,
    event_type: eventName || "unknown",
    razorpay_order_id: orderId || null,
    razorpay_payment_id: paymentId || null,
    status: "received",
    payload: buildSanitizedEventPayload(payload, orderId, paymentId),
  });

  if (insertEventError) {
    if (insertEventError.code === "23505") {
      // Event already recorded — inspect status so retries after transient failures proceed safely
      const { data: existingEvent, error: existingEventError } =
        await db.getWebhookEvent(eventKey);

      if (existingEventError) {
        console.error(
          "Webhook event deduplication lookup failed:",
          existingEventError.message
        );
        return {
          status: 503,
          body: {
            success: false,
            error: "Unable to verify webhook event state.",
          },
        };
      }

      const existingStatus = String(existingEvent?.status || "").toLowerCase();

      if (
        existingStatus === "processed" ||
        existingStatus === "duplicate" ||
        existingStatus === "ignored"
      ) {
        return {
          status: 200,
          body: {
            received: true,
            duplicate: true,
            eventId: eventKey,
          },
        };
      }

      if (existingStatus === "received") {
        const receivedAtMs = existingEvent?.received_at
          ? Date.parse(existingEvent.received_at)
          : Number.NaN;
        const isStillInFlight =
          Number.isFinite(receivedAtMs) &&
          nowMs - receivedAtMs < IN_FLIGHT_STALE_WINDOW_MS;

        if (isStillInFlight) {
          return {
            status: 503,
            body: {
              success: false,
              error: "Webhook event is currently being processed. Retry shortly.",
            },
          };
        }
      }

      // Previous delivery failed or went stale — reclaim the row and allow safe retry
      const { error: reclaimError } = await db.updateWebhookEvent(eventKey, {
        status: "received",
        error_message: null,
        processed_at: null,
        received_at: new Date(nowMs).toISOString(),
      });

      if (reclaimError) {
        console.error(
          "Webhook retry state reset failed:",
          reclaimError.message
        );
        return {
          status: 503,
          body: {
            success: false,
            error: "Unable to prepare webhook retry.",
          },
        };
      }
    } else if (isMissingTableError(insertEventError)) {
      eventTableAvailable = false;
      console.warn(
        "sf_razorpay_webhook_events table is not installed yet; falling back to order-level idempotency."
      );
    } else {
      console.error(
        "Webhook deduplication insert failed:",
        insertEventError.message
      );
      return {
        status: 503,
        body: {
          success: false,
          error: "Unable to record webhook delivery.",
        },
      };
    }
  }

  const markEvent = async (
    status: WebhookEventStatus,
    note?: string | null,
    ids?: { orderId?: string | null; paymentId?: string | null }
  ) => {
    if (!eventTableAvailable) return;
    const { error } = await db.updateWebhookEvent(eventKey, {
      status,
      error_message: note ? String(note).slice(0, 1000) : null,
      processed_at: new Date(nowMs).toISOString(),
      ...(ids?.orderId !== undefined ? { razorpay_order_id: ids.orderId } : {}),
      ...(ids?.paymentId !== undefined
        ? { razorpay_payment_id: ids.paymentId }
        : {}),
    });
    if (error) {
      console.error("Failed to update webhook event status:", error.message);
    }
  };

  try {
    // 2. Handle payment.failed — NEVER mark any order paid
    if (eventName === "payment.failed") {
      if (orderId) {
        const failureReason = String(
          paymentEntity?.error_description ||
            paymentEntity?.error_code ||
            "Payment failed"
        ).slice(0, 500);

        const { error: intentFailError } = await db.markPaymentIntentFailed(
          orderId,
          {
            razorpay_payment_id: paymentId || null,
            last_error: failureReason,
            updated_at: new Date(nowMs).toISOString(),
          }
        );

        if (intentFailError && !isMissingTableError(intentFailError)) {
          console.error(
            "Webhook failed to update payment intent on payment.failed:",
            intentFailError.message
          );
          await markEvent("failed", intentFailError.message);
          return {
            status: 503,
            body: {
              success: false,
              error: "Unable to record failed payment status.",
            },
          };
        }
      }

      await markEvent("processed", "Recorded payment.failed");
      return {
        status: 200,
        body: { received: true, event: eventName },
      };
    }

    // 3. Handle payment.captured / order.paid — verify server-side with Razorpay & reconcile atomically
    if (eventName === "payment.captured" || eventName === "order.paid") {
      let razorpayClient: RazorpayWebhookClient;
      let activeMode: RazorpayMode;

      try {
        const created = createRazorpay();
        razorpayClient = created.razorpay;
        activeMode = created.config.mode;
      } catch (configErr) {
        const msg =
          configErr instanceof Error
            ? configErr.message
            : "Payment gateway client unavailable.";
        console.error("Webhook Razorpay client initialization failed:", msg);
        await markEvent("failed", "Payment gateway client unavailable.");
        return {
          status: 503,
          body: {
            success: false,
            error: "Payment verification service is not configured.",
          },
        };
      }

      // If order.paid arrived without payment.entity, resolve the captured payment from Razorpay
      if (eventName === "order.paid" && orderId && !paymentId) {
        if (typeof razorpayClient.orders.fetchPayments === "function") {
          const orderPayments = await razorpayClient.orders.fetchPayments(orderId);
          const capturedPayment = (orderPayments?.items || []).find(
            (item) =>
              String(item.status || "").toLowerCase() === "captured" &&
              String(item.order_id || "") === orderId &&
              String(item.id || "").trim() !== ""
          );
          if (capturedPayment?.id) {
            paymentId = String(capturedPayment.id).trim();
          }
        }
      }

      // If payment.captured arrived with paymentId but missing orderId, fetch payment to inspect order_id
      let prefetchedPayment: RazorpayLikePayment | null = null;
      if (paymentId && !orderId) {
        prefetchedPayment = await razorpayClient.payments.fetch(paymentId);
        orderId = String(prefetchedPayment?.order_id || "").trim();
      }

      if (!orderId || !paymentId) {
        await markEvent("ignored", "Missing orderId or paymentId", {
          orderId: orderId || null,
          paymentId: paymentId || null,
        });
        return {
          status: 200,
          body: { received: true, ignored: true },
        };
      }

      // Primary order-level idempotency check in public.orders BEFORE calling RPC
      const { data: existingOrder, error: existingErr } =
        await db.findOrderByPaymentId(paymentId);

      if (existingErr) {
        console.error("Webhook order lookup error:", existingErr.message);
        await markEvent("failed", existingErr.message, { orderId, paymentId });
        return {
          status: 503,
          body: {
            success: false,
            error: "Unable to verify existing order.",
          },
        };
      }

      if (existingOrder) {
        const { error: syncIntentErr } = await db.markPaymentIntentCompleted(
          orderId,
          {
            razorpay_payment_id: paymentId,
            order_id: String(existingOrder.id),
            updated_at: new Date(nowMs).toISOString(),
          }
        );

        if (syncIntentErr && !isMissingTableError(syncIntentErr)) {
          console.error(
            "Webhook intent sync error for existing order:",
            syncIntentErr.message
          );
        }

        await markEvent(
          "duplicate",
          `Order ${existingOrder.id} already recorded`,
          { orderId, paymentId }
        );
        return {
          status: 200,
          body: {
            received: true,
            duplicate: true,
            order_id: existingOrder.id,
          },
        };
      }

      // Fetch authoritative payment + order state directly from Razorpay
      const [livePayment, liveOrder] = await Promise.all([
        prefetchedPayment
          ? Promise.resolve(prefetchedPayment)
          : razorpayClient.payments.fetch(paymentId),
        razorpayClient.orders.fetch(orderId),
      ]);

      const integrity = validateRazorpayPaymentIntegrity({
        orderId,
        paymentId,
        payment: livePayment,
        razorpayOrder: liveOrder,
      });

      if (!integrity.ok) {
        await markEvent("failed", integrity.error, { orderId, paymentId });
        // If capture is still settling, return 503 so Razorpay retries shortly
        if (integrity.pending) {
          return {
            status: 503,
            body: {
              success: false,
              reconciled: false,
              pending: true,
              error: integrity.error,
            },
          };
        }
        return {
          status: 200,
          body: {
            received: true,
            reconciled: false,
            reason: integrity.error,
          },
        };
      }

      // Load server-authored payment intent created during POST /api/razorpay/order
      const { data: intent, error: intentError } =
        await db.getPaymentIntent(orderId);

      if (intentError) {
        console.error("Webhook payment intent fetch error:", intentError.message);
        await markEvent("failed", intentError.message, { orderId, paymentId });
        return {
          status: 503,
          body: {
            success: false,
            error: "Unable to load payment intent.",
          },
        };
      }

      if (!intent) {
        await markEvent(
          "ignored",
          "Captured payment verified with Razorpay; no stored payment intent found.",
          { orderId, paymentId }
        );
        return {
          status: 200,
          body: {
            received: true,
            reconciled: false,
            reason: "No stored payment intent for this order.",
          },
        };
      }

      // Verify amount, financial breakdown, mode, user ownership, and destination PIN against intent & Razorpay order
      const intentValidation = validatePaymentIntentAgainstOrder({
        intent,
        paidAmountPaise: integrity.paidAmountPaise,
        razorpayOrder: liveOrder,
        activeMode,
      });

      if (!intentValidation.ok) {
        await markEvent("failed", intentValidation.reason, {
          orderId,
          paymentId,
        });
        return {
          status: 200,
          body: {
            received: true,
            reconciled: false,
            reason: intentValidation.reason,
          },
        };
      }

      // Atomically record order & decrement stock ONCE via the existing 23-parameter RPC
      const { data: rpcResult, error: rpcError } =
        await db.recordPaidOrderWithShipping({
          p_customer_name: intent.customer_name,
          p_customer_mobile: intent.customer_mobile,
          p_address: intent.address,
          p_city: intent.city,
          p_state: intent.state,
          p_pincode: intent.pincode,
          p_items: intent.items,
          p_total_amount: Number(intent.total_amount),
          p_razorpay_order_id: orderId,
          p_razorpay_payment_id: paymentId,
          p_razorpay_signature: `webhook:${eventKey}`,
          p_user_id: intent.user_id,
          p_subtotal_amount: Number(intent.subtotal_amount),
          p_discount_amount: Number(intent.discount_amount || 0),
          p_coupon_code: intent.coupon_code || null,
          p_shipping_amount: Number(intent.shipping_amount || 0),
          p_product_weight_grams: Number(intent.product_weight_grams || 0),
          p_packaging_weight_grams: Number(intent.packaging_weight_grams || 0),
          p_total_weight_grams: Number(intent.total_weight_grams || 0),
          p_pickup_pincode: intent.pickup_pincode || null,
          p_destination_pincode: intent.destination_pincode || intent.pincode,
          p_shipping_zone: intent.shipping_zone || null,
          p_shipping_details: intentValidation.shippingDetails,
        });

      if (rpcError || !rpcResult?.success) {
        const errMsg =
          rpcError?.message ||
          String(rpcResult?.error || "RPC reconciliation failed");
        console.error("Webhook order reconciliation failed:", errMsg);
        await markEvent("failed", errMsg, { orderId, paymentId });
        return {
          status: 500,
          body: {
            success: false,
            error: "Order reconciliation failed.",
          },
        };
      }

      const reconciledOrderId = rpcResult.order?.id ?? null;

      const { error: completeIntentErr } = await db.markPaymentIntentCompleted(
        orderId,
        {
          razorpay_payment_id: paymentId,
          order_id: reconciledOrderId !== null ? String(reconciledOrderId) : null,
          updated_at: new Date(nowMs).toISOString(),
        }
      );

      if (completeIntentErr && !isMissingTableError(completeIntentErr)) {
        console.error(
          "Webhook intent completion update failed after order commit:",
          completeIntentErr.message
        );
      }

      await markEvent(
        rpcResult.duplicate ? "duplicate" : "processed",
        reconciledOrderId !== null
          ? `Order ${reconciledOrderId}`
          : "Reconciled",
        { orderId, paymentId }
      );

      return {
        status: 200,
        body: {
          received: true,
          reconciled: true,
          duplicate: Boolean(rpcResult.duplicate),
          order_id: reconciledOrderId,
        },
      };
    }

    // 4. Handle Razorpay refund lifecycle webhooks (refund.created, refund.processed, refund.failed)
    if (
      eventName === "refund.created" ||
      eventName === "refund.processed" ||
      eventName === "refund.failed"
    ) {
      const mappedStatus: "initiated" | "processed" | "failed" =
        eventName === "refund.processed"
          ? "processed"
          : eventName === "refund.failed"
            ? "failed"
            : "initiated";

      if (!refundId || !paymentId) {
        await markEvent("ignored", "Refund webhook missing refund.id or payment_id");
        return {
          status: 200,
          body: { received: true, ignored: true, event: eventName },
        };
      }

      if (typeof db.syncRefundWebhook === "function") {
        const syncRes = await db.syncRefundWebhook({
          eventName,
          refundId,
          paymentId,
          amountPaise: Math.max(0, Math.round(Number(refundEntity?.amount || 0))),
          status: mappedStatus,
          speedProcessed: refundEntity?.speed_processed || null,
          receipt: refundEntity?.receipt || null,
          nowIso: new Date(nowMs).toISOString(),
        });

        if (syncRes.error && !isMissingTableError(syncRes.error)) {
          await markEvent("failed", syncRes.error.message || "Refund webhook sync failed", {
            paymentId,
          });
          return {
            status: 503,
            body: {
              success: false,
              error: "Unable to synchronize refund webhook status.",
            },
          };
        }

        await markEvent("processed", `Refund ${refundId} -> ${mappedStatus}`, {
          paymentId,
        });
        return {
          status: 200,
          body: {
            received: true,
            event: eventName,
            refund_id: refundId,
            refund_status: mappedStatus,
            order_id: syncRes.orderId ?? null,
          },
        };
      }

      await markEvent("processed", `Recorded ${eventName} (${refundId})`, {
        paymentId,
      });
      return {
        status: 200,
        body: {
          received: true,
          event: eventName,
          refund_id: refundId,
          refund_status: mappedStatus,
        },
      };
    }

    await markEvent("ignored", `Unhandled event type: ${eventName}`);
    return {
      status: 200,
      body: { received: true, ignored: true, event: eventName },
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown webhook error";
    console.error("RAZORPAY WEBHOOK ERROR:", message);
    await markEvent("failed", message, {
      orderId: orderId || null,
      paymentId: paymentId || null,
    });
    return {
      status: 500,
      body: {
        success: false,
        error: "Webhook processing failed.",
      },
    };
  }
}
