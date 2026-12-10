import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";
import { checkFeatureGate } from "@/lib/feature-controls";
import {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
} from "@/lib/rate-limit";
import {
  computeCombinedMultiSellerOrderStatus,
  verifyPartnerSuborderOwnership,
} from "@/lib/multi-seller-orders";
import {
  createAdminNotification,
  extractRequestIp,
  logPartnerActivity,
} from "@/lib/partner-kyc";
import {
  notifyAdminAlertWhatsapp,
  notifySellerSuborderWhatsapp,
  notifyShippingUpdateWhatsapp,
  resolveUserWhatsappContact,
} from "@/lib/notifications/whatsapp-service";
import {
  assignShiprocketAwb,
  createShiprocketOrder,
  findShiprocketOrderByChannelOrderId,
  generateShiprocketLabel,
  isSafePublicHost,
  sanitizeShiprocketLabelUrl,
  trackShiprocketAwb,
  verifyShiprocketReconciliationMatch,
} from "@/lib/shiprocket";
import {
  acquireShipmentInFlightLock,
  assertSellerPayloadContainsNoPii,
  buildCanonicalShipmentRecord,
  buildShippingSchemaStatus,
  buildShiprocketChannelOrderId,
  buildShiprocketOrderItemsAndSubtotal,
  buildStructuredShipmentError,
  extractOrderDeliveryDetails,
  getSellerShipmentFromOrderDetails,
  isMissingRpcFunctionError,
  isPostgresUniqueViolationError,
  logShipmentDiagnostic,
  mapShiprocketErrorToHttpResponse,
  pickActiveOrLatestShipmentRow,
  releaseShipmentInFlightLock,
  resolveAndValidatePackageMetrics,
  sanitizeErrorTextForSeller,
  sanitizeTrackingScansForSeller,
  serializeShipmentForSeller,
  validateOrderDeliveryForShiprocket,
  verifyOrderEligibleForShipment,
} from "@/lib/shipment-fulfillment";
import {
  notifyAdminShipmentFailed,
  notifyCustomerOrderDelivered,
  notifySellerShipmentStatusUpdate,
} from "@/lib/whatsapp-notifications";
import { notifyShippingUpdateSms } from "@/lib/notifications/sms-service";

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

