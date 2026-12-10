import { NextResponse } from "next/server";
import bwipjs from "bwip-js";
import { createInvoiceToken } from "@/lib/invoice-token";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Invoice service is not configured." },
        { status: 503 }
      );
    }

    const verified = await getVerifiedUser(request);
    if (!verified.user) {
      return NextResponse.json(
        { success: false, error: "Authentication required." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const orderId = (searchParams.get("orderId") || "").trim();

    if (!orderId || orderId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(orderId)) {
      return NextResponse.json(
        {
          success: false,
          error: "Valid Order ID is required",
        },
        { status: 400 }
      );
    }

    const [{ data: order, error: orderError }, { data: profile, error: profileError }] =
      await Promise.all([
        supabaseAdmin
          .from("orders")
          .select("id, user_id")
          .eq("id", orderId)
          .maybeSingle(),
        supabaseAdmin
          .from("sf_profiles")
          .select("role, is_active")
          .eq("user_id", verified.user.id)
          .maybeSingle(),
      ]);

    if (orderError || profileError) {
      console.error("INVOICE BARCODE LOOKUP ERROR:", {
        orderError: orderError?.message,
        profileError: profileError?.message,
      });
      return NextResponse.json(
        { success: false, error: "Unable to verify invoice access." },
        { status: 503 }
      );
    }

    if (!order) {
      return NextResponse.json(
        { success: false, error: "Order not found." },
        { status: 404 }
      );
    }

    const isActiveAdmin =
      profile?.role === "admin" && profile?.is_active === true;
    const isOrderOwner =
      Boolean(order.user_id) && order.user_id === verified.user.id;

    if (!isActiveAdmin && !isOrderOwner) {
      return NextResponse.json(
        {
          success: false,
          error: "You do not have permission to access this invoice barcode.",
        },
        { status: 403 }
      );
    }

    const token = createInvoiceToken(orderId);

    const siteUrl =
      process.env.NEXT_PUBLIC_SITE_URL ||
      new URL(request.url).origin;

    const invoiceUrl =
      `${siteUrl}/invoice/${encodeURIComponent(
        orderId
      )}?token=${encodeURIComponent(token)}`;

    const qrCode = await bwipjs.toBuffer({
      bcid: "qrcode",
      text: invoiceUrl,
      scale: 6,
      eclevel: "M",
      backgroundcolor: "FFFFFF",
    });

    const qrImage = new Uint8Array(qrCode);

    return new NextResponse(qrImage as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error: unknown) {
    console.error(
      "QR CODE GENERATION ERROR =",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error: "QR code generation failed",
      },
      { status: 500 }
    );
  }
}