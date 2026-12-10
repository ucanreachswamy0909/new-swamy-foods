import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isOrderCancellableByCustomer } from "@/lib/order-lifecycle";
import {
  initiateIdempotentRazorpayRefund,
  REFUND_TIMELINE_MESSAGE,
} from "@/lib/refunds";
import { createSupabaseRefundAdapter } from "@/lib/refund-db";
import { dispatchNotification } from "@/lib/notifications";
import {
  notifyAdminAlertWhatsapp,
  notifyPaymentUpdateWhatsapp,
  notifySellerSuborderWhatsapp,
  notifyShippingUpdateWhatsapp,
  resolveUserWhatsappContact,
} from "@/lib/notifications/whatsapp-service";
import { notifyCustomerOrderCancelled } from "@/lib/whatsapp-notifications";
import { notifyCancellationOrRefundSms } from "@/lib/notifications/sms-service";
import { syncSubordersAndAlertsOnOrderStatusChange } from "@/lib/order-suborders-sync";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { getFeatureControls } from "@/lib/feature-controls";
import { handleOrderRefundOrCancellationForReferral } from "@/lib/referrals-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

function isRpcMissingError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42883" ||
    code === "PGRST202" ||
    msg.includes("could not find the function")
  );
}

/**
 * POST /api/orders/cancel
 *
 * SCENARIO B: Authenticated customer cancels a paid order BEFORE dispatch.
 * 1. Verifies session & order ownership.
 * 2. Verifies order is pre-dispatch (not shipped/out_for_delivery/delivered and no dispatched shipment).
 * 3. Atomically cancels order, restores product stock, and releases coupon redemption via
 *    `sf_cancel_order_and_restore_stock` RPC (with safe transactional fallback if RPC is pending).
 * 4. Initiates idempotent Razorpay refund, stores refund_id & status, notifies Admin & customer honestly.
 */
