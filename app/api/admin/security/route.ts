import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  createPartnerNotification,
  extractRequestIp,
  logPartnerActivity,
  sanitizeAuditDetails,
} from "@/lib/partner-kyc";
import {
  isValidPrivacyEnforcementAction,
  SELLER_DATA_PROTECTION_POLICY_VERSION,
  SELLER_PRIVACY_EVENT_TYPES,
  type PrivacyEnforcementAction,
} from "@/lib/customer-privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationOrColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find")
  );
}

/**
 * GET /api/admin/security
 * Admin-only Marketplace Customer Data Protection & Security Centre API.
 * Strictly guarded by `requireAdmin(request)`. Never accessible to sellers or customers.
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

  const privacyEventList = [...SELLER_PRIVACY_EVENT_TYPES];

  const [activityRes, auditFallbackRes, partnersResInitial, incidentsRes] =
    await Promise.all([
      supabaseAdmin
        .from("sf_partner_activity_logs")
        .select(
          "id, partner_user_id, partner_id, actor_role, actor_email, event_type, entity_type, entity_id, summary, details, ip_address, created_at"
        )
        .in("event_type", privacyEventList)
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseAdmin
        .from("sf_audit_events")
        .select("id, user_id, event_type, route, details, ip_address, created_at")
        .in("event_type", privacyEventList)
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseAdmin
        .from("sf_partners")
        .select(
          "id, user_id, business_name, owner_name, status, allow_login, allow_product_sales, verification_details, data_protection_policy_version, data_protection_accepted_at, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(300),
      supabaseAdmin
        .from("sf_partner_privacy_incidents")
        .select(
          "id, partner_user_id, partner_id, action_taken, severity, reason, evidence_summary, related_order_id, actor_admin_email, status, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

  let partnersData: Array<Record<string, unknown>> =
    !partnersResInitial.error && Array.isArray(partnersResInitial.data)
      ? (partnersResInitial.data as unknown as Array<Record<string, unknown>>)
      : [];

  // Fallback if 20261207 additive columns on sf_partners are pending migration
  if (partnersResInitial.error && isMissingRelationOrColumnError(partnersResInitial.error)) {
    const fb = await supabaseAdmin
      .from("sf_partners")
      .select(
        "id, user_id, business_name, owner_name, status, allow_login, allow_product_sales, verification_details, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(300);
    if (!fb.error && Array.isArray(fb.data)) {
      partnersData = fb.data as unknown as Array<Record<string, unknown>>;
    }
  }

  const usePartnerActivity = !activityRes.error && Array.isArray(activityRes.data);
  const rawEvents: Array<Record<string, unknown>> = usePartnerActivity
    ? (activityRes.data as Array<Record<string, unknown>>)
    : !auditFallbackRes.error && Array.isArray(auditFallbackRes.data)
      ? (auditFallbackRes.data as Array<Record<string, unknown>>)
      : [];

  const events = rawEvents.map((row) => {
    const safeDetails = sanitizeAuditDetails(row.details || {});
    return {
      id: String(row.id || ""),
      partner_user_id: String(
        row.partner_user_id || safeDetails.partner_user_id || row.user_id || ""
      ),
      actor_email:
        typeof row.actor_email === "string"
          ? row.actor_email
          : typeof safeDetails.actor_email === "string"
            ? safeDetails.actor_email
            : null,
      event_type: String(row.event_type || ""),
      summary:
        typeof row.summary === "string"
          ? row.summary
          : typeof safeDetails.summary === "string"
            ? safeDetails.summary
            : String(row.event_type || "Security event"),
      ip_address: typeof row.ip_address === "string" ? row.ip_address : null,
      details: safeDetails,
      created_at: String(row.created_at || ""),
    };
  });

  // Aggregate security metrics
  let orderAccessEventsCount = 0;
  let unauthorizedAccessCount = 0;
  let suspiciousBulkEventsCount = 0;
  const attemptsBySeller = new Map<
    string,
    { partner_user_id: string; actor_email: string | null; attempts: number }
  >();

  for (const ev of events) {
    if (ev.event_type === "partner_orders_viewed") {
      orderAccessEventsCount += 1;
    } else if (ev.event_type === "partner_unauthorized_order_access") {
      unauthorizedAccessCount += 1;
      const key = ev.partner_user_id || ev.actor_email || "unknown";
      const existing = attemptsBySeller.get(key) || {
        partner_user_id: ev.partner_user_id,
        actor_email: ev.actor_email,
        attempts: 0,
      };
      existing.attempts += 1;
      if (!existing.actor_email && ev.actor_email) {
        existing.actor_email = ev.actor_email;
      }
      attemptsBySeller.set(key, existing);
    } else if (ev.event_type === "partner_suspicious_bulk_access") {
      suspiciousBulkEventsCount += 1;
    }
  }

  const repeated403Sellers = Array.from(attemptsBySeller.values())
    .filter((entry) => entry.attempts >= 3)
    .sort((a, b) => b.attempts - a.attempts);

  // Build seller agreement acceptance table (supports both additive columns and verification_details JSONB)
  const partnerAgreements = partnersData.map((p) => {
    const vd =
      p.verification_details && typeof p.verification_details === "object"
        ? (p.verification_details as Record<string, unknown>)
        : {};
    const version =
      (typeof p.data_protection_policy_version === "string" &&
        p.data_protection_policy_version) ||
      (typeof vd.data_protection_policy_version === "string" &&
        vd.data_protection_policy_version) ||
      null;
    const acceptedAt =
      (typeof p.data_protection_accepted_at === "string" &&
        p.data_protection_accepted_at) ||
      (typeof vd.data_protection_accepted_at === "string" &&
        vd.data_protection_accepted_at) ||
      null;
    const accepted = Boolean(version || acceptedAt || vd.data_protection_accepted === true);

    return {
      partner_id: String(p.id || ""),
      partner_user_id: String(p.user_id || ""),
      business_name: String(p.business_name || "Business Partner"),
      owner_name: String(p.owner_name || ""),
      status: String(p.status || "pending_approval"),
      allow_login: p.allow_login !== false,
      allow_product_sales: p.allow_product_sales === true,
      agreement_accepted: accepted,
      policy_version: version,
      accepted_at: acceptedAt,
    };
  });

  const agreementAcceptedCount = partnerAgreements.filter(
    (p) => p.agreement_accepted
  ).length;
  const agreementPendingCount = partnerAgreements.length - agreementAcceptedCount;

  // Load enforcement incidents (graceful fallback to audit events if table not yet migrated)
  const incidentsTablePending = isMissingRelationOrColumnError(incidentsRes.error);
  const incidents =
    !incidentsRes.error && Array.isArray(incidentsRes.data)
      ? (incidentsRes.data as Array<Record<string, unknown>>).map((row) => ({
          id: String(row.id || ""),
          partner_user_id: String(row.partner_user_id || ""),
          action_taken: String(row.action_taken || "warning"),
          severity: String(row.severity || "medium"),
          reason: String(row.reason || ""),
          evidence_summary:
            typeof row.evidence_summary === "string" ? row.evidence_summary : null,
          related_order_id:
            typeof row.related_order_id === "string" ? row.related_order_id : null,
          actor_admin_email:
            typeof row.actor_admin_email === "string" ? row.actor_admin_email : null,
          status: String(row.status || "recorded"),
          created_at: String(row.created_at || ""),
        }))
      : events
          .filter((e) => e.event_type === "admin_privacy_enforcement_action")
          .map((e) => ({
            id: e.id,
            partner_user_id: e.partner_user_id,
            action_taken: String(e.details.action_taken || "warning"),
            severity: String(e.details.severity || "medium"),
            reason: String(e.details.reason || e.summary),
            evidence_summary:
              typeof e.details.evidence_summary === "string"
                ? e.details.evidence_summary
                : null,
            related_order_id:
              typeof e.details.related_order_id === "string"
                ? e.details.related_order_id
                : null,
            actor_admin_email: e.actor_email,
            status: "recorded",
            created_at: e.created_at,
          }));

  return NextResponse.json(
    {
      success: true,
      currentPolicyVersion: SELLER_DATA_PROTECTION_POLICY_VERSION,
      summary: {
        orderAccessEventsCount,
        unauthorizedAccessCount,
        repeated403Count: repeated403Sellers.length,
        suspiciousBulkEventsCount,
        privacyIncidentsCount: incidents.length,
        totalPartners: partnerAgreements.length,
        agreementAcceptedCount,
        agreementPendingCount,
      },
      repeated403Sellers,
      partnerAgreements,
      incidents,
      recentSecurityEvents: events.slice(0, 60),
      incidentsTablePending,
    },
    { headers: NO_STORE }
  );
}

/**
 * POST /api/admin/security
 * Records a proportionate, evidence-based Seller Customer-Data Protection enforcement
 * action: `warning` -> `investigation` -> `suspension` -> `termination`.
 */
