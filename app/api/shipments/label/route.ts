import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";
import { verifyPartnerSuborderOwnership } from "@/lib/multi-seller-orders";
import {
  createAdminNotification,
  extractRequestIp,
  logPartnerActivity,
} from "@/lib/partner-kyc";
import { sanitizeShiprocketLabelUrl } from "@/lib/shiprocket";
import {
  buildCanonicalShipmentRecord,
  getSellerShipmentFromOrderDetails,
  pickActiveOrLatestShipmentRow,
} from "@/lib/shipment-fulfillment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_LABEL_PDF_BYTES = 10 * 1024 * 1024; // 10 MB upper bound for courier shipping label PDFs

/**
 * Operational Privacy Note for Shipping Label PDFs:
 * Authentic Shiprocket courier shipping labels legally require printed recipient delivery details
 * and barcode/AWB data so the courier can physically deliver the parcel. This proxy strictly
 * minimizes exposure by enforcing:
 *   1. Server-side Admin or approved-owning-Seller authentication & ownership verification.
 *   2. Zero raw Shiprocket JSON or presigned S3 URLs leaked to seller browsers.
 *   3. `Cache-Control: no-store, private` + `X-Content-Type-Options: nosniff`.
 *   4. Strict HTTPS allowlist, `redirect: "error"`, PDF magic bytes + 10 MB size cap.
 *   5. Metadata-only seller label access audit logging.
 */

const NO_STORE_PRIVATE = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42703" || code === "PGRST204";
}

function safeFileToken(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
  return cleaned || "shipment";
}

