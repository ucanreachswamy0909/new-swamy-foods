import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  getFeatureControls,
  getPublicFeatureFlags,
  isValidFeatureControlKey,
  updateFeatureControl,
  type FeatureControlKey,
} from "@/lib/feature-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

async function loadRecentControlAuditLogs(): Promise<Array<Record<string, unknown>>> {
  if (!isSupabaseAdminConfigured) return [];
  const { data: logs } = await supabaseAdmin
    .from("sf_audit_events")
    .select("id, user_id, event_type, route, details, created_at")
    .eq("event_type", "feature_control_updated")
    .order("created_at", { ascending: false })
    .limit(50);

  if (!Array.isArray(logs)) return [];
  return logs.map((row) => {
    const d =
      row.details && typeof row.details === "object"
        ? (row.details as Record<string, unknown>)
        : {};
    return {
      id: String(row.id),
      actor_email: typeof d.actor_email === "string" ? d.actor_email : null,
      action: row.event_type,
      entity_id:
        typeof d.control_key === "string"
          ? d.control_key
          : typeof d.entity_id === "string"
            ? d.entity_id
            : "",
      details: d,
      created_at: row.created_at,
    };
  });
}

/**
 * GET /api/admin/controls
 * - With `?public=1`: returns public-safe boolean storefront flags ONLY (no Admin internals).
 * - Otherwise: requires active Admin session and returns all 46 feature controls,
 *   storage health status, and recent audit history.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("public") === "1") {
      const flags = await getPublicFeatureFlags();
      return NextResponse.json({ success: true, flags }, { headers: NO_STORE });
    }

    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503, headers: NO_STORE }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status || 403, headers: NO_STORE }
      );
    }

    const { records, map, migrationPending, storageMode, dedicatedTablePending } =
      await getFeatureControls({ bypassCache: true });

    const auditLogs = await loadRecentControlAuditLogs();

    return NextResponse.json(
      {
        success: true,
        controls: records,
        controlMap: map,
        migrationPending,
        storageMode,
        dedicatedTablePending,
        auditLogs,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("ADMIN CONTROLS GET ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to load feature controls." },
      { status: 500, headers: NO_STORE }
    );
  }
}

/**
 * PATCH /api/admin/controls
 * Updates one or more centralized Admin ON/OFF feature controls with database-backed
 * Admin RBAC verification, persistence confirmation, and immutable audit trail logging.
 */
export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503, headers: NO_STORE }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status || 403, headers: NO_STORE }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "Invalid request payload." },
        { status: 400, headers: NO_STORE }
      );
    }

    const updatesInput: Array<{
      control_key: string;
      is_enabled: boolean;
      config_json?: Record<string, unknown>;
    }> = Array.isArray((body as { updates?: unknown }).updates)
      ? (
          body as {
            updates: Array<{
              control_key: string;
              is_enabled: boolean;
              config_json?: Record<string, unknown>;
            }>;
          }
        ).updates
      : [
          {
            control_key: String((body as { control_key?: unknown }).control_key || ""),
            is_enabled: Boolean((body as { is_enabled?: unknown }).is_enabled),
            config_json:
              (body as { config_json?: unknown }).config_json &&
              typeof (body as { config_json?: unknown }).config_json === "object"
                ? ((body as { config_json: Record<string, unknown> }).config_json)
                : undefined,
          },
        ];

    if (updatesInput.length === 0 || updatesInput.length > 50) {
      return NextResponse.json(
        { success: false, error: "Provide between 1 and 50 control updates." },
        { status: 400, headers: NO_STORE }
      );
    }

    for (const item of updatesInput) {
      if (!isValidFeatureControlKey(String(item.control_key || ""))) {
        return NextResponse.json(
          {
            success: false,
            error: `Invalid control key: ${String(item.control_key || "(empty)")}`,
          },
          { status: 400, headers: NO_STORE }
        );
      }
      if (typeof item.is_enabled !== "boolean") {
        return NextResponse.json(
          {
            success: false,
            error: `Control "${item.control_key}" requires a boolean is_enabled value.`,
          },
          { status: 400, headers: NO_STORE }
        );
      }
    }

    const updatedRecords = [];
    for (const item of updatesInput) {
      const res = await updateFeatureControl({
        controlKey: item.control_key as FeatureControlKey,
        isEnabled: item.is_enabled,
        adminUserId: auth.user.id,
        adminEmail: auth.user.email ?? null,
        configJson: item.config_json,
      });

      if (!res.success) {
        return NextResponse.json(
          {
            success: false,
            error: res.error || "Failed to update feature control.",
            migrationPending: Boolean(res.migrationPending),
          },
          { status: res.migrationPending ? 503 : 400, headers: NO_STORE }
        );
      }
      if (res.record) updatedRecords.push(res.record);
    }

    const { records, map, storageMode, dedicatedTablePending } =
      await getFeatureControls({ bypassCache: true });
    const auditLogs = await loadRecentControlAuditLogs();

    return NextResponse.json(
      {
        success: true,
        updated: updatedRecords,
        controls: records,
        controlMap: map,
        storageMode,
        dedicatedTablePending,
        auditLogs,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("ADMIN CONTROLS PATCH ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to save feature control changes." },
      { status: 500, headers: NO_STORE }
    );
  }
}
