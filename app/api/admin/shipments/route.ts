import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  assignShiprocketAwb,
  cancelShiprocketShipment,
  canCancelShiprocketShipmentStatus,
  createShiprocketOrder,
  fetchShiprocketOrderById,
  fetchShiprocketShipmentById,
  findShiprocketOrderByChannelOrderId,
  generateShiprocketLabel,
  generateShiprocketManifest,
  isSafePublicHost,
  sanitizeShiprocketLabelUrl,
  scheduleShiprocketPickup,
  trackShiprocketAwb,
  verifyShipmentOrderRelationship,
  verifyShiprocketReconciliationMatch,
  type ShiprocketReconciledSnapshot,
} from "@/lib/shiprocket";
import { dispatchNotification } from "@/lib/notifications";
import {
  notifyAdminAlertWhatsapp,
  notifyShippingUpdateWhatsapp,
} from "@/lib/notifications/whatsapp-service";
import {
  notifyAdminShipmentFailed,
  notifyCustomerOrderCancelled,
  notifyCustomerOrderDelivered,
  notifyCustomerOrderShipped,
} from "@/lib/whatsapp-notifications";
import {
  notifyCancellationOrRefundSms,
  notifyShippingUpdateSms,
} from "@/lib/notifications/sms-service";
import {
  handleOrderDeliveryForReferral,
  handleOrderRefundOrCancellationForReferral,
} from "@/lib/referrals-store";
import {
  acquireShipmentInFlightLock as acquireInFlightLock,
  buildCanonicalShipmentRecord,
  buildShippingSchemaStatus,
  buildShiprocketChannelOrderId,
  buildShiprocketOrderItemsAndSubtotal,
  buildStructuredShipmentError,
  extractOrderDeliveryDetails,
  isMissingRpcFunctionError,
  isPostgresUniqueViolationError,
  logShipmentDiagnostic,
  mapShiprocketErrorToHttpResponse,
  pickActiveOrLatestShipmentRow,
  releaseShipmentInFlightLock as releaseInFlightLock,
  resolveAndValidatePackageMetrics,
  validateOrderDeliveryForShiprocket,
  verifyOrderEligibleForShipment,
} from "@/lib/shipment-fulfillment";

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

async function probeOrdersShippingDetailsColumn(): Promise<boolean> {
  const res = await supabaseAdmin
    .from("orders")
    .select("shipping_details")
    .limit(1);
  if (res.error && isMissingColumnError(res.error)) {
    return false;
  }
  if (
    !res.error &&
    Array.isArray(res.data) &&
    res.data.length > 0 &&
    !Object.prototype.hasOwnProperty.call(
      res.data[0] as Record<string, unknown>,
      "shipping_details"
    )
  ) {
    return false;
  }
  return true;
}

function getClientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip") || null;
}

async function recordShipmentAuditEvent(params: {
  request: Request;
  actorId: string;
  actorEmail?: string | null;
  orderId: string;
  eventType: string;
  message: string;
  metadata?: Record<string, unknown>;
}) {
  await supabaseAdmin
    .from("sf_order_events")
    .insert({
      order_id: String(params.orderId),
      event_type: params.eventType,
      actor_id: params.actorId,
      actor_role: "admin",
      message: params.message.slice(0, 400),
      metadata: params.metadata || {},
    })
    .then(() => {}, () => {});

  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: params.actorId,
      event_type: params.eventType,
      route: "/api/admin/shipments",
      ip_address: getClientIp(params.request),
      user_agent: (params.request.headers.get("user-agent") || "").slice(0, 240) || null,
      details: {
        actor_role: "admin",
        actor_email: params.actorEmail || null,
        order_id: String(params.orderId),
        summary: params.message.slice(0, 240),
        ...(params.metadata || {}),
      },
    })
    .then(() => {}, () => {});
}

function extractStoredLabelUrl(
  existingOrderDetails: Record<string, unknown>,
  existingShipment: Record<string, unknown> | null
): string | null {
  const fromRow = sanitizeShiprocketLabelUrl(existingShipment?.label_url);
  if (fromRow) return fromRow;
  const fromOrder = sanitizeShiprocketLabelUrl(existingOrderDetails.label_url);
  if (fromOrder) return fromOrder;
  const payload =
    existingShipment?.tracking_payload &&
    typeof existingShipment.tracking_payload === "object"
      ? (existingShipment.tracking_payload as Record<string, unknown>)
      : null;
  return sanitizeShiprocketLabelUrl(payload?.label_url);
}

function extractStoredManifestUrl(
  existingOrderDetails: Record<string, unknown>,
  existingShipment: Record<string, unknown> | null
): string | null {
  const fromRow = sanitizeShiprocketLabelUrl(existingShipment?.manifest_url);
  if (fromRow) return fromRow;
  const fromOrder = sanitizeShiprocketLabelUrl(existingOrderDetails.manifest_url);
  if (fromOrder) return fromOrder;
  const payload =
    existingShipment?.tracking_payload &&
    typeof existingShipment.tracking_payload === "object"
      ? (existingShipment.tracking_payload as Record<string, unknown>)
      : null;
  return sanitizeShiprocketLabelUrl(payload?.manifest_url);
}