export async function POST(request: Request) {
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

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400, headers: NO_STORE }
    );
  }

  const partnerUserId = String(body.partner_user_id || "").trim();
  const action = String(body.action || "").trim().toLowerCase();
  const reason = String(body.reason || "").trim().slice(0, 800);
  const evidenceSummary =
    typeof body.evidence_summary === "string"
      ? body.evidence_summary.trim().slice(0, 800) || null
      : null;
  const relatedOrderId =
    typeof body.related_order_id === "string"
      ? body.related_order_id.trim().slice(0, 80) || null
      : null;

  if (!partnerUserId) {
    return NextResponse.json(
      { success: false, error: "Select a Business Partner before recording an action." },
      { status: 400, headers: NO_STORE }
    );
  }
  if (!isValidPrivacyEnforcementAction(action)) {
    return NextResponse.json(
      {
        success: false,
        error: "Action must be one of: warning, investigation, suspension, termination.",
      },
      { status: 400, headers: NO_STORE }
    );
  }
  if (reason.length < 10) {
    return NextResponse.json(
      {
        success: false,
        error: "Please enter a clear, evidence-based reason (at least 10 characters).",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const { data: partnerRec } = await supabaseAdmin
    .from("sf_partners")
    .select("id, user_id, business_name, status, admin_notes")
    .eq("user_id", partnerUserId)
    .maybeSingle();

  const businessName = String(partnerRec?.business_name || "Business Partner");
  const nowIso = new Date().toISOString();
  const severity: "low" | "medium" | "high" | "critical" =
    action === "termination"
      ? "critical"
      : action === "suspension"
        ? "high"
        : action === "investigation"
          ? "medium"
          : "low";

  // Persist structured incident record (best-effort if 20261207 table is pending migration)
  let incidentRecordId: string | null = null;
  let incidentsTablePending = false;
  const { data: insertedIncident, error: incErr } = await supabaseAdmin
    .from("sf_partner_privacy_incidents")
    .insert({
      partner_user_id: partnerUserId,
      partner_id: partnerRec?.id ? String(partnerRec.id) : null,
      action_taken: action as PrivacyEnforcementAction,
      severity,
      reason,
      evidence_summary: evidenceSummary,
      related_order_id: relatedOrderId,
      actor_admin_id: auth.user.id,
      actor_admin_email: auth.user.email || null,
      status: action === "investigation" ? "open" : "enforced",
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("id")
    .maybeSingle();

  if (incErr) {
    if (isMissingRelationOrColumnError(incErr)) {
      incidentsTablePending = true;
    } else {
      console.error("[ADMIN SECURITY INCIDENT INSERT] Failed:", incErr.message);
    }
  } else if (insertedIncident?.id) {
    incidentRecordId = String(insertedIncident.id);
  }

  // Proportionate account restriction ONLY for suspension / termination
  let accountRestricted = false;
  if (action === "suspension" || action === "termination") {
    const existingNotes =
      typeof partnerRec?.admin_notes === "string" && partnerRec.admin_notes.trim()
        ? `${partnerRec.admin_notes.trim()}\n`
        : "";
    const enforcementTag = `[${nowIso.slice(0, 10)}] PRIVACY ${action.toUpperCase()}: ${reason}`;

    if (partnerRec?.id) {
      const restrictionPatch = {
        status: "suspended",
        allow_login: false,
        allow_document_submission: false,
        allow_product_sales: false,
        allow_product_submission: false,
        admin_notes: `${existingNotes}${enforcementTag}`.slice(0, 2000),
        updated_at: nowIso,
      };
      const { error: restrictErr } = await supabaseAdmin
        .from("sf_partners")
        .update(restrictionPatch)
        .eq("id", partnerRec.id);

      if (restrictErr && isMissingRelationOrColumnError(restrictErr)) {
        await supabaseAdmin
          .from("sf_partners")
          .update({
            status: "suspended",
            allow_login: false,
            allow_product_sales: false,
            allow_product_submission: false,
            admin_notes: `${existingNotes}${enforcementTag}`.slice(0, 2000),
            updated_at: nowIso,
          })
          .eq("id", partnerRec.id);
      }
    }

    await supabaseAdmin
      .from("sf_profiles")
      .update({
        is_active: false,
        updated_at: nowIso,
      })
      .eq("user_id", partnerUserId)
      .eq("role", "business_partner");

    accountRestricted = true;
  }

  const notificationTitles: Record<PrivacyEnforcementAction, string> = {
    warning: "Compliance Warning — Customer Data Protection Policy",
    investigation: "Compliance Review Opened — Customer Data Protection",
    suspension: "Partner Account Suspended — Data Protection Enforcement",
    termination: "Partner Account Terminated — Data Protection Enforcement",
  };

  await Promise.all([
    createPartnerNotification({
      partnerUserId,
      category: "compliance_enforcement",
      title: notificationTitles[action],
      message: `${reason} Policy reference: ${SELLER_DATA_PROTECTION_POLICY_VERSION}. Contact SWAMY FOODS Admin Support to respond or appeal with evidence.`,
      actionUrl: "/partner",
      metadata: {
        action_taken: action,
        policy_version: SELLER_DATA_PROTECTION_POLICY_VERSION,
        related_order_id: relatedOrderId,
      },
    }),
    logPartnerActivity({
      partnerUserId,
      partnerId: partnerRec?.id ? String(partnerRec.id) : null,
      actorUserId: auth.user.id,
      actorRole: "admin",
      actorEmail: auth.user.email || null,
      eventType: "admin_privacy_enforcement_action",
      entityType: "sf_partner_privacy_incidents",
      entityId: incidentRecordId || partnerUserId,
      summary: `Admin recorded privacy enforcement (${action.toUpperCase()}) for ${businessName}.`,
      details: {
        action_taken: action,
        severity,
        reason,
        evidence_summary: evidenceSummary,
        related_order_id: relatedOrderId,
        account_restricted: accountRestricted,
        policy_version: SELLER_DATA_PROTECTION_POLICY_VERSION,
      },
      route: "/api/admin/security",
      ipAddress: extractRequestIp(request),
      userAgent: request.headers.get("user-agent"),
    }),
  ]);

  return NextResponse.json(
    {
      success: true,
      incidentId: incidentRecordId,
      action,
      accountRestricted,
      incidentsTablePending,
      message: `Recorded ${action} for ${businessName}.${
        accountRestricted
          ? " Partner login and live product sales have been disabled immediately."
          : ""
      }`,
    },
    { status: 201, headers: NO_STORE }
  );
}
