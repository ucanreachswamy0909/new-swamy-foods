import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { sanitizeAuditDetails } from "@/lib/partner-kyc";
import { SELLER_PRIVACY_EVENT_TYPES } from "@/lib/customer-privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/admin/audit
 * Filterable Audit Log viewer backed by `public.sf_audit_events` (real schema:
 * id, user_id, event_type, route, details, ip_address, user_agent, city, region, country, created_at).
 * Filters: `user_id`, `role`, `event_type`, `from`, `to`, `q`, `limit`, `offset`.
 * All secrets, tokens, passwords, and raw Aadhaar patterns are redacted before returning.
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
  const source = (url.searchParams.get("source")?.trim().toLowerCase() || "audit") as
    | "audit"
    | "partner_activity";
  const userId = url.searchParams.get("user_id")?.trim() || "";
  const roleFilter = url.searchParams.get("role")?.trim().toLowerCase() || "";
  const eventType = url.searchParams.get("event_type")?.trim() || "";
  const preset = url.searchParams.get("preset")?.trim().toLowerCase() || "";
  const from = url.searchParams.get("from")?.trim() || "";
  const to = url.searchParams.get("to")?.trim() || "";
  const q = url.searchParams.get("q")?.trim().toLowerCase() || "";
  const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") || 100)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
  const privacyEventTypes = [...SELLER_PRIVACY_EVENT_TYPES];

  if (source === "partner_activity") {
    let pQuery = supabaseAdmin
      .from("sf_partner_activity_logs")
      .select(
        "id, partner_user_id, partner_id, actor_user_id, actor_role, actor_email, event_type, entity_type, entity_id, summary, details, ip_address, created_at",
        { count: "exact" }
      )
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (userId) pQuery = pQuery.eq("partner_user_id", userId);
    if (eventType) pQuery = pQuery.eq("event_type", eventType);
    else if (preset === "privacy_security") pQuery = pQuery.in("event_type", privacyEventTypes);
    if (from) pQuery = pQuery.gte("created_at", from);
    if (to) pQuery = pQuery.lte("created_at", to);

    const { data: pData, error: pErr, count: pCount } = await pQuery;
    if (pErr) {
      const code = String(pErr.code || "").toUpperCase();
      if (code === "42P01" || code === "PGRST205") {
        return NextResponse.json(
          { success: true, source, events: [], total: 0, eventTypes: [], migrationPending: true },
          { headers: NO_STORE }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to load partner activity logs." },
        { status: 503, headers: NO_STORE }
      );
    }

    let partnerEvents = (pData || []).map((row) => {
      const safeDetails = sanitizeAuditDetails(row.details || {});
      return {
        id: String(row.id),
        user_id: row.partner_user_id ? String(row.partner_user_id) : null,
        actor_email: row.actor_email ? String(row.actor_email) : null,
        actor_label:
          (row.actor_email ? String(row.actor_email) : null) ||
          (row.partner_user_id ? String(row.partner_user_id).slice(0, 12) : "Partner"),
        actor_role: String(row.actor_role || "business_partner"),
        event_type: String(row.event_type || ""),
        route: row.entity_type ? String(row.entity_type) : "partner_activity",
        ip_address: row.ip_address ? String(row.ip_address) : null,
        location: null,
        summary: row.summary ? String(row.summary) : null,
        details: safeDetails,
        created_at: String(row.created_at),
      };
    });

    if (roleFilter) {
      partnerEvents = partnerEvents.filter((e) => e.actor_role.toLowerCase() === roleFilter);
    }
    if (q) {
      partnerEvents = partnerEvents.filter((e) =>
        [
          e.event_type,
          e.actor_label,
          e.actor_role,
          e.route,
          e.summary,
          e.user_id,
          JSON.stringify(e.details),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q)
      );
    }

    const pEventTypes = Array.from(new Set(partnerEvents.map((e) => e.event_type))).sort();
    return NextResponse.json(
      {
        success: true,
        source,
        events: partnerEvents,
        total: pCount ?? partnerEvents.length,
        eventTypes: pEventTypes,
      },
      { headers: NO_STORE }
    );
  }

  let query = supabaseAdmin
    .from("sf_audit_events")
    .select(
      "id, user_id, event_type, route, details, ip_address, user_agent, city, region, country, created_at",
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (userId) query = query.eq("user_id", userId);
  if (eventType) query = query.eq("event_type", eventType);
  else if (preset === "privacy_security") query = query.in("event_type", privacyEventTypes);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);

  const [{ data, error, count }, profilesRes] = await Promise.all([
    query,
    supabaseAdmin
      .from("sf_profiles")
      .select("user_id, full_name, role, business_name")
      .limit(1000),
  ]);

  if (error) {
    console.error("ADMIN AUDIT GET ERROR:", error.message);
    return NextResponse.json(
      { success: false, error: "Unable to load audit logs." },
      { status: 503, headers: NO_STORE }
    );
  }

  const profileMap = new Map<
    string,
    { full_name: string | null; role: string; business_name: string | null }
  >();
  if (!profilesRes.error && Array.isArray(profilesRes.data)) {
    for (const p of profilesRes.data) {
      profileMap.set(String(p.user_id), {
        full_name: p.full_name ? String(p.full_name) : null,
        role: String(p.role || "retail"),
        business_name: p.business_name ? String(p.business_name) : null,
      });
    }
  }

  let events = (data || []).map((row) => {
    const safeDetails = sanitizeAuditDetails(row.details || {});
    const prof = row.user_id ? profileMap.get(String(row.user_id)) : undefined;
    const resolvedRole = String(safeDetails.actor_role || prof?.role || (row.user_id ? "user" : "guest"));
    const actorEmail =
      typeof safeDetails.actor_email === "string" && safeDetails.actor_email
        ? safeDetails.actor_email
        : null;
    const actorLabel =
      actorEmail ||
      prof?.full_name ||
      prof?.business_name ||
      (row.user_id ? String(row.user_id).slice(0, 12) : "Guest");
    const summaryText =
      typeof safeDetails.summary === "string" && safeDetails.summary
        ? safeDetails.summary
        : null;

    return {
      id: String(row.id),
      user_id: row.user_id ? String(row.user_id) : null,
      actor_email: actorEmail,
      actor_label: actorLabel,
      actor_role: resolvedRole,
      event_type: String(row.event_type || ""),
      route: row.route ? String(row.route) : null,
      ip_address: row.ip_address ? String(row.ip_address) : null,
      location: [row.city, row.region, row.country].filter(Boolean).join(", ") || null,
      summary: summaryText,
      details: safeDetails,
      created_at: String(row.created_at),
    };
  });

  if (roleFilter) {
    events = events.filter((e) => e.actor_role.toLowerCase() === roleFilter);
  }
  if (q) {
    events = events.filter((e) =>
      [e.event_type, e.actor_label, e.actor_role, e.route, e.ip_address, e.user_id, JSON.stringify(e.details)]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }

  const eventTypes = Array.from(new Set(events.map((e) => e.event_type))).sort();

  return NextResponse.json(
    {
      success: true,
      source,
      events,
      total: count ?? events.length,
      eventTypes,
    },
    { headers: NO_STORE }
  );
}
