import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  createRazorpayClient,
  verifyRazorpayWebhookSignature,
} from "@/lib/razorpay";
import {
  processRazorpayWebhook,
  type WebhookDbAdapter,
  type WebhookIntentRecord,
} from "@/lib/razorpay-webhook";
import { applyIdempotentSuborderRefundAccounting } from "@/lib/refund-accounting";
import {
  confirmWalletReservation,
  handleOrderRefundOrCancellationForReferral,
  recordPendingFirstOrderReward,
  releaseWalletReservation,
} from "@/lib/referrals-store";
import { dispatchNotification } from "@/lib/notifications";
import {
  notifyAdminAlertWhatsapp,
  notifyOrderConfirmedWhatsapp,
  notifyPaymentUpdateWhatsapp,
  resolveUserWhatsappContact,
  sendOrderInvoicePdfWhatsapp,
} from "@/lib/notifications/whatsapp-service";
import {
  notifyAdminNewPaidOrder,
  notifyAdminPaymentFailed,
  notifyCustomerOrderConfirmed,
  notifyCustomerPaymentSuccessful,
} from "@/lib/whatsapp-notifications";
import {
  notifyCancellationOrRefundSms,
  notifyOrderPlacedSms,
  notifyPaymentStatusSms,
} from "@/lib/notifications/sms-service";
import {
  ensureSellerSubordersAndAlertsForPaidOrder,
  type PaidOrderItemLike,
} from "@/lib/order-suborders-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function createSupabaseWebhookAdapter(): WebhookDbAdapter {
  return {
    insertWebhookEvent: async (row) => {
      const { error } = await supabaseAdmin
        .from("sf_razorpay_webhook_events")
        .insert(row);
      return { error };
    },
    getWebhookEvent: async (eventKey) => {
      const { data, error } = await supabaseAdmin
        .from("sf_razorpay_webhook_events")
        .select("status, received_at, processed_at, error_message")
        .eq("event_key", eventKey)
        .maybeSingle();
      return { data, error };
    },
    updateWebhookEvent: async (eventKey, patch) => {
      const { error } = await supabaseAdmin
        .from("sf_razorpay_webhook_events")
        .update(patch)
        .eq("event_key", eventKey);
      return { error };
    },
    findOrderByPaymentId: async (paymentId) => {
      const { data, error } = await supabaseAdmin
        .from("orders")
        .select("id, payment_status")
        .eq("razorpay_payment_id", paymentId)
        .maybeSingle();
      return { data, error };
    },
    getPaymentIntent: async (orderId) => {
      const { data, error } = await supabaseAdmin
        .from("sf_payment_intents")
        .select("*")
        .eq("razorpay_order_id", orderId)
        .maybeSingle();
      return {
        data: (data as WebhookIntentRecord | null) ?? null,
        error,
      };
    },
    markPaymentIntentFailed: async (orderId, patch) => {
      const { error } = await supabaseAdmin
        .from("sf_payment_intents")
        .update({
          status: "failed",
          razorpay_payment_id: patch.razorpay_payment_id,
          last_error: patch.last_error,
          updated_at: patch.updated_at,
        })
        .eq("razorpay_order_id", orderId)
        .neq("status", "completed");

      await releaseWalletReservation({
        razorpayOrderId: orderId,
        reason: patch.last_error || "Razorpay payment failed webhook",
      }).catch(() => {});

      const { data: failedIntent } = await supabaseAdmin
        .from("sf_payment_intents")
        .select("order_id, user_id, customer_mobile, total_amount, subtotal_amount")
        .eq("razorpay_order_id", orderId)
        .maybeSingle();

      const failedAmount = Number(
        failedIntent?.total_amount ?? failedIntent?.subtotal_amount ?? 0
      );

      void notifyAdminPaymentFailed({
        orderId: failedIntent?.order_id ? String(failedIntent.order_id) : null,
        razorpayOrderId: orderId,
        razorpayPaymentId: patch.razorpay_payment_id || null,
        amount: failedAmount > 0 ? failedAmount : null,
        reason: patch.last_error || "Razorpay payment failed",
      });

      if (typeof failedIntent?.customer_mobile === "string" && failedIntent.customer_mobile.trim()) {
        void notifyPaymentStatusSms({
          status: "failed",
          orderId: failedIntent?.order_id ? String(failedIntent.order_id) : orderId,
          userId: typeof failedIntent?.user_id === "string" ? failedIntent.user_id : null,
          customerPhone: failedIntent.customer_mobile,
          amountRupees: failedAmount,
          paymentId: patch.razorpay_payment_id || orderId,
        });
      }

      return { error };
    },
    markPaymentIntentCompleted: async (orderId, patch) => {
      const { error } = await supabaseAdmin
        .from("sf_payment_intents")
        .update({
          status: "completed",
          razorpay_payment_id: patch.razorpay_payment_id,
          order_id: patch.order_id,
          last_error: null,
          updated_at: patch.updated_at,
        })
        .eq("razorpay_order_id", orderId);

      if (patch.order_id) {
        await confirmWalletReservation({
          razorpayOrderId: orderId,
          orderId: String(patch.order_id),
        }).catch(() => {});

        const { data: intent } = await supabaseAdmin
          .from("sf_payment_intents")
          .select(
            "user_id, items, subtotal_amount, total_amount, shipping_amount, discount_amount, coupon_code, customer_name, customer_mobile, city, state"
          )
          .eq("razorpay_order_id", orderId)
          .maybeSingle();

        if (intent) {
          const rawItems = Array.isArray(intent.items) ? intent.items : [];
          // Idempotently ensure multi-seller suborders and seller order alerts exist
          // for webhook-recovered orders (ignoreDuplicates guarantees existing suborders are untouched)
          await ensureSellerSubordersAndAlertsForPaidOrder({
            orderId: String(patch.order_id),
            items: rawItems as PaidOrderItemLike[],
            shippingAmount: Number(intent.shipping_amount || 0),
            couponCode:
              typeof intent.coupon_code === "string" ? intent.coupon_code : null,
            discountAmount: Number(intent.discount_amount || 0),
          }).catch(() => {});
        }

        if (intent?.user_id) {
          const rawItems = Array.isArray(intent.items) ? intent.items : [];
          await recordPendingFirstOrderReward({
            orderId: String(patch.order_id),
            buyerUserId: String(intent.user_id),
            items: rawItems.map((i: Record<string, unknown>) => ({
              id: String(i.id || ""),
              name: String(i.name || ""),
              category: typeof i.category === "string" ? i.category : null,
              price: Number(i.price || 0),
              quantity: Number(i.quantity || 1),
            })),
            orderSubtotalRupees: Number(intent.subtotal_amount || 0),
            paymentStatus: "paid",
          }).catch(() => {});

          const paidAmount = Number(
            intent.total_amount ?? intent.subtotal_amount ?? 0
          );
          void dispatchNotification({
            eventType: "order_confirmed",
            orderId: String(patch.order_id),
            userId: String(intent.user_id),
            idempotencyKey: `order_confirmed:${String(patch.order_id)}`,
            subject: `Swamy Foods Order #${String(patch.order_id)} Payment Confirmed`,
            bodyText: `Thank you for ordering from SWAMY FOODS — Madugula Halwa. Your payment has been received and Order #${String(patch.order_id)}${paidAmount > 0 ? ` (₹${paidAmount.toFixed(2)})` : ""} is confirmed.`,
            metadata: {
              order_id: String(patch.order_id),
              razorpay_payment_id: patch.razorpay_payment_id,
              source: "razorpay_webhook",
            },
          });

          const waItems = rawItems.map((i: Record<string, unknown>) => ({
            name: String(i.name || "Product"),
            quantity: Number(i.quantity || 1),
          }));
          const totalUnits = waItems.reduce(
            (sum, i) => sum + Math.max(1, Number(i.quantity || 1)),
            0
          );

          // Uses identical idempotency keys as POST /api/orders so checkout + webhook NEVER duplicate
          void notifyCustomerOrderConfirmed({
            orderId: String(patch.order_id),
            customerMobile:
              typeof intent.customer_mobile === "string"
                ? intent.customer_mobile
                : null,
            customerName:
              typeof intent.customer_name === "string"
                ? intent.customer_name
                : null,
            items: waItems,
            totalAmount: paidAmount,
            paymentStatus: "paid",
          });

          void notifyCustomerPaymentSuccessful({
            orderId: String(patch.order_id),
            razorpayPaymentId: patch.razorpay_payment_id || null,
            customerMobile:
              typeof intent.customer_mobile === "string"
                ? intent.customer_mobile
                : null,
            customerName:
              typeof intent.customer_name === "string"
                ? intent.customer_name
                : null,
            paidAmount,
            paymentMethod: "Razorpay",
          });

          void notifyAdminNewPaidOrder({
            orderId: String(patch.order_id),
            customerName:
              typeof intent.customer_name === "string"
                ? intent.customer_name
                : null,
            totalAmount: paidAmount,
            itemCount: totalUnits,
            paymentMethod: "Razorpay",
            city: typeof intent.city === "string" ? intent.city : null,
            state: typeof intent.state === "string" ? intent.state : null,
          });

          // Uses identical idempotency keys as POST /api/orders so webhook retries NEVER duplicate SMS
          void notifyOrderPlacedSms({
            orderId: String(patch.order_id),
            userId: String(intent.user_id),
            customerPhone:
              typeof intent.customer_mobile === "string"
                ? intent.customer_mobile
                : null,
            totalAmountRupees: paidAmount,
          });

          void notifyPaymentStatusSms({
            status: "success",
            orderId: String(patch.order_id),
            userId: String(intent.user_id),
            customerPhone:
              typeof intent.customer_mobile === "string"
                ? intent.customer_mobile
                : null,
            amountRupees: paidAmount,
            paymentId: patch.razorpay_payment_id || null,
          });
        }
      }

      return { error };
    },
    recordPaidOrderWithShipping: async (params) => {
      const { data, error } = await supabaseAdmin.rpc(
        "sf_record_paid_order_with_shipping",
        params
      );
      return { data, error };
    },
    syncRefundWebhook: async ({
      eventName,
      refundId,
      paymentId,
      amountPaise,
      status,
      speedProcessed,
      receipt,
      nowIso,
    }) => {
      // Find matching refund record by razorpay_refund_id or receipt/idempotency_key
      let existingRefund: {
        id: string;
        order_id: string | null;
        is_partial: boolean;
        captured_amount_paise: number;
      } | null = null;

      const byRzpId = await supabaseAdmin
        .from("sf_refunds")
        .select("id, order_id, is_partial, captured_amount_paise")
        .eq("razorpay_refund_id", refundId)
        .maybeSingle();

      if (byRzpId.error && (byRzpId.error.code === "42P01" || byRzpId.error.code === "PGRST205")) {
        return { orderId: null, error: byRzpId.error };
      }

      if (byRzpId.data) {
        existingRefund = byRzpId.data;
      } else if (receipt) {
        const byKey = await supabaseAdmin
          .from("sf_refunds")
          .select("id, order_id, is_partial, captured_amount_paise")
          .eq("idempotency_key", receipt)
          .maybeSingle();
        if (byKey.data) existingRefund = byKey.data;
      }

      // Resolve order by payment_id if needed
      let orderId = existingRefund?.order_id || null;
      if (!orderId) {
        const { data: ord } = await supabaseAdmin
          .from("orders")
          .select("id, total_amount")
          .eq("razorpay_payment_id", paymentId)
          .maybeSingle();
        if (ord?.id) orderId = String(ord.id);
      }

      if (existingRefund) {
        const { error: updErr } = await supabaseAdmin
          .from("sf_refunds")
          .update({
            razorpay_refund_id: refundId,
            status,
            speed_processed: speedProcessed || null,
            processed_at: status === "processed" ? nowIso : null,
            updated_at: nowIso,
          })
          .eq("id", existingRefund.id);

        if (updErr) return { orderId, error: updErr };
      } else {
        const { error: insErr } = await supabaseAdmin
          .from("sf_refunds")
          .insert({
            idempotency_key: receipt || `wh_${refundId}`,
            order_id: orderId,
            razorpay_payment_id: paymentId,
            razorpay_refund_id: refundId,
            scenario: "admin_manual_full",
            reason: `Synced from Razorpay webhook (${eventName})`,
            amount_rupees: Math.round(amountPaise) / 100,
            amount_paise: amountPaise,
            captured_amount_paise: amountPaise,
            is_partial: false,
            status,
            speed_processed: speedProcessed || null,
            processed_at: status === "processed" ? nowIso : null,
            updated_at: nowIso,
          });
        if (insErr && insErr.code !== "23505") {
          return { orderId, error: insErr };
        }
      }

      if (orderId) {
        const isPartial = Boolean(existingRefund?.is_partial);
        if (status === "processed") {
          await supabaseAdmin
            .from("orders")
            .update({
              order_status: isPartial ? "partially_refunded" : "refunded",
              payment_status: isPartial ? "partially_refunded" : "refunded",
            })
            .eq("id", orderId);

          await applyIdempotentSuborderRefundAccounting({
            orderId,
            refundReferenceKey: String(refundId || receipt || `wh_refund_${orderId}`),
            refundAmountRupees: Math.round(amountPaise) / 100,
            isFullRefund: !isPartial,
          });

          await handleOrderRefundOrCancellationForReferral({
            orderId,
            eventType: isPartial ? "partial_refund" : "full_refund",
            refundedRupees: Math.round(amountPaise) / 100,
            reason: `Razorpay refund ${refundId} processed via webhook`,
          }).catch(() => {});

          const { data: orderOwner } = await supabaseAdmin
            .from("orders")
            .select("user_id, customer_mobile, customer_name, order_number")
            .eq("id", orderId)
            .maybeSingle();

          if (orderOwner?.user_id) {
            void dispatchNotification({
              eventType: "refund_processed",
              orderId,
              userId: String(orderOwner.user_id),
              idempotencyKey: `refund_processed:${refundId}`,
              subject: `Swamy Foods Refund Processed for Order #${orderId}`,
              bodyText: `Your Razorpay refund (${refundId}) of ₹${(
                amountPaise / 100
              ).toFixed(2)} for Swamy Foods order #${orderId} has been processed.`,
              metadata: {
                order_id: orderId,
                razorpay_refund_id: refundId,
                amount_paise: amountPaise,
                is_partial: isPartial,
              },
            });

            void notifyPaymentUpdateWhatsapp({
              orderId,
              orderNumber: String(
                (orderOwner as Record<string, unknown>).order_number ||
                  orderId.slice(0, 8).toUpperCase()
              ),
              userId: String(orderOwner.user_id),
              customerPhone:
                typeof (orderOwner as Record<string, unknown>).customer_mobile === "string"
                  ? String((orderOwner as Record<string, unknown>).customer_mobile)
                  : null,
              customerName:
                typeof (orderOwner as Record<string, unknown>).customer_name === "string"
                  ? String((orderOwner as Record<string, unknown>).customer_name)
                  : null,
              amountRupees: Math.round(amountPaise) / 100,
              status: "refund_completed",
              refundReference: refundId,
              idempotencySuffix: refundId,
            });

            void notifyCancellationOrRefundSms({
              stage: "refund_processed",
              orderId,
              orderNumber: String(
                (orderOwner as Record<string, unknown>).order_number ||
                  orderId.slice(0, 8).toUpperCase()
              ),
              userId: String(orderOwner.user_id),
              customerPhone:
                typeof (orderOwner as Record<string, unknown>).customer_mobile === "string"
                  ? String((orderOwner as Record<string, unknown>).customer_mobile)
                  : null,
              amountRupees: Math.round(amountPaise) / 100,
              refundReference: refundId,
            });
          }
          void notifyAdminAlertWhatsapp({
            alertType: "refund_event",
            orderId,
            orderNumber: orderId.slice(0, 8).toUpperCase(),
            amountRupees: Math.round(amountPaise) / 100,
            summary: `Refund ${refundId} completed for Order #${orderId}.`,
            idempotencyKey: `admin_refund_done:${refundId}`,
          });
        } else if (status === "initiated") {
          await supabaseAdmin
            .from("orders")
            .update({
              order_status: "refund_pending",
              payment_status: "refund_pending",
            })
            .eq("id", orderId)
            .neq("payment_status", "refunded");
        } else if (status === "failed") {
          const { data: failedRefundOrder } = await supabaseAdmin
            .from("orders")
            .select("user_id, customer_mobile, order_number")
            .eq("id", orderId)
            .maybeSingle();
          if (failedRefundOrder?.customer_mobile) {
            void notifyCancellationOrRefundSms({
              stage: "refund_failed",
              orderId,
              orderNumber:
                typeof (failedRefundOrder as Record<string, unknown>).order_number === "string"
                  ? String((failedRefundOrder as Record<string, unknown>).order_number)
                  : null,
              userId:
                typeof failedRefundOrder.user_id === "string"
                  ? failedRefundOrder.user_id
                  : null,
              customerPhone: String(failedRefundOrder.customer_mobile),
              refundReference: refundId,
            });
          }
        }

        await supabaseAdmin
          .from("sf_order_events")
          .insert({
            order_id: orderId,
            event_type: eventName.replace(".", "_"),
            actor_role: "razorpay_webhook",
            message: `Razorpay webhook ${eventName} received for refund ${refundId} (₹${(
              amountPaise / 100
            ).toFixed(2)}).`,
            metadata: {
              razorpay_payment_id: paymentId,
              razorpay_refund_id: refundId,
              status,
              amount_paise: amountPaise,
            },
          })
          .then(() => {});
      }

      return { orderId, error: null };
    },
  };
}

