import { NextResponse } from "next/server";
import bwipjs from "bwip-js";
import { createInvoiceToken } from "@/lib/invoice-token";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    const orderId = searchParams.get("orderId");

    if (!orderId) {
      return NextResponse.json(
        {
          success: false,
          error: "Order ID is required",
        },
        { status: 400 }
      );
    }

    // =====================================================
    // CREATE SECURE TOKEN
    // =====================================================

    const token = createInvoiceToken(orderId);

    // =====================================================
    // WEBSITE URL
    // =====================================================

    const siteUrl =
      process.env.NEXT_PUBLIC_SITE_URL ||
      new URL(request.url).origin;

    // =====================================================
    // SECURE INVOICE URL
    // =====================================================

    const invoiceUrl =
      `${siteUrl}/invoice/${encodeURIComponent(
        orderId
      )}?token=${encodeURIComponent(token)}`;

    console.log("INVOICE QR URL =", invoiceUrl);

    // =====================================================
    // CREATE QR CODE
    // =====================================================

    const qrCode = await bwipjs.toBuffer({
      bcid: "qrcode",
      text: invoiceUrl,
      scale: 6,
      eclevel: "M",
      backgroundcolor: "FFFFFF",
    });

    // =====================================================
    // BUFFER → UINT8ARRAY
    // Fix Next.js TypeScript BodyInit error
    // =====================================================

    const qrImage = new Uint8Array(qrCode);

    // =====================================================
    // RETURN QR IMAGE
    // =====================================================

    return new NextResponse(qrImage as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (error: any) {
    console.error("QR CODE GENERATION ERROR =", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          "QR code generation failed",
      },
      { status: 500 }
    );
  }
}