async function authenticateApprovedSeller(request: Request) {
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

  // Try selecting optional `shiprocket_pickup_location` with graceful fallback if column isn't migrated yet
  let partnerRec: Record<string, unknown> | null = null;
  let partnerErr: { code?: string; message?: string } | null = null;
  const pRes = await supabaseAdmin
    .from("sf_partners")
    .select("id, user_id, business_name, status, allow_login, shiprocket_pickup_location")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  if (pRes.error && isMissingColumnError(pRes.error)) {
    const fb = await supabaseAdmin
      .from("sf_partners")
      .select("id, user_id, business_name, status, allow_login")
      .eq("user_id", verified.user.id)
      .maybeSingle();
    partnerRec = (fb.data as Record<string, unknown> | null) || null;
    partnerErr = fb.error;
  } else {
    partnerRec = (pRes.data as Record<string, unknown> | null) || null;
    partnerErr = pRes.error;
  }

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
          error: "Only approved active Business Partners can manage shipments.",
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

async function loadSuborderShipmentRow(params: {
  orderId: string;
  suborderId: string;
  sellerUserId: string;
  isSingleSellerOrder: boolean;
}) {
  // First attempt suborder-scoped lookup in `sf_shipments` (list query prevents PGRST116 when cancelled + active rows exist)
  const subRes = await supabaseAdmin
    .from("sf_shipments")
    .select("*")
    .eq("suborder_id", params.suborderId)
    .order("created_at", { ascending: false });

  if (!subRes.error) {
    const pickedSub = pickActiveOrLatestShipmentRow(
      subRes.data as Array<Record<string, unknown>> | null
    );
    if (pickedSub) {
      return {
        tableAvailable: true,
        supportsSuborderColumn: true,
        row: pickedSub,
      };
    }
    // For single-seller orders, also check if Admin already created a whole-order shipment
    if (params.isSingleSellerOrder) {
      const ordRes = await supabaseAdmin
        .from("sf_shipments")
        .select("*")
        .eq("order_id", params.orderId)
        .is("suborder_id", null)
        .order("created_at", { ascending: false });
      const pickedOrd = !ordRes.error
        ? pickActiveOrLatestShipmentRow(
            ordRes.data as Array<Record<string, unknown>> | null
          )
        : null;
      return {
        tableAvailable: true,
        supportsSuborderColumn: true,
        row: pickedOrd,
      };
    }
    return { tableAvailable: true, supportsSuborderColumn: true, row: null };
  }

  if (isMissingTableError(subRes.error)) {
    return { tableAvailable: false, supportsSuborderColumn: false, row: null };
  }

  if (isMissingColumnError(subRes.error)) {
    // Legacy `sf_shipments` without `suborder_id` column: only safe to map to order_id for single-seller orders
    if (!params.isSingleSellerOrder) {
      return { tableAvailable: true, supportsSuborderColumn: false, row: null };
    }
    const legacyRes = await supabaseAdmin
      .from("sf_shipments")
      .select("*")
      .eq("order_id", params.orderId)
      .order("created_at", { ascending: false });
    const pickedLegacy = !legacyRes.error
      ? pickActiveOrLatestShipmentRow(
          legacyRes.data as Array<Record<string, unknown>> | null
        )
      : null;
    return {
      tableAvailable: !isMissingTableError(legacyRes.error),
      supportsSuborderColumn: false,
      row: pickedLegacy,
    };
  }

  return { tableAvailable: false, supportsSuborderColumn: false, row: null };
}

async function saveSuborderShipmentRow(params: {
  tableAvailable: boolean;
  supportsSuborderColumn: boolean;
  isSingleSellerOrder: boolean;
  existingRowId?: string | null;
  existingRowStatus?: string | null;
  allowUpdate?: boolean;
  orderId: string;
  suborderId: string;
  sellerUserId: string;
  patch: Record<string, unknown>;
  extendedFields: Record<string, unknown>;
}): Promise<{
  data: Record<string, unknown> | null;
  error: string | null;
  isDuplicate?: boolean;
}> {
  if (!params.tableAvailable) return { data: null, error: null };

  // For multi-seller orders on pre-migration `sf_shipments` (where `order_id` is UNIQUE without `suborder_id`),
  // avoid overwriting sibling sellers' rows in `sf_shipments` — persist cleanly in `orders.shipping_details.seller_shipments`
  // and `sf_seller_suborders` instead.
  if (!params.supportsSuborderColumn && !params.isSingleSellerOrder) {
    return { data: null, error: null };
  }

  const allowUpdate = params.allowUpdate !== false;
  const fullPayload: Record<string, unknown> = params.supportsSuborderColumn
    ? {
        ...params.patch,
        ...params.extendedFields,
        suborder_id: params.suborderId,
        seller_user_id: params.sellerUserId,
      }
    : params.patch;

  // 1. Primary path: atomic PostgreSQL RPC (`sf_upsert_shipment_atomic`)
  if (params.supportsSuborderColumn) {
    const rpcRes = await supabaseAdmin.rpc("sf_upsert_shipment_atomic", {
      p_order_id: String(params.orderId),
      p_suborder_id: params.suborderId,
      p_seller_user_id: params.sellerUserId,
      p_existing_row_id: params.existingRowId || null,
      p_allow_update: allowUpdate,
      p_provider: "shiprocket",
      p_shiprocket_order_id:
        (fullPayload.shiprocket_order_id as string | null) ?? null,
      p_shiprocket_shipment_id:
        (fullPayload.shiprocket_shipment_id as string | null) ?? null,
      p_awb_code: (fullPayload.awb_code as string | null) ?? null,
      p_courier_name: (fullPayload.courier_name as string | null) ?? null,
      p_courier_company_id:
        fullPayload.courier_company_id !== undefined &&
        fullPayload.courier_company_id !== null
          ? Number(fullPayload.courier_company_id)
          : null,
      p_status: (fullPayload.status as string | null) ?? "created",
      p_current_tracking_status:
        (fullPayload.current_tracking_status as string | null) ?? null,
      p_tracking_url: (fullPayload.tracking_url as string | null) ?? null,
      p_pickup_scheduled_at:
        (fullPayload.pickup_scheduled_at as string | null) ?? null,
      p_pickup_token_number:
        (fullPayload.pickup_token_number as string | null) ?? null,
      p_pickup_location: (fullPayload.pickup_location as string | null) ?? null,
      p_package_weight_grams:
        fullPayload.package_weight_grams !== undefined &&
        fullPayload.package_weight_grams !== null
          ? Number(fullPayload.package_weight_grams)
          : null,
      p_package_length_cm:
        fullPayload.package_length_cm !== undefined &&
        fullPayload.package_length_cm !== null
          ? Number(fullPayload.package_length_cm)
          : null,
      p_package_breadth_cm:
        fullPayload.package_breadth_cm !== undefined &&
        fullPayload.package_breadth_cm !== null
          ? Number(fullPayload.package_breadth_cm)
          : null,
      p_package_height_cm:
        fullPayload.package_height_cm !== undefined &&
        fullPayload.package_height_cm !== null
          ? Number(fullPayload.package_height_cm)
          : null,
      p_label_url: (fullPayload.label_url as string | null) ?? null,
      p_clear_label_url: false,
      p_label_generated_at:
        (fullPayload.label_generated_at as string | null) ?? null,
      p_created_by_user_id:
        (fullPayload.created_by_user_id as string | null) ?? params.sellerUserId,
      p_created_by_role:
        (fullPayload.created_by_role as string | null) ?? "business_partner",
      p_raw_create_response: fullPayload.raw_create_response ?? null,
      p_tracking_payload: fullPayload.tracking_payload ?? null,
      p_last_tracked_at: (fullPayload.last_tracked_at as string | null) ?? null,
    });

    if (!rpcRes.error) {
      const rpcRow = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      return {
        data: (rpcRow as Record<string, unknown> | null) || null,
        error: null,
      };
    }

    if (isPostgresUniqueViolationError(rpcRes.error)) {
      return {
        data: null,
        error: rpcRes.error.message,
        isDuplicate: true,
      };
    }

    if (!isMissingRpcFunctionError(rpcRes.error)) {
      return {
        data: null,
        error: rpcRes.error.message,
      };
    }
  }

  // 2. Graceful pre-migration fallback (explicit UPDATE by id or INSERT — never `onConflict: "order_id"`)
  const canUpdateExisting =
    Boolean(params.existingRowId) &&
    allowUpdate &&
    String(params.existingRowStatus || "").toLowerCase() !== "cancelled";

  if (canUpdateExisting && params.existingRowId) {
    let res = await supabaseAdmin
      .from("sf_shipments")
      .update(fullPayload)
      .eq("id", params.existingRowId)
      .select("*")
      .maybeSingle();

    if (res.error && isMissingColumnError(res.error)) {
      res = await supabaseAdmin
        .from("sf_shipments")
        .update(params.patch)
        .eq("id", params.existingRowId)
        .select("*")
        .maybeSingle();
    }
    return {
      data: (res.data as Record<string, unknown> | null) || null,
      error: res.error ? res.error.message : null,
      isDuplicate: isPostgresUniqueViolationError(res.error),
    };
  }

  let insertRes = await supabaseAdmin
    .from("sf_shipments")
    .insert({
      order_id: String(params.orderId),
      provider: "shiprocket",
      ...fullPayload,
    })
    .select("*")
    .maybeSingle();

  if (insertRes.error && isMissingColumnError(insertRes.error)) {
    insertRes = await supabaseAdmin
      .from("sf_shipments")
      .insert({
        order_id: String(params.orderId),
        provider: "shiprocket",
        ...params.patch,
      })
      .select("*")
      .maybeSingle();
  }

  return {
    data: (insertRes.data as Record<string, unknown> | null) || null,
    error: insertRes.error ? insertRes.error.message : null,
    isDuplicate: isPostgresUniqueViolationError(insertRes.error),
  };
}

/**
 * GET /api/partner/shipments
 * Returns strictly the signed-in seller's own shipment summaries.
 * ZERO customer mobile, email, address, user_id, or Razorpay payment IDs.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await authenticateApprovedSeller(request);
  if (!auth.ok) return auth.response;

  const { data: ownSubs, error: subErr } = await supabaseAdmin
    .from("sf_seller_suborders")
    .select("id, order_id, seller_user_id, courier_name, awb_code, tracking_url, fulfillment_status, updated_at")
    .eq("seller_user_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(100);

  if (subErr) {
    if (isMissingTableError(subErr)) {
      return NextResponse.json(
        { success: true, shipments: [], migrationPending: true },
        { headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to load seller shipments." },
      { status: 503, headers: NO_STORE }
    );
  }

  const subRows = (ownSubs || []) as Array<Record<string, unknown>>;
  const subIds = subRows.map((s) => String(s.id || "")).filter(Boolean);
  const orderIds = Array.from(
    new Set(subRows.map((s) => String(s.order_id || "")).filter(Boolean))
  );

  const shipmentBySuborderId = new Map<string, Record<string, unknown>>();
  const orderDetailsByOrderId = new Map<string, Record<string, unknown>>();
  const siblingCountByOrderId = new Map<string, number>();
  let sfShipmentsAvailable = true;
  let ordersShippingDetailsAvailable = true;

  if (orderIds.length > 0) {
    const [ordersRes, siblingsRes, sfShipBySubRes] = await Promise.all([
      supabaseAdmin
        .from("orders")
        .select("id, shipping_details")
        .in("id", orderIds),
      supabaseAdmin
        .from("sf_seller_suborders")
        .select("id, order_id")
        .in("order_id", orderIds),
      subIds.length > 0
        ? supabaseAdmin
            .from("sf_shipments")
            .select("*")
            .in("suborder_id", subIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (ordersRes.error && isMissingColumnError(ordersRes.error)) {
      ordersShippingDetailsAvailable = false;
    } else if (!ordersRes.error && Array.isArray(ordersRes.data)) {
      if (
        ordersRes.data.length > 0 &&
        !Object.prototype.hasOwnProperty.call(
          ordersRes.data[0] as Record<string, unknown>,
          "shipping_details"
        )
      ) {
        ordersShippingDetailsAvailable = false;
      }
      for (const ord of ordersRes.data as Array<Record<string, unknown>>) {
        if (ord.shipping_details && typeof ord.shipping_details === "object") {
          orderDetailsByOrderId.set(
            String(ord.id),
            ord.shipping_details as Record<string, unknown>
          );
        }
      }
    }

    if (!siblingsRes.error && Array.isArray(siblingsRes.data)) {
      for (const sib of siblingsRes.data as Array<Record<string, unknown>>) {
        const oid = String(sib.order_id || "");
        siblingCountByOrderId.set(oid, (siblingCountByOrderId.get(oid) || 0) + 1);
      }
    }

    if (sfShipBySubRes.error && isMissingTableError(sfShipBySubRes.error)) {
      sfShipmentsAvailable = false;
    } else if (!sfShipBySubRes.error && Array.isArray(sfShipBySubRes.data)) {
      const grouped = new Map<string, Array<Record<string, unknown>>>();
      for (const row of sfShipBySubRes.data as Array<Record<string, unknown>>) {
        const sid = String(row.suborder_id || "");
        if (!sid) continue;
        const list = grouped.get(sid) || [];
        list.push(row);
        grouped.set(sid, list);
      }
      for (const [sid, rows] of grouped.entries()) {
        const picked = pickActiveOrLatestShipmentRow(rows);
        if (picked) shipmentBySuborderId.set(sid, picked);
      }
    }
  }

  const schemaStatus = buildShippingSchemaStatus({
    sfShipmentsTable: sfShipmentsAvailable,
    ordersShippingDetailsColumn: ordersShippingDetailsAvailable,
  });

  const safeShipments = [];
  for (const sub of subRows) {
    const subId = String(sub.id || "");
    const oid = String(sub.order_id || "");
    const orderDetails = orderDetailsByOrderId.get(oid) || {};
    const sellerSpecificMeta = getSellerShipmentFromOrderDetails(orderDetails, subId);
    const isSingleSeller = (siblingCountByOrderId.get(oid) || 1) <= 1;

    const canonical = buildCanonicalShipmentRecord({
      orderId: oid,
      suborderId: subId,
      sellerUserId: auth.user.id,
      dbRow: shipmentBySuborderId.get(subId) || null,
      detailsMeta:
        sellerSpecificMeta ||
        (isSingleSeller ? orderDetails : null) ||
        (sub.awb_code
          ? {
              awb_code: sub.awb_code,
              courier_name: sub.courier_name,
              tracking_url: sub.tracking_url,
              shipment_status: sub.fulfillment_status,
            }
          : null),
    });

    const safe = serializeShipmentForSeller(canonical);
    if (safe) safeShipments.push(safe);
  }

  const responsePayload = {
    success: true,
    shipments: safeShipments,
    migrationPending: !schemaStatus.ready,
  };
  assertSellerPayloadContainsNoPii(responsePayload);

  return NextResponse.json(responsePayload, { headers: NO_STORE });
}

/**
 * POST /api/partner/shipments
 * Secure Server-Side Seller Shiprocket Fulfillment API.
 *
 * Security & Privacy Guarantees:
 * - Authenticates approved active `business_partner` strictly on the server.
 * - Verifies seller owns `suborder_id` (`seller_user_id === auth.user.id`); rejects
 *   cross-seller attempts with HTTP 403 + security audit log + Admin Critical Alert.
 * - Never trusts seller-supplied customer details or browser-supplied payment status.
 * - Retrieves delivery details exclusively on the server from Supabase `orders` to
 *   submit to Shiprocket, and NEVER returns customer mobile, email, private street address,
 *   user_id, or Razorpay payment identifiers in the HTTP response.
 * - Multi-seller safe: creates seller-wise Shiprocket shipments using only that seller's
 *   own items, subtotal, and pickup location without colliding with sibling sellers.
 * - Prevents duplicate Shiprocket shipments via in-flight lock + DB checks.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await authenticateApprovedSeller(request);
  if (!auth.ok) return auth.response;

  const ipAddress = extractRequestIp(request);
  const userAgent = request.headers.get("user-agent");

  const rate = checkRateLimit({
    key: buildAuthenticatedRateLimitKey("partner_shipments_post", auth.user.id),
    limit: 30,
    windowMs: 5 * 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: `Too many shipment requests. Please wait ${rate.retryAfterSeconds}s and try again.`,
      },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  let lockKey = "";
  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: "Invalid JSON request body." },
        { status: 400, headers: NO_STORE }
      );
    }

    const action = String(body.action || "create_shipment").trim().toLowerCase();
    const suborderId = String(body.suborder_id || "").trim();

    if (!suborderId || suborderId.length > 80) {
      return NextResponse.json(
        { success: false, error: "Valid suborder_id is required." },
        { status: 400, headers: NO_STORE }
      );
    }

    // 1. Fetch suborder and strictly verify ownership BEFORE doing anything else
    const { data: suborder, error: subErr } = await supabaseAdmin
      .from("sf_seller_suborders")
      .select(
        "id, order_id, seller_key, seller_user_id, seller_name, items, item_count, total_weight_grams, subtotal_amount, allocated_shipping_amount, seller_funded_discount, platform_funded_discount, payment_status, fulfillment_status, acceptance_status, courier_name, awb_code, tracking_url"
      )
      .eq("id", suborderId)
      .maybeSingle();

    if (subErr) {
      if (isMissingTableError(subErr)) {
        return NextResponse.json(
          {
            success: false,
            migrationPending: true,
            error: "Seller suborders table is not installed yet.",
          },
          { status: 503, headers: NO_STORE }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to load seller suborder." },
        { status: 503, headers: NO_STORE }
      );
    }

    if (!suborder) {
      return NextResponse.json(
        { success: false, error: "Suborder not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    const subRec = suborder as Record<string, unknown>;

    if (
      !verifyPartnerSuborderOwnership(
        subRec as { seller_user_id?: string | null },
        auth.user.id
      )
    ) {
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
          summary: `Blocked unauthorized cross-seller shipment action "${action}" on suborder ${suborderId.slice(0, 12)}.`,
          details: {
            attempted_suborder_id: suborderId,
            attempted_action: action,
            http_status: 403,
          },
          route: "/api/partner/shipments",
          ipAddress,
          userAgent,
        }),
        createAdminNotification({
          category: "security_event",
          severity: "critical",
          title: "Unauthorized Seller Shipment Attempt Blocked (403)",
          message: `${String(auth.partner?.business_name || auth.user.email || auth.user.id.slice(0, 8))} attempted "${action}" on another seller's suborder. Rejected with HTTP 403.`,
          actionUrl: "/admin?tab=audit",
          entityType: "sf_seller_suborders",
          entityId: suborderId,
          metadata: {
            partner_user_id: auth.user.id,
            attempted_suborder_id: suborderId,
            attempted_action: action,
          },
        }),
      ]);

      return NextResponse.json(
        {
          success: false,
          error: "Access denied. You can only manage shipments for your own authorized orders.",
        },
        { status: 403, headers: NO_STORE }
      );
    }

    const orderId = String(subRec.order_id || "").trim();
    if (!orderId) {
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "Parent order reference missing on suborder.",
          errorCode: "VALIDATION_MISSING_ORDER_ID",
          category: "validation",
          field: "order_id",
        }),
        { status: 400, headers: NO_STORE }
      );
    }

    lockKey = `seller:${action}:${orderId}:${suborderId}`;
    if (!acquireShipmentInFlightLock(lockKey)) {
      lockKey = "";
      return NextResponse.json(
        buildStructuredShipmentError({
          error:
            "A shipment operation for this order is already in progress. Please wait a moment.",
          errorCode: "SHIPMENT_IN_FLIGHT",
          category: "duplicate",
          field: "suborder_id",
        }),
        { status: 409, headers: NO_STORE }
      );
    }

    // 2. Load parent order securely on the server (NEVER returned to the seller!)
    const [{ data: parentOrder, error: orderErr }, { data: siblingSubs }] =
      await Promise.all([
        supabaseAdmin.from("orders").select("*").eq("id", orderId).maybeSingle(),
        supabaseAdmin
          .from("sf_seller_suborders")
          .select("id, fulfillment_status, acceptance_status")
          .eq("order_id", orderId),
      ]);

    if (orderErr) {
      logShipmentDiagnostic({
        actorRole: "business_partner",
        action,
        orderId,
        suborderId,
        outcome: "error",
        httpStatus: 500,
        errorCode: "DATABASE_ORDER_LOAD_FAILED",
        category: "database",
        error: "Failed to load parent order record from database.",
      });
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "Failed to load order record from database.",
          errorCode: "DATABASE_ORDER_LOAD_FAILED",
          category: "database",
          field: "order_id",
        }),
        { status: 500, headers: NO_STORE }
      );
    }

    if (!parentOrder) {
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "Parent order not found.",
          errorCode: "VALIDATION_ORDER_NOT_FOUND",
          category: "validation",
          field: "order_id",
        }),
        { status: 404, headers: NO_STORE }
      );
    }

    const orderRec = parentOrder as Record<string, unknown>;
    const hasOrderShippingDetailsColumn = Object.prototype.hasOwnProperty.call(
      orderRec,
      "shipping_details"
    );
    const existingOrderDetails =
      orderRec.shipping_details && typeof orderRec.shipping_details === "object"
        ? (orderRec.shipping_details as Record<string, unknown>)
        : {};
    const isSingleSellerOrder =
      !Array.isArray(siblingSubs) || siblingSubs.length <= 1;

    const existingShipmentInfo = await loadSuborderShipmentRow({
      orderId,
      suborderId,
      sellerUserId: auth.user.id,
      isSingleSellerOrder,
    });

    const sellerStoredMeta =
      getSellerShipmentFromOrderDetails(existingOrderDetails, suborderId) ||
      (isSingleSellerOrder ? existingOrderDetails : null);

    const recordedShipmentId = String(
      existingShipmentInfo.row?.shiprocket_shipment_id ||
        sellerStoredMeta?.shiprocket_shipment_id ||
        ""
    ).trim();
    const recordedShiprocketOrderId = String(
      existingShipmentInfo.row?.shiprocket_order_id ||
        sellerStoredMeta?.shiprocket_order_id ||
        ""
    ).trim();
    const recordedAwbCode = String(
      existingShipmentInfo.row?.awb_code ||
        sellerStoredMeta?.awb_code ||
        subRec.awb_code ||
        ""
    ).trim();
    const currentShipmentStatus = String(
      existingShipmentInfo.row?.status ||
        sellerStoredMeta?.shipment_status ||
        ""
    )
      .trim()
      .toLowerCase();

    const nowIso = new Date().toISOString();

    const persistSellerShipmentMetaOnOrder = async (
      sellerMeta: Record<string, unknown>
    ) => {
      const prevSellerShipments =
        existingOrderDetails.seller_shipments &&
        typeof existingOrderDetails.seller_shipments === "object" &&
        !Array.isArray(existingOrderDetails.seller_shipments)
          ? (existingOrderDetails.seller_shipments as Record<string, unknown>)
          : {};

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        ...(isSingleSellerOrder
          ? {
              shiprocket_order_id: sellerMeta.shiprocket_order_id ?? existingOrderDetails.shiprocket_order_id ?? null,
              shiprocket_shipment_id: sellerMeta.shiprocket_shipment_id ?? existingOrderDetails.shiprocket_shipment_id ?? null,
              shipment_status: sellerMeta.shipment_status ?? existingOrderDetails.shipment_status ?? null,
              awb_code: sellerMeta.awb_code ?? existingOrderDetails.awb_code ?? null,
              courier_name: sellerMeta.courier_name ?? existingOrderDetails.courier_name ?? null,
              label_url: sellerMeta.label_url ?? existingOrderDetails.label_url ?? null,
              label_generated_at: sellerMeta.label_generated_at ?? existingOrderDetails.label_generated_at ?? null,
              package_weight_grams: sellerMeta.package_weight_grams ?? existingOrderDetails.package_weight_grams ?? null,
              package_length_cm: sellerMeta.package_length_cm ?? existingOrderDetails.package_length_cm ?? null,
              package_breadth_cm: sellerMeta.package_breadth_cm ?? existingOrderDetails.package_breadth_cm ?? null,
              package_height_cm: sellerMeta.package_height_cm ?? existingOrderDetails.package_height_cm ?? null,
            }
          : {}),
        seller_shipments: {
          ...prevSellerShipments,
          [suborderId]: {
            ...(prevSellerShipments[suborderId] &&
            typeof prevSellerShipments[suborderId] === "object"
              ? (prevSellerShipments[suborderId] as Record<string, unknown>)
              : {}),
            ...sellerMeta,
            suborder_id: suborderId,
            seller_user_id: auth.user.id,
            updated_at: nowIso,
          },
        },
      };

      const { error: updErr } = await supabaseAdmin
        .from("orders")
        .update({ shipping_details: nextShippingDetails })
        .eq("id", orderId);

      return { error: updErr, nextShippingDetails };
    };

    // =========================================================================
    // ACTION 1: CREATE SHIPMENT (SELLER-SAFE, PRIVACY-ENFORCED)
    // =========================================================================
    if (action === "create_shipment") {
      // Server-side verification of payment status & order/suborder eligibility
      const eligibility = verifyOrderEligibleForShipment({
        orderPaymentStatus: orderRec.payment_status,
        orderStatus: orderRec.order_status,
        paymentMethod: orderRec.payment_method,
        suborderPaymentStatus: subRec.payment_status,
        suborderFulfillmentStatus: subRec.fulfillment_status,
      });
      if (!eligibility.ok) {
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "rejected",
          httpStatus: eligibility.httpStatus,
          errorCode: eligibility.errorCode,
          category: eligibility.category,
          field: eligibility.field,
          error: eligibility.error,
        });
        const errPayload = buildStructuredShipmentError({
          error: eligibility.error,
          errorCode: eligibility.errorCode,
          category: eligibility.category,
          field: eligibility.field,
        });
        assertSellerPayloadContainsNoPii(errPayload);
        return NextResponse.json(errPayload, {
          status: eligibility.httpStatus,
          headers: NO_STORE,
        });
      }

      // Duplicate shipment prevention across `sf_shipments`, `orders.shipping_details`, and `sf_seller_suborders`
      if (
        (recordedShipmentId || recordedAwbCode) &&
        currentShipmentStatus !== "cancelled"
      ) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          suborderId,
          sellerUserId: auth.user.id,
          dbRow: existingShipmentInfo.row,
          detailsMeta: sellerStoredMeta,
        });
        const safeShipment = serializeShipmentForSeller(canonicalExisting);
        const dupPayload = {
          success: true,
          alreadyCreated: true,
          shipment: safeShipment,
          message: `Shipment #${recordedShipmentId || recordedAwbCode} already exists for this order.`,
        };
        assertSellerPayloadContainsNoPii(dupPayload);
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "duplicate",
          httpStatus: 200,
          errorCode: "SHIPMENT_ALREADY_EXISTS",
          category: "duplicate",
          shipmentId: recordedShipmentId || null,
          awbCode: recordedAwbCode || null,
        });
        return NextResponse.json(dupPayload, { headers: NO_STORE });
      }

      const schemaStatus = buildShippingSchemaStatus({
        sfShipmentsTable: existingShipmentInfo.tableAvailable,
        ordersShippingDetailsColumn: hasOrderShippingDetailsColumn,
      });

      // Fail-fast persistence preflight BEFORE calling Shiprocket:
      // Prevents orphaned Shiprocket shipments when DB shipping schema is not installed yet.
      const strictSchemaRequired = body.require_full_schema === true;
      if (
        (!existingShipmentInfo.tableAvailable && !hasOrderShippingDetailsColumn) ||
        (strictSchemaRequired && !schemaStatus.ready)
      ) {
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "rejected",
          httpStatus: 503,
          errorCode: "DATABASE_MIGRATION_REQUIRED",
          category: "database",
          field: !existingShipmentInfo.tableAvailable
            ? "sf_shipments"
            : "orders.shipping_details",
          error: `Blocked seller Shiprocket shipment creation before API call: missing ${schemaStatus.missingItems.join(" and ")}.`,
        });
        const migErrPayload = {
          ...buildStructuredShipmentError({
            error:
              "Shipment storage is temporarily unavailable while platform database updates are pending. Please try again shortly or contact SWAMY FOODS Support.",
            errorCode: "DATABASE_MIGRATION_REQUIRED",
            category: "database",
            field: !existingShipmentInfo.tableAvailable
              ? "sf_shipments"
              : "orders.shipping_details",
          }),
          migrationPending: true,
        };
        assertSellerPayloadContainsNoPii(migErrPayload);
        return NextResponse.json(migErrPayload, {
          status: 503,
          headers: NO_STORE,
        });
      }

      // Use strictly the seller's own suborder items (never other sellers' items!)
      const rawSellerItems = Array.isArray(subRec.items)
        ? (subRec.items as Array<Record<string, unknown>>)
        : [];
      if (rawSellerItems.length === 0) {
        const errPayload = buildStructuredShipmentError({
          error: "Shipment cannot be created: no seller items found on this suborder.",
          errorCode: "VALIDATION_EMPTY_ITEMS",
          category: "validation",
          field: "items",
        });
        assertSellerPayloadContainsNoPii(errPayload);
        return NextResponse.json(errPayload, { status: 400, headers: NO_STORE });
      }

      // Retrieve & validate customer delivery details strictly on the server (NEVER returned to seller!)
      const delivery = extractOrderDeliveryDetails(orderRec);
      const deliveryCheck = validateOrderDeliveryForShiprocket(delivery);
      if (!deliveryCheck.ok) {
        // Return a privacy-safe structured validation message (no raw customer details exposed)
        const sellerSafeField =
          deliveryCheck.field === "pincode" ||
          deliveryCheck.field === "city" ||
          deliveryCheck.field === "state"
            ? deliveryCheck.field
            : "delivery_details";
        const sellerSafeMessage =
          deliveryCheck.field === "pincode"
            ? "Shipment cannot be created: delivery PIN code on this order is incomplete or invalid. Please contact SWAMY FOODS Support with this Order ID."
            : "Shipment cannot be created: order delivery details are incomplete. Customer contact information remains protected; please contact SWAMY FOODS Support with this Order ID.";
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "rejected",
          httpStatus: 400,
          errorCode: deliveryCheck.errorCode,
          category: deliveryCheck.category,
          field: deliveryCheck.field,
          error: deliveryCheck.error,
        });
        const errPayload = buildStructuredShipmentError({
          error: sellerSafeMessage,
          errorCode: deliveryCheck.errorCode,
          category: deliveryCheck.category,
          field: sellerSafeField,
        });
        assertSellerPayloadContainsNoPii(errPayload);
        return NextResponse.json(errPayload, { status: 400, headers: NO_STORE });
      }

      // Validate seller-confirmed package weight & dimensions
      const dimsFallback =
        existingOrderDetails.dimensions &&
        typeof existingOrderDetails.dimensions === "object"
          ? (existingOrderDetails.dimensions as Record<string, unknown>)
          : null;

      const pkgRes = resolveAndValidatePackageMetrics({
        overrides: {
          weightGrams: body.weight_grams,
          weightKg: body.weight_kg,
          lengthCm: body.length_cm,
          breadthCm: body.breadth_cm,
          heightCm: body.height_cm,
        },
        fallbackWeightGrams:
          Number(subRec.total_weight_grams || 0) > 0
            ? Number(subRec.total_weight_grams)
            : isSingleSellerOrder && Number(orderRec.total_weight_grams || 0) > 0
              ? Number(orderRec.total_weight_grams)
              : null,
        fallbackDimensions: dimsFallback,
        items: rawSellerItems,
      });

      if (!pkgRes.ok) {
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "rejected",
          httpStatus: 400,
          errorCode: pkgRes.errorCode,
          category: pkgRes.category,
          field: pkgRes.field,
          error: pkgRes.error,
        });
        const errPayload = buildStructuredShipmentError({
          error: pkgRes.error,
          errorCode: pkgRes.errorCode,
          category: pkgRes.category,
          field: pkgRes.field,
        });
        assertSellerPayloadContainsNoPii(errPayload);
        return NextResponse.json(errPayload, { status: 400, headers: NO_STORE });
      }

      const { items: srItems, itemsSubtotal } =
        buildShiprocketOrderItemsAndSubtotal(rawSellerItems);
      const allocatedShipping = Math.max(
        0,
        Number(subRec.allocated_shipping_amount || 0)
      );
      const sellerDiscount = Math.max(
        0,
        Number(subRec.seller_funded_discount || 0) +
          Number(subRec.platform_funded_discount || 0)
      );

      // Multi-seller safe Shiprocket channel order ID (prevents collisions and trailing hyphens)
      const isRecreate = currentShipmentStatus === "cancelled";
      const channelOrderId = buildShiprocketChannelOrderId({
        orderId,
        suborderId,
        isSingleSellerOrder,
        isRecreate,
      });

      // Pickup location: seller's configured Shiprocket pickup location -> platform default
      const sellerPickupLocation =
        typeof auth.partner?.shiprocket_pickup_location === "string" &&
        auth.partner.shiprocket_pickup_location.trim()
          ? auth.partner.shiprocket_pickup_location.trim()
          : undefined;

      // Pre-create external Shiprocket read-only lookup (multi-seller safe via exact channelOrderId):
      // Prevents duplicate/orphaned shipments if an earlier attempt succeeded in Shiprocket.
      if (!isRecreate) {
        const preCheckExternal = await findShiprocketOrderByChannelOrderId(
          orderId,
          { channelOrderIdOverride: channelOrderId }
        );
        if (
          preCheckExternal.ok &&
          preCheckExternal.data.shiprocketShipmentId &&
          preCheckExternal.data.normalizedStatus !== "cancelled"
        ) {
          const preMatch = verifyShiprocketReconciliationMatch({
            orderId,
            orderPincode: delivery.pincode,
            snapshot: preCheckExternal.data,
          });
          if (preMatch.ok) {
            const snap = preCheckExternal.data;
            const recoveredId = String(snap.shiprocketShipmentId).trim();
            const recoveredSave = await saveSuborderShipmentRow({
              tableAvailable: existingShipmentInfo.tableAvailable,
              supportsSuborderColumn: existingShipmentInfo.supportsSuborderColumn,
              isSingleSellerOrder,
              existingRowId: null,
              existingRowStatus: currentShipmentStatus || null,
              allowUpdate: false,
              orderId,
              suborderId,
              sellerUserId: auth.user.id,
              patch: {
                shiprocket_order_id: snap.shiprocketOrderId,
                shiprocket_shipment_id: recoveredId,
                awb_code: snap.awbCode,
                courier_name: snap.courierName,
                courier_company_id: snap.courierCompanyId,
                status: snap.normalizedStatus,
                current_tracking_status: snap.rawStatus,
                tracking_url: snap.trackingUrl,
                raw_create_response: snap.raw,
                tracking_payload: {
                  ...(snap.labelUrl ? { label_url: snap.labelUrl } : {}),
                  recovered_on_create_at: nowIso,
                },
                updated_at: nowIso,
              },
              extendedFields: {
                pickup_location: snap.pickupLocation || sellerPickupLocation || null,
                package_weight_grams: snap.weightGrams ?? pkgRes.metrics.weightGrams,
                package_length_cm: snap.lengthCm ?? pkgRes.metrics.lengthCm,
                package_breadth_cm: snap.breadthCm ?? pkgRes.metrics.breadthCm,
                package_height_cm: snap.heightCm ?? pkgRes.metrics.heightCm,
                label_url: snap.labelUrl,
                label_generated_at: snap.labelUrl ? nowIso : null,
                created_by_user_id: auth.user.id,
                created_by_role: "business_partner",
              },
            });

            if (recoveredSave.isDuplicate) {
              const dupErrBody = buildStructuredShipmentError({
                error:
                  "An active shipment already exists for this suborder (concurrent creation blocked).",
                errorCode: "SHIPMENT_ALREADY_EXISTS",
                category: "duplicate",
                field: "suborder_id",
              });
              assertSellerPayloadContainsNoPii(dupErrBody);
              return NextResponse.json(dupErrBody, { status: 409, headers: NO_STORE });
            }

            const recoveredMeta: Record<string, unknown> = {
              shiprocket_order_id: snap.shiprocketOrderId,
              shiprocket_shipment_id: recoveredId,
              shipment_status: snap.normalizedStatus,
              awb_code: snap.awbCode,
              courier_name: snap.courierName,
              courier_company_id: snap.courierCompanyId,
              pickup_location: snap.pickupLocation || sellerPickupLocation || null,
              package_weight_grams: snap.weightGrams ?? pkgRes.metrics.weightGrams,
              package_length_cm: snap.lengthCm ?? pkgRes.metrics.lengthCm,
              package_breadth_cm: snap.breadthCm ?? pkgRes.metrics.breadthCm,
              package_height_cm: snap.heightCm ?? pkgRes.metrics.heightCm,
              label_url: snap.labelUrl,
              tracking_url: snap.trackingUrl,
              updated_at: nowIso,
            };

            if (hasOrderShippingDetailsColumn) {
              await persistSellerShipmentMetaOnOrder(recoveredMeta);
            }

            const canonicalRecovered = buildCanonicalShipmentRecord({
              orderId,
              suborderId,
              sellerUserId: auth.user.id,
              dbRow: recoveredSave.data,
              detailsMeta: recoveredMeta,
            });
            const safeRecovered = serializeShipmentForSeller(canonicalRecovered);
            const recoveredPayload = {
              success: true,
              alreadyCreated: true,
              recoveredExisting: true,
              shipment: safeRecovered,
              message: `Existing shipment #${recoveredId} was found and linked safely without creating a duplicate.`,
            };
            assertSellerPayloadContainsNoPii(recoveredPayload);
            return NextResponse.json(recoveredPayload, { headers: NO_STORE });
          }
        }
      }

      const createRes = await createShiprocketOrder({
        orderId: channelOrderId,
        orderDateIso: String(orderRec.created_at || nowIso),
        pickupLocation: sellerPickupLocation,
        billingCustomerName: delivery.customerName,
        billingAddress: delivery.address,
        billingCity: delivery.city,
        billingPincode: delivery.pincode,
        billingState: delivery.state,
        billingEmail: delivery.email,
        billingPhone: delivery.phone,
        items: srItems,
        paymentMethod:
          String(orderRec.payment_method || "").toLowerCase() === "cod"
            ? "COD"
            : "Prepaid",
        subtotal: itemsSubtotal,
        shippingCharges: allocatedShipping,
        totalDiscount: sellerDiscount,
        weightKg: pkgRes.metrics.weightKg,
        lengthCm: pkgRes.metrics.lengthCm,
        breadthCm: pkgRes.metrics.breadthCm,
        heightCm: pkgRes.metrics.heightCm,
      });

      if (!createRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(createRes, {
          forSeller: true,
        });
        assertSellerPayloadContainsNoPii(mapped.body);
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          fieldErrorKeys: createRes.fieldErrors
            ? Object.keys(createRes.fieldErrors)
            : null,
          pickupLocation:
            sellerPickupLocation ||
            process.env.SHIPROCKET_PICKUP_LOCATION ||
            "Primary",
          weightKg: pkgRes.metrics.weightKg,
          error: mapped.body.error,
        });
        void notifyAdminShipmentFailed({
          orderId,
          suborderId,
          actorRole: "business_partner",
          errorCode: mapped.body.error_code,
          errorSummary: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      // Immediately attempt real AWB assignment & Shipping Label PDF retrieval on Shiprocket
      let awbCode: string | null = createRes.data.awbCode || null;
      let courierName: string | null = createRes.data.courierName || null;
      let courierCompanyId: number | null = null;
      let labelUrl: string | null = null;
      let labelGeneratedAt: string | null = null;
      let shipmentStatus = awbCode ? "awb_assigned" : "created";
      const warnings: string[] = [];

      if (body.auto_assign_awb_and_label !== false) {
        if (!awbCode) {
          const awbRes = await assignShiprocketAwb({
            shipmentId: createRes.data.shipmentId,
          });
          if (awbRes.ok) {
            awbCode = awbRes.data.awbCode;
            courierName = awbRes.data.courierName || courierName;
            courierCompanyId = awbRes.data.courierCompanyId;
            shipmentStatus = "awb_assigned";
          } else {
            warnings.push(`AWB assignment pending: ${awbRes.error}`);
          }
        }

        if (awbCode) {
          const labelRes = await generateShiprocketLabel({
            shipmentId: createRes.data.shipmentId,
          });
          if (labelRes.ok) {
            labelUrl = labelRes.data.labelUrl;
            labelGeneratedAt = nowIso;
          } else {
            warnings.push(`Shipping label generation pending: ${labelRes.error}`);
          }
        }
      }

      const saveRes = await saveSuborderShipmentRow({
        tableAvailable: existingShipmentInfo.tableAvailable,
        supportsSuborderColumn: existingShipmentInfo.supportsSuborderColumn,
        isSingleSellerOrder,
        existingRowId: null,
        existingRowStatus: currentShipmentStatus || null,
        allowUpdate: false,
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        patch: {
          shiprocket_order_id: createRes.data.shiprocketOrderId,
          shiprocket_shipment_id: createRes.data.shipmentId,
          awb_code: awbCode,
          courier_name: courierName,
          courier_company_id: courierCompanyId,
          status: shipmentStatus,
          current_tracking_status: null,
          raw_create_response: createRes.data.raw,
          tracking_payload: labelUrl
            ? { label_url: labelUrl, label_generated_at: labelGeneratedAt }
            : null,
          updated_at: nowIso,
        },
        extendedFields: {
          pickup_location: createRes.data.pickupLocationUsed,
          package_weight_grams: pkgRes.metrics.weightGrams,
          package_length_cm: pkgRes.metrics.lengthCm,
          package_breadth_cm: pkgRes.metrics.breadthCm,
          package_height_cm: pkgRes.metrics.heightCm,
          label_url: labelUrl,
          label_generated_at: labelGeneratedAt,
          created_by_user_id: auth.user.id,
          created_by_role: "business_partner",
        },
      });

      if (saveRes.isDuplicate) {
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "duplicate",
          httpStatus: 409,
          errorCode: "SHIPMENT_ALREADY_EXISTS",
          category: "duplicate",
          shipmentId: createRes.data.shipmentId,
          error: saveRes.error,
        });
        const dupErrBody = buildStructuredShipmentError({
          error:
            "An active shipment already exists for this suborder (concurrent creation blocked).",
          errorCode: "SHIPMENT_ALREADY_EXISTS",
          category: "duplicate",
          field: "suborder_id",
        });
        assertSellerPayloadContainsNoPii(dupErrBody);
        return NextResponse.json(dupErrBody, { status: 409, headers: NO_STORE });
      }

      if (saveRes.error) {
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "error",
          httpStatus: 500,
          errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
          category: "database",
          shipmentId: createRes.data.shipmentId,
          error: saveRes.error,
        });
        const dbErrBody = {
          ...buildStructuredShipmentError({
            error: `Shiprocket created shipment #${createRes.data.shipmentId}, but saving the shipment record to the database failed. Please refresh or contact SWAMY FOODS Support.`,
            errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
            category: "database",
            field: "sf_shipments",
          }),
          shipmentId: createRes.data.shipmentId,
        };
        assertSellerPayloadContainsNoPii(dbErrBody);
        return NextResponse.json(dbErrBody, { status: 500, headers: NO_STORE });
      }

      const savedRow = saveRes.data;

      const sellerMeta: Record<string, unknown> = {
        shiprocket_order_id: createRes.data.shiprocketOrderId,
        shiprocket_shipment_id: createRes.data.shipmentId,
        shipment_status: shipmentStatus,
        awb_code: awbCode,
        courier_name: courierName,
        courier_company_id: courierCompanyId,
        pickup_location: createRes.data.pickupLocationUsed,
        package_weight_grams: pkgRes.metrics.weightGrams,
        package_length_cm: pkgRes.metrics.lengthCm,
        package_breadth_cm: pkgRes.metrics.breadthCm,
        package_height_cm: pkgRes.metrics.heightCm,
        label_url: labelUrl,
        label_generated_at: labelGeneratedAt,
        updated_at: nowIso,
      };

      const orderSave = await persistSellerShipmentMetaOnOrder(sellerMeta);
      if (orderSave.error) {
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "error",
          httpStatus: 500,
          errorCode: "DATABASE_ORDER_UPDATE_FAILED",
          category: "database",
          shipmentId: createRes.data.shipmentId,
          error: "Shiprocket created shipment, but saving metadata to order record failed.",
        });
        const dbErrBody = {
          ...buildStructuredShipmentError({
            error: `Shiprocket created shipment #${createRes.data.shipmentId}, but saving fulfillment metadata to the database failed.`,
            errorCode: "DATABASE_ORDER_UPDATE_FAILED",
            category: "database",
          }),
          shipmentId: createRes.data.shipmentId,
        };
        assertSellerPayloadContainsNoPii(dbErrBody);
        return NextResponse.json(dbErrBody, { status: 500, headers: NO_STORE });
      }

      // Update seller's suborder (keeps `ready_to_ship`, NEVER marks `shipped` merely on shipment creation)
      const currentSubStatus = String(subRec.fulfillment_status || "").toLowerCase();
      const nextSubStatus =
        currentSubStatus === "shipped" || currentSubStatus === "out_for_delivery"
          ? String(subRec.fulfillment_status)
          : "ready_to_ship";

      const subPatch: Record<string, unknown> = {
        fulfillment_status: nextSubStatus,
        acceptance_status: "accepted",
        courier_name: courierName,
        awb_code: awbCode,
        updated_at: nowIso,
      };
      const subExtendedPatch: Record<string, unknown> = {
        ...subPatch,
        shiprocket_order_id: createRes.data.shiprocketOrderId,
        shiprocket_shipment_id: createRes.data.shipmentId,
        shipment_status: shipmentStatus,
      };

      const subUpd = await supabaseAdmin
        .from("sf_seller_suborders")
        .update(subExtendedPatch)
        .eq("id", suborderId)
        .eq("seller_user_id", auth.user.id);

      if (subUpd.error && isMissingColumnError(subUpd.error)) {
        await supabaseAdmin
          .from("sf_seller_suborders")
          .update(subPatch)
          .eq("id", suborderId)
          .eq("seller_user_id", auth.user.id);
      }

      // Recompute parent order status cleanly without touching Razorpay fields
      if (Array.isArray(siblingSubs) && siblingSubs.length > 0) {
        const updatedSiblings = siblingSubs.map((s) =>
          String((s as Record<string, unknown>).id) === suborderId
            ? { fulfillment_status: nextSubStatus, acceptance_status: "accepted" }
            : (s as { fulfillment_status?: string | null; acceptance_status?: string | null })
        );
        const combined = computeCombinedMultiSellerOrderStatus(updatedSiblings);
        const nextParentStatus =
          isSingleSellerOrder && nextSubStatus === "ready_to_ship"
            ? "ready_to_ship"
            : combined.parentOrderStatus === "processing"
              ? "processing"
              : null;
        if (nextParentStatus) {
          await supabaseAdmin
            .from("orders")
            .update({ order_status: nextParentStatus })
            .eq("id", orderId)
            .then(() => {});
        }
      }

      // Record privacy-safe audit log (ZERO customer PII!)
      await logPartnerActivity({
        partnerUserId: auth.user.id,
        partnerId: auth.partner?.id ? String(auth.partner.id) : null,
        actorUserId: auth.user.id,
        actorRole: "business_partner",
        actorEmail: auth.user.email || null,
        eventType: "partner_shipment_created",
        entityType: "sf_seller_suborders",
        entityId: suborderId,
        summary: `Seller created Shiprocket shipment #${createRes.data.shipmentId} for Order #${orderId.slice(0, 8)}${awbCode ? ` (AWB: ${awbCode})` : ""}.`,
        details: {
          order_id: orderId,
          suborder_id: suborderId,
          shiprocket_order_id: createRes.data.shiprocketOrderId,
          shiprocket_shipment_id: createRes.data.shipmentId,
          awb_code: awbCode,
          courier_name: courierName,
          package_weight_grams: pkgRes.metrics.weightGrams,
          label_available: Boolean(labelUrl),
        },
        route: "/api/partner/shipments",
        ipAddress,
        userAgent,
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        dbRow: savedRow,
        detailsMeta: sellerMeta,
      });
      const safeShipment = serializeShipmentForSeller(canonicalShipment);

      const responsePayload = {
        success: true,
        shipment: safeShipment,
        warnings: warnings.length > 0 ? warnings : undefined,
        message:
          warnings.length > 0
            ? `Shiprocket shipment #${createRes.data.shipmentId} created (${warnings[0]}).`
            : awbCode
              ? `Shipment #${createRes.data.shipmentId} created! AWB: ${awbCode}${courierName ? ` (${courierName})` : ""}${labelUrl ? " — Shipping label PDF ready." : "."}`
              : `Shiprocket shipment #${createRes.data.shipmentId} created successfully.`,
      };

      // Defense-in-depth runtime privacy assertion
      assertSellerPayloadContainsNoPii(responsePayload);

      logShipmentDiagnostic({
        actorRole: "business_partner",
        action,
        orderId,
        suborderId,
        outcome: "success",
        httpStatus: 200,
        pickupLocation: createRes.data.pickupLocationUsed,
        weightKg: pkgRes.metrics.weightKg,
        shipmentId: createRes.data.shipmentId,
        awbCode,
      });

      void notifySellerShipmentStatusUpdate({
        sellerUserId: auth.user.id,
        sellerBusinessName:
          typeof auth.partner?.business_name === "string"
            ? auth.partner.business_name
            : null,
        orderId,
        suborderId,
        status: shipmentStatus,
        courierName,
        awbCode,
        customerPiiGuardHints: {
          customerPhone: delivery.phone,
          customerEmail: delivery.email,
          customerAddress: delivery.address,
        },
      });

      return NextResponse.json(responsePayload, { headers: NO_STORE });
    }

    // =========================================================================
    // ACTION 2: ASSIGN AWB (SELLER'S OWN SHIPMENT)
    // =========================================================================
    if (action === "assign_awb") {
      if (!recordedShipmentId || currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          { success: false, error: "Create an active shipment first before assigning an AWB." },
          { status: 400, headers: NO_STORE }
        );
      }

      if (recordedAwbCode) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          suborderId,
          sellerUserId: auth.user.id,
          dbRow: existingShipmentInfo.row,
          detailsMeta: sellerStoredMeta,
        });
        const dupPayload = {
          success: true,
          alreadyAssigned: true,
          shipment: serializeShipmentForSeller(canonicalExisting),
          message: `AWB ${recordedAwbCode} is already assigned.`,
        };
        assertSellerPayloadContainsNoPii(dupPayload);
        return NextResponse.json(dupPayload, { headers: NO_STORE });
      }

      const awbRes = await assignShiprocketAwb({ shipmentId: recordedShipmentId });
      if (!awbRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(awbRes, { forSeller: true });
        assertSellerPayloadContainsNoPii(mapped.body);
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          shipmentId: recordedShipmentId,
          error: mapped.body.error,
        });
        void notifyAdminAlertWhatsapp({
          alertType: "shipment_failed",
          orderId,
          orderNumber: orderId.slice(0, 8).toUpperCase(),
          summary: `Partner Shiprocket ${action} failed for Suborder #${suborderId.slice(0, 8)}: ${mapped.body.error}`,
          details: mapped.body.error_code || "SHIPMENT_ERROR",
          idempotencyKey: `admin_partner_ship_fail:${suborderId}:${action}:${new Date().toISOString().slice(0, 13)}`,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      let labelUrl: string | null = null;
      const labelRes = await generateShiprocketLabel({ shipmentId: recordedShipmentId });
      if (labelRes.ok) {
        labelUrl = labelRes.data.labelUrl;
      }

      const saveRes = await saveSuborderShipmentRow({
        tableAvailable: existingShipmentInfo.tableAvailable,
        supportsSuborderColumn: existingShipmentInfo.supportsSuborderColumn,
        isSingleSellerOrder,
        existingRowId:
          typeof existingShipmentInfo.row?.id === "string"
            ? existingShipmentInfo.row.id
            : null,
        existingRowStatus: currentShipmentStatus || null,
        allowUpdate: true,
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        patch: {
          shiprocket_order_id: recordedShiprocketOrderId || null,
          shiprocket_shipment_id: recordedShipmentId,
          awb_code: awbRes.data.awbCode,
          courier_name: awbRes.data.courierName,
          courier_company_id: awbRes.data.courierCompanyId,
          status: "awb_assigned",
          ...(labelUrl
            ? { tracking_payload: { label_url: labelUrl, label_generated_at: nowIso } }
            : {}),
          updated_at: nowIso,
        },
        extendedFields: {
          ...(labelUrl ? { label_url: labelUrl, label_generated_at: nowIso } : {}),
        },
      });
      if (saveRes.error) {
        const dbErrBody = buildStructuredShipmentError({
          error: `AWB ${awbRes.data.awbCode} was assigned, but saving shipment metadata failed.`,
          errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
          category: "database",
          field: "sf_shipments",
        });
        assertSellerPayloadContainsNoPii(dbErrBody);
        return NextResponse.json(dbErrBody, { status: 500, headers: NO_STORE });
      }
      const savedRow = saveRes.data;

      const sellerMeta: Record<string, unknown> = {
        ...(sellerStoredMeta || {}),
        shiprocket_order_id: recordedShiprocketOrderId || null,
        shiprocket_shipment_id: recordedShipmentId,
        shipment_status: "awb_assigned",
        awb_code: awbRes.data.awbCode,
        courier_name: awbRes.data.courierName,
        courier_company_id: awbRes.data.courierCompanyId,
        ...(labelUrl ? { label_url: labelUrl, label_generated_at: nowIso } : {}),
      };

      await persistSellerShipmentMetaOnOrder(sellerMeta);
      await supabaseAdmin
        .from("sf_seller_suborders")
        .update({
          awb_code: awbRes.data.awbCode,
          courier_name: awbRes.data.courierName,
          updated_at: nowIso,
        })
        .eq("id", suborderId)
        .eq("seller_user_id", auth.user.id);

      const canonical = buildCanonicalShipmentRecord({
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        dbRow: savedRow,
        detailsMeta: sellerMeta,
      });

      const responsePayload = {
        success: true,
        shipment: serializeShipmentForSeller(canonical),
        message: `AWB ${awbRes.data.awbCode} assigned${labelUrl ? " and shipping label ready." : "."}`,
      };
      assertSellerPayloadContainsNoPii(responsePayload);

      void notifySellerShipmentStatusUpdate({
        sellerUserId: auth.user.id,
        sellerBusinessName:
          typeof auth.partner?.business_name === "string"
            ? auth.partner.business_name
            : null,
        orderId,
        suborderId,
        status: "awb_assigned",
        courierName: awbRes.data.courierName,
        awbCode: awbRes.data.awbCode,
      });

      return NextResponse.json(responsePayload, { headers: NO_STORE });
    }

    // =========================================================================
    // ACTION 3: GENERATE LABEL PDF (SELLER'S OWN SHIPMENT)
    // =========================================================================
    if (action === "generate_label") {
      if (!recordedShipmentId || !recordedAwbCode || currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          {
            success: false,
            error: "Both an active Shiprocket shipment and an assigned AWB are required to generate a shipping label.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      const existingLabelUrl =
        sanitizeShiprocketLabelUrl(existingShipmentInfo.row?.label_url) ||
        sanitizeShiprocketLabelUrl(sellerStoredMeta?.label_url) ||
        sanitizeShiprocketLabelUrl(
          (existingShipmentInfo.row?.tracking_payload as Record<string, unknown> | null)?.label_url
        );

      if (existingLabelUrl && body.force_regenerate !== true) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          suborderId,
          sellerUserId: auth.user.id,
          dbRow: existingShipmentInfo.row,
          detailsMeta: sellerStoredMeta,
        });
        const dupPayload = {
          success: true,
          alreadyGenerated: true,
          shipment: serializeShipmentForSeller(canonicalExisting),
          message: "Shipping label PDF is ready for download and printing.",
        };
        assertSellerPayloadContainsNoPii(dupPayload);
        return NextResponse.json(dupPayload, { headers: NO_STORE });
      }

      const labelRes = await generateShiprocketLabel({ shipmentId: recordedShipmentId });
      if (!labelRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(labelRes, { forSeller: true });
        assertSellerPayloadContainsNoPii(mapped.body);
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          shipmentId: recordedShipmentId,
          error: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      const existingPayload =
        existingShipmentInfo.row?.tracking_payload &&
        typeof existingShipmentInfo.row.tracking_payload === "object"
          ? (existingShipmentInfo.row.tracking_payload as Record<string, unknown>)
          : {};

      const saveRes = await saveSuborderShipmentRow({
        tableAvailable: existingShipmentInfo.tableAvailable,
        supportsSuborderColumn: existingShipmentInfo.supportsSuborderColumn,
        isSingleSellerOrder,
        existingRowId:
          typeof existingShipmentInfo.row?.id === "string"
            ? existingShipmentInfo.row.id
            : null,
        existingRowStatus: currentShipmentStatus || null,
        allowUpdate: true,
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        patch: {
          status: currentShipmentStatus || "awb_assigned",
          tracking_payload: {
            ...existingPayload,
            label_url: labelRes.data.labelUrl,
            label_generated_at: nowIso,
          },
          updated_at: nowIso,
        },
        extendedFields: {
          label_url: labelRes.data.labelUrl,
          label_generated_at: nowIso,
        },
      });
      if (saveRes.error) {
        const dbErrBody = buildStructuredShipmentError({
          error: "Shipping label was generated, but saving label metadata failed.",
          errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
          category: "database",
          field: "sf_shipments",
        });
        assertSellerPayloadContainsNoPii(dbErrBody);
        return NextResponse.json(dbErrBody, { status: 500, headers: NO_STORE });
      }
      const savedRow = saveRes.data;

      const sellerMeta: Record<string, unknown> = {
        ...(sellerStoredMeta || {}),
        shiprocket_order_id: recordedShiprocketOrderId || null,
        shiprocket_shipment_id: recordedShipmentId,
        awb_code: recordedAwbCode,
        label_url: labelRes.data.labelUrl,
        label_generated_at: nowIso,
      };
      await persistSellerShipmentMetaOnOrder(sellerMeta);

      const canonical = buildCanonicalShipmentRecord({
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        dbRow: savedRow,
        detailsMeta: sellerMeta,
      });

      const responsePayload = {
        success: true,
        shipment: serializeShipmentForSeller(canonical),
        message: "Shipping label PDF generated and ready for download or printing.",
      };
      assertSellerPayloadContainsNoPii(responsePayload);

      return NextResponse.json(responsePayload, { headers: NO_STORE });
    }

    // =========================================================================
    // ACTION 4: SYNC LIVE TRACKING (SELLER'S OWN SHIPMENT)
    // =========================================================================
    if (action === "sync_tracking") {
      if (!recordedAwbCode || currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          { success: false, error: "No active AWB number recorded for this shipment." },
          { status: 400, headers: NO_STORE }
        );
      }

      const trackRes = await trackShiprocketAwb(recordedAwbCode);
      if (!trackRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(trackRes, { forSeller: true });
        assertSellerPayloadContainsNoPii(mapped.body);
        logShipmentDiagnostic({
          actorRole: "business_partner",
          action,
          orderId,
          suborderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          awbCode: recordedAwbCode,
          error: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      let safeTrackingUrl: string | null = null;
      if (trackRes.data.trackUrl) {
        try {
          const parsed = new URL(trackRes.data.trackUrl);
          if (
            (parsed.protocol === "https:" || parsed.protocol === "http:") &&
            !parsed.username &&
            !parsed.password &&
            isSafePublicHost(parsed.hostname)
          ) {
            safeTrackingUrl = parsed.toString();
          }
        } catch {
          safeTrackingUrl = null;
        }
      }

      const safeCurrentStatus = sanitizeErrorTextForSeller(
        trackRes.data.currentStatus || ""
      );
      const safeScans = sanitizeTrackingScansForSeller(trackRes.data.scans);

      const sellerMeta: Record<string, unknown> = {
        ...(sellerStoredMeta || {}),
        current_tracking_status: safeCurrentStatus,
        ...(safeTrackingUrl ? { tracking_url: safeTrackingUrl } : {}),
        ...(trackRes.data.mappedOrderStatus
          ? { shipment_status: trackRes.data.mappedOrderStatus }
          : {}),
      };
      await persistSellerShipmentMetaOnOrder(sellerMeta);

      if (existingShipmentInfo.tableAvailable && existingShipmentInfo.row?.id) {
        await supabaseAdmin
          .from("sf_shipments")
          .update({
            current_tracking_status: trackRes.data.currentStatus,
            tracking_url: safeTrackingUrl || existingShipmentInfo.row.tracking_url,
            status: trackRes.data.mappedOrderStatus || existingShipmentInfo.row.status,
            last_tracked_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", existingShipmentInfo.row.id);
      }

      if (safeTrackingUrl) {
        await supabaseAdmin
          .from("sf_seller_suborders")
          .update({ tracking_url: safeTrackingUrl, updated_at: nowIso })
          .eq("id", suborderId)
          .eq("seller_user_id", auth.user.id);
      }

      if (trackRes.data.mappedOrderStatus) {
        void notifySellerShipmentStatusUpdate({
          sellerUserId: auth.user.id,
          sellerBusinessName:
            typeof auth.partner?.business_name === "string"
              ? auth.partner.business_name
              : null,
          orderId,
          suborderId,
          status: String(trackRes.data.mappedOrderStatus),
          courierName:
            typeof existingShipmentInfo.row?.courier_name === "string"
              ? existingShipmentInfo.row.courier_name
              : typeof sellerStoredMeta?.courier_name === "string"
                ? sellerStoredMeta.courier_name
                : null,
          awbCode: recordedAwbCode,
        });

        if (
          String(trackRes.data.mappedOrderStatus).toLowerCase() === "delivered" &&
          isSingleSellerOrder
        ) {
          void notifyCustomerOrderDelivered({
            orderId,
            customerMobile:
              typeof orderRec.customer_mobile === "string"
                ? orderRec.customer_mobile
                : null,
            customerName:
              typeof orderRec.customer_name === "string"
                ? orderRec.customer_name
                : null,
            verifiedDeliveredStatus: "delivered",
          });
        }
      }

      // Non-blocking verified tracking WhatsApp updates (Seller: zero customer PII; Customer: delivered/OFD only)
      void (async () => {
        try {
          const sellerContact = await resolveUserWhatsappContact(auth.user.id);
          await notifySellerSuborderWhatsapp({
            sellerUserId: auth.user.id,
            sellerPhone: sellerContact.phone,
            sellerBusinessName:
              String(auth.partner?.business_name || sellerContact.name || "Partner"),
            suborderId,
            suborderNumber: suborderId.slice(0, 8).toUpperCase(),
            orderId,
            orderNumber: orderId.slice(0, 8).toUpperCase(),
            event: "shipment_update",
            statusLabel: safeCurrentStatus || "In Transit",
            awbCode: trackRes.data.awbCode || null,
            courierName: trackRes.data.courierName || null,
          });

          const mappedStatus = String(trackRes.data.mappedOrderStatus || "");
          if (
            mappedStatus === "delivered" ||
            mappedStatus === "out_for_delivery" ||
            safeCurrentStatus
          ) {
            const { data: parentOrd } = await supabaseAdmin
              .from("orders")
              .select("user_id, customer_mobile, customer_name, order_number")
              .eq("id", orderId)
              .maybeSingle();
            const rec = (parentOrd || {}) as Record<string, unknown>;
            const orderNum = String(rec.order_number || orderId.slice(0, 8).toUpperCase());
            const customerPhone =
              typeof rec.customer_mobile === "string" ? rec.customer_mobile : null;
            const customerUserId = typeof rec.user_id === "string" ? rec.user_id : null;

            if (mappedStatus === "delivered" || mappedStatus === "out_for_delivery") {
              await notifyShippingUpdateWhatsapp({
                orderId,
                orderNumber: orderNum,
                userId: customerUserId,
                customerPhone,
                customerName:
                  typeof rec.customer_name === "string" ? rec.customer_name : null,
                stage: mappedStatus === "delivered" ? "delivered" : "out_for_delivery",
                courierName: trackRes.data.courierName || null,
                awbCode: trackRes.data.awbCode || null,
                trackingUrl: safeTrackingUrl,
                verifiedStatus: true,
              });
            }

            // Server-side customer SMS only — zero customer PII ever returned to seller
            await notifyShippingUpdateSms({
              stage:
                mappedStatus === "delivered"
                  ? "delivered"
                  : mappedStatus === "out_for_delivery"
                    ? "out_for_delivery"
                    : "tracking_update",
              orderId,
              orderNumber: orderNum,
              userId: customerUserId,
              customerPhone,
              courierName: trackRes.data.courierName || null,
              awbCode: trackRes.data.awbCode || recordedAwbCode || null,
              trackingStatus: safeCurrentStatus || null,
            });
          }
        } catch {
          // Non-blocking
        }
      })();

      const canonical = buildCanonicalShipmentRecord({
        orderId,
        suborderId,
        sellerUserId: auth.user.id,
        dbRow: existingShipmentInfo.row
          ? {
              ...existingShipmentInfo.row,
              current_tracking_status: safeCurrentStatus,
              tracking_url: safeTrackingUrl || existingShipmentInfo.row.tracking_url,
              status: trackRes.data.mappedOrderStatus || existingShipmentInfo.row.status,
            }
          : null,
        detailsMeta: sellerMeta,
      });

      // Return ONLY operational tracking fields with scan text sanitized so no courier remarks
      // containing customer phone/email can ever leak to the seller browser.
      const responsePayload = {
        success: true,
        shipment: serializeShipmentForSeller(canonical),
        tracking: {
          awb_code: trackRes.data.awbCode,
          courier_name: trackRes.data.courierName,
          current_status: safeCurrentStatus,
          etd: trackRes.data.etd,
          track_url: safeTrackingUrl,
          scans: safeScans,
        },
        message: `Live tracking synced: ${safeCurrentStatus}`,
      };
      assertSellerPayloadContainsNoPii(responsePayload);
      return NextResponse.json(responsePayload, { headers: NO_STORE });
    }

    return NextResponse.json(
      { success: false, error: `Unsupported seller shipment action "${action}".` },
      { status: 400, headers: NO_STORE }
    );
  } catch (err) {
    console.error(
      "PARTNER SHIPMENTS ERROR:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Shipment operation failed." },
      { status: 500, headers: NO_STORE }
    );
  } finally {
    if (lockKey) {
      releaseShipmentInFlightLock(lockKey);
    }
  }
}
