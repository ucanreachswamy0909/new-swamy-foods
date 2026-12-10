import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  verifyCouponDiscount,
  verifyProductsFromDatabase,
  type RawCartItem,
} from "@/lib/shipping-store";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const clientKey = getRequestClientKey(request);
    const rate = checkRateLimit({
      key: `coupon_validate:${clientKey}`,
      limit: 30,
      windowMs: 60_000,
    });

    if (!rate.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many coupon validation attempts. Please wait ${rate.retryAfterSeconds}s and try again.`,
        },
        { status: 429 }
      );
    }

    const body = await request.json();
    const code = String(body.code || "").trim();
    const items: RawCartItem[] = Array.isArray(body.items) ? body.items : [];

    if (!code) {
      return NextResponse.json(
        { success: false, error: "Please enter a coupon code." },
        { status: 400 }
      );
    }

    if (code.length > 100 || items.length === 0 || items.length > 50) {
      return NextResponse.json(
        { success: false, error: "Invalid coupon or cart details." },
        { status: 400 }
      );
    }

    let userId: string | null = null;
    const token = getBearerToken(request);
    if (token) {
      const {
        data: { user },
      } = await supabaseAdmin.auth.getUser(token);
      if (user?.id) userId = user.id;
    }

    const verifiedCart = await verifyProductsFromDatabase(items, {
      checkAvailability: true,
    });

    const verifiedCoupon = await verifyCouponDiscount(
      code,
      verifiedCart.subtotal,
      {
        userId,
        items: verifiedCart.snapshots,
      }
    );

    // Non-blocking applied-event tracking
    if (verifiedCoupon.couponId) {
      void supabaseAdmin
        .from("sf_coupon_events")
        .insert({
          coupon_id: verifiedCoupon.couponId,
          coupon_code: verifiedCoupon.couponCode,
          user_id: userId,
          event_type: "applied",
          metadata: {
            subtotal: verifiedCart.subtotal,
            discount: verifiedCoupon.discount,
          },
        })
        .then(() => {});
    }

    return NextResponse.json({
      success: true,
      coupon_code: verifiedCoupon.couponCode,
      display_name: verifiedCoupon.displayName,
      subtotal: verifiedCart.subtotal,
      discount_amount: verifiedCoupon.discount,
      total: verifiedCoupon.discountedSubtotal,
      message: `${verifiedCoupon.displayName || verifiedCoupon.couponCode} applied! You saved ₹${verifiedCoupon.discount.toLocaleString(
        "en-IN"
      )}.`,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unable to validate coupon right now.";
    const isClientError =
      !message.includes("Database") && !message.includes("Unable to verify coupon right now");

    return NextResponse.json(
      { success: false, error: message },
      { status: isClientError ? 400 : 503 }
    );
  }
}