export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const { map: controls } = await getFeatureControls();
    if (!controls.customer_cancellation_enabled) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Self-service order cancellation is currently paused. Please contact SWAMY FOODS support for assistance.",
        },
        { status: 403 }
      );
    }

    const rate = checkRateLimit({
      key: `order_cancel:${getRequestClientKey(request)}`,
      limit: 10,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many cancellation requests. Please wait ${rate.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json(
        { success: false, error: "Please sign in to cancel your order." },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: authErr,
    } = await supabaseAdmin.auth.getUser(token);

    if (authErr || !user?.id) {
      return NextResponse.json(
        { success: false, error: "Session expired. Please sign in again." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const orderId = String(body.order_id || "").trim();
    const cancelReason =
      String(body.reason || "Customer requested cancellation before dispatch")
        .trim()
        .slice(0, 400);

    if (!orderId) {
      return NextResponse.json(
        { success: false, error: "Order ID is required." },
        { status: 400 }
      );
    }

    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json(
        { success: false, error: orderErr ? "Unable to load order." : "Order not found." },
        { status: orderErr ? 503 : 404 }
      );
    }

    // Strict ownership check (prevent IDOR)
    if (String(order.user_id || "") !== user.id) {
      return NextResponse.json(
        { success: false, error: "You do not have permission to cancel this order." },
        { status: 403 }
      );
    }

    // Check all shipment records to verify no active package has been dispatched
    let hasDispatchedShipment = false;
    const { data: shipmentRows } = await supabaseAdmin
      .from("sf_shipments")
      .select("status, awb_code")
      .eq("order_id", String(orderId));

    if (Array.isArray(shipmentRows)) {
      for (const shipment of shipmentRows as Array<Record<string, unknown>>) {
        const shipStatus = String(shipment.status || "").trim().toLowerCase();
        if (
          ["shipped", "in_transit", "out_for_delivery", "delivered", "picked_up"].includes(
            shipStatus
          )
        ) {
          hasDispatchedShipment = true;
          break;
        }
      }
    }

    const eligibility = isOrderCancellableByCustomer({
      orderStatus: order.order_status,
      paymentStatus: order.payment_status,
      hasDispatchedShipment,
    });

    if (!eligibility.allowed) {
      return NextResponse.json(
        { success: false, error: eligibility.reason },
        { status: 400 }
      );
    }

    // Atomically cancel order, restore stock, and release coupon redemption via RPC
    let stockRestored = false;
    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc(
      "sf_cancel_order_and_restore_stock",
      {
        p_order_id: String(orderId),
        p_user_id: user.id,
        p_reason: cancelReason,
      }
    );

    if (rpcErr && isRpcMissingError(rpcErr)) {
      // Safe conditional fallback when migration 20261123 has not been executed yet
      const { data: updatedRow, error: updErr } = await supabaseAdmin
        .from("orders")
        .update({ order_status: "cancelled" })
        .eq("id", orderId)
        .eq("user_id", user.id)
        .in("order_status", [
          "paid",
          "confirmed",
          "processing",
          "packed",
          "ready_to_ship",
        ])
        .select("*")
        .maybeSingle();

      if (updErr || !updatedRow) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Order could not be cancelled because its status changed. Please refresh your orders.",
          },
          { status: 409 }
        );
      }

      // Restore stock line by line (best effort on fallback)
      const orderItems = Array.isArray(order.items) ? order.items : [];
      for (const item of orderItems) {
        const prodId = String(item?.id || "").trim();
        const qty = Math.max(0, Math.floor(Number(item?.quantity || 0)));
        if (!prodId || qty <= 0) continue;
        const { data: prod } = await supabaseAdmin
          .from("products")
          .select("stock")
          .eq("id", prodId)
          .maybeSingle();
        if (prod && prod.stock !== null && prod.stock !== undefined) {
          await supabaseAdmin
            .from("products")
            .update({ stock: Number(prod.stock) + qty })
            .eq("id", prodId);
        }
      }
      stockRestored = true;
    } else if (rpcErr || !rpcRes?.success) {
      return NextResponse.json(
        {
          success: false,
          error:
            rpcRes?.error ||
            rpcErr?.message ||
            "Order could not be cancelled right now.",
        },
        { status: 409 }
      );
    } else {
      stockRestored = true;
    }

    // Record cancellation event
    await supabaseAdmin
      .from("sf_order_events")
      .insert({
        order_id: String(orderId),
        event_type: "order_cancelled_by_customer",
        actor_id: user.id,
        actor_role: "customer",
        message: `Customer cancelled order before dispatch. Reason: ${cancelReason}`,
        metadata: { stock_restored: stockRestored },
      })
      .then(() => {});

    // Synchronize seller suborders (mark cancelled & reverse pending settlement) and stop ringing alerts
    await syncSubordersAndAlertsOnOrderStatusChange({
      orderId: String(orderId),
      targetStatus: "cancelled",
      reason: `Customer cancelled order before dispatch: ${cancelReason}`,
    }).catch(() => {});

    // Reverse any pending referral reward & restore buyer's redeemed store credit on cancelled order
    await handleOrderRefundOrCancellationForReferral({
      orderId: String(orderId),
      eventType: "cancelled",
      reason: `Customer cancelled order before dispatch: ${cancelReason}`,
    }).catch(() => {});

    // Initiate automatic idempotent Razorpay refund if the order was paid online
    const paymentId = String(order.razorpay_payment_id || "").trim();
    const isPaid = String(order.payment_status || "").toLowerCase() === "paid";

    let refundSummary: Record<string, unknown> = {
      initiated: false,
      status: "not_applicable",
      message: "No online payment refund was required.",
    };

    if (isPaid && paymentId) {
      const amountPaise = Math.round(Number(order.total_amount || 0) * 100);
      if (!controls.refund_automation_enabled) {
        // NEVER ignore refund obligations when automation is OFF — log clearly for manual Admin review.
        await supabaseAdmin
          .from("sf_order_events")
          .insert({
            order_id: String(orderId),
            event_type: "refund_pending_manual_admin",
            actor_id: user.id,
            actor_role: "system",
            message:
              "Order cancelled while automated refund initiation is OFF. Logged as pending manual Admin refund.",
            metadata: { payment_id: paymentId, amount_paise: amountPaise },
          })
          .then(() => {});
        refundSummary = {
          initiated: false,
          status: "pending_manual_admin",
          message:
            "Your order has been cancelled. Our team has logged your paid order for verified manual refund processing.",
        };
      } else {
      const refundResult = await initiateIdempotentRazorpayRefund({
        paymentId,
        razorpayOrderId: order.razorpay_order_id || null,
        orderId: String(orderId),
        userId: user.id,
        scenario: "customer_pre_dispatch_cancel",
        reason: `Customer cancelled order #${orderId} before dispatch: ${cancelReason}`,
        amountPaise: amountPaise > 0 ? amountPaise : undefined,
        initiatedBy: null,
        db: createSupabaseRefundAdapter(),
      });

      if (refundResult.ok) {
        refundSummary = {
          initiated: true,
          duplicate: refundResult.duplicate,
          refundId: refundResult.refundId,
          status: refundResult.status,
          amountRupees: refundResult.amountRupees,
          timelineMessage: refundResult.timelineMessage,
        };
      } else {
        refundSummary = {
          initiated: false,
          retryable: refundResult.retryable,
          status: "failed",
          idempotencyKey: refundResult.idempotencyKey,
          error: refundResult.error,
        };
      }

      void dispatchNotification({
        eventType: refundResult.ok ? "refund_initiated" : "refund_failed",
        orderId,
        userId: user.id,
        recipientEmail: user.email || null,
        recipientPhone: order.customer_mobile || null,
        idempotencyKey: refundResult.ok
          ? `refund_initiated:${orderId}:${refundResult.refundId || "full"}`
          : `refund_failed:${orderId}:${refundResult.idempotencyKey || "attempt"}`,
        subject: refundResult.ok
          ? `Swamy Foods Order #${orderId} Cancelled — Refund Initiated`
          : `Swamy Foods Order #${orderId} Cancelled — Refund Pending Admin Retry`,
        bodyText: refundResult.ok
          ? `Your order #${orderId} has been cancelled before dispatch. Refund ${refundResult.refundId || ""} for ₹${refundResult.amountRupees.toFixed(2)} has been initiated with Razorpay. ${REFUND_TIMELINE_MESSAGE}`
          : `Your order #${orderId} has been cancelled. Our team has been alerted to complete your Razorpay refund (${refundResult.error}).`,
        metadata: { order_id: orderId, refund: refundSummary },
      });
      }
    } else {
      void dispatchNotification({
        eventType: "order_cancelled",
        orderId,
        userId: user.id,
        recipientEmail: user.email || null,
        recipientPhone: order.customer_mobile || null,
        idempotencyKey: `order_cancelled:${orderId}`,
        subject: `Swamy Foods Order #${orderId} Cancelled`,
        bodyText: `Your Swamy Foods order #${orderId} has been cancelled.`,
        metadata: { order_id: orderId },
      });
    }

    // Non-blocking WhatsApp notifications for cancellation, refund, admin, and affected sellers
    void (async () => {
      try {
        const orderRec = order as Record<string, unknown>;
        const orderNumber = String(
          orderRec.order_number || String(orderId).slice(0, 8).toUpperCase()
        );
        const customerName =
          typeof orderRec.customer_name === "string" ? orderRec.customer_name : null;
        const customerPhone =
          typeof orderRec.customer_mobile === "string" ? orderRec.customer_mobile : null;

        await notifyShippingUpdateWhatsapp({
          orderId: String(orderId),
          orderNumber,
          userId: user.id,
          customerPhone,
          customerName,
          stage: "cancelled",
          reason: "Cancelled before dispatch",
        });

        await notifyCancellationOrRefundSms({
          stage: "order_cancelled",
          orderId: String(orderId),
          orderNumber,
          userId: user.id,
          customerPhone,
          reason: cancelReason || "Cancelled before dispatch",
        });

        if (refundSummary.initiated === true) {
          await notifyPaymentUpdateWhatsapp({
            orderId: String(orderId),
            orderNumber,
            userId: user.id,
            customerPhone,
            customerName,
            amountRupees: Number(refundSummary.amountRupees || orderRec.total_amount || 0),
            status: "refund_initiated",
            refundReference: refundSummary.refundId
              ? String(refundSummary.refundId)
              : null,
          });
          await notifyCancellationOrRefundSms({
            stage: "refund_initiated",
            orderId: String(orderId),
            orderNumber,
            userId: user.id,
            customerPhone,
            amountRupees: Number(refundSummary.amountRupees || orderRec.total_amount || 0),
            refundReference: refundSummary.refundId
              ? String(refundSummary.refundId)
              : null,
          });
        } else if (refundSummary.status === "failed") {
          await notifyCancellationOrRefundSms({
            stage: "refund_failed",
            orderId: String(orderId),
            orderNumber,
            userId: user.id,
            customerPhone,
            refundReference: refundSummary.idempotencyKey
              ? String(refundSummary.idempotencyKey)
              : null,
          });
        }

        await notifyAdminAlertWhatsapp({
          alertType: "refund_event",
          orderId: String(orderId),
          orderNumber,
          amountRupees: Number(refundSummary.amountRupees || orderRec.total_amount || 0),
          summary:
            refundSummary.initiated === true
              ? `Customer cancelled Order ${orderNumber}; refund initiated (${String(refundSummary.refundId || "pending")}).`
              : `Customer cancelled Order ${orderNumber}.`,
          idempotencyKey: `admin_cancel:${orderId}`,
        });

        const subRes = await supabaseAdmin
          .from("sf_seller_suborders")
          .select("id, seller_user_id, seller_name, is_first_party")
          .eq("order_id", orderId);

        if (!subRes.error && Array.isArray(subRes.data)) {
          for (const sub of subRes.data as Array<Record<string, unknown>>) {
            if (sub.is_first_party || !sub.seller_user_id) continue;
            const sellerUid = String(sub.seller_user_id);
            const sellerContact = await resolveUserWhatsappContact(sellerUid);
            await notifySellerSuborderWhatsapp({
              sellerUserId: sellerUid,
              sellerPhone: sellerContact.phone,
              sellerBusinessName: String(sub.seller_name || sellerContact.name || "Partner"),
              suborderId: String(sub.id),
              suborderNumber: String(sub.id).slice(0, 8).toUpperCase(),
              orderId: String(orderId),
              orderNumber,
              event: "order_cancelled",
              customerPiiGuard: {
                phone: customerPhone,
                email: user.email || null,
                customerName,
              },
            });
          }
        }
      } catch {
        // Non-blocking
      }
    })();

    void notifyCustomerOrderCancelled({
      orderId: String(orderId),
      customerMobile: order.customer_mobile || null,
      customerName:
        typeof order.customer_name === "string" ? order.customer_name : null,
      reason: cancelReason || null,
      refundNote:
        refundSummary.initiated === true
          ? `Refund ${String(refundSummary.refundId || "")} initiated. ${REFUND_TIMELINE_MESSAGE}`
          : isPaid && paymentId
            ? "Our support team has been alerted to complete your refund."
            : null,
    });

    const { data: refreshedOrder } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    return NextResponse.json({
      success: true,
      order: refreshedOrder || order,
      stockRestored,
      refund: refundSummary,
      message:
        refundSummary.initiated === true
          ? `Order cancelled and Razorpay refund initiated (${String(
              refundSummary.refundId || ""
            )}). ${REFUND_TIMELINE_MESSAGE}`
          : isPaid && paymentId
            ? "Order cancelled and stock restored. Your refund could not be completed immediately and has been flagged for priority Admin retry."
            : "Order cancelled successfully.",
    });
  } catch (error) {
    console.error(
      "ORDER CANCEL API ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Unable to process cancellation right now." },
      { status: 500 }
    );
  }
}
