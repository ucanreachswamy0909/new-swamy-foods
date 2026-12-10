import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  isSafePublicHost,
  mapShiprocketTrackingStatusToOrderStatus,
  sanitizeShiprocketLabelUrl,
} from "@/lib/shiprocket";
import {
  isMissingRpcFunctionError,
  isPostgresUniqueViolationError,
  pickActiveOrLatestShipmentRow,
} from "@/lib/shipment-fulfillment";
import { computeCombinedMultiSellerOrderStatus } from "@/lib/multi-seller-orders";
import { handleOrderDeliveryForReferral } from "@/lib/referrals-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

// Process-level fallback deduplication set (used when sf_shiprocket_webhook_events is pending migration)
const processedWebhookEventKeys = new Map<string, number>();
const MAX_LOCAL_DEDUP_KEYS = 2000;

export function resetShiprocketWebhookDedupForTests(): void {
  processedWebhookEventKeys.clear();
}

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (msg.includes("does not exist") && msg.includes("relation")) ||
    msg.includes("could not find the table")
  );
}

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42703" || code === "PGRST204";
}

function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractWebhookToken(request: Request): string {
  const candidates = [
    request.headers.get("x-api-key"),
    request.headers.get("x-shiprocket-token"),
    request.headers.get("x-webhook-token"),
  ];
  for (const c of candidates) {
    if (c && c.trim()) return c.trim();
  }
  const authHeader = request.headers.get("authorization") || "";
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, "").trim();
  }
  return "";
}

