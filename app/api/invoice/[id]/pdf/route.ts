import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { verifyInvoiceToken } from "@/lib/invoice-token";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  formatInvoiceFileName,
  formatInvoiceNumber,
  generateSwamyFoodsInvoicePdf,
  verifySignedInvoicePdfToken,
  type InvoicePdfItem,
} from "@/lib/invoice-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseOrderItems(rawItems: unknown): InvoicePdfItem[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((entry) => {
    const row = (entry || {}) as Record<string, unknown>;
    const quantity = Math.max(1, Number(row.quantity || row.qty || 1));
    const unitPrice = Number(row.price ?? row.unit_price ?? 0);
    const lineTotal =
      row.line_total !== undefined && row.line_total !== null
        ? Number(row.line_total)
        : unitPrice * quantity;
    return {
      name: String(row.name || row.product_name || "Swamy Foods Product"),
      variantLabel: row.variant_label
        ? String(row.variant_label)
        : row.weight
          ? String(row.weight)
          : null,
      quantity,
      unitPriceRupees: Number.isFinite(unitPrice) ? unitPrice : 0,
      lineTotalRupees: Number.isFinite(lineTotal) ? lineTotal : 0,
    };
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Invoice service is unavailable." },
        { status: 503 }
      );
    }

    const { id } = await context.params;
    const orderId = String(id || "").trim();
    if (!orderId) {
      return NextResponse.json(
        { error: "Order ID is required." },
        { status: 400 }
      );
    }

    const search =
      request.nextUrl?.searchParams ?? new URL(request.url).searchParams;
    const exp = search.get("exp");
    const sig = search.get("sig");
    const legacyToken = search.get("token");

    let authorizedViaSignature = false;
    let authorizedUserId: string | null = null;
    let isAdmin = false;

    if (exp && sig) {
      const verified = verifySignedInvoicePdfToken(orderId, exp, sig);
      if (!verified.valid) {
        return NextResponse.json(
          { error: verified.reason || "Invalid or expired invoice PDF link." },
          { status: 401 }
        );
      }
      authorizedViaSignature = true;
    } else if (legacyToken && verifyInvoiceToken(orderId, legacyToken)) {
      authorizedViaSignature = true;
    } else {
      const auth = await getVerifiedUser(request);
      if (!auth.user) {
        return NextResponse.json(
          { error: "Unauthorized invoice access." },
          { status: auth.status }
        );
      }
      authorizedUserId = auth.user.id;
      const profile = await getRole(auth.user.id);
      isAdmin = profile?.role === "admin" && profile.is_active === true;
    }

    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json(
        { error: "Order invoice not found." },
        { status: 404 }
      );
    }

    const row = order as Record<string, unknown>;

    // If accessed via session auth (not signed URL), strictly enforce ownership or Admin role
    if (!authorizedViaSignature) {
      const ownerId = row.user_id ? String(row.user_id) : null;
      if (!isAdmin && (!ownerId || ownerId !== authorizedUserId)) {
        return NextResponse.json(
          { error: "Forbidden: you do not have access to this invoice." },
          { status: 403 }
        );
      }
    }

    const paymentStatus = String(row.payment_status || "").trim().toLowerCase();
    if (paymentStatus !== "paid") {
      return NextResponse.json(
        {
          error:
            "Invoice PDF is only available after payment is verified as paid.",
        },
        { status: 409 }
      );
    }

    // Fetch real configured store settings (never fabricate GSTIN/FSSAI)
    let storeRow: Record<string, unknown> = {};
    try {
      const storeRes = await supabaseAdmin
        .from("sf_store_settings")
        .select("*")
        .limit(1)
        .maybeSingle();
      if (!storeRes.error && storeRes.data) {
        storeRow = storeRes.data as Record<string, unknown>;
      }
    } catch {
      // Safe fallback to non-tax defaults below
    }

    const items = parseOrderItems(row.items);
    const subtotalFromItems = items.reduce((sum, i) => sum + i.lineTotalRupees, 0);
    const subtotalRupees =
      Number(row.subtotal_amount ?? row.subtotal ?? subtotalFromItems) ||
      subtotalFromItems;
    const discountRupees = Number(row.discount_amount ?? row.discount ?? 0) || 0;
    const shippingRupees =
      Number(row.shipping_charge ?? row.shipping_amount ?? 0) || 0;
    const packagingRupees = Number(row.packaging_charge ?? 0) || 0;
    const finalAmountRupees =
      Number(row.total_amount ?? row.total ?? subtotalRupees) ||
      Math.max(0, subtotalRupees - discountRupees + shippingRupees + packagingRupees);

    const invoiceNumber = formatInvoiceNumber(orderId);
    const orderNumber = String(row.order_number || orderId.slice(0, 8).toUpperCase());
    const shippingDetails =
      row.shipping_details && typeof row.shipping_details === "object"
        ? (row.shipping_details as Record<string, unknown>)
        : {};

    const customerPhoneRaw = row.customer_phone ?? row.customer_mobile ?? null;
    const shippingAddressRaw =
      row.shipping_address ?? row.customer_address ?? shippingDetails.address ?? "";
    const shippingCityRaw =
      row.city ?? row.customer_city ?? shippingDetails.city ?? "";
    const shippingStateRaw =
      row.state ??
      row.customer_state ??
      row.destination_state ??
      shippingDetails.state ??
      "";
    const shippingPincodeRaw =
      row.pincode ??
      row.customer_pincode ??
      row.destination_pincode ??
      shippingDetails.pincode ??
      "";

    const pdfBuffer = generateSwamyFoodsInvoicePdf({
      orderId,
      orderNumber,
      invoiceNumber,
      orderDateIso: String(row.created_at || new Date().toISOString()),
      paymentStatus: "paid",
      paymentMethod: row.payment_method ? String(row.payment_method) : "Razorpay",
      razorpayPaymentId: row.razorpay_payment_id
        ? String(row.razorpay_payment_id)
        : null,
      customerName: String(row.customer_name || "Customer"),
      customerPhone: customerPhoneRaw ? String(customerPhoneRaw) : null,
      customerEmail: row.customer_email ? String(row.customer_email) : null,
      shippingAddress: String(shippingAddressRaw).trim() || null,
      shippingCity: String(shippingCityRaw).trim() || null,
      shippingState: String(shippingStateRaw).trim() || null,
      shippingPincode: String(shippingPincodeRaw).trim() || null,
      items,
      subtotalRupees,
      discountRupees,
      shippingRupees,
      packagingRupees,
      finalAmountRupees,
      store: {
        businessName: String(
          storeRow.business_name || "SWAMY FOODS - Madugula Halwa"
        ),
        legalEntityName: storeRow.legal_entity_name
          ? String(storeRow.legal_entity_name)
          : null,
        gstin: storeRow.gstin ? String(storeRow.gstin) : null,
        fssaiLicense: storeRow.fssai_license
          ? String(storeRow.fssai_license)
          : null,
        supportEmail: storeRow.support_email
          ? String(storeRow.support_email)
          : "support@swamyfoods.co.in",
        supportPhone: storeRow.support_phone
          ? String(storeRow.support_phone)
          : "+91 83282 84650",
        businessAddress: storeRow.business_address
          ? String(storeRow.business_address)
          : "Madugula, Anakapalli District",
        city: storeRow.city ? String(storeRow.city) : "Madugula",
        state: storeRow.state ? String(storeRow.state) : "Andhra Pradesh",
        pincode: storeRow.pincode ? String(storeRow.pincode) : "531027",
        invoiceFooterNote: storeRow.invoice_footer_note
          ? String(storeRow.invoice_footer_note)
          : null,
      },
    });

    const fileName = formatInvoiceFileName(invoiceNumber);

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${fileName}"`,
        "Content-Length": String(pdfBuffer.byteLength),
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[API /api/invoice/[id]/pdf GET]", err);
    return NextResponse.json(
      { error: "Unable to generate invoice PDF." },
      { status: 500 }
    );
  }
}