/**
 * GET /api/shipments/label?orderId=<id> | ?suborderId=<id> [&disposition=inline|attachment]
 *
 * Strictly authorized Shipping Label PDF proxy for Admin and authorized Sellers:
 * - Admin: authorized for any order or suborder shipment label.
 * - Seller (approved active `business_partner`): authorized ONLY for their own suborder
 *   shipment (`sf_seller_suborders.seller_user_id === user.id`). Any attempt to access
 *   another seller's or unrelated order's label is rejected with HTTP 403 AND logged as a
 *   critical security event.
 * - Never accepts a label URL from query parameters (SSRF-proof). Always resolves the
 *   stored HTTPS Shiprocket label URL strictly from Supabase and re-validates it via
 *   `sanitizeShiprocketLabelUrl` before fetching with `redirect: "error"`.
 * - Preserves the authentic Shiprocket courier PDF (including courier barcode).
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE_PRIVATE }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Authentication required." },
      { status: 401, headers: NO_STORE_PRIVATE }
    );
  }

  const profile = await getRole(verified.user.id);
  const role = profile?.role;
  const isAdmin = role === "admin" && profile?.is_active === true;
  const isPartner = role === "business_partner" && profile?.is_active === true;

  if (!isAdmin && !isPartner) {
    return NextResponse.json(
      {
        success: false,
        error: "Only authorized Administrators or approved Sellers can access shipping labels.",
      },
      { status: 403, headers: NO_STORE_PRIVATE }
    );
  }

  type PartnerRec = {
    id?: string;
    business_name?: string;
    status?: string;
    allow_login?: boolean;
  };
  let partnerRec: PartnerRec | null = null;
  if (isPartner && !isAdmin) {
    const { data: pData, error: pErr } = await supabaseAdmin
      .from("sf_partners")
      .select("id, business_name, status, allow_login")
      .eq("user_id", verified.user.id)
      .maybeSingle();

    const partnerTableMissing =
      pErr &&
      (String(pErr.code || "").toUpperCase() === "42P01" ||
        String(pErr.code || "").toUpperCase() === "PGRST205");

    if (pErr && !partnerTableMissing) {
      return NextResponse.json(
        {
          success: false,
          error: "Unable to verify Business Partner approval status.",
        },
        { status: 503, headers: NO_STORE_PRIVATE }
      );
    }

    partnerRec = (pData as PartnerRec | null) ?? null;
    if (
      !partnerTableMissing &&
      (!partnerRec ||
        partnerRec.status !== "approved" ||
        partnerRec.allow_login === false)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Only approved active Business Partners can access shipping labels.",
        },
        { status: 403, headers: NO_STORE_PRIVATE }
      );
    }
  }

  const url = new URL(request.url);
  const orderIdParam = String(url.searchParams.get("orderId") || "").trim();
  const suborderIdParam = String(url.searchParams.get("suborderId") || "").trim();
  const dispositionParam =
    String(url.searchParams.get("disposition") || "attachment")
      .trim()
      .toLowerCase() === "inline"
      ? "inline"
      : "attachment";

  if (!orderIdParam && !suborderIdParam) {
    return NextResponse.json(
      { success: false, error: "orderId or suborderId is required." },
      { status: 400, headers: NO_STORE_PRIVATE }
    );
  }

  const ipAddress = extractRequestIp(request);
  const userAgent = request.headers.get("user-agent");

  const logUnauthorizedSellerLabelProbe = async (targetRef: string) => {
    await Promise.all([
      logPartnerActivity({
        partnerUserId: verified.user!.id,
        partnerId: partnerRec?.id ? String(partnerRec.id) : null,
        actorUserId: verified.user!.id,
        actorRole: "business_partner",
        actorEmail: verified.user!.email || null,
        eventType: "partner_unauthorized_order_access",
        entityType: "sf_shipments",
        entityId: targetRef,
        summary: `Blocked unauthorized seller shipping label download attempt for ${targetRef.slice(0, 24)}.`,
        details: {
          attempted_order_id: orderIdParam || null,
          attempted_suborder_id: suborderIdParam || null,
          http_status: 403,
        },
        route: "/api/shipments/label",
        ipAddress,
        userAgent,
      }),
      createAdminNotification({
        category: "security_event",
        severity: "critical",
        title: "Unauthorized Shipping Label Access Blocked (403)",
        message: `${String(partnerRec?.business_name || verified.user!.email || verified.user!.id.slice(0, 8))} attempted to download a shipping label belonging to another seller/order.`,
        actionUrl: "/admin?tab=audit",
        entityType: "sf_shipments",
        entityId: targetRef,
        metadata: {
          partner_user_id: verified.user!.id,
          attempted_order_id: orderIdParam || null,
          attempted_suborder_id: suborderIdParam || null,
        },
      }),
    ]);
  };

  let resolvedOrderId = orderIdParam;
  let resolvedSuborderId: string | null = suborderIdParam || null;
  let isSingleSellerOrder = true;

  // Enforce strict ownership check for Sellers
  if (!isAdmin) {
    if (suborderIdParam) {
      const { data: sub, error: subErr } = await supabaseAdmin
        .from("sf_seller_suborders")
        .select("id, order_id, seller_user_id")
        .eq("id", suborderIdParam)
        .maybeSingle();

      if (subErr || !sub) {
        await logUnauthorizedSellerLabelProbe(suborderIdParam);
        return NextResponse.json(
          { success: false, error: "You are not authorized to access this shipping label." },
          { status: 403, headers: NO_STORE_PRIVATE }
        );
      }

      if (
        !verifyPartnerSuborderOwnership(
          sub as { seller_user_id?: string | null },
          verified.user.id
        )
      ) {
        await logUnauthorizedSellerLabelProbe(suborderIdParam);
        return NextResponse.json(
          {
            success: false,
            error: "Access denied. Sellers can only download shipping labels for their own shipments.",
          },
          { status: 403, headers: NO_STORE_PRIVATE }
        );
      }

      resolvedOrderId = String(sub.order_id || "");
      resolvedSuborderId = String(sub.id);
    } else if (orderIdParam) {
      // Seller passed ?orderId= directly — verify they own a suborder on this order
      const { data: ownSub } = await supabaseAdmin
        .from("sf_seller_suborders")
        .select("id, order_id, seller_user_id")
        .eq("order_id", orderIdParam)
        .eq("seller_user_id", verified.user.id)
        .maybeSingle();

      if (!ownSub) {
        await logUnauthorizedSellerLabelProbe(orderIdParam);
        return NextResponse.json(
          {
            success: false,
            error: "Access denied. Sellers can only download shipping labels for their own shipments.",
          },
          { status: 403, headers: NO_STORE_PRIVATE }
        );
      }
      resolvedOrderId = String(ownSub.order_id);
      resolvedSuborderId = String(ownSub.id);
    }
  } else if (suborderIdParam && !resolvedOrderId) {
    const { data: sub } = await supabaseAdmin
      .from("sf_seller_suborders")
      .select("id, order_id")
      .eq("id", suborderIdParam)
      .maybeSingle();
    if (sub?.order_id) {
      resolvedOrderId = String(sub.order_id);
    }
  }

  if (!resolvedOrderId) {
    return NextResponse.json(
      { success: false, error: "Shipment order could not be resolved." },
      { status: 404, headers: NO_STORE_PRIVATE }
    );
  }

  // Determine whether parent order has multiple sellers
  const [{ data: orderRow }, { data: siblingSubs }] = await Promise.all([
    supabaseAdmin
      .from("orders")
      .select("id, shipping_details")
      .eq("id", resolvedOrderId)
      .maybeSingle(),
    supabaseAdmin
      .from("sf_seller_suborders")
      .select("id")
      .eq("order_id", resolvedOrderId),
  ]);

  if (!orderRow) {
    return NextResponse.json(
      { success: false, error: "Order not found." },
      { status: 404, headers: NO_STORE_PRIVATE }
    );
  }

  isSingleSellerOrder = !Array.isArray(siblingSubs) || siblingSubs.length <= 1;

  // Lookup active shipment record in `sf_shipments` (list query avoids PGRST116 when cancelled + active rows exist)
  let dbShipmentRow: Record<string, unknown> | null = null;
  if (resolvedSuborderId) {
    const subShipRes = await supabaseAdmin
      .from("sf_shipments")
      .select("*")
      .eq("suborder_id", resolvedSuborderId)
      .order("created_at", { ascending: false });
    const pickedSub = !subShipRes.error
      ? pickActiveOrLatestShipmentRow(
          subShipRes.data as Array<Record<string, unknown>> | null
        )
      : null;

    if (pickedSub) {
      dbShipmentRow = pickedSub;
    } else if (
      (isSingleSellerOrder && !pickedSub) ||
      (subShipRes.error && isMissingColumnError(subShipRes.error) && isSingleSellerOrder)
    ) {
      const ordShipRes = await supabaseAdmin
        .from("sf_shipments")
        .select("*")
        .eq("order_id", resolvedOrderId)
        .order("created_at", { ascending: false });
      if (!ordShipRes.error) {
        dbShipmentRow = pickActiveOrLatestShipmentRow(
          ordShipRes.data as Array<Record<string, unknown>> | null
        );
      }
    }
  } else {
    const ordShipRes = await supabaseAdmin
      .from("sf_shipments")
      .select("*")
      .eq("order_id", resolvedOrderId)
      .is("suborder_id", null)
      .order("created_at", { ascending: false });
    if (ordShipRes.error && isMissingColumnError(ordShipRes.error)) {
      const legacyRes = await supabaseAdmin
        .from("sf_shipments")
        .select("*")
        .eq("order_id", resolvedOrderId)
        .order("created_at", { ascending: false });
      if (!legacyRes.error) {
        dbShipmentRow = pickActiveOrLatestShipmentRow(
          legacyRes.data as Array<Record<string, unknown>> | null
        );
      }
    } else if (!ordShipRes.error) {
      dbShipmentRow = pickActiveOrLatestShipmentRow(
        ordShipRes.data as Array<Record<string, unknown>> | null
      );
    }
  }

  const orderDetails =
    orderRow.shipping_details && typeof orderRow.shipping_details === "object"
      ? (orderRow.shipping_details as Record<string, unknown>)
      : {};

  const detailsMeta = resolvedSuborderId
    ? getSellerShipmentFromOrderDetails(orderDetails, resolvedSuborderId) ||
      (isSingleSellerOrder ? orderDetails : null)
    : orderDetails;

  const canonical = buildCanonicalShipmentRecord({
    orderId: resolvedOrderId,
    suborderId: resolvedSuborderId,
    dbRow: dbShipmentRow,
    detailsMeta,
  });

  if (!canonical || canonical.status === "cancelled") {
    return NextResponse.json(
      { success: false, error: "No active shipment found for this order." },
      { status: 404, headers: NO_STORE_PRIVATE }
    );
  }

  const safeLabelUrl = sanitizeShiprocketLabelUrl(canonical.label_url);
  if (!safeLabelUrl) {
    return NextResponse.json(
      {
        success: false,
        error: "Shipping label PDF has not been generated yet for this shipment.",
      },
      { status: 404, headers: NO_STORE_PRIVATE }
    );
  }

  // Fetch the authentic Shiprocket PDF strictly over HTTPS with redirects blocked (SSRF protection)
  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(safeLabelUrl, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: "Unable to retrieve the shipping label PDF from courier storage. Please retry.",
      },
      { status: 502, headers: NO_STORE_PRIVATE }
    );
  }

  if (!upstreamRes.ok) {
    return NextResponse.json(
      {
        success: false,
        error: `Courier label storage returned HTTP ${upstreamRes.status}. Try regenerating the label.`,
      },
      { status: 502, headers: NO_STORE_PRIVATE }
    );
  }

  const declaredLength = Number(upstreamRes.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_LABEL_PDF_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: "Courier shipping label PDF exceeds maximum allowed file size (10 MB).",
      },
      { status: 502, headers: NO_STORE_PRIVATE }
    );
  }

  const contentType = String(upstreamRes.headers.get("content-type") || "").toLowerCase();
  const pdfBuffer = await upstreamRes.arrayBuffer();

  if (pdfBuffer.byteLength === 0 || pdfBuffer.byteLength > MAX_LABEL_PDF_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error:
          pdfBuffer.byteLength === 0
            ? "Courier shipping label PDF was empty."
            : "Courier shipping label PDF exceeds maximum allowed file size (10 MB).",
      },
      { status: 502, headers: NO_STORE_PRIVATE }
    );
  }

  const headerBytes = new Uint8Array(pdfBuffer.slice(0, 5));
  const startsWithPdfMagic =
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x25 && // %
    headerBytes[1] === 0x50 && // P
    headerBytes[2] === 0x44 && // D
    headerBytes[3] === 0x46; // F

  // Require real PDF magic bytes (not just a spoofable Content-Type header)
  if (!startsWithPdfMagic || (contentType && !contentType.includes("pdf") && !contentType.includes("octet-stream"))) {
    return NextResponse.json(
      {
        success: false,
        error: "Courier label response was not a valid PDF document.",
      },
      { status: 502, headers: NO_STORE_PRIVATE }
    );
  }

  // Record metadata-only audit log (zero customer PII)
  if (isPartner && !isAdmin) {
    await logPartnerActivity({
      partnerUserId: verified.user.id,
      partnerId: partnerRec?.id ? String(partnerRec.id) : null,
      actorUserId: verified.user.id,
      actorRole: "business_partner",
      actorEmail: verified.user.email || null,
      eventType: "partner_shipping_label_accessed",
      entityType: "sf_shipments",
      entityId: resolvedSuborderId || resolvedOrderId,
      summary: `Seller accessed shipping label PDF (${dispositionParam}) for Order #${resolvedOrderId.slice(0, 8)}.`,
      details: {
        order_id: resolvedOrderId,
        suborder_id: resolvedSuborderId,
        awb_code: canonical.awb_code,
        disposition: dispositionParam,
      },
      route: "/api/shipments/label",
      ipAddress,
      userAgent,
    });
  }

  const filename = `swamy-foods-shipping-label-${safeFileToken(
    canonical.awb_code || canonical.shiprocket_shipment_id || resolvedOrderId
  )}.pdf`;

  return new NextResponse(pdfBuffer, {
    status: 200,
    headers: {
      ...NO_STORE_PRIVATE,
      "Content-Type": "application/pdf",
      "Content-Disposition": `${dispositionParam}; filename="${filename}"`,
    },
  });
}
