import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isSafePublicHost, trackShiprocketAwb } from "@/lib/shiprocket";
import { pickActiveOrLatestShipmentRow } from "@/lib/shipment-fulfillment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

/**
 * GET /api/orders/track?orderId=<id>
 *
 * Returns order lifecycle history, refund records, shipment details,
 * and live Shiprocket AWB tracking scans for the order owner or an active Admin.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const token = getBearerToken(request);
  if (!token) {
    return NextResponse.json(
      { success: false, error: "Authentication required." },
      { status: 401 }
    );
  }

  const {
    data: { user },
    error: authErr,
  } = await supabaseAdmin.auth.getUser(token);

  if (authErr || !user?.id) {
    return NextResponse.json(
      { success: false, error: "Session expired. Please sign in again." },
      { status: 401 }
    );
  }

  const url = new URL(request.url);
  const orderId = String(url.searchParams.get("orderId") || "").trim();
  const refreshLive = url.searchParams.get("live") === "1";

  if (!orderId) {
    return NextResponse.json(
      { success: false, error: "orderId query parameter is required." },
      { status: 400 }
    );
  }

  const [{ data: order, error: orderErr }, { data: profile }] = await Promise.all([
    supabaseAdmin.from("orders").select("*").eq("id", orderId).maybeSingle(),
    supabaseAdmin
      .from("sf_profiles")
      .select("role, is_active")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (orderErr || !order) {
    return NextResponse.json(
      { success: false, error: orderErr ? "Unable to load order." : "Order not found." },
      { status: orderErr ? 503 : 404 }
    );
  }

  const isAdmin = profile?.role === "admin" && profile?.is_active === true;
  if (!isAdmin && String(order.user_id || "") !== user.id) {
    return NextResponse.json(
      { success: false, error: "Access denied for this order." },
      { status: 403 }
    );
  }

  const [shipmentRes, refundsRes, eventsRes] = await Promise.all([
    supabaseAdmin
      .from("sf_shipments")
      .select(
        "id, order_id, suborder_id, provider, awb_code, courier_name, status, current_tracking_status, tracking_url, pickup_scheduled_at, last_tracked_at, created_at, updated_at"
      )
      .eq("order_id", String(orderId))
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("sf_refunds")
      .select(
        "id, razorpay_refund_id, scenario, reason, amount_rupees, is_partial, status, error_message, created_at, processed_at"
      )
      .eq("order_id", String(orderId))
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("sf_order_events")
      .select("id, event_type, actor_role, message, created_at")
      .eq("order_id", String(orderId))
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  let finalShipmentRows: Array<Record<string, unknown>> = [];
  if (!shipmentRes.error && Array.isArray(shipmentRes.data)) {
    finalShipmentRows = shipmentRes.data as Array<Record<string, unknown>>;
  } else if (
    shipmentRes.error &&
    (String(shipmentRes.error.code || "").toUpperCase() === "42703" ||
      String(shipmentRes.error.code || "").toUpperCase() === "PGRST204")
  ) {
    const legacyShipRes = await supabaseAdmin
      .from("sf_shipments")
      .select(
        "id, order_id, provider, awb_code, courier_name, status, current_tracking_status, tracking_url, pickup_scheduled_at, last_tracked_at, created_at, updated_at"
      )
      .eq("order_id", String(orderId))
      .order("created_at", { ascending: false });
    if (!legacyShipRes.error && Array.isArray(legacyShipRes.data)) {
      finalShipmentRows = legacyShipRes.data as Array<Record<string, unknown>>;
    }
  }

  const allShipments = finalShipmentRows;
  const activeShipments = allShipments.filter(
    (s) => String(s.status || "").trim().toLowerCase() !== "cancelled"
  );
  const shipment = pickActiveOrLatestShipmentRow(allShipments);
  const refunds = !refundsRes.error && Array.isArray(refundsRes.data) ? refundsRes.data : [];
  const events = !eventsRes.error && Array.isArray(eventsRes.data) ? eventsRes.data : [];

  const details =
    order.shipping_details && typeof order.shipping_details === "object"
      ? (order.shipping_details as Record<string, unknown>)
      : {};
  const awbCode = String(shipment?.awb_code || details.awb_code || "").trim();

  const isCancelledShipment =
    String(shipment?.status || details.shipment_status || "")
      .trim()
      .toLowerCase() === "cancelled";

  let liveTracking = null;
  let liveTrackingError: string | null = null;

  if (awbCode && refreshLive && !isCancelledShipment) {
    const trackRes = await trackShiprocketAwb(awbCode);
    if (trackRes.ok) {
      let safeTrackUrl: string | null = null;
      if (trackRes.data.trackUrl) {
        try {
          const parsed = new URL(trackRes.data.trackUrl);
          if (parsed.protocol === "https:" || parsed.protocol === "http:") {
            if (
              !parsed.username &&
              !parsed.password &&
              isSafePublicHost(parsed.hostname)
            ) {
              safeTrackUrl = parsed.toString();
            }
          }
        } catch {
          safeTrackUrl = null;
        }
      }
      liveTracking = {
        ...trackRes.data,
        trackUrl: safeTrackUrl,
      };
      // Persist latest tracking snapshot best-effort
      if (shipment?.id) {
        await supabaseAdmin
          .from("sf_shipments")
          .update({
            current_tracking_status: trackRes.data.currentStatus,
            tracking_url: safeTrackUrl || shipment.tracking_url,
            last_tracked_at: new Date().toISOString(),
            tracking_payload: trackRes.data.raw,
            updated_at: new Date().toISOString(),
          })
          .eq("id", shipment.id)
          .then(() => {});
      }
    } else {
      liveTrackingError = trackRes.error;
    }
  }

  return NextResponse.json(
    {
      success: true,
      order_id: order.id,
      order_status: order.order_status,
      payment_status: order.payment_status,
      shipment: shipment || {
        awb_code: awbCode || null,
        courier_name:
          typeof details.courier_name === "string" ? details.courier_name : null,
        status: order.order_status,
      },
      shipments: activeShipments,
      liveTracking,
      liveTrackingError,
      refunds,
      events,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
