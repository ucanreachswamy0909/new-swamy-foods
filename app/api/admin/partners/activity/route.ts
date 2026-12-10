import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { sanitizeAuditDetails } from "@/lib/partner-kyc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205" || String(error.message || "").toLowerCase().includes("does not exist");
}

/**
 * GET /api/admin/partners/activity
 * Filterable immutable Partner Activity Timeline for Admin.
 * Supports query params: `partner_user_id`, `event_type`, `actor_role`, `from`, `to`, `q`, `limit`, `offset`.
 */
export async function GET(request: Request) {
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

  const url = new URL(request.url);
  const partnerUserId = url.searchParams.get("partner_user_id")?.trim() || "";
  const eventType = url.searchParams.get("event_type")?.trim() || "";
  const actorRole = url.searchParams.get("actor_role")?.trim() || "";
  const from = url.searchParams.get("from")?.trim() || "";
  const to = url.searchParams.get("to")?.trim() || "";
  const q = url.searchParams.get("q")?.trim().toLowerCase() || "";
  const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") || 100)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));

  let query = supabaseAdmin
    .from("sf_partner_activity_logs")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (partnerUserId) query = query.eq("partner_user_id", partnerUserId);
  if (eventType) query = query.eq("event_type", eventType);
  if (actorRole) query = query.eq("actor_role", actorRole);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);

  const { data, error, count } = await query;

  if (error) {
    if (isMissingRelationError(error)) {
      // Graceful fallback to sf_audit_events partner records if migration pending
      const { data: fallbackAudit } = await supabaseAdmin
        .from("sf_audit_events")
        .select("id, user_id, event_type, route, details, ip_address, created_at")
        .order("created_at", { ascending: false })
        .limit(100);

      const mapped = (fallbackAudit || [])
        .filter((ev) => String(ev.event_type || "").includes("partner") || String(ev.route || "").includes("partner"))
        .map((ev) => {
          const d =
            ev.details && typeof ev.details === "object"
              ? sanitizeAuditDetails(ev.details)
              : {};
          return {
            id: String(ev.id),
            partner_user_id: String(d.partner_user_id || ev.user_id || ""),
            actor_role: String(d.actor_role || "system"),
            actor_email: typeof d.actor_email === "string" ? d.actor_email : null,
            event_type: String(ev.event_type || ""),
            entity_type: typeof d.entity_type === "string" ? d.entity_type : "sf_partners",
            entity_id: typeof d.entity_id === "string" ? d.entity_id : null,
            summary:
              typeof d.summary === "string"
                ? d.summary
                : String(ev.event_type || "").replace(/_/g, " "),
            details: d,
            ip_address: ev.ip_address || null,
            created_at: ev.created_at,
          };
        });

      return NextResponse.json(
        {
          success: true,
          activities: mapped,
          total: mapped.length,
          migrationPending: true,
        },
        { headers: NO_STORE }
      );
    }

    return NextResponse.json(
      { success: false, error: "Unable to load partner activity timeline." },
      { status: 503, headers: NO_STORE }
    );
  }

  let rows = (data || []).map((row) => ({
    ...row,
    details: sanitizeAuditDetails(row.details || {}),
  }));

  if (q) {
    rows = rows.filter((r) =>
      [r.event_type, r.summary, r.actor_email, r.partner_user_id, r.entity_id]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }

  return NextResponse.json(
    {
      success: true,
      activities: rows,
      total: count ?? rows.length,
      migrationPending: false,
    },
    { headers: NO_STORE }
  );
}
