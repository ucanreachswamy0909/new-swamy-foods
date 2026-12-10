import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getFeatureControls,
  updateFeatureControl,
} from "@/lib/feature-controls";
import {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
} from "@/lib/rate-limit";
import { getMsginfoConfigStatus } from "@/lib/msginfo/client";
import {
  getWhatsappCategorySettings,
  notifyAdminAlertWhatsapp,
  saveWhatsappCategorySettings,
  WHATSAPP_SETTING_DEFINITIONS,
  type WhatsappCategorySettings,
} from "@/lib/notifications/whatsapp-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user || auth.error) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin authorization required." },
        { status: auth.status || 401 }
      );
    }

    const [controlsRes, categories] = await Promise.all([
      getFeatureControls(),
      getWhatsappCategorySettings(),
    ]);

    const masterEnabled = controlsRes.map.notifications_whatsapp_enabled === true;
    const configStatus = getMsginfoConfigStatus();

    // Fetch recent masked WhatsApp logs (safe fallback to sf_audit_events)
    let recentLogs: Array<Record<string, unknown>> = [];
    if (isSupabaseAdminConfigured) {
      try {
        const notifRes = await supabaseAdmin
          .from("sf_notification_events")
          .select(
            "id, event_type, order_id, recipient, subject, status, provider, provider_message_id, error_message, created_at"
          )
          .eq("channel", "whatsapp")
          .order("created_at", { ascending: false })
          .limit(20);

        if (!notifRes.error && Array.isArray(notifRes.data) && notifRes.data.length > 0) {
          recentLogs = notifRes.data as Array<Record<string, unknown>>;
        } else {
          const auditRes = await supabaseAdmin
            .from("sf_audit_events")
            .select("id, entity_id, summary, details, created_at")
            .eq("event_type", "whatsapp_notification_event")
            .order("created_at", { ascending: false })
            .limit(20);

          if (!auditRes.error && Array.isArray(auditRes.data)) {
            recentLogs = (auditRes.data as Array<Record<string, unknown>>).map((row) => {
              const d = (row.details || {}) as Record<string, unknown>;
              return {
                id: row.id,
                event_type: d.whatsapp_event || "whatsapp",
                order_id: row.entity_id || null,
                recipient: d.recipient_masked || null,
                subject: row.summary || "",
                status: d.status || "unknown",
                provider: "msginfo",
                provider_message_id: d.provider_task_id || null,
                error_message: d.error_message || null,
                created_at: row.created_at,
              };
            });
          }
        }
      } catch {
        recentLogs = [];
      }
    }

    return NextResponse.json({
      success: true,
      masterEnabled,
      config: configStatus,
      categories,
      definitions: WHATSAPP_SETTING_DEFINITIONS,
      recentLogs,
    });
  } catch (err) {
    console.error("[API /api/admin/whatsapp GET]", err);
    return NextResponse.json(
      { success: false, error: "Unable to load WhatsApp automation settings." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user || auth.error) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin authorization required." },
        { status: auth.status || 401 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      masterEnabled?: boolean;
      categories?: Partial<WhatsappCategorySettings>;
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "Invalid update payload." },
        { status: 400 }
      );
    }

    if (typeof body.masterEnabled === "boolean") {
      const updated = await updateFeatureControl({
        controlKey: "notifications_whatsapp_enabled",
        isEnabled: body.masterEnabled,
        adminUserId: auth.user.id,
        adminEmail: auth.user.email ?? null,
      });
      if (!updated.success) {
        return NextResponse.json(
          {
            success: false,
            error: updated.error || "Unable to update WhatsApp master switch.",
          },
          { status: 500 }
        );
      }
    }

    let nextCategories = await getWhatsappCategorySettings();
    if (body.categories && typeof body.categories === "object") {
      const saved = await saveWhatsappCategorySettings({
        patch: body.categories,
        adminUserId: auth.user.id,
        adminEmail: auth.user.email ?? null,
      });
      if (!saved.success) {
        return NextResponse.json(
          {
            success: false,
            error: saved.error || "Unable to save WhatsApp category toggles.",
          },
          { status: 500 }
        );
      }
      nextCategories = saved.settings;
    }

    const controlsRes = await getFeatureControls();
    return NextResponse.json({
      success: true,
      masterEnabled: controlsRes.map.notifications_whatsapp_enabled === true,
      categories: nextCategories,
    });
  } catch (err) {
    console.error("[API /api/admin/whatsapp PATCH]", err);
    return NextResponse.json(
      { success: false, error: "Unable to update WhatsApp settings." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user || auth.error) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin authorization required." },
        { status: auth.status || 401 }
      );
    }

    const rl = checkRateLimit({
      key: buildAuthenticatedRateLimitKey("admin_wa_test", auth.user.id),
      limit: 3,
      windowMs: 5 * 60_000,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Test rate limit reached. Try again in ${rl.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
    };

    if (body.action !== "send_admin_test") {
      return NextResponse.json(
        { success: false, error: "Unsupported action." },
        { status: 400 }
      );
    }

    const results = await notifyAdminAlertWhatsapp({
      alertType: "admin_test",
      summary: `Admin test initiated by ${auth.user.email || "Admin"}`,
      details:
        "If you received this on WhatsApp, MSGINFO server connectivity is active. Note: API responses confirm queuing only.",
      bypassCategoryCheck: true,
    });

    const anyQueued = results.some((r) => r.status === "queued");
    return NextResponse.json({
      success: anyQueued,
      deliveryConfirmed: false,
      message: anyQueued
        ? "Test message accepted into MSGINFO processing queue (delivery to handset is not guaranteed by API response)."
        : results[0]?.errorMessage || "Unable to queue test WhatsApp message.",
      results: results.map((r) => ({
        status: r.status,
        deliveryConfirmed: false,
        providerTaskId: r.providerTaskId,
        recipientMasked: r.recipientMasked,
        errorCode: r.errorCode,
        errorMessage: r.errorMessage,
      })),
    });
  } catch (err) {
    console.error("[API /api/admin/whatsapp POST]", err);
    return NextResponse.json(
      { success: false, error: "Unable to run WhatsApp admin test." },
      { status: 500 }
    );
  }
}