/**
 * POST /api/razorpay/webhook
 *
 * Secure Razorpay server-to-server webhook endpoint:
 * 1. Reads raw request body and verifies x-razorpay-signature using RAZORPAY_WEBHOOK_SECRET.
 * 2. Deduplicates webhook deliveries via sf_razorpay_webhook_events (event_key) while allowing safe retries after failures.
 * 3. Reconciles payment.captured and order.paid idempotently against orders + sf_payment_intents via sf_record_paid_order_with_shipping.
 * 4. Records payment.failed without marking any order as paid.
 */
export async function POST(request: Request) {
  try {
    const webhookSecret = String(
      process.env.RAZORPAY_WEBHOOK_SECRET || ""
    ).trim();

    if (!webhookSecret) {
      return NextResponse.json(
        {
          success: false,
          error: "Webhook verification is not configured on the server.",
        },
        { status: 503 }
      );
    }

    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const rawBody = await request.text();
    const signature = request.headers.get("x-razorpay-signature") || "";

    if (
      !verifyRazorpayWebhookSignature({
        rawBody,
        signature,
        webhookSecret,
      })
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid webhook signature." },
        { status: 400 }
      );
    }

    const result = await processRazorpayWebhook({
      rawBody,
      signature,
      eventIdHeader: request.headers.get("x-razorpay-event-id"),
      webhookSecret,
      isDbConfigured: isSupabaseAdminConfigured,
      db: createSupabaseWebhookAdapter(),
      createRazorpay: () => createRazorpayClient(),
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error(
      "RAZORPAY WEBHOOK ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Webhook processing failed." },
      { status: 500 }
    );
  }
}
