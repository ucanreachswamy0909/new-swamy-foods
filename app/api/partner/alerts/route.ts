import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getRole,
  getVerifiedUser,
  verifyApprovedPartnerRecord,
} from "@/lib/sf-admin-auth";
import { getMarketplacePolicies } from "@/lib/marketplace-policy-controls";
import { SELLER_SAFE_ALERT_COLUMNS } from "@/lib/customer-privacy";
import { extractRequestIp, logPartnerActivity } from "@/lib/partner-kyc";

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

async function verifyActivePartnerRecord(userId: string): Promise<NextResponse | null> {
  const check = await verifyApprovedPartnerRecord(userId);
  if (!check.ok) {
    return NextResponse.json(
      { success: false, error: check.error },
      { status: check.status }
    );
  }
  return null;
}

/**
 * GET /api/partner/alerts
 * Module B1–B5: Strictly returns the authenticated Business Partner's OWN alerts only.
 * Unrelated Sellers can never view or modify another Seller's alerts.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Sign in required." },
      { status: 401 }
    );
  }

  const profile = await getRole(verified.user.id);
  if (!profile || profile.role !== "business_partner") {
    return NextResponse.json(
      { success: false, error: "Active Business Partner account required." },
      { status: 403 }
    );
  }

  const partnerStatusRejection = await verifyActivePartnerRecord(verified.user.id);
  if (partnerStatusRejection) return partnerStatusRejection;

  const [alertsRes, policiesBundle, subRes] = await Promise.all([
    supabaseAdmin
      .from("sf_partner_order_alerts")
      .select(SELLER_SAFE_ALERT_COLUMNS)
      .eq("recipient_role", "partner")
      .eq("recipient_user_id", verified.user.id)
      .order("created_at", { ascending: false })
      .limit(100),
    getMarketplacePolicies(),
    supabaseAdmin
      .from("sf_push_subscriptions")
      .select("id, endpoint, is_active, updated_at")
      .eq("user_id", verified.user.id)
      .eq("is_active", true),
  ]);

  const migrationPending = isMissingTableError(alertsRes.error);
  const alerts =
    !alertsRes.error && Array.isArray(alertsRes.data)
      ? (alertsRes.data as unknown as Array<Record<string, unknown>>)
      : [];

  const pendingAlerts = alerts.filter((a) =>
    ["pending", "viewed"].includes(String(a.status || "").toLowerCase())
  );

  const activeSubs =
    !subRes.error && Array.isArray(subRes.data) ? subRes.data : [];

  const flags = policiesBundle.summary.flags;
  const reminderFrequencySeconds =
    policiesBundle.summary.reminderFrequencySeconds;
  const orderAcceptanceTimeoutMinutes =
    policiesBundle.summary.orderAcceptanceTimeoutMinutes;

  return NextResponse.json(
    {
      success: true,
      alerts,
      pendingCount: pendingAlerts.length,
      pushSubscribed: activeSubs.length > 0,
      pushSubscriptionCount: activeSubs.length,
      vapidPublicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null,
      policy: {
        // Canonical camelCase
        realtimeOrderAlertsEnabled: true,
        newOrderSoundEnabled: flags.new_order_sound_enabled,
        repeatingOrderReminderEnabled: flags.reminder_frequency_seconds !== false,
        reminderFrequencySeconds,
        webPushEnabled: flags.web_push_notifications_enabled,
        orderAcceptanceTimeoutMinutes,
        // Backward-compatible snake_case used by PartnerOrderAlertBar
        realtime_order_alerts_enabled: true,
        sound_alert_enabled: flags.new_order_sound_enabled,
        repeating_order_reminder_enabled: flags.reminder_frequency_seconds !== false,
        reminder_frequency_seconds: reminderFrequencySeconds,
        background_push_notifications_enabled: flags.web_push_notifications_enabled,
        order_acceptance_timeout_minutes: orderAcceptanceTimeoutMinutes,
      },
      migrationPending,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * PATCH /api/partner/alerts
 * Tracks alert delivery, view, reminder ticks, and Web Push subscription registration
 * strictly for the authenticated Business Partner.
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Sign in required." },
      { status: 401 }
    );
  }

  const profile = await getRole(verified.user.id);
  if (!profile || profile.role !== "business_partner") {
    return NextResponse.json(
      { success: false, error: "Active Business Partner account required." },
      { status: 403 }
    );
  }

  const partnerStatusRejection = await verifyActivePartnerRecord(verified.user.id);
  if (partnerStatusRejection) return partnerStatusRejection;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const action = String(body.action || "").trim().toLowerCase();
  const nowIso = new Date().toISOString();

  if (action === "register_push") {
    const keysObj =
      body.keys && typeof body.keys === "object"
        ? (body.keys as Record<string, unknown>)
        : {};
    const endpoint = String(body.endpoint || "").trim();
    const p256dh = String(body.p256dh || keysObj.p256dh || "").trim();
    const authSecret = String(body.auth || keysObj.auth || "").trim();

    if (!endpoint.startsWith("https://") || !p256dh || !authSecret) {
      return NextResponse.json(
        { success: false, error: "Valid HTTPS Web Push subscription keys are required." },
        { status: 400 }
      );
    }

    // Prevent cross-user endpoint takeover: reject if endpoint already belongs to another user
    const { data: existingSub } = await supabaseAdmin
      .from("sf_push_subscriptions")
      .select("id, user_id")
      .eq("endpoint", endpoint)
      .maybeSingle();

    if (existingSub && existingSub.user_id && String(existingSub.user_id) !== verified.user.id) {
      return NextResponse.json(
        { success: false, error: "This push endpoint is registered to another account." },
        { status: 403 }
      );
    }

    const { error } = await supabaseAdmin
      .from("sf_push_subscriptions")
      .upsert(
        {
          user_id: verified.user.id,
          role: "business_partner",
          endpoint,
          p256dh,
          auth_secret: authSecret,
          user_agent:
            typeof body.user_agent === "string" ? body.user_agent.slice(0, 240) : null,
          is_active: true,
          updated_at: nowIso,
        },
        { onConflict: "endpoint" }
      );

    if (error && !isMissingTableError(error)) {
      return NextResponse.json(
        { success: false, error: "Could not save push subscription." },
        { status: 500 }
      );
    }
    return NextResponse.json({ success: true, subscribed: true });
  }

  if (action === "unregister_push") {
    const endpoint = String(body.endpoint || "").trim();
    if (endpoint) {
      await supabaseAdmin
        .from("sf_push_subscriptions")
        .update({ is_active: false, updated_at: nowIso })
        .eq("user_id", verified.user.id)
        .eq("endpoint", endpoint);
    } else {
      await supabaseAdmin
        .from("sf_push_subscriptions")
        .update({ is_active: false, updated_at: nowIso })
        .eq("user_id", verified.user.id);
    }
    return NextResponse.json({ success: true, subscribed: false });
  }

  const alertId = String(body.alert_id || "").trim();
  if (!alertId) {
    return NextResponse.json(
      { success: false, error: "alert_id is required." },
      { status: 400 }
    );
  }

  const { data: existingRaw } = await supabaseAdmin
    .from("sf_partner_order_alerts")
    .select(`${SELLER_SAFE_ALERT_COLUMNS}, recipient_user_id`)
    .eq("id", alertId)
    .maybeSingle();

  const existing = existingRaw as Record<string, unknown> | null;

  if (!existing) {
    return NextResponse.json(
      { success: false, error: "Alert not found." },
      { status: 404 }
    );
  }

  if (String(existing.recipient_user_id || "") !== verified.user.id) {
    await logPartnerActivity({
      partnerUserId: verified.user.id,
      actorUserId: verified.user.id,
      actorRole: "business_partner",
      actorEmail: verified.user.email || null,
      eventType: "partner_unauthorized_order_access",
      entityType: "sf_partner_order_alerts",
      entityId: alertId,
      summary: `Blocked unauthorized cross-seller alert access attempt on alert ${alertId.slice(0, 12)}.`,
      details: {
        attempted_alert_id: alertId,
        http_status: 403,
      },
      route: "/api/partner/alerts",
      ipAddress: extractRequestIp(request),
      userAgent: request.headers.get("user-agent"),
    });
    return NextResponse.json(
      { success: false, error: "You can only manage your own order alerts." },
      { status: 403 }
    );
  }

  const patch: Record<string, unknown> = { updated_at: nowIso };
  if (action === "mark_delivered") {
    patch.delivered_at = existing.delivered_at || nowIso;
  } else if (action === "mark_viewed") {
    patch.delivered_at = existing.delivered_at || nowIso;
    patch.viewed_at = existing.viewed_at || nowIso;
    if (existing.status === "pending") patch.status = "viewed";
  } else if (action === "record_reminder") {
    patch.reminder_count = Number(existing.reminder_count || 0) + 1;
    patch.last_reminder_at = nowIso;
  } else {
    return NextResponse.json(
      { success: false, error: "Unsupported alert action." },
      { status: 400 }
    );
  }

  const { data: updated, error: updErr } = await supabaseAdmin
    .from("sf_partner_order_alerts")
    .update(patch)
    .eq("id", alertId)
    .eq("recipient_user_id", verified.user.id)
    .select(SELLER_SAFE_ALERT_COLUMNS)
    .single();

  if (updErr) {
    return NextResponse.json(
      { success: false, error: "Could not update alert tracking." },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true, alert: updated });
}
