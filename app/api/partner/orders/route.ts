import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";
import { checkFeatureGate } from "@/lib/feature-controls";
import {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
} from "@/lib/rate-limit";
import {
  canPartnerTransitionSuborderStatus,
  computeCombinedMultiSellerOrderStatus,
  verifyPartnerSuborderOwnership,
} from "@/lib/multi-seller-orders";
import {
  createAdminNotification,
  extractRequestIp,
  logPartnerActivity,
} from "@/lib/partner-kyc";
import {
  notifySellerSuborderWhatsapp,
  notifyShippingUpdateWhatsapp,
  resolveUserWhatsappContact,
} from "@/lib/notifications/whatsapp-service";
import {
  isSelfShipTransitionEnabled,
  parseSellerOrdersPagination,
  SELLER_DATA_PROTECTION_POLICY_VERSION,
  SELLER_SAFE_SUBORDER_COLUMNS,
  SELLER_SAFE_SUBORDER_COLUMNS_LEGACY,
  serializeSellerDeliverySummary,
  serializeSellerSuborder,
} from "@/lib/customer-privacy";
import {
  assertSellerPayloadContainsNoPii,
  buildCanonicalShipmentRecord,
  getSellerShipmentFromOrderDetails,
  pickActiveOrLatestShipmentRow,
  serializeShipmentForSeller,
} from "@/lib/shipment-fulfillment";
import {
  notifyCustomerOrderDelivered,
  notifyCustomerOrderShipped,
  notifySellerShipmentStatusUpdate,
} from "@/lib/whatsapp-notifications";
import {
  notifyOrderStatusSms,
  notifyShippingUpdateSms,
} from "@/lib/notifications/sms-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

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

function sanitizeTrackingUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function authenticateApprovedPartner(request: Request) {
  const gate = await checkFeatureGate(
    ["marketplace_enabled", "partner_login_enabled"],
    "The Business Partner Portal is currently paused by the administrator."
  );
  if (!gate.allowed) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: gate.error, blockedBy: gate.blockedBy },
        { status: 403, headers: NO_STORE }
      ),
    };
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: verified.error || "Sign in required." },
        { status: 401, headers: NO_STORE }
      ),
    };
  }

  const profile = await getRole(verified.user.id);
  if (!profile || profile.role !== "business_partner") {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: "Active Business Partner account required." },
        { status: 403, headers: NO_STORE }
      ),
    };
  }

  const { data: partnerRec, error: partnerErr } = await supabaseAdmin
    .from("sf_partners")
    .select("id, user_id, business_name, status, allow_login")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  if (partnerErr && !isMissingTableError(partnerErr)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          success: false,
          error: "Unable to verify Business Partner approval status.",
        },
        { status: 503, headers: NO_STORE }
      ),
    };
  }

  // Strictly reject missing partner records as well as unapproved or login-disabled sellers
  if (
    !partnerErr &&
    (!partnerRec ||
      partnerRec.status !== "approved" ||
      partnerRec.allow_login === false)
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          success: false,
          error: "Only approved active Business Partners can manage orders.",
        },
        { status: 403, headers: NO_STORE }
      ),
    };
  }

  return {
    ok: true as const,
    user: verified.user,
    profile,
    partner: partnerRec,
  };
}

