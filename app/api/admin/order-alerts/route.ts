import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { timingSafeEqualStrings } from "@/lib/security-compare";
import { getMarketplacePolicies } from "@/lib/marketplace-policy-controls";
import { evaluateAcceptanceTimeoutEscalations } from "@/lib/partner-order-alerts";
import {
  createAdminNotification,
  extractRequestIp,
  logPartnerActivity,
} from "@/lib/partner-kyc";
import { dispatchNotification } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    String(error.message || "").toLowerCase().includes("does not exist")
  );
}

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42703" || code === "PGRST204";
}

function verifyCronSecret(request: Request): boolean {
  const configured = String(process.env.ORDER_ALERTS_CRON_SECRET || "").trim();
  if (!configured) return false;

  const headerSecret = request.headers.get("x-cron-secret")?.trim() || "";
  const authHeader = request.headers.get("authorization") || "";
  const bearerSecret = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";

  const candidate = headerSecret || bearerSecret;
  return timingSafeEqualStrings(configured, candidate);
}

/**
 * GET /api/admin/order-alerts
 * Module B4 & B5: Admin monitors all Seller suborder acceptance states, response timers,
 * escalated (ADMIN ATTENTION REQUIRED) suborders, and escalation alerts.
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
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403 }
    );
  }

  const [alertsRes, subordersRes, policiesBundle] = await Promise.all([
    supabaseAdmin
      .from("sf_partner_order_alerts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("sf_seller_suborders")
      .select("*")
      .eq("is_first_party", false)
      .order("created_at", { ascending: false })
      .limit(200),
    getMarketplacePolicies(),
  ]);

  const partnerSuborders =
    !subordersRes.error && Array.isArray(subordersRes.data) ? subordersRes.data : [];
  const escalatedSuborders = partnerSuborders.filter(
    (s) =>
      String(s.acceptance_status || "").toLowerCase() === "escalated" ||
      String(s.acceptance_status || "").toLowerCase() === "rejected" ||
      s.admin_attention_required === true
  );

  return NextResponse.json(
    {
      success: true,
      alerts: !alertsRes.error && Array.isArray(alertsRes.data) ? alertsRes.data : [],
      partnerSuborders,
      escalatedSuborders,
      escalatedCount: escalatedSuborders.length,
      policy: {
        orderAcceptanceTimeoutMinutes:
          policiesBundle.summary.orderAcceptanceTimeoutMinutes,
        adminEscalationAlertsEnabled:
          policiesBundle.summary.flags.admin_escalation_alerts_enabled,
      },
      migrationPending: isMissingTableError(alertsRes.error),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * POST /api/admin/order-alerts
 * Evaluates pending Seller suborders past the configurable acceptance timeout (default 15m).
 * Supports BOTH authenticated Admin invocation AND scheduled cron invocation via ORDER_ALERTS_CRON_SECRET.
 *
 * CRITICAL GUARANTEES:
 * - NEVER auto-cancels a paid customer order.
 * - NEVER auto-accepts a suborder.
 * - Escalates timed-out suborders to `acceptance_status = "escalated"` (`ADMIN ATTENTION REQUIRED`).
 * - Creates idempotent Admin escalation alerts + Unified Admin Notification Bell alerts.
 * - Sends an honest, idempotent delay notice to the Customer (never duplicated).
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const isCron = verifyCronSecret(request);
  let actorId: string | null = null;
  let actorEmail: string | null = isCron ? "system-cron@swamyfoods.co.in" : null;

  if (!isCron) {
    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status || 403 }
      );
    }
    actorId = auth.user.id;
    actorEmail = auth.user.email || null;
  }

  const [{ summary: policies }, subordersRes] = await Promise.all([
    getMarketplacePolicies({ bypassCache: true }),
    supabaseAdmin
      .from("sf_seller_suborders")
      .select("*")
      .eq("is_first_party", false)
      .in("acceptance_status", ["pending_acceptance"])
      .limit(300),
  ]);

  if (subordersRes.error) {
    return NextResponse.json({
      success: true,
      escalatedCount: 0,
      autoAcceptedCount: 0,
      autoCancelledCount: 0,
      migrationPending: isMissingTableError(subordersRes.error),
    });
  }

  const rawSuborders = (subordersRes.data || []) as Array<{
    id: string;
    order_id: string;
    seller_user_id: string | null;
    seller_name: string;
    is_first_party?: boolean;
    acceptance_status?: string | null;
    fulfillment_status?: string | null;
    acceptance_deadline_at?: string | null;
    escalated_to_admin_at?: string | null;
    customer_delay_notified_at?: string | null;
    created_at?: string | null;
    item_count?: number;
    subtotal_amount?: number;
  }>;

  const evaluation = evaluateAcceptanceTimeoutEscalations({
    suborders: rawSuborders,
    timeoutMinutes: policies.orderAcceptanceTimeoutMinutes,
    escalationAlertsEnabled: policies.flags.admin_escalation_alerts_enabled,
  });

  const nowIso = new Date().toISOString();
  const suborderById = new Map(rawSuborders.map((s) => [s.id, s]));

  if (evaluation.timedOutSuborderIds.length > 0) {
    // Update escalated status (NEVER changing fulfillment_status to cancelled or accepted!)
    const { error: updErr } = await supabaseAdmin
      .from("sf_seller_suborders")
      .update({
        acceptance_status: "escalated",
        escalated_to_admin_at: nowIso,
        admin_attention_required: true,
        updated_at: nowIso,
      })
      .in("id", evaluation.timedOutSuborderIds);

    // Graceful fallback if additive column `admin_attention_required` is pending migration
    if (updErr && isMissingColumnError(updErr)) {
      await supabaseAdmin
        .from("sf_seller_suborders")
        .update({
          acceptance_status: "escalated",
          escalated_to_admin_at: nowIso,
          updated_at: nowIso,
        })
        .in("id", evaluation.timedOutSuborderIds);
    }
  }

  if (evaluation.escalationAlerts.length > 0) {
    await supabaseAdmin
      .from("sf_partner_order_alerts")
      .upsert(evaluation.escalationAlerts, {
        onConflict: "idempotency_key",
        ignoreDuplicates: true,
      });

    // Raise critical alerts in Unified Admin Notification Bell + Partner Activity Log
    for (const alert of evaluation.escalationAlerts) {
      await createAdminNotification({
        category: "seller_acceptance",
        severity: "critical",
        title: alert.title,
        message: alert.safe_summary,
        actionUrl: "/admin/orders",
        entityType: "sf_seller_suborders",
        entityId: alert.suborder_id,
        metadata: {
          idempotency_key: alert.idempotency_key,
          order_id: alert.order_id,
          suborder_id: alert.suborder_id,
          timeout_minutes: policies.orderAcceptanceTimeoutMinutes,
          auto_cancelled: false,
          auto_accepted: false,
        },
      });

      const sub = alert.suborder_id ? suborderById.get(alert.suborder_id) : null;
      if (sub?.seller_user_id) {
        await logPartnerActivity({
          partnerUserId: sub.seller_user_id,
          actorUserId: actorId,
          actorRole: isCron ? "system" : "admin",
          actorEmail,
          eventType: "seller_acceptance_timeout_escalated",
          entityType: "sf_seller_suborders",
          entityId: sub.id,
          summary: `Suborder #${sub.order_id.slice(0, 8)} escalated to ADMIN ATTENTION REQUIRED after ${policies.orderAcceptanceTimeoutMinutes}m without seller response.`,
          details: {
            order_id: sub.order_id,
            suborder_id: sub.id,
            timeout_minutes: policies.orderAcceptanceTimeoutMinutes,
            auto_cancelled: false,
            auto_accepted: false,
          },
          route: "/api/admin/order-alerts",
          ipAddress: extractRequestIp(request),
        });
      }
    }
  }

  // Send honest, idempotent delay notification to affected Customers (never duplicates)
  let customerDelayNotificationsSent = 0;
  if (evaluation.customerDelayDrafts.length > 0) {
    const parentOrderIds = Array.from(
      new Set(evaluation.customerDelayDrafts.map((d) => d.order_id))
    );
    const { data: parentOrders } = await supabaseAdmin
      .from("orders")
      .select("id, user_id, customer_email, customer_name")
      .in("id", parentOrderIds);

    const orderMap = new Map(
      (parentOrders || []).map((o) => [String(o.id), o as Record<string, unknown>])
    );

    for (const draft of evaluation.customerDelayDrafts) {
      const sub = suborderById.get(draft.suborder_id);
      if (sub?.customer_delay_notified_at) continue;

      const ord = orderMap.get(draft.order_id);
      const customerUserId = ord?.user_id ? String(ord.user_id) : null;
      const customerEmail = ord?.customer_email ? String(ord.customer_email) : null;

      // In-app customer notification (degrades cleanly if sf_user_notifications is pending migration)
      if (customerUserId) {
        try {
          const { data: existingNotif } = await supabaseAdmin
            .from("sf_user_notifications")
            .select("id")
            .eq("user_id", customerUserId)
            .contains("metadata", { idempotency_key: draft.idempotency_key })
            .maybeSingle();

          if (!existingNotif) {
            await supabaseAdmin.from("sf_user_notifications").insert({
              user_id: customerUserId,
              idempotency_key: draft.idempotency_key,
              event_type: "order_delay_notice",
              category: "order_delay",
              title: draft.title,
              message: draft.message,
              action_url: "/account?section=orders",
              metadata: {
                idempotency_key: draft.idempotency_key,
                order_id: draft.order_id,
                suborder_id: draft.suborder_id,
              },
            });
            customerDelayNotificationsSent += 1;
          }
        } catch {
          // Non-blocking if migration pending
        }
      }

      if (customerEmail) {
        await dispatchNotification({
          eventType: "order_confirmed",
          orderId: draft.order_id,
          userId: customerUserId,
          recipientEmail: customerEmail,
          subject: draft.title,
          bodyText: draft.message,
          metadata: {
            idempotency_key: draft.idempotency_key,
            suborder_id: draft.suborder_id,
            delay_escalation: true,
          },
        }).catch(() => {});
      }

      // Stamp customer_delay_notified_at (graceful if column pending migration)
      await supabaseAdmin
        .from("sf_seller_suborders")
        .update({ customer_delay_notified_at: nowIso })
        .eq("id", draft.suborder_id)
        .then(() => {});
    }
  }

  return NextResponse.json({
    success: true,
    escalatedCount: evaluation.timedOutSuborderIds.length,
    timedOutSuborderIds: evaluation.timedOutSuborderIds,
    customerDelayNotificationsSent,
    autoAcceptedCount: evaluation.autoAcceptedCount,
    autoCancelledCount: evaluation.autoCancelledCount,
    adminAttentionRequired: evaluation.adminAttentionRequired,
    triggeredBy: isCron ? "cron" : "admin",
  });
}

const ALLOWED_RESOLUTION_STATUSES = new Set([
  "contacted_seller",
  "reassigned",
  "manual_refund_review",
  "resolved",
]);

/**
 * PATCH /api/admin/order-alerts
 * Admin records manual intervention / resolution on an escalated (`ADMIN ATTENTION REQUIRED`)
 * or Seller-rejected suborder. NEVER initiates automatic Razorpay refunds without explicit Admin refund flow.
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
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403 }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const suborderId = String(body.suborder_id || "").trim();
  const resolutionStatus = String(body.resolution_status || "").trim().toLowerCase();
  const resolutionNotes = String(body.resolution_notes || "").trim().slice(0, 600);

  if (!suborderId) {
    return NextResponse.json(
      { success: false, error: "suborder_id is required." },
      { status: 400 }
    );
  }
  if (!ALLOWED_RESOLUTION_STATUSES.has(resolutionStatus)) {
    return NextResponse.json(
      {
        success: false,
        error:
          "resolution_status must be one of contacted_seller, reassigned, manual_refund_review, or resolved.",
      },
      { status: 400 }
    );
  }

  const { data: existing, error: loadErr } = await supabaseAdmin
    .from("sf_seller_suborders")
    .select("*")
    .eq("id", suborderId)
    .maybeSingle();

  if (loadErr || !existing) {
    return NextResponse.json(
      { success: false, error: "Suborder not found." },
      { status: loadErr ? 503 : 404 }
    );
  }

  const nowIso = new Date().toISOString();
  const isClosed = resolutionStatus === "resolved" || resolutionStatus === "reassigned";

  const fullPatch: Record<string, unknown> = {
    admin_attention_required: !isClosed,
    admin_resolution_status: resolutionStatus,
    admin_resolution_notes: resolutionNotes || null,
    admin_resolved_at: isClosed ? nowIso : null,
    admin_resolved_by: auth.user.id,
    updated_at: nowIso,
  };

  let { data: updated, error: updErr } = await supabaseAdmin
    .from("sf_seller_suborders")
    .update(fullPatch)
    .eq("id", suborderId)
    .select("*")
    .single();

  // Graceful fallback if additive resolution columns are pending migration
  if (updErr && isMissingColumnError(updErr)) {
    const fallbackNote = `[Admin ${resolutionStatus}] ${resolutionNotes}`.trim().slice(0, 500);
    const fb = await supabaseAdmin
      .from("sf_seller_suborders")
      .update({
        partner_notes: fallbackNote || existing.partner_notes || null,
        updated_at: nowIso,
      })
      .eq("id", suborderId)
      .select("*")
      .single();
    updated = fb.data;
    updErr = fb.error;
  }

  if (updErr) {
    return NextResponse.json(
      { success: false, error: "Could not save Admin resolution." },
      { status: 500 }
    );
  }

  // Acknowledge corresponding admin escalation alerts when closed
  if (isClosed) {
    await supabaseAdmin
      .from("sf_partner_order_alerts")
      .update({
        status: "acknowledged",
        stopped_at: nowIso,
        updated_at: nowIso,
      })
      .eq("suborder_id", suborderId)
      .eq("recipient_role", "admin")
      .then(() => {});
  }

  if (existing.seller_user_id) {
    await logPartnerActivity({
      partnerUserId: String(existing.seller_user_id),
      actorUserId: auth.user.id,
      actorRole: "admin",
      actorEmail: auth.user.email || null,
      eventType: "admin_escalated_order_intervention",
      entityType: "sf_seller_suborders",
      entityId: suborderId,
      summary: `Admin marked escalated order #${String(existing.order_id || "").slice(0, 8)} as "${resolutionStatus}".`,
      details: {
        order_id: existing.order_id,
        suborder_id: suborderId,
        resolution_status: resolutionStatus,
        resolution_notes: resolutionNotes || null,
      },
      route: "/api/admin/order-alerts",
      ipAddress: extractRequestIp(request),
    });
  } else {
    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: auth.user.id,
        event_type: "admin_escalated_order_intervention",
        route: "/api/admin/order-alerts",
        ip_address: extractRequestIp(request),
        details: {
          actor_role: "admin",
          actor_email: auth.user.email || null,
          order_id: existing.order_id,
          suborder_id: suborderId,
          resolution_status: resolutionStatus,
          resolution_notes: resolutionNotes || null,
        },
      })
      .then(() => {});
  }

  return NextResponse.json({
    success: true,
    suborder: updated,
    resolutionStatus,
    adminAttentionRequired: !isClosed,
  });
}