async function upsertOrderShipmentRow(params: {
  shipmentsTableAvailable: boolean;
  existingShipmentId?: string | null;
  existingShipmentStatus?: string | null;
  allowUpdate?: boolean;
  clearLabelUrl?: boolean;
  orderId: string;
  patch: Record<string, unknown>;
  extendedFields?: Record<string, unknown>;
}): Promise<{
  data: Record<string, unknown> | null;
  error: string | null;
  isDuplicate?: boolean;
}> {
  if (!params.shipmentsTableAvailable) {
    return { data: null, error: null };
  }

  const allowUpdate = params.allowUpdate !== false;
  const fullRow: Record<string, unknown> = {
    ...params.patch,
    ...(params.extendedFields || {}),
  };

  // 1. Primary path: atomic PostgreSQL RPC (`sf_upsert_shipment_atomic`) using
  //    advisory transaction locks — fully compatible with partial unique indexes
  //    (eliminates PostgreSQL `42P10` errors from `ON CONFLICT (order_id)`).
  const rpcRes = await supabaseAdmin.rpc("sf_upsert_shipment_atomic", {
    p_order_id: String(params.orderId),
    p_suborder_id: null,
    p_seller_user_id: null,
    p_existing_row_id: params.existingShipmentId || null,
    p_allow_update: allowUpdate,
    p_provider: "shiprocket",
    p_shiprocket_order_id: (fullRow.shiprocket_order_id as string | null) ?? null,
    p_shiprocket_shipment_id: (fullRow.shiprocket_shipment_id as string | null) ?? null,
    p_awb_code: (fullRow.awb_code as string | null) ?? null,
    p_courier_name: (fullRow.courier_name as string | null) ?? null,
    p_courier_company_id:
      fullRow.courier_company_id !== undefined && fullRow.courier_company_id !== null
        ? Number(fullRow.courier_company_id)
        : null,
    p_status: (fullRow.status as string | null) ?? "created",
    p_current_tracking_status:
      (fullRow.current_tracking_status as string | null) ?? null,
    p_tracking_url: (fullRow.tracking_url as string | null) ?? null,
    p_pickup_scheduled_at: (fullRow.pickup_scheduled_at as string | null) ?? null,
    p_pickup_token_number: (fullRow.pickup_token_number as string | null) ?? null,
    p_pickup_location: (fullRow.pickup_location as string | null) ?? null,
    p_package_weight_grams:
      fullRow.package_weight_grams !== undefined && fullRow.package_weight_grams !== null
        ? Number(fullRow.package_weight_grams)
        : null,
    p_package_length_cm:
      fullRow.package_length_cm !== undefined && fullRow.package_length_cm !== null
        ? Number(fullRow.package_length_cm)
        : null,
    p_package_breadth_cm:
      fullRow.package_breadth_cm !== undefined && fullRow.package_breadth_cm !== null
        ? Number(fullRow.package_breadth_cm)
        : null,
    p_package_height_cm:
      fullRow.package_height_cm !== undefined && fullRow.package_height_cm !== null
        ? Number(fullRow.package_height_cm)
        : null,
    p_label_url: (fullRow.label_url as string | null) ?? null,
    p_clear_label_url: params.clearLabelUrl === true,
    p_label_generated_at: (fullRow.label_generated_at as string | null) ?? null,
    p_created_by_user_id: (fullRow.created_by_user_id as string | null) ?? null,
    p_created_by_role: (fullRow.created_by_role as string | null) ?? null,
    p_raw_create_response: fullRow.raw_create_response ?? null,
    p_tracking_payload: fullRow.tracking_payload ?? null,
    p_last_tracked_at: (fullRow.last_tracked_at as string | null) ?? null,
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

  // If the RPC failed for a non-missing-function reason (e.g. FK/trigger check violation),
  // surface the error directly rather than silently ignoring it.
  if (!isMissingRpcFunctionError(rpcRes.error)) {
    return {
      data: null,
      error: rpcRes.error.message,
    };
  }

  // 2. Graceful pre-migration fallback when `sf_upsert_shipment_atomic` is not yet installed:
  //    Never uses `.upsert(..., { onConflict: "order_id" })` so partial unique indexes remain safe.
  const canUpdateExistingRow =
    Boolean(params.existingShipmentId) &&
    allowUpdate &&
    (String(params.existingShipmentStatus || "").toLowerCase() !== "cancelled" ||
      String(fullRow.status || "").toLowerCase() === "cancelled");

  if (canUpdateExistingRow && params.existingShipmentId) {
    let res = await supabaseAdmin
      .from("sf_shipments")
      .update(fullRow)
      .eq("id", params.existingShipmentId)
      .select("*")
      .maybeSingle();

    if (res.error && isMissingColumnError(res.error)) {
      res = await supabaseAdmin
        .from("sf_shipments")
        .update(params.patch)
        .eq("id", params.existingShipmentId)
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
      ...fullRow,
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
 * GET /api/admin/shipments
 * Lists Shiprocket shipment records (merging `sf_shipments` and `orders.shipping_details` fallback
 * so Admin UI always renders active shipments even if `sf_shipments` migration is pending).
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
      { success: false, error: auth.error },
      { status: auth.status, headers: NO_STORE }
    );
  }

  const url = new URL(request.url);
  const orderId = String(url.searchParams.get("orderId") || "").trim();

  let query = supabaseAdmin
    .from("sf_shipments")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(500);

  if (orderId) {
    query = query.eq("order_id", orderId);
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) {
      // Synthesize canonical shipment records from `orders.shipping_details`
      let orderQuery = supabaseAdmin
        .from("orders")
        .select("id, shipping_details")
        .order("created_at", { ascending: false })
        .limit(500);
      if (orderId) {
        orderQuery = orderQuery.eq("id", orderId);
      }
      const { data: orderRows, error: orderFallbackErr } = await orderQuery;
      const ordersShippingDetailsAvailable =
        !(orderFallbackErr && isMissingColumnError(orderFallbackErr)) &&
        !(
          !orderFallbackErr &&
          Array.isArray(orderRows) &&
          orderRows.length > 0 &&
          !Object.prototype.hasOwnProperty.call(
            orderRows[0] as Record<string, unknown>,
            "shipping_details"
          )
        );
      const schemaStatus = buildShippingSchemaStatus({
        sfShipmentsTable: false,
        ordersShippingDetailsColumn: ordersShippingDetailsAvailable,
      });

      const fallbackShipments = [];
      for (const row of (orderRows || []) as Array<Record<string, unknown>>) {
        const oid = String(row.id || "");
        const details =
          row.shipping_details && typeof row.shipping_details === "object"
            ? (row.shipping_details as Record<string, unknown>)
            : null;
        if (!oid || !details) continue;
        const canonical = buildCanonicalShipmentRecord({
          orderId: oid,
          detailsMeta: details,
        });
        if (canonical) fallbackShipments.push(canonical);

        // Also surface any seller-wise shipments stored under `seller_shipments`
        const sellerMap =
          details.seller_shipments &&
          typeof details.seller_shipments === "object" &&
          !Array.isArray(details.seller_shipments)
            ? (details.seller_shipments as Record<string, unknown>)
            : null;
        if (sellerMap) {
          for (const [subId, entry] of Object.entries(sellerMap)) {
            if (!entry || typeof entry !== "object") continue;
            const subCanonical = buildCanonicalShipmentRecord({
              orderId: oid,
              suborderId: subId,
              detailsMeta: entry as Record<string, unknown>,
            });
            if (subCanonical) fallbackShipments.push(subCanonical);
          }
        }
      }

      return NextResponse.json(
        {
          success: true,
          shipments: fallbackShipments,
          migrationPending: true,
          schemaStatus,
        },
        { headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to load shipments." },
      { status: 503, headers: NO_STORE }
    );
  }

  const ordersShippingDetailsAvailable = await probeOrdersShippingDetailsColumn();
  const schemaStatus = buildShippingSchemaStatus({
    sfShipmentsTable: true,
    ordersShippingDetailsColumn: ordersShippingDetailsAvailable,
  });

  const normalized = ((data || []) as Array<Record<string, unknown>>).map((row) =>
    buildCanonicalShipmentRecord({
      orderId: String(row.order_id || ""),
      suborderId: typeof row.suborder_id === "string" ? row.suborder_id : null,
      sellerUserId: typeof row.seller_user_id === "string" ? row.seller_user_id : null,
      dbRow: row,
    }) || row
  );

  return NextResponse.json(
    {
      success: true,
      shipments: normalized,
      migrationPending: !schemaStatus.ready,
      schemaStatus,
    },
    { headers: NO_STORE }
  );
}

/**
 * POST /api/admin/shipments
 * Real Shiprocket Live API fulfillment actions (Admin only):
 * - action: "create_shipment"  -> Creates Shiprocket adhoc order + optionally auto-assigns AWB & generates label PDF
 * - action: "assign_awb"       -> Assigns AWB number via Shiprocket + saves AWB on sf_shipments & orders.shipping_details
 * - action: "generate_label"   -> Generates Shipping Label PDF via Shiprocket + stores validated HTTPS label_url
 * - action: "schedule_pickup"  -> Schedules Shiprocket pickup & updates order status to shipped
 * - action: "cancel_shipment"  -> Cancels pre-dispatch Shiprocket shipment & syncs sf_shipments + orders status
 * - action: "sync_tracking"      -> Fetches live AWB tracking scans & syncs delivery/RTO status
 * - action: "reconcile_shipment" -> Strictly read-only Shiprocket lookup + safe DB link (NEVER creates a shipment)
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
      buildStructuredShipmentError({
        error: auth.error || "Admin authentication required.",
        errorCode: auth.status === 401 ? "AUTH_UNAUTHENTICATED" : "AUTH_FORBIDDEN",
        category: "authentication",
      }),
      { status: auth.status, headers: NO_STORE }
    );
  }

  let lockKey = "";
  try {
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "Invalid JSON request body.",
          errorCode: "VALIDATION_INVALID_BODY",
          category: "validation",
        }),
        { status: 400, headers: NO_STORE }
      );
    }

    const action = String(body.action || "").trim().toLowerCase();
    const orderId = String(body.order_id || "").trim();

    if (action === "preflight_schema") {
      const [shipProbe, hasShippingDetails] = await Promise.all([
        supabaseAdmin.from("sf_shipments").select("id").limit(1),
        probeOrdersShippingDetailsColumn(),
      ]);
      const sfShipmentsTable = !isMissingTableError(shipProbe.error);
      const schemaStatus = buildShippingSchemaStatus({
        sfShipmentsTable,
        ordersShippingDetailsColumn: hasShippingDetails,
      });
      return NextResponse.json(
        {
          success: true,
          migrationPending: !schemaStatus.ready,
          schemaStatus,
        },
        { headers: NO_STORE }
      );
    }

    if (!orderId || !action) {
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "order_id and action are required.",
          errorCode: "VALIDATION_MISSING_PARAMS",
          category: "validation",
          field: !orderId ? "order_id" : "action",
        }),
        { status: 400, headers: NO_STORE }
      );
    }

    lockKey = `admin:${action}:${orderId}`;
    if (!acquireInFlightLock(lockKey)) {
      lockKey = "";
      return NextResponse.json(
        buildStructuredShipmentError({
          error:
            "A shipment operation for this order is already in progress. Please wait a moment.",
          errorCode: "SHIPMENT_IN_FLIGHT",
          category: "duplicate",
          field: "order_id",
        }),
        { status: 409, headers: NO_STORE }
      );
    }

    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr) {
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "Database error while loading the order record.",
          errorCode: "DATABASE_ORDER_LOAD_FAILED",
          category: "database",
          field: "order_id",
        }),
        { status: 500, headers: NO_STORE }
      );
    }

    if (!order) {
      return NextResponse.json(
        buildStructuredShipmentError({
          error: "Order not found.",
          errorCode: "VALIDATION_ORDER_NOT_FOUND",
          category: "validation",
          field: "order_id",
        }),
        { status: 404, headers: NO_STORE }
      );
    }

    const orderRec = order as Record<string, unknown>;

    // Load whole-order shipment(s) from `sf_shipments` (handles cancelled history + active row without `.maybeSingle()` PGRST116)
    let existingShipment: Record<string, unknown> | null = null;
    let shipLoadErr: { code?: string; message?: string } | null = null;

    const shipRes = await supabaseAdmin
      .from("sf_shipments")
      .select("*")
      .eq("order_id", String(orderId))
      .is("suborder_id", null)
      .order("created_at", { ascending: false });

    if (shipRes.error && isMissingColumnError(shipRes.error)) {
      const legacyShipRes = await supabaseAdmin
        .from("sf_shipments")
        .select("*")
        .eq("order_id", String(orderId))
        .order("created_at", { ascending: false });
      existingShipment = pickActiveOrLatestShipmentRow(
        legacyShipRes.data as Array<Record<string, unknown>> | null
      );
      shipLoadErr = legacyShipRes.error;
    } else {
      existingShipment = pickActiveOrLatestShipmentRow(
        shipRes.data as Array<Record<string, unknown>> | null
      );
      shipLoadErr = shipRes.error;
    }

    const shipmentsTableAvailable = !isMissingTableError(shipLoadErr);
    const hasOrderShippingDetailsColumn = Object.prototype.hasOwnProperty.call(
      orderRec,
      "shipping_details"
    );
    const nowIso = new Date().toISOString();

    const existingOrderDetails =
      orderRec.shipping_details && typeof orderRec.shipping_details === "object"
        ? (orderRec.shipping_details as Record<string, unknown>)
        : {};

    const recordedShipmentId = String(
      existingShipment?.shiprocket_shipment_id ||
        existingOrderDetails.shiprocket_shipment_id ||
        ""
    ).trim();
    const recordedShiprocketOrderId = String(
      existingShipment?.shiprocket_order_id ||
        existingOrderDetails.shiprocket_order_id ||
        ""
    ).trim();
    const recordedAwbCode = String(
      existingShipment?.awb_code || existingOrderDetails.awb_code || ""
    ).trim();
    const currentShipmentStatus = String(
      existingShipment?.status || existingOrderDetails.shipment_status || ""
    )
      .trim()
      .toLowerCase();
    const currentOrderStatus = String(orderRec.order_status || "")
      .trim()
      .toLowerCase();

    // =========================================================================
    // 1. CREATE SHIPROCKET SHIPMENT
    // =========================================================================
    if (action === "create_shipment") {
      const eligibility = verifyOrderEligibleForShipment({
        orderPaymentStatus: orderRec.payment_status,
        orderStatus: orderRec.order_status,
        paymentMethod: orderRec.payment_method,
      });
      if (!eligibility.ok) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "rejected",
          httpStatus: eligibility.httpStatus,
          errorCode: eligibility.errorCode,
          category: eligibility.category,
          field: eligibility.field,
          error: eligibility.error,
        });
        return NextResponse.json(
          buildStructuredShipmentError({
            error: eligibility.error,
            errorCode: eligibility.errorCode,
            category: eligibility.category,
            field: eligibility.field,
          }),
          { status: eligibility.httpStatus, headers: NO_STORE }
        );
      }

      // Prevent duplicate Shiprocket shipments across BOTH `sf_shipments` AND `orders.shipping_details`
      if (recordedShipmentId && currentShipmentStatus !== "cancelled") {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "duplicate",
          httpStatus: 200,
          errorCode: "SHIPMENT_ALREADY_EXISTS",
          category: "duplicate",
          shipmentId: recordedShipmentId,
          awbCode: recordedAwbCode || null,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyCreated: true,
            shipment: canonicalExisting,
            message: `Shiprocket shipment #${recordedShipmentId} already exists for this order.`,
          },
          { headers: NO_STORE }
        );
      }

      const schemaStatus = buildShippingSchemaStatus({
        sfShipmentsTable: shipmentsTableAvailable,
        ordersShippingDetailsColumn: hasOrderShippingDetailsColumn,
      });

      // Fail-fast persistence preflight BEFORE calling Shiprocket:
      // Block whenever NEITHER store exists, or when strict full-schema preflight is requested
      // and either `public.sf_shipments` or `public.orders.shipping_details` is missing.
      const strictSchemaRequired = body.require_full_schema === true;
      if (
        (!shipmentsTableAvailable && !hasOrderShippingDetailsColumn) ||
        (strictSchemaRequired && !schemaStatus.ready)
      ) {
        const missingLabel = schemaStatus.missingItems.join(" and ");
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "rejected",
          httpStatus: 503,
          errorCode: "DATABASE_MIGRATION_REQUIRED",
          category: "database",
          field: !shipmentsTableAvailable ? "sf_shipments" : "orders.shipping_details",
          error: `Blocked Shiprocket shipment creation before API call: missing ${missingLabel} in Supabase.`,
        });
        return NextResponse.json(
          {
            ...buildStructuredShipmentError({
              error: `Database shipping schema is not installed yet (missing ${missingLabel}). Shipment creation was blocked before contacting Shiprocket to prevent orphaned shipments. Apply the pending SQL migrations first.`,
              errorCode: "DATABASE_MIGRATION_REQUIRED",
              category: "database",
              field: !shipmentsTableAvailable ? "sf_shipments" : "orders.shipping_details",
            }),
            migrationPending: true,
            schemaStatus,
          },
          { status: 503, headers: NO_STORE }
        );
      }

      const rawItems = Array.isArray(orderRec.items)
        ? (orderRec.items as Array<Record<string, unknown>>)
        : [];
      if (rawItems.length === 0) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error: "Shipment cannot be created: order has no items to ship.",
            errorCode: "VALIDATION_EMPTY_ITEMS",
            category: "validation",
            field: "items",
          }),
          { status: 400, headers: NO_STORE }
        );
      }

      // Extract & validate customer delivery info from actual production columns
      const delivery = extractOrderDeliveryDetails(orderRec);
      const deliveryCheck = validateOrderDeliveryForShiprocket(delivery);
      if (!deliveryCheck.ok) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "rejected",
          httpStatus: 400,
          errorCode: deliveryCheck.errorCode,
          category: deliveryCheck.category,
          field: deliveryCheck.field,
          error: deliveryCheck.error,
        });
        return NextResponse.json(
          buildStructuredShipmentError({
            error: deliveryCheck.error,
            errorCode: deliveryCheck.errorCode,
            category: deliveryCheck.category,
            field: deliveryCheck.field,
          }),
          { status: 400, headers: NO_STORE }
        );
      }

      const dimsFallback =
        existingOrderDetails.dimensions &&
        typeof existingOrderDetails.dimensions === "object"
          ? (existingOrderDetails.dimensions as Record<string, unknown>)
          : null;

      const fallbackWeightGrams = Number(
        orderRec.total_weight_grams ||
          existingOrderDetails.chargeable_weight_grams ||
          existingOrderDetails.total_weight_grams ||
          0
      );

      const pkgRes = resolveAndValidatePackageMetrics({
        overrides: {
          weightGrams: body.weight_grams,
          weightKg: body.weight_kg,
          lengthCm: body.length_cm,
          breadthCm: body.breadth_cm,
          heightCm: body.height_cm,
        },
        fallbackWeightGrams: fallbackWeightGrams > 0 ? fallbackWeightGrams : null,
        fallbackDimensions: dimsFallback,
        items: rawItems,
      });

      if (!pkgRes.ok) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "rejected",
          httpStatus: 400,
          errorCode: pkgRes.errorCode,
          category: pkgRes.category,
          field: pkgRes.field,
          error: pkgRes.error,
        });
        return NextResponse.json(
          buildStructuredShipmentError({
            error: pkgRes.error,
            errorCode: pkgRes.errorCode,
            category: pkgRes.category,
            field: pkgRes.field,
          }),
          { status: 400, headers: NO_STORE }
        );
      }

      const { items: srItems, itemsSubtotal } =
        buildShiprocketOrderItemsAndSubtotal(rawItems);
      const shippingCharges = Math.max(0, Number(orderRec.shipping_amount || 0));
      const totalDiscount = Math.max(0, Number(orderRec.discount_amount || 0));

      // Clean channel order_id without trailing hyphens (e.g. `SF-b0ce67cb-0a0f-4e59-b124-45695ac4f676`)
      const isRecreate = currentShipmentStatus === "cancelled";
      const channelOrderId = buildShiprocketChannelOrderId({
        orderId: String(orderRec.id),
        isSingleSellerOrder: true,
        isRecreate,
      });

      const requestedPickupLocation =
        typeof body.pickup_location === "string" && body.pickup_location.trim()
          ? body.pickup_location.trim()
          : undefined;

      // Pre-create external Shiprocket read-only lookup:
      // Prevents duplicate/orphaned shipments if an earlier attempt succeeded in Shiprocket
      // before the database schema or order update finished.
      if (!isRecreate) {
        const preCheckExternal = await findShiprocketOrderByChannelOrderId(orderId);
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
            const recoveredUpsert = await upsertOrderShipmentRow({
              shipmentsTableAvailable,
              existingShipmentId: null,
              existingShipmentStatus: currentShipmentStatus || null,
              allowUpdate: false,
              orderId,
              patch: {
                shiprocket_order_id: snap.shiprocketOrderId,
                shiprocket_shipment_id: recoveredId,
                awb_code: snap.awbCode,
                courier_name: snap.courierName,
                courier_company_id: snap.courierCompanyId,
                status: snap.normalizedStatus,
                current_tracking_status: snap.rawStatus,
                tracking_url: snap.trackingUrl,
                pickup_scheduled_at: snap.pickupScheduledAt,
                raw_create_response: snap.raw,
                tracking_payload: {
                  ...(snap.labelUrl ? { label_url: snap.labelUrl } : {}),
                  recovered_on_create_at: nowIso,
                  recovered_by: auth.user.id,
                  shipping_charges: shippingCharges,
                  delivery_pincode: delivery.pincode,
                },
                updated_at: nowIso,
              },
              extendedFields: {
                pickup_location: snap.pickupLocation || requestedPickupLocation || null,
                package_weight_grams: snap.weightGrams ?? pkgRes.metrics.weightGrams,
                package_length_cm: snap.lengthCm ?? pkgRes.metrics.lengthCm,
                package_breadth_cm: snap.breadthCm ?? pkgRes.metrics.breadthCm,
                package_height_cm: snap.heightCm ?? pkgRes.metrics.heightCm,
                label_url: snap.labelUrl,
                label_generated_at: snap.labelUrl ? nowIso : null,
                created_by_user_id: auth.user.id,
                created_by_role: "admin",
              },
            });

            if (recoveredUpsert.isDuplicate) {
              return NextResponse.json(
                buildStructuredShipmentError({
                  error:
                    "An active shipment already exists for this order (concurrent creation blocked by database uniqueness constraint).",
                  errorCode: "SHIPMENT_ALREADY_EXISTS",
                  category: "duplicate",
                  field: "order_id",
                }),
                { status: 409, headers: NO_STORE }
              );
            }

            const recoveredOrderDetails: Record<string, unknown> = {
              ...existingOrderDetails,
              shiprocket_order_id: snap.shiprocketOrderId,
              shiprocket_shipment_id: recoveredId,
              shipment_status: snap.normalizedStatus,
              awb_code: snap.awbCode,
              ...(snap.courierName ? { courier_name: snap.courierName } : {}),
              ...(snap.courierCompanyId
                ? { courier_company_id: snap.courierCompanyId }
                : {}),
              ...(snap.pickupLocation
                ? { pickup_location: snap.pickupLocation }
                : {}),
              package_weight_grams: snap.weightGrams ?? pkgRes.metrics.weightGrams,
              package_length_cm: snap.lengthCm ?? pkgRes.metrics.lengthCm,
              package_breadth_cm: snap.breadthCm ?? pkgRes.metrics.breadthCm,
              package_height_cm: snap.heightCm ?? pkgRes.metrics.heightCm,
              ...(snap.trackingUrl ? { tracking_url: snap.trackingUrl } : {}),
              ...(snap.labelUrl ? { label_url: snap.labelUrl } : {}),
              ...(snap.rawStatus ? { current_tracking_status: snap.rawStatus } : {}),
              shipping_charges: shippingCharges,
              delivery_pincode: delivery.pincode,
              reconciled_at: nowIso,
              reconciled_by: auth.user.id,
              updated_at: nowIso,
            };

            const recoveredNextOrderStatus =
              currentOrderStatus === "shipped" ||
              currentOrderStatus === "out_for_delivery" ||
              currentOrderStatus === "delivered"
                ? String(orderRec.order_status)
                : snap.awbCode &&
                    (snap.normalizedStatus === "shipped" ||
                      snap.normalizedStatus === "out_for_delivery" ||
                      snap.normalizedStatus === "delivered")
                  ? snap.normalizedStatus
                  : "ready_to_ship";

            if (hasOrderShippingDetailsColumn) {
              await supabaseAdmin
                .from("orders")
                .update({
                  order_status: recoveredNextOrderStatus,
                  shipping_details: recoveredOrderDetails,
                })
                .eq("id", orderId);
            }

            await recordShipmentAuditEvent({
              request,
              actorId: auth.user.id,
              actorEmail: auth.user.email,
              orderId,
              eventType: "shiprocket_shipment_reconciled",
              message: `Detected existing Shiprocket shipment #${recoveredId} before creation and linked it safely without creating a duplicate.`,
              metadata: {
                shiprocket_order_id: snap.shiprocketOrderId,
                shiprocket_shipment_id: recoveredId,
                awb_code: snap.awbCode,
                matched_by: preMatch.matchedBy,
              },
            });

            const canonicalRecovered = buildCanonicalShipmentRecord({
              orderId,
              dbRow: recoveredUpsert.data,
              detailsMeta: recoveredOrderDetails,
            });

            return NextResponse.json(
              {
                success: true,
                alreadyCreated: true,
                recoveredExisting: true,
                shipment: canonicalRecovered,
                orderStatus: recoveredNextOrderStatus,
                schemaStatus,
                message: `Existing Shiprocket shipment #${recoveredId} was found and linked safely without creating a duplicate.`,
              },
              { headers: NO_STORE }
            );
          }
        }
      }

      const createRes = await createShiprocketOrder({
        orderId: channelOrderId,
        orderDateIso: String(orderRec.created_at || nowIso),
        pickupLocation: requestedPickupLocation,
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
        shippingCharges,
        totalDiscount,
        weightKg: pkgRes.metrics.weightKg,
        lengthCm: pkgRes.metrics.lengthCm,
        breadthCm: pkgRes.metrics.breadthCm,
        heightCm: pkgRes.metrics.heightCm,
      });

      if (!createRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(createRes, {
          forSeller: false,
        });
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          fieldErrorKeys: mapped.body.field_errors
            ? Object.keys(mapped.body.field_errors)
            : null,
          pickupLocation:
            requestedPickupLocation ||
            process.env.SHIPROCKET_PICKUP_LOCATION ||
            "Primary",
          weightKg: pkgRes.metrics.weightKg,
          error: mapped.body.error,
        });
        void notifyAdminShipmentFailed({
          orderId,
          actorRole: "admin",
          errorCode: mapped.body.error_code,
          errorSummary: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      let awbCode: string | null = createRes.data.awbCode || null;
      let courierName: string | null =
        createRes.data.courierName ||
        (typeof existingOrderDetails.courier_name === "string"
          ? existingOrderDetails.courier_name
          : null);
      let courierCompanyId: number | null = null;
      let labelUrl: string | null = null;
      let labelGeneratedAt: string | null = null;
      let shipmentStatus = awbCode ? "awb_assigned" : "created";
      const warnings: string[] = [];

      // Optionally auto-assign AWB and generate official Shiprocket Label PDF in the same workflow
      const autoFinalize = body.auto_assign_awb_and_label === true;
      if (autoFinalize) {
        if (!awbCode) {
          const awbRes = await assignShiprocketAwb({
            shipmentId: createRes.data.shipmentId,
            courierId: body.courier_id ? Number(body.courier_id) : undefined,
          });
          if (awbRes.ok) {
            awbCode = awbRes.data.awbCode;
            courierName = awbRes.data.courierName || courierName;
            courierCompanyId = awbRes.data.courierCompanyId;
            shipmentStatus = "awb_assigned";
          } else {
            warnings.push(`Shipment created, but AWB auto-assignment needs retry: ${awbRes.error}`);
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
            warnings.push(`AWB assigned, but shipping label generation needs retry: ${labelRes.error}`);
          }
        }
      }

      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId: null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: false,
        orderId,
        patch: {
          shiprocket_order_id: createRes.data.shiprocketOrderId,
          shiprocket_shipment_id: createRes.data.shipmentId,
          awb_code: awbCode,
          courier_name: courierName,
          courier_company_id: courierCompanyId,
          status: shipmentStatus,
          current_tracking_status: null,
          pickup_scheduled_at: null,
          pickup_token_number: null,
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
          created_by_role: "admin",
        },
      });

      if (upsertRes.isDuplicate) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "duplicate",
          httpStatus: 409,
          errorCode: "SHIPMENT_ALREADY_EXISTS",
          category: "duplicate",
          shipmentId: createRes.data.shipmentId,
          error: upsertRes.error,
        });
        return NextResponse.json(
          buildStructuredShipmentError({
            error:
              "An active shipment already exists for this order (concurrent creation blocked by database uniqueness constraint).",
            errorCode: "SHIPMENT_ALREADY_EXISTS",
            category: "duplicate",
            field: "order_id",
          }),
          { status: 409, headers: NO_STORE }
        );
      }

      if (upsertRes.error) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: 500,
          errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
          category: "database",
          shipmentId: createRes.data.shipmentId,
          error: upsertRes.error,
        });
        return NextResponse.json(
          {
            ...buildStructuredShipmentError({
              error: `Shiprocket created shipment #${createRes.data.shipmentId}, but saving to sf_shipments failed: ${upsertRes.error}. Do NOT create a duplicate shipment; reconcile shipment #${createRes.data.shipmentId} once the database error is resolved.`,
              errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
              category: "database",
              field: "sf_shipments",
            }),
            shipmentId: createRes.data.shipmentId,
            shiprocketOrderId: createRes.data.shiprocketOrderId,
            reconcileHint: {
              action: "reconcile_shipment",
              order_id: orderId,
              shipment_id: createRes.data.shipmentId,
              dry_run: true,
            },
          },
          { status: 500, headers: NO_STORE }
        );
      }

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        shiprocket_order_id: createRes.data.shiprocketOrderId,
        shiprocket_shipment_id: createRes.data.shipmentId,
        shipment_status: shipmentStatus,
        awb_code: awbCode,
        ...(courierName ? { courier_name: courierName } : {}),
        ...(courierCompanyId ? { courier_company_id: courierCompanyId } : {}),
        pickup_location: createRes.data.pickupLocationUsed,
        shipping_charges: shippingCharges,
        delivery_pincode: delivery.pincode,
        package_weight_grams: pkgRes.metrics.weightGrams,
        package_length_cm: pkgRes.metrics.lengthCm,
        package_breadth_cm: pkgRes.metrics.breadthCm,
        package_height_cm: pkgRes.metrics.heightCm,
        label_url: labelUrl,
        label_generated_at: labelGeneratedAt,
        shipment_cancelled_at: null,
        shipment_cancel_reason: null,
        updated_at: nowIso,
      };

      // NEVER mark order as `shipped` merely for creating a shipment; preserve Razorpay payment columns.
      const nextOrderStatus =
        currentOrderStatus === "shipped" || currentOrderStatus === "out_for_delivery"
          ? String(orderRec.order_status)
          : "ready_to_ship";

      let orderUpdateErr: { code?: string; message?: string } | null = null;
      if (hasOrderShippingDetailsColumn) {
        const res = await supabaseAdmin
          .from("orders")
          .update({
            order_status: nextOrderStatus,
            shipping_details: nextShippingDetails,
          })
          .eq("id", orderId);
        orderUpdateErr = res.error;
      } else {
        const res = await supabaseAdmin
          .from("orders")
          .update({ order_status: nextOrderStatus })
          .eq("id", orderId);
        orderUpdateErr = res.error;
        warnings.push(
          "Shipment was saved to sf_shipments, but orders.shipping_details column is pending migration."
        );
      }

      if (
        orderUpdateErr &&
        shipmentsTableAvailable &&
        upsertRes.data &&
        isMissingColumnError(orderUpdateErr)
      ) {
        const statusOnlyRes = await supabaseAdmin
          .from("orders")
          .update({ order_status: nextOrderStatus })
          .eq("id", orderId);
        orderUpdateErr = statusOnlyRes.error;
        if (!orderUpdateErr) {
          warnings.push(
            "Shipment was saved to sf_shipments, but orders.shipping_details column is pending migration."
          );
        }
      }

      if (orderUpdateErr) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: 500,
          errorCode: "DATABASE_ORDER_UPDATE_FAILED",
          category: "database",
          shipmentId: createRes.data.shipmentId,
          error: `Order DB update failed after Shiprocket creation: ${orderUpdateErr.message}`,
        });
        return NextResponse.json(
          {
            ...buildStructuredShipmentError({
              error: `Shiprocket created shipment #${createRes.data.shipmentId}, but saving to the order record failed. Do NOT create a duplicate shipment; use action="reconcile_shipment" with shipment_id="${createRes.data.shipmentId}" after fixing the database schema.`,
              errorCode: "DATABASE_ORDER_UPDATE_FAILED",
              category: "database",
              field: "orders",
            }),
            shipmentId: createRes.data.shipmentId,
            shiprocketOrderId: createRes.data.shiprocketOrderId,
            reconcileHint: {
              action: "reconcile_shipment",
              order_id: orderId,
              shipment_id: createRes.data.shipmentId,
              dry_run: true,
            },
          },
          { status: 500, headers: NO_STORE }
        );
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_shipment_created",
        message: `Created Shiprocket shipment #${createRes.data.shipmentId} (SR Order #${createRes.data.shiprocketOrderId})${awbCode ? ` with AWB ${awbCode}` : ""}.`,
        metadata: {
          shiprocket_order_id: createRes.data.shiprocketOrderId,
          shiprocket_shipment_id: createRes.data.shipmentId,
          awb_code: awbCode,
          courier_name: courierName,
          pickup_location: createRes.data.pickupLocationUsed,
          package_weight_grams: pkgRes.metrics.weightGrams,
          recreated_after_cancel: isRecreate,
        },
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      logShipmentDiagnostic({
        actorRole: "admin",
        action,
        orderId,
        outcome: "success",
        httpStatus: 200,
        pickupLocation: createRes.data.pickupLocationUsed,
        weightKg: pkgRes.metrics.weightKg,
        shipmentId: createRes.data.shipmentId,
        awbCode,
      });

      return NextResponse.json(
        {
          success: true,
          shipment: canonicalShipment,
          labelUrl,
          labelDownloadUrl: canonicalShipment?.label_download_url || null,
          orderStatus: nextOrderStatus,
          persistedToShipmentsTable: Boolean(upsertRes.data),
          schemaStatus,
          warnings: warnings.length > 0 ? warnings : undefined,
          message:
            warnings.length > 0
              ? `Shiprocket shipment #${createRes.data.shipmentId} created (${warnings[0]}).`
              : awbCode
                ? `Shiprocket shipment #${createRes.data.shipmentId} created with AWB ${awbCode}${courierName ? ` (${courierName})` : ""}${labelUrl ? " and shipping label ready." : "."}`
                : `Shiprocket shipment #${createRes.data.shipmentId} created successfully.`,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 2. ASSIGN AWB
    // =========================================================================
    if (action === "assign_awb") {
      if (currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          {
            success: false,
            error:
              "Cannot assign an AWB to a cancelled shipment. Create a new shipment first.",
          },
          { status: 409, headers: NO_STORE }
        );
      }

      const relCheck = verifyShipmentOrderRelationship({
        expectedShipmentId: recordedShipmentId,
        requestedShipmentId: body.shipment_id ? String(body.shipment_id) : null,
      });
      if (!relCheck.ok) {
        return NextResponse.json(
          { success: false, error: relCheck.error },
          { status: 403, headers: NO_STORE }
        );
      }

      const shipmentId = recordedShipmentId || String(body.shipment_id || "").trim();
      if (!shipmentId) {
        return NextResponse.json(
          {
            success: false,
            error: "Create a Shiprocket shipment first before assigning an AWB.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      if (recordedAwbCode && !body.force_reassign) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyAssigned: true,
            shipment: canonicalExisting,
            message: `AWB ${recordedAwbCode} is already assigned to this shipment.`,
          },
          { headers: NO_STORE }
        );
      }

      const awbRes = await assignShiprocketAwb({
        shipmentId,
        courierId: body.courier_id ? Number(body.courier_id) : undefined,
      });

      if (!awbRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(awbRes, { forSeller: false });
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          shipmentId,
          error: mapped.body.error,
        });
        void notifyAdminAlertWhatsapp({
          alertType: "shipment_failed",
          orderId,
          orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
          summary: `Shiprocket ${action} failed for Order #${orderId}: ${mapped.body.error}`,
          details: mapped.body.error_code || "SHIPMENT_ERROR",
          idempotencyKey: `admin_ship_fail:${orderId}:${action}:${new Date().toISOString().slice(0, 13)}`,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId:
          typeof existingShipment?.id === "string" ? existingShipment.id : null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: true,
        orderId,
        patch: {
          shiprocket_order_id: recordedShiprocketOrderId || null,
          shiprocket_shipment_id: shipmentId,
          awb_code: awbRes.data.awbCode,
          courier_name:
            awbRes.data.courierName ||
            (typeof existingShipment?.courier_name === "string"
              ? existingShipment.courier_name
              : null),
          courier_company_id: awbRes.data.courierCompanyId,
          status: "awb_assigned",
          updated_at: nowIso,
        },
      });

      if (upsertRes.error) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error: `AWB ${awbRes.data.awbCode} assigned in Shiprocket, but saving to sf_shipments failed: ${upsertRes.error}`,
            errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
            category: "database",
            field: "sf_shipments",
          }),
          { status: 500, headers: NO_STORE }
        );
      }

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        shiprocket_shipment_id: shipmentId,
        ...(recordedShiprocketOrderId
          ? { shiprocket_order_id: recordedShiprocketOrderId }
          : {}),
        shipment_status: "awb_assigned",
        awb_code: awbRes.data.awbCode,
        ...(awbRes.data.courierName
          ? { courier_name: awbRes.data.courierName }
          : {}),
        ...(awbRes.data.courierCompanyId
          ? { courier_company_id: awbRes.data.courierCompanyId }
          : {}),
        updated_at: nowIso,
      };

      const { error: orderUpdateErr } = await supabaseAdmin
        .from("orders")
        .update({ shipping_details: nextShippingDetails })
        .eq("id", orderId);

      if (orderUpdateErr) {
        return NextResponse.json(
          {
            success: false,
            error: `AWB ${awbRes.data.awbCode} assigned in Shiprocket, but saving to order record failed.`,
          },
          { status: 500, headers: NO_STORE }
        );
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_awb_assigned",
        message: `Assigned AWB ${awbRes.data.awbCode}${awbRes.data.courierName ? ` (${awbRes.data.courierName})` : ""}.`,
        metadata: {
          shiprocket_shipment_id: shipmentId,
          awb_code: awbRes.data.awbCode,
          courier_name: awbRes.data.courierName,
        },
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      return NextResponse.json(
        {
          success: true,
          shipment: canonicalShipment,
          message: `AWB ${awbRes.data.awbCode} assigned successfully.`,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 3. GENERATE SHIPPING LABEL PDF
    // =========================================================================
    if (action === "generate_label") {
      if (currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          {
            success: false,
            error: "Cannot generate a shipping label for a cancelled shipment.",
          },
          { status: 409, headers: NO_STORE }
        );
      }

      const relCheck = verifyShipmentOrderRelationship({
        expectedShipmentId: recordedShipmentId,
        expectedAwbCode: recordedAwbCode,
        requestedShipmentId: body.shipment_id ? String(body.shipment_id) : null,
        requestedAwbCode: body.awb_code ? String(body.awb_code) : null,
      });
      if (!relCheck.ok) {
        return NextResponse.json(
          { success: false, error: relCheck.error },
          { status: 403, headers: NO_STORE }
        );
      }

      const shipmentId = recordedShipmentId || String(body.shipment_id || "").trim();
      if (!shipmentId || !recordedAwbCode) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Both a Shiprocket shipment and an assigned AWB number are required before generating a shipping label PDF.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      const existingLabelUrl = extractStoredLabelUrl(
        existingOrderDetails,
        existingShipment
      );
      if (existingLabelUrl && body.force_regenerate !== true) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyGenerated: true,
            labelUrl: existingLabelUrl,
            labelDownloadUrl: canonicalExisting?.label_download_url || null,
            shipment: canonicalExisting,
            message: "Shipping label PDF is already generated for this shipment.",
          },
          { headers: NO_STORE }
        );
      }

      const labelRes = await generateShiprocketLabel({ shipmentId });
      if (!labelRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(labelRes, { forSeller: false });
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          shipmentId,
          error: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      const existingPayload =
        existingShipment?.tracking_payload &&
        typeof existingShipment.tracking_payload === "object"
          ? (existingShipment.tracking_payload as Record<string, unknown>)
          : {};

      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId:
          typeof existingShipment?.id === "string" ? existingShipment.id : null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: true,
        orderId,
        patch: {
          shiprocket_order_id: recordedShiprocketOrderId || null,
          shiprocket_shipment_id: shipmentId,
          awb_code: recordedAwbCode,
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

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        label_url: labelRes.data.labelUrl,
        label_generated_at: nowIso,
        updated_at: nowIso,
      };

      const { error: orderUpdateErr } = await supabaseAdmin
        .from("orders")
        .update({ shipping_details: nextShippingDetails })
        .eq("id", orderId);

      if (orderUpdateErr) {
        return NextResponse.json(
          {
            success: false,
            error: "Label generated by Shiprocket, but saving label metadata failed.",
          },
          { status: 500, headers: NO_STORE }
        );
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_label_generated",
        message: `Generated Shiprocket shipping label PDF for shipment #${shipmentId} (AWB ${recordedAwbCode}).`,
        metadata: {
          shiprocket_shipment_id: shipmentId,
          awb_code: recordedAwbCode,
          regenerated: Boolean(existingLabelUrl),
        },
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      return NextResponse.json(
        {
          success: true,
          labelUrl: labelRes.data.labelUrl,
          labelDownloadUrl: canonicalShipment?.label_download_url || null,
          shipment: canonicalShipment,
          message: labelRes.data.message,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 3B. GENERATE SHIPPING MANIFEST PDF
    // =========================================================================
    if (action === "generate_manifest") {
      if (currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          buildStructuredShipmentError({
            error: "Cannot generate a manifest for a cancelled shipment.",
            errorCode: "SHIPMENT_ALREADY_CANCELLED",
            category: "validation",
            field: "shipment_id",
          }),
          { status: 409, headers: NO_STORE }
        );
      }

      const relCheck = verifyShipmentOrderRelationship({
        expectedShipmentId: recordedShipmentId,
        expectedAwbCode: recordedAwbCode,
        requestedShipmentId: body.shipment_id ? String(body.shipment_id) : null,
        requestedAwbCode: body.awb_code ? String(body.awb_code) : null,
      });
      if (!relCheck.ok) {
        return NextResponse.json(
          { success: false, error: relCheck.error },
          { status: 403, headers: NO_STORE }
        );
      }

      const shipmentId = recordedShipmentId || String(body.shipment_id || "").trim();
      if (!shipmentId || !recordedAwbCode) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error:
              "Both a Shiprocket shipment and an assigned AWB number are required before generating a manifest.",
            errorCode: "VALIDATION_AWB_REQUIRED",
            category: "validation",
            field: "awb_code",
          }),
          { status: 400, headers: NO_STORE }
        );
      }

      const existingManifestUrl = extractStoredManifestUrl(
        existingOrderDetails,
        existingShipment
      );
      if (existingManifestUrl && body.force_regenerate !== true) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyGenerated: true,
            manifestUrl: existingManifestUrl,
            shipment: canonicalExisting,
            message: "Shipping manifest PDF is already generated for this shipment.",
          },
          { headers: NO_STORE }
        );
      }

      const manifestRes = await generateShiprocketManifest({ shipmentId });
      if (!manifestRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(manifestRes, {
          forSeller: false,
        });
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          shipmentId,
          error: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      const existingPayload =
        existingShipment?.tracking_payload &&
        typeof existingShipment.tracking_payload === "object"
          ? (existingShipment.tracking_payload as Record<string, unknown>)
          : {};

      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId:
          typeof existingShipment?.id === "string" ? existingShipment.id : null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: true,
        orderId,
        patch: {
          shiprocket_order_id: recordedShiprocketOrderId || null,
          shiprocket_shipment_id: shipmentId,
          awb_code: recordedAwbCode,
          status: currentShipmentStatus || "awb_assigned",
          tracking_payload: {
            ...existingPayload,
            manifest_url: manifestRes.data.manifestUrl,
            manifest_generated_at: nowIso,
          },
          updated_at: nowIso,
        },
        extendedFields: {
          manifest_url: manifestRes.data.manifestUrl,
          manifest_generated_at: nowIso,
        },
      });

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        manifest_url: manifestRes.data.manifestUrl,
        manifest_generated_at: nowIso,
        updated_at: nowIso,
      };

      if (hasOrderShippingDetailsColumn) {
        const { error: orderUpdateErr } = await supabaseAdmin
          .from("orders")
          .update({ shipping_details: nextShippingDetails })
          .eq("id", orderId);
        if (orderUpdateErr) {
          return NextResponse.json(
            buildStructuredShipmentError({
              error: "Manifest generated by Shiprocket, but saving manifest metadata failed.",
              errorCode: "DATABASE_ORDER_UPDATE_FAILED",
              category: "database",
              field: "orders",
            }),
            { status: 500, headers: NO_STORE }
          );
        }
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_manifest_generated",
        message: `Generated Shiprocket manifest PDF for shipment #${shipmentId} (AWB ${recordedAwbCode}).`,
        metadata: {
          shiprocket_shipment_id: shipmentId,
          awb_code: recordedAwbCode,
        },
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      return NextResponse.json(
        {
          success: true,
          manifestUrl: manifestRes.data.manifestUrl,
          shipment: canonicalShipment,
          message: manifestRes.data.message,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 4. SCHEDULE PICKUP
    // =========================================================================
    if (action === "schedule_pickup") {
      if (currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          {
            success: false,
            error: "Cannot schedule pickup for a cancelled shipment.",
          },
          { status: 409, headers: NO_STORE }
        );
      }

      const relCheck = verifyShipmentOrderRelationship({
        expectedShipmentId: recordedShipmentId,
        requestedShipmentId: body.shipment_id ? String(body.shipment_id) : null,
      });
      if (!relCheck.ok) {
        return NextResponse.json(
          { success: false, error: relCheck.error },
          { status: 403, headers: NO_STORE }
        );
      }

      const shipmentId = recordedShipmentId || String(body.shipment_id || "").trim();
      const awbCode = recordedAwbCode;

      if (!shipmentId || !awbCode) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Both Shiprocket shipment ID and assigned AWB are required before scheduling pickup.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      if (
        (existingShipment?.pickup_scheduled_at || existingOrderDetails.pickup_scheduled_date) &&
        (currentShipmentStatus === "pickup_scheduled" ||
          currentShipmentStatus === "shipped")
      ) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyScheduled: true,
            shipment: canonicalExisting,
            message: `Pickup is already scheduled for AWB ${awbCode}.`,
          },
          { headers: NO_STORE }
        );
      }

      const pickupRes = await scheduleShiprocketPickup({ shipmentId });
      if (!pickupRes.ok) {
        const mapped = mapShiprocketErrorToHttpResponse(pickupRes, { forSeller: false });
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: mapped.httpStatus,
          errorCode: mapped.body.error_code,
          category: mapped.body.category,
          field: mapped.body.field,
          shipmentId,
          error: mapped.body.error,
        });
        return NextResponse.json(mapped.body, {
          status: mapped.httpStatus,
          headers: NO_STORE,
        });
      }

      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId:
          typeof existingShipment?.id === "string" ? existingShipment.id : null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: true,
        orderId,
        patch: {
          status: "pickup_scheduled",
          pickup_scheduled_at: pickupRes.data.pickupScheduledDate || nowIso,
          pickup_token_number: pickupRes.data.pickupTokenNumber,
          updated_at: nowIso,
        },
      });

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        shipment_status: "pickup_scheduled",
        pickup_scheduled_date: pickupRes.data.pickupScheduledDate || nowIso,
        pickup_token_number: pickupRes.data.pickupTokenNumber,
        dispatched_at: nowIso,
        updated_at: nowIso,
      };

      const { error: orderUpdateErr } = await supabaseAdmin
        .from("orders")
        .update({
          order_status: "shipped",
          shipping_details: nextShippingDetails,
        })
        .eq("id", orderId);

      if (orderUpdateErr) {
        return NextResponse.json(
          {
            success: false,
            error: "Pickup scheduled in Shiprocket, but updating the order record failed.",
          },
          { status: 500, headers: NO_STORE }
        );
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_pickup_scheduled",
        message: `Scheduled Shiprocket pickup for AWB ${awbCode}. Order marked Shipped.`,
        metadata: {
          shiprocket_shipment_id: shipmentId,
          awb_code: awbCode,
          pickup_token_number: pickupRes.data.pickupTokenNumber,
          pickup_scheduled_date: pickupRes.data.pickupScheduledDate,
        },
      });

      void dispatchNotification({
        eventType: "order_shipped",
        orderId,
        userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
        recipientPhone:
          typeof orderRec.customer_mobile === "string" ? orderRec.customer_mobile : null,
        idempotencyKey: `order_shipped:${orderId}:${awbCode}`,
        subject: `Swamy Foods Order #${orderId} Dispatched (AWB: ${awbCode})`,
        bodyText: `Your Swamy Foods Madugula Halwa order #${orderId} has been scheduled for courier pickup. AWB Tracking Number: ${awbCode}.`,
        metadata: { order_id: orderId, awb_code: awbCode },
      });

      void notifyShippingUpdateWhatsapp({
        orderId,
        orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
        userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
        customerPhone:
          typeof orderRec.customer_mobile === "string" ? orderRec.customer_mobile : null,
        customerName:
          typeof orderRec.customer_name === "string" ? orderRec.customer_name : null,
        stage: "shipped",
        courierName:
          typeof nextShippingDetails.courier_name === "string"
            ? nextShippingDetails.courier_name
            : null,
        awbCode,
        trackingUrl: `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}`,
        verifiedStatus: true,
      });

      void notifyShippingUpdateSms({
        stage: "shipped",
        orderId,
        orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
        userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
        customerPhone:
          typeof orderRec.customer_mobile === "string" ? orderRec.customer_mobile : null,
        courierName:
          typeof nextShippingDetails.courier_name === "string"
            ? nextShippingDetails.courier_name
            : null,
        awbCode,
      });

      void notifyCustomerOrderShipped({
        orderId,
        customerMobile:
          typeof orderRec.customer_mobile === "string"
            ? orderRec.customer_mobile
            : null,
        customerName:
          typeof orderRec.customer_name === "string"
            ? orderRec.customer_name
            : null,
        courierName:
          typeof existingShipment?.courier_name === "string" &&
          existingShipment.courier_name.trim()
            ? existingShipment.courier_name
            : typeof existingOrderDetails.courier_name === "string"
              ? existingOrderDetails.courier_name
              : "Courier Partner",
        awbCode,
        trackingUrl:
          typeof existingShipment?.tracking_url === "string"
            ? existingShipment.tracking_url
            : typeof existingOrderDetails.tracking_url === "string"
              ? existingOrderDetails.tracking_url
              : null,
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      return NextResponse.json(
        {
          success: true,
          shipment: canonicalShipment,
          message: `Pickup scheduled for AWB ${awbCode}. Order marked as Shipped.`,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 5. CANCEL SHIPMENT
    // =========================================================================
    if (action === "cancel_shipment") {
      const relCheck = verifyShipmentOrderRelationship({
        expectedShipmentId: recordedShipmentId,
        expectedShiprocketOrderId: recordedShiprocketOrderId,
        expectedAwbCode: recordedAwbCode,
        requestedShipmentId: body.shipment_id ? String(body.shipment_id) : null,
        requestedShiprocketOrderId: body.shiprocket_order_id
          ? String(body.shiprocket_order_id)
          : null,
        requestedAwbCode: body.awb_code ? String(body.awb_code) : null,
      });
      if (!relCheck.ok) {
        return NextResponse.json(
          { success: false, error: relCheck.error },
          { status: 403, headers: NO_STORE }
        );
      }

      if (!recordedShiprocketOrderId && !recordedAwbCode) {
        return NextResponse.json(
          {
            success: false,
            error: "No active Shiprocket shipment exists for this order.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      const cancelEligibility = canCancelShiprocketShipmentStatus(
        currentShipmentStatus,
        currentOrderStatus
      );
      if (cancelEligibility.alreadyCancelled) {
        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyCancelled: true,
            shipment: canonicalExisting,
            message: "Shipment is already cancelled.",
          },
          { headers: NO_STORE }
        );
      }
      if (!cancelEligibility.allowed) {
        return NextResponse.json(
          {
            success: false,
            error:
              cancelEligibility.reason ||
              "Shipment can no longer be cancelled.",
          },
          { status: 409, headers: NO_STORE }
        );
      }

      const cancelReason =
        String(body.reason || "Cancelled by admin").trim().slice(0, 240) ||
        "Cancelled by admin";
      const cancelOrderToo = body.cancel_order === true;

      const cancelRes = await cancelShiprocketShipment({
        shiprocketOrderId: recordedShiprocketOrderId || null,
        awbCode: recordedAwbCode || null,
        cancelOrder: cancelOrderToo,
      });

      if (!cancelRes.ok) {
        return NextResponse.json(
          { success: false, error: cancelRes.error },
          { status: cancelRes.status === "unconfigured" ? 503 : 502, headers: NO_STORE }
        );
      }

      const existingPayload =
        existingShipment?.tracking_payload &&
        typeof existingShipment.tracking_payload === "object"
          ? (existingShipment.tracking_payload as Record<string, unknown>)
          : {};

      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId:
          typeof existingShipment?.id === "string" ? existingShipment.id : null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: true,
        clearLabelUrl: true,
        orderId,
        patch: {
          status: "cancelled",
          current_tracking_status: "Cancelled",
          tracking_payload: {
            ...existingPayload,
            label_url: null,
            shipment_cancelled_at: nowIso,
            shipment_cancel_reason: cancelReason,
            shipment_cancelled_by: auth.user.id,
            cancel_response: cancelRes.data.raw,
          },
          updated_at: nowIso,
        },
        extendedFields: {
          label_url: null,
        },
      });

      const nextOrderStatus = cancelOrderToo
        ? "cancelled"
        : currentOrderStatus === "ready_to_ship" ||
            currentOrderStatus === "processing" ||
            currentOrderStatus === "shipped"
          ? "confirmed"
          : String(orderRec.order_status || "confirmed");

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        shipment_status: "cancelled",
        awb_code: null,
        label_url: null,
        cancelled_awb_code: recordedAwbCode || null,
        cancelled_shiprocket_order_id: recordedShiprocketOrderId || null,
        cancelled_shiprocket_shipment_id: recordedShipmentId || null,
        shipment_cancelled_at: nowIso,
        shipment_cancel_reason: cancelReason,
        updated_at: nowIso,
      };

      const { error: orderUpdateErr } = await supabaseAdmin
        .from("orders")
        .update({
          order_status: nextOrderStatus,
          shipping_details: nextShippingDetails,
        })
        .eq("id", orderId);

      if (orderUpdateErr) {
        return NextResponse.json(
          {
            success: false,
            error: "Shipment cancelled in Shiprocket, but updating the order record failed.",
          },
          { status: 500, headers: NO_STORE }
        );
      }

      if (cancelOrderToo) {
        await handleOrderRefundOrCancellationForReferral({
          orderId: String(orderId),
          eventType: "cancelled",
          reason: `Admin cancelled shipment and order: ${cancelReason}`,
        }).catch(() => {});

        void dispatchNotification({
          eventType: "order_cancelled",
          orderId,
          userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
          recipientPhone:
            typeof orderRec.customer_mobile === "string" ? orderRec.customer_mobile : null,
          idempotencyKey: `order_cancelled:${orderId}`,
          subject: `Swamy Foods Order #${orderId} Cancelled`,
          bodyText: `Your Swamy Foods order #${orderId} has been cancelled. Reason: ${cancelReason}.`,
          metadata: { order_id: orderId, reason: cancelReason },
        });

        void notifyCustomerOrderCancelled({
          orderId,
          customerMobile:
            typeof orderRec.customer_mobile === "string"
              ? orderRec.customer_mobile
              : null,
          customerName:
            typeof orderRec.customer_name === "string"
              ? orderRec.customer_name
              : null,
          reason: cancelReason,
        });

        void notifyCancellationOrRefundSms({
          stage: "order_cancelled",
          orderId,
          orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
          userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
          customerPhone:
            typeof orderRec.customer_mobile === "string"
              ? orderRec.customer_mobile
              : null,
          reason: cancelReason,
        });
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_shipment_cancelled",
        message: `Cancelled Shiprocket shipment (${cancelRes.data.cancelledBy}: ${cancelRes.data.referenceId}). Reason: ${cancelReason}`,
        metadata: {
          cancelled_by_method: cancelRes.data.cancelledBy,
          reference_id: cancelRes.data.referenceId,
          shiprocket_shipment_id: recordedShipmentId || null,
          shiprocket_order_id: recordedShiprocketOrderId || null,
          awb_code: recordedAwbCode || null,
          cancel_order: cancelOrderToo,
          next_order_status: nextOrderStatus,
          reason: cancelReason,
        },
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      return NextResponse.json(
        {
          success: true,
          shipment: canonicalShipment,
          orderStatus: nextOrderStatus,
          message: cancelRes.data.message,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 6. SYNC LIVE TRACKING
    // =========================================================================
    if (action === "sync_tracking") {
      if (currentShipmentStatus === "cancelled") {
        return NextResponse.json(
          {
            success: false,
            error: "Cannot sync live tracking for a cancelled shipment.",
          },
          { status: 409, headers: NO_STORE }
        );
      }

      const relCheck = verifyShipmentOrderRelationship({
        expectedAwbCode: recordedAwbCode,
        requestedAwbCode: body.awb_code ? String(body.awb_code) : null,
      });
      if (!relCheck.ok) {
        return NextResponse.json(
          { success: false, error: relCheck.error },
          { status: 403, headers: NO_STORE }
        );
      }

      const awbCode = recordedAwbCode || String(body.awb_code || "").trim();

      if (!awbCode) {
        return NextResponse.json(
          {
            success: false,
            error: "No AWB number recorded for this order yet.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      const trackRes = await trackShiprocketAwb(awbCode);
      if (!trackRes.ok) {
        return NextResponse.json(
          { success: false, error: trackRes.error },
          { status: trackRes.status === "unconfigured" ? 503 : 502, headers: NO_STORE }
        );
      }

      let safeTrackingUrl: string | null = null;
      if (trackRes.data.trackUrl) {
        try {
          const parsedUrl = new URL(trackRes.data.trackUrl);
          if (parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:") {
            if (
              !parsedUrl.username &&
              !parsedUrl.password &&
              isSafePublicHost(parsedUrl.hostname)
            ) {
              safeTrackingUrl = parsedUrl.toString();
            }
          }
        } catch {
          safeTrackingUrl = null;
        }
      }

      const existingPayload =
        existingShipment?.tracking_payload &&
        typeof existingShipment.tracking_payload === "object"
          ? (existingShipment.tracking_payload as Record<string, unknown>)
          : {};
      const preservedLabelUrl =
        sanitizeShiprocketLabelUrl(existingShipment?.label_url) ||
        sanitizeShiprocketLabelUrl(existingPayload.label_url) ||
        sanitizeShiprocketLabelUrl(existingOrderDetails.label_url);

      if (shipmentsTableAvailable && existingShipment?.id) {
        await supabaseAdmin
          .from("sf_shipments")
          .update({
            current_tracking_status: trackRes.data.currentStatus,
            tracking_url: safeTrackingUrl || existingShipment.tracking_url,
            status: trackRes.data.mappedOrderStatus || existingShipment.status,
            last_tracked_at: nowIso,
            tracking_payload: {
              ...trackRes.data.raw,
              ...(preservedLabelUrl ? { label_url: preservedLabelUrl } : {}),
            },
            updated_at: nowIso,
          })
          .eq("id", existingShipment.id);
      }

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        current_tracking_status: trackRes.data.currentStatus,
        ...(safeTrackingUrl ? { tracking_url: safeTrackingUrl } : {}),
        ...(trackRes.data.mappedOrderStatus
          ? { shipment_status: trackRes.data.mappedOrderStatus }
          : {}),
        updated_at: nowIso,
      };

      const orderPatch: Record<string, unknown> = {
        shipping_details: nextShippingDetails,
      };
      if (trackRes.data.mappedOrderStatus) {
        orderPatch.order_status = trackRes.data.mappedOrderStatus;
      }

      await supabaseAdmin.from("orders").update(orderPatch).eq("id", orderId);

      if (trackRes.data.mappedOrderStatus) {
        const mappedStatus = String(trackRes.data.mappedOrderStatus);
        if (mappedStatus === "delivered") {
          await handleOrderDeliveryForReferral({
            orderId: String(orderId),
            deliveredAtIso: nowIso,
          }).catch(() => {});

          if (currentOrderStatus !== "delivered") {
            void dispatchNotification({
              eventType: "order_delivered",
              orderId,
              userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
              recipientPhone:
                typeof orderRec.customer_mobile === "string" ? orderRec.customer_mobile : null,
              idempotencyKey: `order_delivered:${orderId}`,
              subject: `Swamy Foods Order #${orderId} Delivered`,
              bodyText: `Your Swamy Foods Madugula Halwa order #${orderId} has been delivered (AWB: ${awbCode}). Thank you for ordering with us!`,
              metadata: {
                order_id: orderId,
                awb_code: awbCode,
                tracking_status: trackRes.data.currentStatus,
              },
            });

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
              verifiedDeliveredStatus: mappedStatus,
            });

            void notifyShippingUpdateSms({
              stage: "delivered",
              orderId,
              orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
              userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
              customerPhone:
                typeof orderRec.customer_mobile === "string"
                  ? orderRec.customer_mobile
                  : null,
              awbCode,
            });
          }
        } else if (mappedStatus === "out_for_delivery") {
          void notifyShippingUpdateSms({
            stage: "out_for_delivery",
            orderId,
            orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
            userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
            customerPhone:
              typeof orderRec.customer_mobile === "string"
                ? orderRec.customer_mobile
                : null,
            awbCode,
          });
        } else if (mappedStatus === "cancelled" || mappedStatus === "returned") {
          await handleOrderRefundOrCancellationForReferral({
            orderId: String(orderId),
            eventType: "failed_delivery",
            reason: `Shiprocket tracking status: ${trackRes.data.currentStatus}`,
          }).catch(() => {});
        } else if (trackRes.data.currentStatus) {
          void notifyShippingUpdateSms({
            stage: "tracking_update",
            orderId,
            orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
            userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
            customerPhone:
              typeof orderRec.customer_mobile === "string"
                ? orderRec.customer_mobile
                : null,
            awbCode,
            trackingStatus: String(trackRes.data.currentStatus),
          });
        }
      } else {
        const lowerStatus = String(
          trackRes.data.currentStatus || ""
        ).toLowerCase();
        if (
          lowerStatus.includes("rto") ||
          lowerStatus.includes("undelivered") ||
          lowerStatus.includes("returned")
        ) {
          await handleOrderRefundOrCancellationForReferral({
            orderId: String(orderId),
            eventType: "failed_delivery",
            reason: `Shiprocket delivery failure/RTO: ${trackRes.data.currentStatus}`,
          }).catch(() => {});
        } else if (trackRes.data.currentStatus) {
          void notifyShippingUpdateSms({
            stage: "tracking_update",
            orderId,
            orderNumber: String(orderRec.order_number || orderId.slice(0, 8).toUpperCase()),
            userId: typeof orderRec.user_id === "string" ? orderRec.user_id : null,
            customerPhone:
              typeof orderRec.customer_mobile === "string"
                ? orderRec.customer_mobile
                : null,
            awbCode,
            trackingStatus: String(trackRes.data.currentStatus),
          });
        }
      }

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: existingShipment
          ? {
              ...existingShipment,
              current_tracking_status: trackRes.data.currentStatus,
              tracking_url: safeTrackingUrl || existingShipment.tracking_url,
              status: trackRes.data.mappedOrderStatus || existingShipment.status,
            }
          : null,
        detailsMeta: nextShippingDetails,
      });

      return NextResponse.json(
        {
          success: true,
          shipment: canonicalShipment,
          tracking: trackRes.data,
          message: `Live tracking synced: ${trackRes.data.currentStatus}`,
        },
        { headers: NO_STORE }
      );
    }

    // =========================================================================
    // 7. SAFE READ-ONLY RECONCILE EXISTING SHIPROCKET SHIPMENT
    // Strictly GET-only against Shiprocket — NEVER creates or retries a shipment.
    // Verifies channel_order_id + PIN code + cross-order uniqueness before linking.
    // =========================================================================
    if (action === "reconcile_shipment") {
      const requestedShipmentId = String(body.shipment_id || "").trim();
      const requestedShiprocketOrderId = String(
        body.shiprocket_order_id || ""
      ).trim();
      const dryRun = body.dry_run === true;

      if (
        requestedShipmentId &&
        !/^[0-9A-Za-z_-]{1,40}$/.test(requestedShipmentId)
      ) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error: "Invalid shipment_id format.",
            errorCode: "VALIDATION_INVALID_SHIPMENT_ID",
            category: "validation",
            field: "shipment_id",
          }),
          { status: 400, headers: NO_STORE }
        );
      }

      if (
        requestedShiprocketOrderId &&
        !/^[0-9A-Za-z_-]{1,40}$/.test(requestedShiprocketOrderId)
      ) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error: "Invalid shiprocket_order_id format.",
            errorCode: "VALIDATION_INVALID_SHIPROCKET_ORDER_ID",
            category: "validation",
            field: "shiprocket_order_id",
          }),
          { status: 400, headers: NO_STORE }
        );
      }

      // If this order already has an active linked shipment locally, return idempotently
      // (or reject with 409 if the admin requested a conflicting shipment_id).
      if (recordedShipmentId && currentShipmentStatus !== "cancelled") {
        if (
          requestedShipmentId &&
          requestedShipmentId !== recordedShipmentId
        ) {
          return NextResponse.json(
            buildStructuredShipmentError({
              error: `Order ${orderId} is already linked to active Shiprocket shipment #${recordedShipmentId}, which conflicts with requested shipment #${requestedShipmentId}.`,
              errorCode: "RECONCILIATION_SHIPMENT_CONFLICT",
              category: "duplicate",
              field: "shipment_id",
            }),
            { status: 409, headers: NO_STORE }
          );
        }

        const canonicalExisting = buildCanonicalShipmentRecord({
          orderId,
          dbRow: existingShipment,
          detailsMeta: existingOrderDetails,
        });
        return NextResponse.json(
          {
            success: true,
            alreadyLinked: true,
            dryRun,
            shipment: canonicalExisting,
            message: `Order is already linked to Shiprocket shipment #${recordedShipmentId}. No changes required.`,
          },
          { headers: NO_STORE }
        );
      }

      // Step 1: Strictly READ-ONLY GET lookup in Shiprocket (NEVER calls POST create)
      let snapshot: ShiprocketReconciledSnapshot | null = null;
      let lookupErrorRes: ReturnType<typeof mapShiprocketErrorToHttpResponse> | null =
        null;

      if (requestedShipmentId) {
        const byShipmentRes = await fetchShiprocketShipmentById(
          requestedShipmentId
        );
        if (!byShipmentRes.ok) {
          lookupErrorRes = mapShiprocketErrorToHttpResponse(byShipmentRes, {
            forSeller: false,
          });
        } else {
          snapshot = byShipmentRes.data;
          // Shipments GET sometimes omits channel_order_id/customer_pincode; enrich via GET /orders/show/{id}
          if (
            (!snapshot.channelOrderId || !snapshot.customerPincode) &&
            snapshot.shiprocketOrderId
          ) {
            const byOrderRes = await fetchShiprocketOrderById(
              snapshot.shiprocketOrderId,
              { preferredShipmentId: requestedShipmentId }
            );
            if (byOrderRes.ok) {
              const enriched = byOrderRes.data;
              snapshot = {
                ...enriched,
                shiprocketOrderId:
                  snapshot.shiprocketOrderId || enriched.shiprocketOrderId,
                shiprocketShipmentId:
                  snapshot.shiprocketShipmentId ||
                  enriched.shiprocketShipmentId ||
                  requestedShipmentId,
                channelOrderId:
                  snapshot.channelOrderId || enriched.channelOrderId,
                awbCode: snapshot.awbCode || enriched.awbCode,
                courierName: snapshot.courierName || enriched.courierName,
                courierCompanyId:
                  snapshot.courierCompanyId || enriched.courierCompanyId,
                rawStatus: snapshot.rawStatus || enriched.rawStatus,
                normalizedStatus:
                  snapshot.rawStatus
                    ? snapshot.normalizedStatus
                    : enriched.normalizedStatus,
                pickupLocation:
                  snapshot.pickupLocation || enriched.pickupLocation,
                customerPincode:
                  snapshot.customerPincode || enriched.customerPincode,
                customerName: snapshot.customerName || enriched.customerName,
                orderTotal: snapshot.orderTotal ?? enriched.orderTotal,
                weightGrams: snapshot.weightGrams ?? enriched.weightGrams,
                lengthCm: snapshot.lengthCm ?? enriched.lengthCm,
                breadthCm: snapshot.breadthCm ?? enriched.breadthCm,
                heightCm: snapshot.heightCm ?? enriched.heightCm,
                trackingUrl: snapshot.trackingUrl || enriched.trackingUrl,
                labelUrl: snapshot.labelUrl || enriched.labelUrl,
                pickupScheduledAt:
                  snapshot.pickupScheduledAt || enriched.pickupScheduledAt,
              };
            }
          }
          // Last read-only enrichment fallback: search orders by SF-<orderId> ONLY if it matches requestedShipmentId
          if (!snapshot.channelOrderId) {
            const byChannelRes = await findShiprocketOrderByChannelOrderId(
              orderId,
              { preferredShipmentId: requestedShipmentId }
            );
            if (
              byChannelRes.ok &&
              byChannelRes.data.shiprocketShipmentId === requestedShipmentId
            ) {
              snapshot = {
                ...byChannelRes.data,
                ...snapshot,
                channelOrderId: byChannelRes.data.channelOrderId,
                customerPincode:
                  snapshot.customerPincode || byChannelRes.data.customerPincode,
              };
            }
          }
        }
      } else if (requestedShiprocketOrderId) {
        const byOrderRes = await fetchShiprocketOrderById(
          requestedShiprocketOrderId
        );
        if (!byOrderRes.ok) {
          lookupErrorRes = mapShiprocketErrorToHttpResponse(byOrderRes, {
            forSeller: false,
          });
        } else {
          snapshot = byOrderRes.data;
        }
      } else {
        const byChannelRes = await findShiprocketOrderByChannelOrderId(orderId);
        if (!byChannelRes.ok) {
          lookupErrorRes = mapShiprocketErrorToHttpResponse(byChannelRes, {
            forSeller: false,
          });
        } else {
          snapshot = byChannelRes.data;
        }
      }

      if (lookupErrorRes || !snapshot) {
        const errPayload = lookupErrorRes || {
          httpStatus: 404,
          body: buildStructuredShipmentError({
            error: "Existing Shiprocket shipment could not be found.",
            errorCode: "SHIPROCKET_SHIPMENT_NOT_FOUND",
            category: "shiprocket_api",
            field: "shipment_id",
          }),
        };
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "error",
          httpStatus: errPayload.httpStatus,
          errorCode: errPayload.body.error_code,
          category: errPayload.body.category,
          shipmentId: requestedShipmentId || null,
          error: errPayload.body.error,
        });
        return NextResponse.json(errPayload.body, {
          status: errPayload.httpStatus,
          headers: NO_STORE,
        });
      }

      const recoveredShipmentId = String(
        snapshot.shiprocketShipmentId || requestedShipmentId || ""
      ).trim();
      if (!recoveredShipmentId) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error:
              "Shiprocket response did not include a valid shipment_id to link.",
            errorCode: "SHIPROCKET_SHIPMENT_NOT_FOUND",
            category: "shiprocket_api",
            field: "shipment_id",
          }),
          { status: 404, headers: NO_STORE }
        );
      }

      // Step 2: Deterministic ownership verification (channel_order_id + PIN code)
      const delivery = extractOrderDeliveryDetails(orderRec);
      const ownershipCheck = verifyShiprocketReconciliationMatch({
        orderId,
        orderPincode: delivery.pincode,
        snapshot,
      });

      if (!ownershipCheck.ok) {
        logShipmentDiagnostic({
          actorRole: "admin",
          action,
          orderId,
          outcome: "rejected",
          httpStatus: 409,
          errorCode: "RECONCILIATION_ORDER_MISMATCH",
          category: "validation",
          field: "shipment_id",
          shipmentId: recoveredShipmentId,
          error: ownershipCheck.error,
        });
        return NextResponse.json(
          buildStructuredShipmentError({
            error: ownershipCheck.error,
            errorCode: "RECONCILIATION_ORDER_MISMATCH",
            category: "validation",
            field: "shipment_id",
          }),
          { status: 409, headers: NO_STORE }
        );
      }

      // Step 3: Cross-order uniqueness guard (never steal a shipment already linked to another active order)
      if (shipmentsTableAvailable) {
        const { data: conflictingRows, error: conflictErr } = await supabaseAdmin
          .from("sf_shipments")
          .select("id, order_id, status")
          .eq("shiprocket_shipment_id", recoveredShipmentId);

        if (!conflictErr && Array.isArray(conflictingRows)) {
          const foreignActive = (
            conflictingRows as Array<Record<string, unknown>>
          ).find(
            (r) =>
              String(r.order_id || "") !== orderId &&
              String(r.status || "").trim().toLowerCase() !== "cancelled"
          );
          if (foreignActive) {
            return NextResponse.json(
              buildStructuredShipmentError({
                error: `Shiprocket shipment #${recoveredShipmentId} is already linked to a different active order (${String(foreignActive.order_id)}). Reconciliation blocked.`,
                errorCode: "RECONCILIATION_SHIPMENT_CONFLICT",
                category: "duplicate",
                field: "shipment_id",
              }),
              { status: 409, headers: NO_STORE }
            );
          }
        }
      }

      const reconciledSnapshotSummary = {
        shiprocket_order_id: snapshot.shiprocketOrderId,
        shiprocket_shipment_id: recoveredShipmentId,
        channel_order_id: snapshot.channelOrderId,
        awb_code: snapshot.awbCode,
        courier_name: snapshot.courierName,
        courier_company_id: snapshot.courierCompanyId,
        status: snapshot.normalizedStatus,
        raw_status: snapshot.rawStatus,
        pickup_location: snapshot.pickupLocation,
        customer_pincode: snapshot.customerPincode,
        package_weight_grams: snapshot.weightGrams,
        package_length_cm: snapshot.lengthCm,
        package_breadth_cm: snapshot.breadthCm,
        package_height_cm: snapshot.heightCm,
        tracking_url: snapshot.trackingUrl,
        label_url: snapshot.labelUrl,
        pickup_scheduled_at: snapshot.pickupScheduledAt,
      };

      // Step 4: Dry-run mode returns verified preview with ZERO DB mutations
      if (dryRun) {
        return NextResponse.json(
          {
            success: true,
            dryRun: true,
            verified: true,
            matchedBy: ownershipCheck.matchedBy,
            canPersistToShipmentsTable: shipmentsTableAvailable,
            canPersistToOrderShippingDetails: hasOrderShippingDetailsColumn,
            snapshot: reconciledSnapshotSummary,
            message: `Dry-run verified: Shiprocket shipment #${recoveredShipmentId} matches order ${orderId} (${ownershipCheck.matchedBy}). No database changes were made.`,
          },
          { headers: NO_STORE }
        );
      }

      // Step 5: Commit mode requires at least one persistence store installed
      if (!shipmentsTableAvailable && !hasOrderShippingDetailsColumn) {
        return NextResponse.json(
          {
            ...buildStructuredShipmentError({
              error:
                "Database shipping schema is not installed yet (missing public.sf_shipments table and public.orders.shipping_details column). Apply the SQL migrations first before committing reconciliation.",
              errorCode: "DATABASE_MIGRATION_REQUIRED",
              category: "database",
              field: "sf_shipments",
            }),
            migrationPending: true,
          },
          { status: 503, headers: NO_STORE }
        );
      }

      const reconcileWarnings: string[] = [];
      const upsertRes = await upsertOrderShipmentRow({
        shipmentsTableAvailable,
        existingShipmentId: null,
        existingShipmentStatus: currentShipmentStatus || null,
        allowUpdate: false,
        orderId,
        patch: {
          shiprocket_order_id: snapshot.shiprocketOrderId,
          shiprocket_shipment_id: recoveredShipmentId,
          awb_code: snapshot.awbCode,
          courier_name: snapshot.courierName,
          courier_company_id: snapshot.courierCompanyId,
          status: snapshot.normalizedStatus,
          current_tracking_status: snapshot.rawStatus,
          tracking_url: snapshot.trackingUrl,
          pickup_scheduled_at: snapshot.pickupScheduledAt,
          raw_create_response: snapshot.raw,
          tracking_payload: snapshot.labelUrl
            ? {
                label_url: snapshot.labelUrl,
                reconciled_at: nowIso,
                reconciled_by: auth.user.id,
              }
            : {
                reconciled_at: nowIso,
                reconciled_by: auth.user.id,
              },
          updated_at: nowIso,
        },
        extendedFields: {
          pickup_location: snapshot.pickupLocation,
          package_weight_grams: snapshot.weightGrams,
          package_length_cm: snapshot.lengthCm,
          package_breadth_cm: snapshot.breadthCm,
          package_height_cm: snapshot.heightCm,
          label_url: snapshot.labelUrl,
          label_generated_at: snapshot.labelUrl ? nowIso : null,
          created_by_user_id: auth.user.id,
          created_by_role: "admin",
        },
      });

      if (upsertRes.isDuplicate) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error:
              "Reconciliation blocked: an active shipment record already exists for this order or Shiprocket shipment ID.",
            errorCode: "RECONCILIATION_SHIPMENT_CONFLICT",
            category: "duplicate",
            field: "shipment_id",
          }),
          { status: 409, headers: NO_STORE }
        );
      }

      if (upsertRes.error) {
        return NextResponse.json(
          buildStructuredShipmentError({
            error: `Failed to link reconciled shipment #${recoveredShipmentId} into sf_shipments: ${upsertRes.error}`,
            errorCode: "DATABASE_SHIPMENT_SAVE_FAILED",
            category: "database",
            field: "sf_shipments",
          }),
          { status: 500, headers: NO_STORE }
        );
      }

      const nextShippingDetails: Record<string, unknown> = {
        ...existingOrderDetails,
        shiprocket_order_id: snapshot.shiprocketOrderId,
        shiprocket_shipment_id: recoveredShipmentId,
        shipment_status: snapshot.normalizedStatus,
        awb_code: snapshot.awbCode,
        ...(snapshot.courierName ? { courier_name: snapshot.courierName } : {}),
        ...(snapshot.courierCompanyId
          ? { courier_company_id: snapshot.courierCompanyId }
          : {}),
        ...(snapshot.pickupLocation
          ? { pickup_location: snapshot.pickupLocation }
          : {}),
        ...(snapshot.weightGrams
          ? { package_weight_grams: snapshot.weightGrams }
          : {}),
        ...(snapshot.lengthCm ? { package_length_cm: snapshot.lengthCm } : {}),
        ...(snapshot.breadthCm
          ? { package_breadth_cm: snapshot.breadthCm }
          : {}),
        ...(snapshot.heightCm ? { package_height_cm: snapshot.heightCm } : {}),
        ...(snapshot.trackingUrl ? { tracking_url: snapshot.trackingUrl } : {}),
        ...(snapshot.labelUrl ? { label_url: snapshot.labelUrl } : {}),
        ...(snapshot.rawStatus
          ? { current_tracking_status: snapshot.rawStatus }
          : {}),
        reconciled_at: nowIso,
        reconciled_by: auth.user.id,
        updated_at: nowIso,
      };

      // Preserve existing order progress & NEVER touch payment_status/razorpay columns.
      // CRITICAL: NEVER mark an order as `shipped`/`out_for_delivery`/`delivered` without valid AWB dispatch info.
      const terminalOrAdvancedOrderStatuses = new Set([
        "shipped",
        "out_for_delivery",
        "delivered",
        "cancelled",
        "returned",
      ]);
      const hasValidAwb = Boolean(String(snapshot.awbCode || "").trim());
      let nextOrderStatus = String(orderRec.order_status || "ready_to_ship");
      if (!terminalOrAdvancedOrderStatuses.has(currentOrderStatus)) {
        if (
          hasValidAwb &&
          (snapshot.normalizedStatus === "delivered" ||
            snapshot.normalizedStatus === "out_for_delivery" ||
            snapshot.normalizedStatus === "shipped")
        ) {
          nextOrderStatus = snapshot.normalizedStatus;
        } else {
          nextOrderStatus = "ready_to_ship";
        }
      }

      let persistedToOrderShippingDetails = false;
      if (hasOrderShippingDetailsColumn) {
        const { error: orderUpdErr } = await supabaseAdmin
          .from("orders")
          .update({
            order_status: nextOrderStatus,
            shipping_details: nextShippingDetails,
          })
          .eq("id", orderId);

        if (orderUpdErr) {
          if (
            shipmentsTableAvailable &&
            upsertRes.data &&
            isMissingColumnError(orderUpdErr)
          ) {
            reconcileWarnings.push(
              "Reconciled shipment saved to sf_shipments, but orders.shipping_details column is pending migration."
            );
          } else {
            return NextResponse.json(
              buildStructuredShipmentError({
                error: `Reconciled shipment #${recoveredShipmentId} was verified, but updating orders.shipping_details failed: ${orderUpdErr.message}`,
                errorCode: "DATABASE_ORDER_UPDATE_FAILED",
                category: "database",
                field: "orders",
              }),
              { status: 500, headers: NO_STORE }
            );
          }
        } else {
          persistedToOrderShippingDetails = true;
        }
      } else {
        reconcileWarnings.push(
          "Reconciled shipment saved to sf_shipments, but orders.shipping_details column is pending migration."
        );
      }

      await recordShipmentAuditEvent({
        request,
        actorId: auth.user.id,
        actorEmail: auth.user.email,
        orderId,
        eventType: "shiprocket_shipment_reconciled",
        message: `Reconciled existing Shiprocket shipment #${recoveredShipmentId} (matched by ${ownershipCheck.matchedBy}) without creating a duplicate shipment.`,
        metadata: {
          shiprocket_order_id: snapshot.shiprocketOrderId,
          shiprocket_shipment_id: recoveredShipmentId,
          channel_order_id: snapshot.channelOrderId,
          awb_code: snapshot.awbCode,
          matched_by: ownershipCheck.matchedBy,
        },
      });

      const canonicalShipment = buildCanonicalShipmentRecord({
        orderId,
        dbRow: upsertRes.data,
        detailsMeta: nextShippingDetails,
      });

      logShipmentDiagnostic({
        actorRole: "admin",
        action,
        orderId,
        outcome: "success",
        httpStatus: 200,
        shipmentId: recoveredShipmentId,
        awbCode: snapshot.awbCode,
      });

      return NextResponse.json(
        {
          success: true,
          reconciled: true,
          dryRun: false,
          matchedBy: ownershipCheck.matchedBy,
          shipment: canonicalShipment,
          orderStatus: nextOrderStatus,
          persistedToShipmentsTable: Boolean(upsertRes.data),
          persistedToOrderShippingDetails,
          warnings:
            reconcileWarnings.length > 0 ? reconcileWarnings : undefined,
          message: `Successfully reconciled and linked existing Shiprocket shipment #${recoveredShipmentId} to order ${orderId}.`,
        },
        { headers: NO_STORE }
      );
    }

    return NextResponse.json(
      buildStructuredShipmentError({
        error: `Unsupported shipment action "${action}".`,
        errorCode: "VALIDATION_UNSUPPORTED_ACTION",
        category: "validation",
        field: "action",
      }),
      { status: 400, headers: NO_STORE }
    );
  } catch (err) {
    console.error(
      "ADMIN SHIPMENTS ERROR:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      buildStructuredShipmentError({
        error: "Shipment operation failed due to an unexpected server error.",
        errorCode: "INTERNAL_SERVER_ERROR",
        category: "database",
      }),
      { status: 500, headers: NO_STORE }
    );
  } finally {
    if (lockKey) {
      releaseInFlightLock(lockKey);
    }
  }
}