/**
 * GET /api/partner/orders
 * Returns strictly the signed-in Business Partner's own isolated suborders through a
 * server-side allowlist serializer.
 *
 * Customer Data Protection Guarantees:
 * - NEVER selects or returns customer mobile numbers, emails, account IDs, or payment IDs.
 * - NEVER uses `select('*')` or returns raw parent order rows.
 * - Enforces validated pagination (`limit <= 50`), per-seller rate limiting, and audit
 *   logging for suspicious bulk probes or repeated high-frequency reads.
 * - Hides street addresses by default (platform-managed Shiprocket mode); only shows
 *   dispatch address for active unshipped non-Shiprocket orders when temporary
 *   `SELLER_SELF_SHIP_TRANSITION_ENABLED=true` is explicitly configured.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await authenticateApprovedPartner(request);
  if (!auth.ok) return auth.response;

  const partnerUserId = auth.user.id;
  const ipAddress = extractRequestIp(request);
  const userAgent = request.headers.get("user-agent");

  // Per-seller rate limit to prevent bulk scraping / automated extraction
  const rate = checkRateLimit({
    key: buildAuthenticatedRateLimitKey("partner_orders_get", partnerUserId),
    limit: 30,
    windowMs: 5 * 60_000,
  });

  if (!rate.allowed) {
    await Promise.all([
      logPartnerActivity({
        partnerUserId,
        partnerId: auth.partner?.id ? String(auth.partner.id) : null,
        actorUserId: partnerUserId,
        actorRole: "business_partner",
        actorEmail: auth.user.email || null,
        eventType: "partner_suspicious_bulk_access",
        entityType: "sf_seller_suborders",
        summary: `Seller exceeded order list rate limit (HTTP 429; retry after ${rate.retryAfterSeconds}s).`,
        details: {
          reason: "rate_limit_exceeded",
          retry_after_seconds: rate.retryAfterSeconds,
          business_name: auth.partner?.business_name || null,
        },
        route: "/api/partner/orders",
        ipAddress,
        userAgent,
      }),
      createAdminNotification({
        category: "security_event",
        severity: "warning",
        title: "Suspicious Bulk Order Access Rate-Limited",
        message: `${String(auth.partner?.business_name || auth.user.email || partnerUserId.slice(0, 8))} exceeded the seller order API rate limit and was blocked with HTTP 429.`,
        actionUrl: "/admin?tab=audit",
        entityType: "sf_partners",
        entityId: auth.partner?.id ? String(auth.partner.id) : partnerUserId,
        metadata: {
          partner_user_id: partnerUserId,
          event_type: "partner_suspicious_bulk_access",
          retry_after_seconds: rate.retryAfterSeconds,
        },
      }),
    ]);

    return NextResponse.json(
      {
        success: false,
        error: `Too many order list requests. Please wait ${rate.retryAfterSeconds}s and try again.`,
      },
      {
        status: 429,
        headers: {
          ...NO_STORE,
          "Retry-After": String(rate.retryAfterSeconds),
        },
      }
    );
  }

  const url = new URL(request.url);
  const pagination = parseSellerOrdersPagination(url.searchParams);

  // Flag & alert on suspiciously large limit/offset scraping probes
  if (pagination.suspiciousBulkProbe) {
    await Promise.all([
      logPartnerActivity({
        partnerUserId,
        partnerId: auth.partner?.id ? String(auth.partner.id) : null,
        actorUserId: partnerUserId,
        actorRole: "business_partner",
        actorEmail: auth.user.email || null,
        eventType: "partner_suspicious_bulk_access",
        entityType: "sf_seller_suborders",
        summary: `Suspicious bulk pagination probe detected on seller orders: ${pagination.suspiciousReason}.`,
        details: {
          reason: "suspicious_bulk_probe",
          requested_limit: pagination.requestedLimit,
          applied_limit: pagination.limit,
          applied_offset: pagination.offset,
          business_name: auth.partner?.business_name || null,
        },
        route: "/api/partner/orders",
        ipAddress,
        userAgent,
      }),
      createAdminNotification({
        category: "security_event",
        severity: "warning",
        title: "Suspicious Bulk Seller Order Probe Detected",
        message: `${String(auth.partner?.business_name || auth.user.email || partnerUserId.slice(0, 8))}: ${pagination.suspiciousReason}.`,
        actionUrl: "/admin?tab=audit",
        entityType: "sf_partners",
        entityId: auth.partner?.id ? String(auth.partner.id) : partnerUserId,
        metadata: {
          partner_user_id: partnerUserId,
          requested_limit: pagination.requestedLimit,
          applied_limit: pagination.limit,
        },
      }),
    ]);
  }

  let { data: suborders, error } = await supabaseAdmin
    .from("sf_seller_suborders")
    .select(SELLER_SAFE_SUBORDER_COLUMNS)
    .eq("seller_user_id", partnerUserId)
    .order("created_at", { ascending: false })
    .range(pagination.offset, pagination.offset + pagination.limit);

  // Graceful fallback if additive pricing/acceptance columns are pending migration
  if (error && isMissingColumnError(error)) {
    const fb = await supabaseAdmin
      .from("sf_seller_suborders")
      .select(SELLER_SAFE_SUBORDER_COLUMNS_LEGACY)
      .eq("seller_user_id", partnerUserId)
      .order("created_at", { ascending: false })
      .range(pagination.offset, pagination.offset + pagination.limit);
    suborders = fb.data as typeof suborders;
    error = fb.error;
  }

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          success: true,
          suborders: [],
          pagination: {
            limit: pagination.limit,
            offset: pagination.offset,
            returned: 0,
            hasMore: false,
          },
          privacyPolicyVersion: SELLER_DATA_PROTECTION_POLICY_VERSION,
          fulfillmentMode: isSelfShipTransitionEnabled()
            ? "self_ship_transition"
            : "platform_managed",
          migrationPending: true,
        },
        { headers: NO_STORE }
      );
    }
    console.error("[PARTNER ORDERS GET] Failed:", error.message);
    return NextResponse.json(
      { success: false, error: "Unable to load partner orders." },
      { status: 503, headers: NO_STORE }
    );
  }

  const rawRows = (suborders || []) as unknown as Array<Record<string, unknown>>;
  const hasMore = rawRows.length > pagination.limit;
  const rows = hasMore ? rawRows.slice(0, pagination.limit) : rawRows;

  const parentOrderIds = Array.from(
    new Set(rows.map((r) => String(r.order_id || "")).filter(Boolean))
  );

  const selfShipTransitionEnabled = isSelfShipTransitionEnabled();
  const parentOrderById = new Map<string, Record<string, unknown>>();
  const shipmentBySuborderId = new Map<string, Record<string, unknown>>();
  const shipmentByOrderId = new Map<string, Record<string, unknown>>();
  const siblingCountByOrderId = new Map<string, number>();

  const subIds = rows.map((r) => String(r.id || "")).filter(Boolean);

  if (parentOrderIds.length > 0) {
    // STRICT DATA MINIMIZATION: Never select customer_mobile, customer_email, user_id, or Razorpay payment IDs!
    // Never select private street address unless temporary transition mode is explicitly enabled.
    const parentColumnsProd = selfShipTransitionEnabled
      ? "id, customer_name, customer_address, customer_city, customer_state, customer_pincode, destination_pincode, created_at, shipping_details"
      : "id, customer_name, customer_city, customer_state, customer_pincode, destination_pincode, created_at, shipping_details";
    const parentColumnsLegacy = selfShipTransitionEnabled
      ? "id, customer_name, address, city, state, pincode, created_at"
      : "id, customer_name, city, state, pincode, created_at";

    let parentOrdersRes: {
      data: unknown[] | null;
      error: { message?: string; code?: string } | null;
    } = await supabaseAdmin
      .from("orders")
      .select(parentColumnsProd)
      .in("id", parentOrderIds);

    if (parentOrdersRes.error && isMissingColumnError(parentOrdersRes.error)) {
      parentOrdersRes = await supabaseAdmin
        .from("orders")
        .select(parentColumnsLegacy)
        .in("id", parentOrderIds);
    }

    const [siblingsRes, shipmentsRes] = await Promise.all([
      supabaseAdmin
        .from("sf_seller_suborders")
        .select("id, order_id")
        .in("order_id", parentOrderIds),
      supabaseAdmin
        .from("sf_shipments")
        .select("*")
        .in("order_id", parentOrderIds),
    ]);

    if (!parentOrdersRes.error && Array.isArray(parentOrdersRes.data)) {
      for (const ord of parentOrdersRes.data as unknown as Array<Record<string, unknown>>) {
        parentOrderById.set(String(ord.id), ord);
      }
    }

    if (!siblingsRes.error && Array.isArray(siblingsRes.data)) {
      for (const sib of siblingsRes.data as Array<Record<string, unknown>>) {
        const oid = String(sib.order_id || "");
        if (!oid) continue;
        siblingCountByOrderId.set(oid, (siblingCountByOrderId.get(oid) || 0) + 1);
      }
    }

    if (!shipmentsRes.error && Array.isArray(shipmentsRes.data)) {
      const bySub = new Map<string, Array<Record<string, unknown>>>();
      const byOrd = new Map<string, Array<Record<string, unknown>>>();
      for (const ship of shipmentsRes.data as Array<Record<string, unknown>>) {
        const sid = typeof ship.suborder_id === "string" ? ship.suborder_id : "";
        const oid = String(ship.order_id || "");
        if (sid && subIds.includes(sid)) {
          const list = bySub.get(sid) || [];
          list.push(ship);
          bySub.set(sid, list);
        } else if (oid && !sid) {
          const list = byOrd.get(oid) || [];
          list.push(ship);
          byOrd.set(oid, list);
        }
      }
      for (const [sid, list] of bySub.entries()) {
        const picked = pickActiveOrLatestShipmentRow(list);
        if (picked) shipmentBySuborderId.set(sid, picked);
      }
      for (const [oid, list] of byOrd.entries()) {
        const picked = pickActiveOrLatestShipmentRow(list);
        if (picked) shipmentByOrderId.set(oid, picked);
      }
    }
  }

  const serializedSuborders = rows.map((sub) => {
    const subId = String(sub.id || "");
    const oid = String(sub.order_id || "");
    const parentOrd = parentOrderById.get(oid) || null;
    const isSingleSeller = (siblingCountByOrderId.get(oid) || 1) <= 1;
    const orderDetails =
      parentOrd?.shipping_details && typeof parentOrd.shipping_details === "object"
        ? (parentOrd.shipping_details as Record<string, unknown>)
        : {};

    const sellerShipRow =
      shipmentBySuborderId.get(subId) ||
      (isSingleSeller ? shipmentByOrderId.get(oid) || null : null);
    const sellerDetailsMeta =
      getSellerShipmentFromOrderDetails(orderDetails, subId) ||
      (isSingleSeller ? orderDetails : null);

    const canonicalShipment = buildCanonicalShipmentRecord({
      orderId: oid,
      suborderId: subId,
      sellerUserId: partnerUserId,
      dbRow: sellerShipRow,
      detailsMeta: sellerDetailsMeta,
    });
    const safeShipment = serializeShipmentForSeller(canonicalShipment);

    const delivery = serializeSellerDeliverySummary({
      parentOrder: parentOrd,
      fulfillmentStatus: String(sub.fulfillment_status || "confirmed"),
      platformShipment: safeShipment
        ? {
            shiprocket_shipment_id: safeShipment.shiprocket_shipment_id,
            courier_name: safeShipment.courier_name,
            awb_code: safeShipment.awb_code,
            status: safeShipment.status,
          }
        : null,
      selfShipTransitionEnabled,
    });
    return serializeSellerSuborder(sub, delivery, safeShipment);
  });

  // Record metadata-only seller access audit log (zero customer PII)
  await logPartnerActivity({
    partnerUserId,
    partnerId: auth.partner?.id ? String(auth.partner.id) : null,
    actorUserId: partnerUserId,
    actorRole: "business_partner",
    actorEmail: auth.user.email || null,
    eventType: "partner_orders_viewed",
    entityType: "sf_seller_suborders",
    summary: `Viewed ${serializedSuborders.length} assigned suborder(s) (offset ${pagination.offset}, limit ${pagination.limit}).`,
    details: {
      returned_count: serializedSuborders.length,
      limit: pagination.limit,
      offset: pagination.offset,
      fulfillment_mode: selfShipTransitionEnabled ? "self_ship_transition" : "platform_managed",
      pii_redacted: true,
    },
    route: "/api/partner/orders",
    ipAddress,
    userAgent,
  });

  const responsePayload = {
    success: true,
    suborders: serializedSuborders,
    pagination: {
      limit: pagination.limit,
      offset: pagination.offset,
      returned: serializedSuborders.length,
      hasMore,
    },
    privacyPolicyVersion: SELLER_DATA_PROTECTION_POLICY_VERSION,
    fulfillmentMode: selfShipTransitionEnabled
      ? "self_ship_transition"
      : "platform_managed",
    migrationPending: false,
  };
  assertSellerPayloadContainsNoPii(responsePayload);

  return NextResponse.json(responsePayload, { headers: NO_STORE });
}

/**
 * PATCH /api/partner/orders
 * Handles Business Partner order acceptance (`accepted` / `rejected`) and fulfilment
 * status transitions (`preparing`, `packed`, `ready_to_ship`, `shipped`, `delivered`)
 * strictly on a suborder owned by the authenticated Business Partner.
 *
 * Security Guarantees:
 * - Enforces per-seller mutation rate limiting.
 * - Rejects cross-seller IDOR attempts with HTTP 403 AND immediately logs an immutable
 *   security audit event + Critical Admin Security Alert.
 * - Returns strictly allowlist-serialized suborder fields (never `select('*')`).
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await authenticateApprovedPartner(request);
  if (!auth.ok) return auth.response;

  const ipAddress = extractRequestIp(request);
  const userAgent = request.headers.get("user-agent");

  const rate = checkRateLimit({
    key: buildAuthenticatedRateLimitKey("partner_orders_patch", auth.user.id),
    limit: 40,
    windowMs: 5 * 60_000,
  });

  if (!rate.allowed) {
    await logPartnerActivity({
      partnerUserId: auth.user.id,
      partnerId: auth.partner?.id ? String(auth.partner.id) : null,
      actorUserId: auth.user.id,
      actorRole: "business_partner",
      actorEmail: auth.user.email || null,
      eventType: "partner_suspicious_bulk_access",
      entityType: "sf_seller_suborders",
      summary: `Seller exceeded order update rate limit (HTTP 429).`,
      details: {
        reason: "patch_rate_limit_exceeded",
        retry_after_seconds: rate.retryAfterSeconds,
      },
      route: "/api/partner/orders",
      ipAddress,
      userAgent,
    });
    return NextResponse.json(
      {
        success: false,
        error: `Too many order updates. Please wait ${rate.retryAfterSeconds}s and try again.`,
      },
      {
        status: 429,
        headers: {
          ...NO_STORE,
          "Retry-After": String(rate.retryAfterSeconds),
        },
      }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400, headers: NO_STORE }
    );
  }

  const suborderId = String(body.suborder_id || "").trim();
  if (!suborderId || suborderId.length > 80) {
    return NextResponse.json(
      { success: false, error: "Valid Suborder ID is required." },
      { status: 400, headers: NO_STORE }
    );
  }

  let { data: existing, error: fetchError } = await supabaseAdmin
    .from("sf_seller_suborders")
    .select(SELLER_SAFE_SUBORDER_COLUMNS)
    .eq("id", suborderId)
    .maybeSingle();

  if (fetchError && isMissingColumnError(fetchError)) {
    const fb = await supabaseAdmin
      .from("sf_seller_suborders")
      .select(SELLER_SAFE_SUBORDER_COLUMNS_LEGACY)
      .eq("id", suborderId)
      .maybeSingle();
    existing = fb.data as typeof existing;
    fetchError = fb.error;
  }

  if (fetchError) {
    if (isMissingTableError(fetchError)) {
      return NextResponse.json(
        {
          success: false,
          migrationPending: true,
          error:
            "Seller suborders table is pending migration 20261126_direct_customer_partner_marketplace.sql.",
        },
        { status: 503, headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to load suborder." },
      { status: 503, headers: NO_STORE }
    );
  }

  if (!existing) {
    return NextResponse.json(
      { success: false, error: "Suborder not found." },
      { status: 404, headers: NO_STORE }
    );
  }

  const existingRec = existing as unknown as Record<string, unknown>;

  if (
    !verifyPartnerSuborderOwnership(
      existingRec as { seller_user_id?: string | null },
      auth.user.id
    )
  ) {
    // Track repeated unauthorized cross-seller IDOR probes
    const idorCounter = checkRateLimit({
      key: buildAuthenticatedRateLimitKey("partner_orders_idor_403", auth.user.id),
      limit: 3,
      windowMs: 15 * 60_000,
    });
    const isRepeated = !idorCounter.allowed;

    await Promise.all([
      logPartnerActivity({
        partnerUserId: auth.user.id,
        partnerId: auth.partner?.id ? String(auth.partner.id) : null,
        actorUserId: auth.user.id,
        actorRole: "business_partner",
        actorEmail: auth.user.email || null,
        eventType: "partner_unauthorized_order_access",
        entityType: "sf_seller_suborders",
        entityId: suborderId,
        summary: `Blocked unauthorized cross-seller order access attempt on suborder ${suborderId.slice(0, 12)}${isRepeated ? " (REPEATED 403)" : ""}.`,
        details: {
          attempted_suborder_id: suborderId,
          http_status: 403,
          repeated_403: isRepeated,
          business_name: auth.partner?.business_name || null,
        },
        route: "/api/partner/orders",
        ipAddress,
        userAgent,
      }),
      createAdminNotification({
        category: "security_event",
        severity: "critical",
        title: isRepeated
          ? "REPEATED Unauthorized Cross-Seller Order Access (403)"
          : "Unauthorized Cross-Seller Order Access Blocked (403)",
        message: `${String(auth.partner?.business_name || auth.user.email || auth.user.id.slice(0, 8))} attempted to modify a suborder belonging to another seller. Access was rejected with HTTP 403.`,
        actionUrl: "/admin?tab=audit",
        entityType: "sf_seller_suborders",
        entityId: suborderId,
        metadata: {
          partner_user_id: auth.user.id,
          attempted_suborder_id: suborderId,
          repeated_403: isRepeated,
        },
      }),
    ]);

    return NextResponse.json(
      { success: false, error: "You can only manage your own Business Partner orders." },
      { status: 403, headers: NO_STORE }
    );
  }

  // Support explicit action shortcuts (`accept` / `reject`) as well as direct `fulfillment_status`
  const explicitAction = String(body.action || "").trim().toLowerCase();
  const targetStatus =
    explicitAction === "accept"
      ? "accepted"
      : explicitAction === "reject"
        ? "rejected"
        : body.fulfillment_status ?? existingRec.fulfillment_status;

  const transition = canPartnerTransitionSuborderStatus(
    String(existingRec.fulfillment_status || ""),
    String(targetStatus || "")
  );
  if (!transition.allowed) {
    return NextResponse.json(
      { success: false, error: transition.error },
      { status: 400, headers: NO_STORE }
    );
  }

  const rejectionReason =
    typeof body.rejection_reason === "string"
      ? body.rejection_reason.trim().slice(0, 400)
      : null;

  if (transition.next === "rejected" && !rejectionReason) {
    return NextResponse.json(
      {
        success: false,
        error: "Please provide a clear reason before rejecting an order.",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  let courierName =
    typeof body.courier_name === "string"
      ? body.courier_name.trim().slice(0, 120) || null
      : (existingRec.courier_name as string | null) ?? null;
  let awbCode =
    typeof body.awb_code === "string"
      ? body.awb_code.trim().slice(0, 120) || null
      : (existingRec.awb_code as string | null) ?? null;
  const trackingUrl =
    body.tracking_url !== undefined
      ? sanitizeTrackingUrl(body.tracking_url)
      : (existingRec.tracking_url as string | null) ?? null;
  const partnerNotes =
    typeof body.partner_notes === "string"
      ? body.partner_notes.trim().slice(0, 500) || null
      : (existingRec.partner_notes as string | null) ?? null;

  // Strict server-side AWB & shipment verification when marking an order as `shipped`.
  // Clearly separates:
  //   1. Platform-managed Shiprocket fulfillment (default, or when a Shiprocket shipment exists):
  //      REQUIRES a verified, non-cancelled Shiprocket shipment + DB-recorded AWB.
  //      Blocks arbitrary manually typed AWBs and NEVER treats cancelled shipments as valid proof.
  //   2. Explicitly enabled manual self-shipping (`SELLER_SELF_SHIP_TRANSITION_ENABLED=true`
  //      with NO active platform Shiprocket shipment): preserves the manual courier + AWB workflow.
  if (transition.next === "shipped") {
    const parentOrderId = String(existingRec.order_id || "").trim();
    const selfShipEnabled = isSelfShipTransitionEnabled();

    let activePlatformShipment: Record<string, unknown> | null = null;
    let hasCancelledOnlyPlatformShipment = false;

    if (parentOrderId) {
      const [{ data: subShipRows, error: subShipErr }, { data: parentOrdRow }, { data: siblings }] =
        await Promise.all([
          supabaseAdmin
            .from("sf_shipments")
            .select("id, order_id, suborder_id, shiprocket_shipment_id, awb_code, courier_name, status, updated_at, created_at")
            .eq("order_id", parentOrderId)
            .order("created_at", { ascending: false }),
          supabaseAdmin
            .from("orders")
            .select("id, shipping_details")
            .eq("id", parentOrderId)
            .maybeSingle(),
          supabaseAdmin
            .from("sf_seller_suborders")
            .select("id")
            .eq("order_id", parentOrderId),
        ]);

      const isSingleSeller = !Array.isArray(siblings) || siblings.length <= 1;

      if (!subShipErr && Array.isArray(subShipRows)) {
        const relevantRows = (subShipRows as Array<Record<string, unknown>>).filter(
          (row) => {
            const sid = typeof row.suborder_id === "string" ? row.suborder_id : "";
            if (sid) return sid === suborderId;
            return isSingleSeller;
          }
        );
        const picked = pickActiveOrLatestShipmentRow(relevantRows);
        if (picked) {
          const pickedStatus = String(picked.status || "").trim().toLowerCase();
          if (pickedStatus === "cancelled") {
            hasCancelledOnlyPlatformShipment = true;
          } else {
            activePlatformShipment = picked;
          }
        }
      }

      if (!activePlatformShipment && parentOrdRow?.shipping_details && typeof parentOrdRow.shipping_details === "object") {
        const orderDetails = parentOrdRow.shipping_details as Record<string, unknown>;
        const detailsMeta =
          getSellerShipmentFromOrderDetails(orderDetails, suborderId) ||
          (isSingleSeller ? orderDetails : null);
        if (detailsMeta && (detailsMeta.shiprocket_shipment_id || detailsMeta.awb_code)) {
          const metaStatus = String(detailsMeta.shipment_status || detailsMeta.status || "")
            .trim()
            .toLowerCase();
          if (metaStatus === "cancelled") {
            hasCancelledOnlyPlatformShipment = true;
          } else if (detailsMeta.shiprocket_shipment_id) {
            activePlatformShipment = {
              shiprocket_shipment_id: detailsMeta.shiprocket_shipment_id,
              awb_code: detailsMeta.awb_code || null,
              courier_name: detailsMeta.courier_name || null,
              status: metaStatus || "created",
            };
          }
        }
      }
    }

    const requiresPlatformShiprocketVerification =
      !selfShipEnabled || Boolean(activePlatformShipment);

    if (requiresPlatformShiprocketVerification) {
      const verifiedShipmentId = String(
        activePlatformShipment?.shiprocket_shipment_id || ""
      ).trim();
      const verifiedAwb = String(activePlatformShipment?.awb_code || "").trim();
      const verifiedStatus = String(activePlatformShipment?.status || "")
        .trim()
        .toLowerCase();

      if (
        !activePlatformShipment ||
        !verifiedShipmentId ||
        !verifiedAwb ||
        verifiedStatus === "cancelled"
      ) {
        return NextResponse.json(
          {
            success: false,
            error: hasCancelledOnlyPlatformShipment
              ? "The previous Shiprocket shipment was cancelled and cannot be used as dispatch proof. Create a new active Shiprocket shipment with a verified AWB first."
              : "This order requires platform-managed Shiprocket fulfillment. Create an active Shiprocket shipment with a verified AWB before marking it as shipped (arbitrary manual AWBs are not accepted).",
            error_code: "VERIFIED_SHIPROCKET_AWB_REQUIRED",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      // If caller supplied an explicit AWB in body, ensure it matches the verified DB AWB
      if (
        typeof body.awb_code === "string" &&
        body.awb_code.trim() &&
        body.awb_code.trim() !== verifiedAwb
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Provided AWB number does not match the verified Shiprocket AWB assigned to this shipment.",
            error_code: "AWB_MISMATCH",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      // Lock persisted AWB & courier strictly to verified Shiprocket records
      awbCode = verifiedAwb;
      if (
        typeof activePlatformShipment.courier_name === "string" &&
        activePlatformShipment.courier_name.trim()
      ) {
        courierName = activePlatformShipment.courier_name.trim();
      }
    } else {
      // Explicitly authorized manual self-ship transition mode (no active Shiprocket shipment)
      if (!awbCode || !/^[A-Za-z0-9_-]{5,60}$/.test(awbCode)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Enter a valid courier AWB / tracking number (5-60 alphanumeric characters) before marking a self-shipped order as shipped.",
            error_code: "VALIDATION_INVALID_MANUAL_AWB",
          },
          { status: 400, headers: NO_STORE }
        );
      }
      if (!courierName || courierName.length < 2) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Enter the courier partner name along with the AWB number for manual self-shipping.",
            error_code: "VALIDATION_MISSING_COURIER_NAME",
          },
          { status: 400, headers: NO_STORE }
        );
      }
    }
  }

  const nowIso = new Date().toISOString();
  const updatePayload: Record<string, unknown> = {
    fulfillment_status: transition.next,
    courier_name: courierName,
    awb_code: awbCode,
    tracking_url: trackingUrl,
    partner_notes: partnerNotes,
    updated_at: nowIso,
  };

  if (transition.next === "accepted") {
    updatePayload.acceptance_status = "accepted";
    updatePayload.accepted_at = existingRec.accepted_at || nowIso;
  } else if (transition.next === "rejected") {
    updatePayload.acceptance_status = "rejected";
    updatePayload.rejected_at = existingRec.rejected_at || nowIso;
    updatePayload.rejection_reason = rejectionReason;
    updatePayload.settlement_status = "reversed";
  } else if (
    ["preparing", "processing", "packed", "ready_to_ship", "shipped", "delivered"].includes(
      transition.next
    )
  ) {
    updatePayload.acceptance_status = "accepted";
    if (!existingRec.accepted_at) updatePayload.accepted_at = nowIso;
  }

  if (transition.next === "shipped" && !existingRec.dispatched_at) {
    updatePayload.dispatched_at = nowIso;
  }
  if (transition.next === "delivered" && !existingRec.delivered_at) {
    updatePayload.delivered_at = nowIso;
    if (String(existingRec.settlement_status || "pending") === "pending") {
      updatePayload.settlement_status = "eligible";
    }
  }

  let { data: updated, error: updateError } = await supabaseAdmin
    .from("sf_seller_suborders")
    .update(updatePayload)
    .eq("id", suborderId)
    .eq("seller_user_id", auth.user.id)
    .select(SELLER_SAFE_SUBORDER_COLUMNS)
    .single();

  // Graceful fallback if new acceptance columns are pending migration
  if (updateError && isMissingColumnError(updateError)) {
    const legacyPatch: Record<string, unknown> = {
      fulfillment_status:
        transition.next === "accepted" || transition.next === "preparing"
          ? "processing"
          : transition.next === "rejected"
            ? "cancelled"
            : transition.next,
      courier_name: courierName,
      awb_code: awbCode,
      tracking_url: trackingUrl,
      partner_notes: rejectionReason || partnerNotes,
      updated_at: nowIso,
    };
    const fb = await supabaseAdmin
      .from("sf_seller_suborders")
      .update(legacyPatch)
      .eq("id", suborderId)
      .eq("seller_user_id", auth.user.id)
      .select(SELLER_SAFE_SUBORDER_COLUMNS_LEGACY)
      .single();
    updated = fb.data as typeof updated;
    updateError = fb.error;
  }

  if (updateError) {
    console.error("[PARTNER ORDERS PATCH] Failed:", updateError.message);
    return NextResponse.json(
      { success: false, error: "Could not update order status." },
      { status: 500, headers: NO_STORE }
    );
  }

  // Stop pending sound/dashboard alerts immediately on acceptance, rejection, or progression
  if (transition.next !== "pending_acceptance" && transition.next !== "confirmed") {
    const alertPatch: Record<string, unknown> = {
      status: transition.next === "rejected" ? "stopped" : "acknowledged",
      stopped_at: nowIso,
      updated_at: nowIso,
    };
    if (transition.next === "accepted") alertPatch.accepted_at = nowIso;
    if (transition.next === "rejected") alertPatch.rejected_at = nowIso;

    await supabaseAdmin
      .from("sf_partner_order_alerts")
      .update(alertPatch)
      .eq("suborder_id", suborderId)
      .eq("recipient_user_id", auth.user.id)
      .then(() => {});
  }

  // Escalate to Admin immediately if a Seller rejects a paid suborder (NEVER auto-cancels sibling sellers!)
  if (transition.next === "rejected") {
    const shortOrderRef = String(existingRec.order_id || "").slice(0, 8).toUpperCase();
    const sellerLabel = String(
      existingRec.seller_name || auth.partner?.business_name || "Business Partner"
    );
    await supabaseAdmin
      .from("sf_partner_order_alerts")
      .upsert(
        {
          idempotency_key: `order_rejected:${suborderId}`,
          order_id: String(existingRec.order_id || ""),
          suborder_id: suborderId,
          recipient_user_id: null,
          recipient_role: "admin",
          alert_type: "order_rejected",
          status: "escalated",
          title: `ADMIN ATTENTION REQUIRED — Seller Rejected Order #${shortOrderRef}`,
          safe_summary: `${sellerLabel} rejected suborder. Reason: ${rejectionReason}`,
          target_url: "/admin/orders",
          item_count: Number(existingRec.item_count || 0),
          subtotal_amount: Number(existingRec.subtotal_amount || 0),
        },
        { onConflict: "idempotency_key", ignoreDuplicates: true }
      )
      .then(() => {});

    await createAdminNotification({
      category: "seller_acceptance",
      severity: "critical",
      title: `Seller Rejected Order #${shortOrderRef}`,
      message: `${sellerLabel} rejected their suborder. Reason: ${rejectionReason}. Other sellers' suborders remain unaffected; Admin intervention required.`,
      actionUrl: "/admin/orders",
      entityType: "sf_seller_suborders",
      entityId: suborderId,
      metadata: {
        order_id: existingRec.order_id,
        suborder_id: suborderId,
        seller_user_id: auth.user.id,
        rejection_reason: rejectionReason,
      },
    });
  }

  // Safely recompute parent order status across all sibling suborders
  let combinedParentStatus: string | null = null;
  if (existingRec.order_id) {
    const { data: siblingSuborders } = await supabaseAdmin
      .from("sf_seller_suborders")
      .select("id, fulfillment_status, acceptance_status")
      .eq("order_id", existingRec.order_id);

    if (Array.isArray(siblingSuborders) && siblingSuborders.length > 0) {
      const combined = computeCombinedMultiSellerOrderStatus(siblingSuborders);
      combinedParentStatus = combined.parentOrderStatus;
      const safeOrderStatus =
        combined.parentOrderStatus === "delivered"
          ? "delivered"
          : combined.parentOrderStatus === "shipped"
            ? "shipped"
            : combined.parentOrderStatus === "partially_shipped"
              ? "partially_shipped"
              : combined.parentOrderStatus === "processing"
                ? "processing"
                : null;
      if (safeOrderStatus) {
        await supabaseAdmin
          .from("orders")
          .update({ order_status: safeOrderStatus })
          .eq("id", existingRec.order_id)
          .then(() => {});
      }
    }
  }

  // Record append-only Partner Activity Log + Audit Trail (zero customer PII)
  const activityEventType =
    transition.next === "accepted"
      ? "partner_suborder_accepted"
      : transition.next === "rejected"
        ? "partner_suborder_rejected"
        : transition.next === "shipped"
          ? "partner_suborder_shipped"
          : transition.next === "delivered"
            ? "partner_suborder_delivered"
            : "partner_suborder_updated";

  await logPartnerActivity({
    partnerUserId: auth.user.id,
    partnerId: auth.partner?.id ? String(auth.partner.id) : null,
    actorUserId: auth.user.id,
    actorRole: "business_partner",
    actorEmail: auth.user.email || null,
    eventType: activityEventType,
    entityType: "sf_seller_suborders",
    entityId: suborderId,
    summary: `Partner updated suborder #${String(existingRec.order_id || "").slice(0, 8)} from "${String(existingRec.fulfillment_status || "")}" to "${transition.next}".`,
    details: {
      suborder_id: suborderId,
      order_id: existingRec.order_id,
      previous_status: existingRec.fulfillment_status,
      new_status: transition.next,
      combined_parent_status: combinedParentStatus,
      rejection_reason: rejectionReason,
      courier_name: courierName,
      awb_code: awbCode,
      updated_at: nowIso,
    },
    route: "/api/partner/orders",
    ipAddress,
    userAgent,
  });

  if (
    existingRec.order_id &&
    (transition.next === "shipped" || transition.next === "delivered")
  ) {
    void notifySellerShipmentStatusUpdate({
      sellerUserId: auth.user.id,
      sellerBusinessName:
        typeof auth.partner?.business_name === "string"
          ? auth.partner.business_name
          : null,
      orderId: String(existingRec.order_id),
      suborderId,
      status: transition.next,
      courierName: courierName || null,
      awbCode: awbCode || null,
    });

    if (
      combinedParentStatus === "shipped" ||
      combinedParentStatus === "delivered"
    ) {
      const { data: parentOrder } = await supabaseAdmin
        .from("orders")
        .select("customer_name, customer_mobile")
        .eq("id", existingRec.order_id)
        .maybeSingle();

      if (parentOrder) {
        const custMobile =
          typeof parentOrder.customer_mobile === "string"
            ? parentOrder.customer_mobile
            : null;
        const custName =
          typeof parentOrder.customer_name === "string"
            ? parentOrder.customer_name
            : null;

        if (combinedParentStatus === "shipped" && awbCode) {
          void notifyCustomerOrderShipped({
            orderId: String(existingRec.order_id),
            customerMobile: custMobile,
            customerName: custName,
            courierName: courierName || "Courier Partner",
            awbCode,
          });
        } else if (combinedParentStatus === "delivered") {
          void notifyCustomerOrderDelivered({
            orderId: String(existingRec.order_id),
            customerMobile: custMobile,
            customerName: custName,
            verifiedDeliveredStatus: "delivered",
          });
        }
      }
    }
  }

  const safeUpdated = updated
    ? serializeSellerSuborder(updated as unknown as Record<string, unknown>, null)
    : null;

  // Non-blocking WhatsApp updates for seller (ZERO customer PII) and customer (verified transitions)
  void (async () => {
    try {
      const parentOrderId = String(existingRec.order_id || "");
      const subNumber = String(
        existingRec.suborder_number || suborderId.slice(0, 8).toUpperCase()
      );
      const { data: parentOrd } = await supabaseAdmin
        .from("orders")
        .select("user_id, customer_mobile, customer_name, shipping_address, order_number")
        .eq("id", parentOrderId)
        .maybeSingle();
      const ordRec = (parentOrd || {}) as Record<string, unknown>;
      const orderNum = String(
        ordRec.order_number || parentOrderId.slice(0, 8).toUpperCase()
      );

      const sellerContact = await resolveUserWhatsappContact(auth.user.id);
      await notifySellerSuborderWhatsapp({
        sellerUserId: auth.user.id,
        sellerPhone: sellerContact.phone,
        sellerBusinessName:
          String(auth.partner?.business_name || sellerContact.name || "Partner"),
        suborderId,
        suborderNumber: subNumber,
        orderId: parentOrderId,
        orderNumber: orderNum,
        event: "fulfillment_update",
        statusLabel: transition.next,
        awbCode: awbCode || null,
        courierName: courierName || null,
        customerPiiGuard: {
          phone: typeof ordRec.customer_mobile === "string" ? ordRec.customer_mobile : null,
          address: typeof ordRec.shipping_address === "string" ? ordRec.shipping_address : null,
          customerName: typeof ordRec.customer_name === "string" ? ordRec.customer_name : null,
        },
      });

      const custStage =
        transition.next === "packed" || transition.next === "ready_to_ship"
          ? "packed"
          : transition.next === "shipped"
            ? "shipped"
            : transition.next === "delivered"
              ? "delivered"
              : null;

      if (custStage) {
        const customerPhone =
          typeof ordRec.customer_mobile === "string" ? ordRec.customer_mobile : null;
        const customerUserId =
          typeof ordRec.user_id === "string" ? ordRec.user_id : null;

        await notifyShippingUpdateWhatsapp({
          orderId: parentOrderId,
          orderNumber: orderNum,
          userId: customerUserId,
          customerPhone,
          customerName:
            typeof ordRec.customer_name === "string" ? ordRec.customer_name : null,
          stage: custStage,
          courierName: courierName || null,
          awbCode: awbCode || null,
          trackingUrl: awbCode
            ? `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}`
            : null,
          verifiedStatus: true,
        });

        // Customer-only server-side SMS (zero customer PII exposed to seller)
        if (custStage === "packed") {
          await notifyOrderStatusSms({
            stage: "packed",
            orderId: parentOrderId,
            orderNumber: orderNum,
            userId: customerUserId,
            customerPhone,
          });
        } else if (custStage === "shipped" && awbCode) {
          await notifyShippingUpdateSms({
            stage: "shipped",
            orderId: parentOrderId,
            orderNumber: orderNum,
            userId: customerUserId,
            customerPhone,
            courierName: courierName || null,
            awbCode,
          });
        } else if (custStage === "delivered") {
          await notifyShippingUpdateSms({
            stage: "delivered",
            orderId: parentOrderId,
            orderNumber: orderNum,
            userId: customerUserId,
            customerPhone,
          });
        }
      }
    } catch {
      // Non-blocking
    }
  })();

  return NextResponse.json(
    {
      success: true,
      suborder: safeUpdated,
      combinedParentStatus,
      alertStopped:
        transition.next !== "pending_acceptance" && transition.next !== "confirmed",
    },
    { headers: NO_STORE }
  );
}

export async function POST() {
  return NextResponse.json(
    { success: false, error: "Method not allowed. Sellers cannot create orders directly." },
    { status: 405, headers: NO_STORE }
  );
}

export async function DELETE() {
  return NextResponse.json(
    { success: false, error: "Method not allowed. Sellers cannot delete orders." },
    { status: 405, headers: NO_STORE }
  );
}