function computeWebhookEventKey(payload: Record<string, unknown>): string {
  const awb = String(payload.awb ?? payload.awb_code ?? "").trim();
  const shipmentId = String(
    payload.shipment_id ?? payload.sr_shipment_id ?? ""
  ).trim();
  const orderId = String(
    payload.sr_order_id ?? payload.order_id ?? ""
  ).trim();
  const status = String(
    payload.current_status ?? payload.shipment_status ?? ""
  )
    .trim()
    .toLowerCase();
  const timestamp = String(
    payload.current_timestamp ??
      payload.etd ??
      (Array.isArray(payload.scans) && payload.scans.length > 0
        ? (payload.scans[payload.scans.length - 1] as Record<string, unknown>)
            ?.date ?? ""
        : "")
  ).trim();

  const raw = `${awb}|${shipmentId}|${orderId}|${status}|${timestamp}`;
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function rememberLocalEventKey(key: string): void {
  if (processedWebhookEventKeys.size >= MAX_LOCAL_DEDUP_KEYS) {
    const oldest = processedWebhookEventKeys.keys().next().value;
    if (oldest) processedWebhookEventKeys.delete(oldest);
  }
  processedWebhookEventKeys.set(key, Date.now());
}

const TERMINAL_ORDER_STATUSES = new Set([
  "delivered",
  "cancelled",
  "returned",
  "rto_delivered",
]);

const ORDER_STATUS_RANK: Record<string, number> = {
  pending: 10,
  confirmed: 20,
  processing: 30,
  packed: 40,
  ready_to_ship: 50,
  shipped: 60,
  out_for_delivery: 70,
  delivered: 100,
  returned: 100,
  cancelled: 100,
};

function resolveSafeNextOrderStatus(params: {
  currentOrderStatus: string;
  mappedOrderStatus: "shipped" | "out_for_delivery" | "delivered" | "returned" | null;
  hasValidAwbAndCourier: boolean;
}): string | null {
  const current = params.currentOrderStatus.trim().toLowerCase();
  const mapped = params.mappedOrderStatus;
  if (!mapped) return null;

  // Never regress a terminal order state (delivered / cancelled / returned)
  if (TERMINAL_ORDER_STATUSES.has(current)) {
    return null;
  }

  // Never promote order_status to shipped / out_for_delivery / delivered without valid AWB + courier dispatch proof
  if (
    (mapped === "shipped" ||
      mapped === "out_for_delivery" ||
      mapped === "delivered") &&
    !params.hasValidAwbAndCourier
  ) {
    return null;
  }

  const currentRank = ORDER_STATUS_RANK[current] ?? 0;
  const nextRank = ORDER_STATUS_RANK[mapped] ?? 0;
  if (nextRank <= currentRank) {
    return null;
  }

  return mapped;
}

/**
 * POST /api/shipments/webhook
 *
 * Receives real-time Shiprocket tracking webhook updates with:
 * - Timing-safe `SHIPROCKET_WEBHOOK_TOKEN` verification (fails closed).
 * - Idempotent retry deduplication via `sf_shiprocket_webhook_events` + shipment payload key.
 * - Consistent updates to BOTH `public.sf_shipments` and `public.orders.shipping_details`
 *   (and `public.sf_seller_suborders` for multi-seller shipments).
 * - Strict protection: NEVER marks an order `shipped` without valid AWB/courier dispatch proof,
 *   NEVER regresses terminal statuses, and NEVER modifies Razorpay payment fields.
 */
export async function POST(request: Request) {
  const configuredToken = String(process.env.SHIPROCKET_WEBHOOK_TOKEN || "").trim();
  if (!configuredToken) {
    return NextResponse.json(
      {
        success: false,
        error: "Shiprocket webhook token is not configured on the server.",
        error_code: "WEBHOOK_NOT_CONFIGURED",
      },
      { status: 503, headers: NO_STORE }
    );
  }

  const providedToken = extractWebhookToken(request);
  if (!providedToken || !timingSafeTokenEqual(providedToken, configuredToken)) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid or missing Shiprocket webhook authentication token.",
        error_code: "WEBHOOK_UNAUTHORIZED",
      },
      { status: 401, headers: NO_STORE }
    );
  }

  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const rawText = await request.text().catch(() => "");
  if (!rawText.trim()) {
    // Shiprocket dashboard sends empty test pings when saving webhook URL
    return NextResponse.json(
      { success: true, ping: true, message: "Shiprocket webhook endpoint verified." },
      { status: 200, headers: NO_STORE }
    );
  }

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { success: false, error: "Webhook payload must be a JSON object." },
        { status: 400, headers: NO_STORE }
      );
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON webhook payload." },
      { status: 400, headers: NO_STORE }
    );
  }

  if (payload.test === true) {
    return NextResponse.json(
      { success: true, ping: true, message: "Shiprocket test webhook accepted." },
      { status: 200, headers: NO_STORE }
    );
  }

  const awbCode = String(payload.awb ?? payload.awb_code ?? "").trim();
  const shiprocketShipmentId = String(
    payload.shipment_id ?? payload.sr_shipment_id ?? ""
  ).trim();
  const shiprocketOrderId = String(
    payload.sr_order_id ?? payload.order_id ?? ""
  ).trim();
  const rawStatus = String(
    payload.current_status ?? payload.shipment_status ?? ""
  ).trim();
  const courierName =
    String(payload.courier_name ?? "").trim() || null;

  if (!awbCode && !shiprocketShipmentId) {
    return NextResponse.json(
      {
        success: false,
        error: "Webhook payload must include awb or shipment_id.",
        error_code: "VALIDATION_MISSING_TRACKING_ID",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const eventKey = computeWebhookEventKey(payload);
  const nowIso = new Date().toISOString();

  // 1. Idempotent retry deduplication check (DB table + local memory guard)
  let webhookEventsTableAvailable = true;
  if (processedWebhookEventKeys.has(eventKey)) {
    return NextResponse.json(
      {
        success: true,
        duplicate: true,
        eventKey,
        message: "Duplicate Shiprocket tracking webhook event ignored idempotently.",
      },
      { status: 200, headers: NO_STORE }
    );
  }

  const mappedOrderStatus = mapShiprocketTrackingStatusToOrderStatus(rawStatus);
  const { error: eventInsertErr } = await supabaseAdmin
    .from("sf_shiprocket_webhook_events")
    .insert({
      event_key: eventKey,
      awb_code: awbCode || null,
      shiprocket_shipment_id: shiprocketShipmentId || null,
      shiprocket_order_id: shiprocketOrderId || null,
      raw_status: rawStatus || null,
      mapped_status: mappedOrderStatus,
      processing_status: "received",
      payload,
      received_at: nowIso,
    });

  if (eventInsertErr) {
    if (isPostgresUniqueViolationError(eventInsertErr)) {
      rememberLocalEventKey(eventKey);
      return NextResponse.json(
        {
          success: true,
          duplicate: true,
          eventKey,
          message: "Duplicate Shiprocket tracking webhook event already processed.",
        },
        { status: 200, headers: NO_STORE }
      );
    }
    if (
      isMissingTableError(eventInsertErr) ||
      isMissingRpcFunctionError(eventInsertErr)
    ) {
      webhookEventsTableAvailable = false;
    }
  }

  // 2. Locate target shipment row in `sf_shipments`
  let shipmentRow: Record<string, unknown> | null = null;
  let shipmentsTableAvailable = true;

  if (shiprocketShipmentId) {
    const res = await supabaseAdmin
      .from("sf_shipments")
      .select("*")
      .eq("shiprocket_shipment_id", shiprocketShipmentId)
      .order("created_at", { ascending: false });
    if (res.error) {
      if (isMissingTableError(res.error)) {
        shipmentsTableAvailable = false;
      }
    } else {
      shipmentRow = pickActiveOrLatestShipmentRow(
        res.data as Array<Record<string, unknown>> | null
      );
    }
  }

  if (!shipmentRow && shipmentsTableAvailable && awbCode) {
    const res = await supabaseAdmin
      .from("sf_shipments")
      .select("*")
      .eq("awb_code", awbCode)
      .order("created_at", { ascending: false });
    if (res.error) {
      if (isMissingTableError(res.error)) {
        shipmentsTableAvailable = false;
      }
    } else {
      shipmentRow = pickActiveOrLatestShipmentRow(
        res.data as Array<Record<string, unknown>> | null
      );
    }
  }

  if (!shipmentRow) {
    if (webhookEventsTableAvailable) {
      await supabaseAdmin
        .from("sf_shiprocket_webhook_events")
        .update({
          processing_status: "ignored",
          error_message: "No matching Swamy Foods shipment found for AWB/shipment_id.",
          processed_at: nowIso,
        })
        .eq("event_key", eventKey);
    }
    rememberLocalEventKey(eventKey);
    return NextResponse.json(
      {
        success: true,
        ignored: true,
        eventKey,
        message: "No matching local shipment found; webhook acknowledged.",
      },
      { status: 200, headers: NO_STORE }
    );
  }

  // Secondary deduplication check directly on shipment payload (works even before Step 5 table exists)
  const existingPayload =
    shipmentRow.tracking_payload &&
    typeof shipmentRow.tracking_payload === "object"
      ? (shipmentRow.tracking_payload as Record<string, unknown>)
      : {};
  if (
    existingPayload.last_webhook_event_key === eventKey ||
    shipmentRow.last_webhook_event_key === eventKey
  ) {
    rememberLocalEventKey(eventKey);
    return NextResponse.json(
      {
        success: true,
        duplicate: true,
        eventKey,
        message: "Duplicate Shiprocket tracking webhook event already applied to shipment.",
      },
      { status: 200, headers: NO_STORE }
    );
  }

  const orderId = String(shipmentRow.order_id || "").trim();
  const suborderId =
    typeof shipmentRow.suborder_id === "string" && shipmentRow.suborder_id.trim()
      ? shipmentRow.suborder_id.trim()
      : null;

  const effectiveAwb =
    awbCode ||
    (typeof shipmentRow.awb_code === "string" ? shipmentRow.awb_code.trim() : "");
  const effectiveCourier =
    courierName ||
    (typeof shipmentRow.courier_name === "string"
      ? shipmentRow.courier_name.trim()
      : "");
  const hasValidAwbAndCourier = Boolean(effectiveAwb && effectiveCourier);

  let safeTrackingUrl: string | null = null;
  const rawTrackUrl = String(payload.track_url ?? "").trim();
  if (rawTrackUrl) {
    try {
      const parsedUrl = new URL(rawTrackUrl);
      if (
        (parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:") &&
        !parsedUrl.username &&
        !parsedUrl.password &&
        isSafePublicHost(parsedUrl.hostname)
      ) {
        safeTrackingUrl = parsedUrl.toString();
      }
    } catch {
      safeTrackingUrl = null;
    }
  }

  const preservedLabelUrl =
    sanitizeShiprocketLabelUrl(shipmentRow.label_url) ||
    sanitizeShiprocketLabelUrl(existingPayload.label_url);
  const preservedManifestUrl =
    sanitizeShiprocketLabelUrl(shipmentRow.manifest_url) ||
    sanitizeShiprocketLabelUrl(existingPayload.manifest_url);

  const currentShipmentStatus = String(shipmentRow.status || "created")
    .trim()
    .toLowerCase();
  const nextShipmentStatus =
    TERMINAL_ORDER_STATUSES.has(currentShipmentStatus)
      ? currentShipmentStatus
      : mappedOrderStatus &&
          ((mappedOrderStatus !== "shipped" &&
            mappedOrderStatus !== "out_for_delivery" &&
            mappedOrderStatus !== "delivered") ||
            hasValidAwbAndCourier)
        ? mappedOrderStatus
        : currentShipmentStatus;

  // 3. Persist updated tracking state in `public.sf_shipments`
  const nextTrackingPayload: Record<string, unknown> = {
    ...existingPayload,
    last_webhook_event_key: eventKey,
    last_webhook_received_at: nowIso,
    current_status: rawStatus || existingPayload.current_status || null,
    scans: Array.isArray(payload.scans) ? payload.scans : existingPayload.scans,
    ...(preservedLabelUrl ? { label_url: preservedLabelUrl } : {}),
    ...(preservedManifestUrl ? { manifest_url: preservedManifestUrl } : {}),
  };

  if (shipmentsTableAvailable && shipmentRow.id) {
    const baseUpdate: Record<string, unknown> = {
      status: nextShipmentStatus,
      current_tracking_status: rawStatus || shipmentRow.current_tracking_status || null,
      awb_code: effectiveAwb || shipmentRow.awb_code || null,
      courier_name: effectiveCourier || shipmentRow.courier_name || null,
      tracking_url: safeTrackingUrl || shipmentRow.tracking_url || null,
      last_tracked_at: nowIso,
      tracking_payload: nextTrackingPayload,
      updated_at: nowIso,
    };

    const extendedUpdate = await supabaseAdmin
      .from("sf_shipments")
      .update({
        ...baseUpdate,
        last_webhook_event_key: eventKey,
      })
      .eq("id", shipmentRow.id);

    if (extendedUpdate.error && isMissingColumnError(extendedUpdate.error)) {
      await supabaseAdmin
        .from("sf_shipments")
        .update(baseUpdate)
        .eq("id", shipmentRow.id);
    }
  }

  // 4. Sync matching `public.orders.shipping_details` (and safe monotonic `order_status`)
  let updatedOrderStatus: string | null = null;
  if (orderId) {
    const { data: orderRow } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (orderRow && typeof orderRow === "object") {
      const orderRec = orderRow as Record<string, unknown>;
      const hasShippingDetailsCol = Object.prototype.hasOwnProperty.call(
        orderRec,
        "shipping_details"
      );
      const existingDetails =
        orderRec.shipping_details && typeof orderRec.shipping_details === "object"
          ? (orderRec.shipping_details as Record<string, unknown>)
          : {};

      const safeNextOrderStatus = resolveSafeNextOrderStatus({
        currentOrderStatus: String(orderRec.order_status || ""),
        mappedOrderStatus,
        hasValidAwbAndCourier,
      });

      const orderPatch: Record<string, unknown> = {};
      if (safeNextOrderStatus && !suborderId) {
        orderPatch.order_status = safeNextOrderStatus;
        updatedOrderStatus = safeNextOrderStatus;
      }

      if (hasShippingDetailsCol) {
        if (suborderId) {
          const prevSellerMap =
            existingDetails.seller_shipments &&
            typeof existingDetails.seller_shipments === "object" &&
            !Array.isArray(existingDetails.seller_shipments)
              ? (existingDetails.seller_shipments as Record<string, unknown>)
              : {};
          const prevSubEntry =
            prevSellerMap[suborderId] &&
            typeof prevSellerMap[suborderId] === "object"
              ? (prevSellerMap[suborderId] as Record<string, unknown>)
              : {};
          orderPatch.shipping_details = {
            ...existingDetails,
            seller_shipments: {
              ...prevSellerMap,
              [suborderId]: {
                ...prevSubEntry,
                awb_code: effectiveAwb || prevSubEntry.awb_code || null,
                courier_name: effectiveCourier || prevSubEntry.courier_name || null,
                shipment_status: nextShipmentStatus,
                current_tracking_status:
                  rawStatus || prevSubEntry.current_tracking_status || null,
                ...(safeTrackingUrl ? { tracking_url: safeTrackingUrl } : {}),
                updated_at: nowIso,
              },
            },
            updated_at: nowIso,
          };
        } else {
          orderPatch.shipping_details = {
            ...existingDetails,
            awb_code: effectiveAwb || existingDetails.awb_code || null,
            courier_name: effectiveCourier || existingDetails.courier_name || null,
            shipment_status: nextShipmentStatus,
            current_tracking_status:
              rawStatus || existingDetails.current_tracking_status || null,
            ...(safeTrackingUrl ? { tracking_url: safeTrackingUrl } : {}),
            updated_at: nowIso,
          };
        }
      }

      if (Object.keys(orderPatch).length > 0) {
        await supabaseAdmin.from("orders").update(orderPatch).eq("id", orderId);
      }
    }
  }

  // 5. Sync seller suborder tracking status, delivered_at, settlement eligibility, and parent order status
  if (suborderId) {
    const subPatch: Record<string, unknown> = {
      ...(effectiveAwb ? { awb_code: effectiveAwb } : {}),
      ...(effectiveCourier ? { courier_name: effectiveCourier } : {}),
      ...(safeTrackingUrl ? { tracking_url: safeTrackingUrl } : {}),
      updated_at: nowIso,
    };
    if (
      mappedOrderStatus &&
      hasValidAwbAndCourier &&
      ["shipped", "out_for_delivery", "delivered", "returned"].includes(
        mappedOrderStatus
      )
    ) {
      subPatch.fulfillment_status = mappedOrderStatus;
      if (mappedOrderStatus === "delivered") {
        subPatch.delivered_at = nowIso;
        const { data: existingSub } = await supabaseAdmin
          .from("sf_seller_suborders")
          .select("settlement_status, delivered_at")
          .eq("id", suborderId)
          .maybeSingle();
        if (existingSub?.delivered_at) {
          subPatch.delivered_at = existingSub.delivered_at;
        }
        const curSettle = String(existingSub?.settlement_status || "pending").toLowerCase();
        if (curSettle === "pending" || !existingSub?.settlement_status) {
          subPatch.settlement_status = "eligible";
        }
      }
    }
    await supabaseAdmin
      .from("sf_seller_suborders")
      .update(subPatch)
      .eq("id", suborderId);

    // Recompute combined multi-seller parent order status from all sibling suborders
    if (orderId) {
      const { data: siblingSuborders } = await supabaseAdmin
        .from("sf_seller_suborders")
        .select("id, fulfillment_status, acceptance_status")
        .eq("order_id", orderId);

      if (Array.isArray(siblingSuborders) && siblingSuborders.length > 0) {
        const combined = computeCombinedMultiSellerOrderStatus(siblingSuborders);
        const safeParentStatus =
          combined.parentOrderStatus === "delivered"
            ? "delivered"
            : combined.parentOrderStatus === "shipped"
              ? "shipped"
              : combined.parentOrderStatus === "partially_shipped"
                ? "partially_shipped"
                : null;
        if (safeParentStatus) {
          await supabaseAdmin
            .from("orders")
            .update({ order_status: safeParentStatus })
            .eq("id", orderId)
            .not("order_status", "in", "(cancelled,returned,delivered)");
          if (safeParentStatus === "delivered") {
            updatedOrderStatus = "delivered";
          }
        }
      }
    }
  }

  // Trigger referral delivery lifecycle whenever the parent order reaches verified `delivered`
  if (orderId && updatedOrderStatus === "delivered") {
    await handleOrderDeliveryForReferral({
      orderId,
      deliveredAtIso: nowIso,
    }).catch(() => {});
  }

  if (webhookEventsTableAvailable) {
    await supabaseAdmin
      .from("sf_shiprocket_webhook_events")
      .update({
        order_id: orderId || null,
        suborder_id: suborderId,
        processing_status: "processed",
        processed_at: nowIso,
      })
      .eq("event_key", eventKey);
  }

  rememberLocalEventKey(eventKey);

  return NextResponse.json(
    {
      success: true,
      processed: true,
      eventKey,
      orderId: orderId || null,
      suborderId,
      shipmentStatus: nextShipmentStatus,
      orderStatusUpdatedTo: updatedOrderStatus,
      awbCode: effectiveAwb || null,
    },
    { status: 200, headers: NO_STORE }
  );
}
