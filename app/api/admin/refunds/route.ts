import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  initiateIdempotentRazorpayRefund,
  mapRazorpayRefundStatus,
  type RazorpayRefundApiResponse,
} from "@/lib/refunds";
import { createSupabaseRefundAdapter } from "@/lib/refund-db";
import { createRazorpayClient } from "@/lib/razorpay";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { getFeatureControls } from "@/lib/feature-controls";
import { applyIdempotentSuborderRefundAccounting } from "@/lib/refund-accounting";
import { handleOrderRefundOrCancellationForReferral } from "@/lib/referrals-store";
import {
  notifyAdminAlertWhatsapp,
  notifyPaymentUpdateWhatsapp,
} from "@/lib/notifications/whatsapp-service";
import { notifyCancellationOrRefundSms } from "@/lib/notifications/sms-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

/**
 * GET /api/admin/refunds
 * Lists all Razorpay refund records and failed-order payment incidents for Admin review.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const [refundsRes, intentsRes] = await Promise.all([
    supabaseAdmin
      .from("sf_refunds")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500),
    supabaseAdmin
      .from("sf_payment_intents")
      .select(
        "razorpay_order_id, razorpay_payment_id, user_id, customer_name, customer_mobile, total_amount, status, last_error, created_at, updated_at"
      )
      .in("status", ["refund_failed", "refund_initiated", "failed"])
      .order("updated_at", { ascending: false })
      .limit(100),
  ]);

  if (refundsRes.error && isMissingTableError(refundsRes.error)) {
    return NextResponse.json({
      success: true,
      refunds: [],
      incidents: !intentsRes.error && Array.isArray(intentsRes.data) ? intentsRes.data : [],
      migrationPending: true,
      notice:
        "The sf_refunds table is not installed yet. Apply migration 20261123_ecommerce_coupons_offers_refunds_fulfillment.sql.",
    });
  }

  if (refundsRes.error) {
    return NextResponse.json(
      { success: false, error: "Unable to load refunds." },
      { status: 503 }
    );
  }

  return NextResponse.json({
    success: true,
    refunds: refundsRes.data || [],
    incidents: !intentsRes.error && Array.isArray(intentsRes.data) ? intentsRes.data : [],
  });
}

/**
 * POST /api/admin/refunds
 * Initiates a full refund, partial refund, or safe idempotent retry of a failed refund.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const rate = checkRateLimit({
    key: `admin_refund:${auth.user.id}:${getRequestClientKey(request)}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { success: false, error: `Rate limit reached. Wait ${rate.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const action = String(body.action || "create").trim().toLowerCase();

    const { map: controls } = await getFeatureControls();

    // Retry a previously failed refund record safely using its exact original idempotency_key
    if (action === "retry") {
      if (!controls.refund_auto_retry_enabled) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Refund retry is currently turned OFF in the Admin Control Center.",
          },
          { status: 403 }
        );
      }
      const refundRecordId = String(body.id || "").trim();
      if (!refundRecordId) {
        return NextResponse.json(
          { success: false, error: "Refund record ID is required for retry." },
          { status: 400 }
        );
      }

      const { data: failedRow, error: fetchErr } = await supabaseAdmin
        .from("sf_refunds")
        .select("*")
        .eq("id", refundRecordId)
        .maybeSingle();

      if (fetchErr || !failedRow) {
        return NextResponse.json(
          { success: false, error: "Refund record not found." },
          { status: 404 }
        );
      }

      if (String(failedRow.status || "").toLowerCase() !== "failed") {
        return NextResponse.json(
          {
            success: false,
            error: `Only failed refunds can be retried (current status: ${failedRow.status}).`,
          },
          { status: 400 }
        );
      }

      const result = await initiateIdempotentRazorpayRefund({
        paymentId: String(failedRow.razorpay_payment_id),
        razorpayOrderId: failedRow.razorpay_order_id || null,
        orderId: failedRow.order_id || null,
        userId: failedRow.user_id || null,
        scenario: (failedRow.scenario || "admin_manual_full") as
          | "payment_captured_order_failed"
          | "customer_pre_dispatch_cancel"
          | "admin_manual_full"
          | "admin_manual_partial",
        reason: String(failedRow.reason || "Admin refund retry"),
        amountPaise: Number(failedRow.amount_paise),
        initiatedBy: auth.user.id,
        allowRetryFailed: true,
        db: createSupabaseRefundAdapter(),
      });

      if (!result.ok) {
        return NextResponse.json(
          { success: false, error: result.error, refund: result.record },
          { status: 502 }
        );
      }

      if (result.status === "processed" && failedRow.order_id) {
        const refRupees = Number(
          failedRow.amount_rupees || Number(failedRow.amount_paise || 0) / 100
        );
        await applyIdempotentSuborderRefundAccounting({
          orderId: String(failedRow.order_id),
          refundReferenceKey: String(result.refundId || failedRow.id),
          refundAmountRupees: refRupees,
          isFullRefund: !failedRow.is_partial,
        });
        await handleOrderRefundOrCancellationForReferral({
          orderId: String(failedRow.order_id),
          eventType: failedRow.is_partial ? "partial_refund" : "full_refund",
          refundedRupees: refRupees,
          reason: String(failedRow.reason || "Admin refund retry processed"),
        }).catch(() => {});
      }

      return NextResponse.json({
        success: true,
        duplicate: result.duplicate,
        refundId: result.refundId,
        status: result.status,
        timelineMessage: result.timelineMessage,
        refund: result.record,
      });
    }

    // New full or partial refund by order_id or razorpay_payment_id
    const orderId = String(body.order_id || "").trim() || null;
    let paymentId = String(body.razorpay_payment_id || "").trim();
    let razorpayOrderId = String(body.razorpay_order_id || "").trim() || null;
    let userId: string | null = null;

    if (orderId && !paymentId) {
      const { data: ord } = await supabaseAdmin
        .from("orders")
        .select("id, user_id, razorpay_payment_id, razorpay_order_id")
        .eq("id", orderId)
        .maybeSingle();

      if (!ord || !ord.razorpay_payment_id) {
        return NextResponse.json(
          {
            success: false,
            error: "Order not found or has no captured Razorpay payment ID.",
          },
          { status: 404 }
        );
      }
      paymentId = String(ord.razorpay_payment_id);
      razorpayOrderId = ord.razorpay_order_id || null;
      userId = ord.user_id || null;
    }

    if (!paymentId) {
      return NextResponse.json(
        { success: false, error: "Either order_id or razorpay_payment_id is required." },
        { status: 400 }
      );
    }

    const reason =
      String(body.reason || "Admin-initiated refund").trim().slice(0, 400);
    const partialAmountRupees =
      body.amount_rupees !== undefined &&
      body.amount_rupees !== null &&
      body.amount_rupees !== ""
        ? Number(body.amount_rupees)
        : null;

    if (
      partialAmountRupees !== null &&
      (!Number.isFinite(partialAmountRupees) || partialAmountRupees <= 0)
    ) {
      return NextResponse.json(
        { success: false, error: "Partial refund amount must be greater than zero." },
        { status: 400 }
      );
    }

    const isPartialRequest = partialAmountRupees !== null;
    if (isPartialRequest && !controls.partial_refunds_enabled) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Partial refunds are currently turned OFF in the Admin Control Center.",
        },
        { status: 403 }
      );
    }
    const amountPaise = isPartialRequest
      ? Math.round(partialAmountRupees * 100)
      : undefined;

    const result = await initiateIdempotentRazorpayRefund({
      paymentId,
      razorpayOrderId,
      orderId,
      userId,
      scenario: isPartialRequest ? "admin_manual_partial" : "admin_manual_full",
      reason,
      amountPaise,
      partialNonce: isPartialRequest ? String(Date.now()) : undefined,
      initiatedBy: auth.user.id,
      db: createSupabaseRefundAdapter(),
    });

    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: result.error, refund: result.record },
        { status: result.retryable ? 502 : 400 }
      );
    }

    if (result.status === "processed" && orderId) {
      await applyIdempotentSuborderRefundAccounting({
        orderId,
        refundReferenceKey: String(result.refundId || `admin_refund_${Date.now()}`),
        refundAmountRupees: Number(result.amountRupees || 0),
        isFullRefund: !result.isPartial,
      });
      await handleOrderRefundOrCancellationForReferral({
        orderId,
        eventType: result.isPartial ? "partial_refund" : "full_refund",
        refundedRupees: Number(result.amountRupees || 0),
        reason,
      }).catch(() => {});
    }

    if (orderId) {
      void (async () => {
        try {
          const { data: ord } = await supabaseAdmin
            .from("orders")
            .select("user_id, customer_mobile, customer_name, order_number")
            .eq("id", orderId)
            .maybeSingle();
          const rec = (ord || {}) as Record<string, unknown>;
          const orderNum = String(rec.order_number || orderId.slice(0, 8).toUpperCase());
          const waStatus =
            result.status === "processed" ? "refund_completed" : "refund_initiated";
          await notifyPaymentUpdateWhatsapp({
            orderId,
            orderNumber: orderNum,
            userId: typeof rec.user_id === "string" ? rec.user_id : null,
            customerPhone:
              typeof rec.customer_mobile === "string" ? rec.customer_mobile : null,
            customerName:
              typeof rec.customer_name === "string" ? rec.customer_name : null,
            amountRupees: Number(result.amountRupees || 0),
            status: waStatus,
            refundReference: result.refundId || null,
            idempotencySuffix: result.refundId || undefined,
          });
          await notifyCancellationOrRefundSms({
            stage: result.status === "processed" ? "refund_processed" : "refund_initiated",
            orderId,
            orderNumber: orderNum,
            userId: typeof rec.user_id === "string" ? rec.user_id : null,
            customerPhone:
              typeof rec.customer_mobile === "string" ? rec.customer_mobile : null,
            amountRupees: Number(result.amountRupees || 0),
            refundReference: result.refundId || null,
          });
          await notifyAdminAlertWhatsapp({
            alertType: "refund_event",
            orderId,
            orderNumber: orderNum,
            amountRupees: Number(result.amountRupees || 0),
            summary: `Admin refund ${result.status} (${result.refundId || "pending"}) for Order ${orderNum}.`,
            idempotencyKey: `admin_refund:${result.refundId || orderId}:${result.status}`,
          });
        } catch {
          // Non-blocking
        }
      })();
    }

    return NextResponse.json({
      success: true,
      duplicate: result.duplicate,
      refundId: result.refundId,
      status: result.status,
      amountRupees: result.amountRupees,
      isPartial: result.isPartial,
      timelineMessage: result.timelineMessage,
      refund: result.record,
    });
  } catch (err) {
    console.error(
      "ADMIN REFUND POST ERROR:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Invalid refund request." },
      { status: 400 }
    );
  }
}

/**
 * PATCH /api/admin/refunds
 * Reconciles live refund status directly from Razorpay's Refunds API.
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  try {
    const body = await request.json();
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Refund record ID is required." },
        { status: 400 }
      );
    }

    const { data: row, error: rowErr } = await supabaseAdmin
      .from("sf_refunds")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (rowErr || !row || !row.razorpay_refund_id) {
      return NextResponse.json(
        {
          success: false,
          error: "Refund record not found or has no Razorpay refund ID to reconcile.",
        },
        { status: 404 }
      );
    }

    const { razorpay } = createRazorpayClient();
    const liveRefund = (await razorpay.refunds.fetch(
      String(row.razorpay_refund_id)
    )) as unknown as RazorpayRefundApiResponse;

    const mappedStatus = mapRazorpayRefundStatus(liveRefund?.status);
    const nowIso = new Date().toISOString();

    const { data: updated, error: updErr } = await supabaseAdmin
      .from("sf_refunds")
      .update({
        status: mappedStatus,
        speed_processed: liveRefund?.speed_processed || row.speed_processed || null,
        processed_at:
          mappedStatus === "processed" ? row.processed_at || nowIso : null,
        updated_at: nowIso,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json(
        { success: false, error: "Unable to save reconciled refund status." },
        { status: 503 }
      );
    }

    if (row.order_id && mappedStatus === "processed") {
      await supabaseAdmin
        .from("orders")
        .update({
          order_status: row.is_partial ? "partially_refunded" : "refunded",
          payment_status: row.is_partial ? "partially_refunded" : "refunded",
        })
        .eq("id", row.order_id);

      const recAmount = Number(
        row.amount_rupees ?? Number(row.amount_paise || 0) / 100
      );
      await applyIdempotentSuborderRefundAccounting({
        orderId: String(row.order_id),
        refundReferenceKey: String(row.razorpay_refund_id || row.id),
        refundAmountRupees: recAmount,
        isFullRefund: !row.is_partial,
      });
      await handleOrderRefundOrCancellationForReferral({
        orderId: String(row.order_id),
        eventType: row.is_partial ? "partial_refund" : "full_refund",
        refundedRupees: recAmount,
        reason: String(row.reason || "Reconciled processed Razorpay refund"),
      }).catch(() => {});

      void (async () => {
        try {
          const { data: ord } = await supabaseAdmin
            .from("orders")
            .select("user_id, customer_mobile, customer_name, order_number")
            .eq("id", row.order_id)
            .maybeSingle();
          const rec = (ord || {}) as Record<string, unknown>;
          const orderNum = String(
            rec.order_number || String(row.order_id).slice(0, 8).toUpperCase()
          );
          await notifyPaymentUpdateWhatsapp({
            orderId: String(row.order_id),
            orderNumber: orderNum,
            userId: typeof rec.user_id === "string" ? rec.user_id : null,
            customerPhone:
              typeof rec.customer_mobile === "string" ? rec.customer_mobile : null,
            customerName:
              typeof rec.customer_name === "string" ? rec.customer_name : null,
            amountRupees: recAmount,
            status: "refund_completed",
            refundReference: row.razorpay_refund_id ? String(row.razorpay_refund_id) : String(row.id),
            idempotencySuffix: row.razorpay_refund_id ? String(row.razorpay_refund_id) : String(row.id),
          });
          await notifyCancellationOrRefundSms({
            stage: "refund_processed",
            orderId: String(row.order_id),
            orderNumber: orderNum,
            userId: typeof rec.user_id === "string" ? rec.user_id : null,
            customerPhone:
              typeof rec.customer_mobile === "string" ? rec.customer_mobile : null,
            amountRupees: recAmount,
            refundReference: row.razorpay_refund_id ? String(row.razorpay_refund_id) : String(row.id),
          });
        } catch {
          // Non-blocking
        }
      })();
    }

    return NextResponse.json({
      success: true,
      refund: updated,
      gatewayStatus: liveRefund?.status || mappedStatus,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error:
          err instanceof Error
            ? `Razorpay reconciliation failed: ${err.message}`
            : "Razorpay reconciliation failed.",
      },
      { status: 502 }
    );
  }
}
