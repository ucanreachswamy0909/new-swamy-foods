import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/coupons
 * Returns only currently usable coupon display information for checkout.
 * Discount validation and final pricing remain server-side in the Razorpay API
 * and the database transaction.
 */
export async function GET() {
  try {
    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .select("code,discount_type,discount_value,min_order_amount,starts_at,expires_at,is_active,usage_limit,usage_count")
      .eq("is_active", true)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Available coupons fetch failed:", error.message);
      return NextResponse.json(
        { success: false, error: "Unable to load available coupons.", coupons: [] },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const nowMs = Date.parse(now);
    const coupons = (data || [])
      .filter((coupon) => {
        if (coupon.starts_at && Date.parse(coupon.starts_at) > nowMs) return false;
        if (coupon.expires_at && Date.parse(coupon.expires_at) < nowMs) return false;
        if (coupon.usage_limit != null && Number(coupon.usage_count || 0) >= Number(coupon.usage_limit)) return false;
        return typeof coupon.code === "string" && coupon.code.trim().length > 0;
      })
      .map((coupon) => ({
        code: coupon.code.trim().toUpperCase(),
        discount_type: coupon.discount_type,
        discount_value: Number(coupon.discount_value),
        min_order_amount: Number(coupon.min_order_amount || 0),
      }));

    return NextResponse.json(
      { success: true, coupons },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Available coupons API failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json(
      { success: false, error: "Unable to load available coupons.", coupons: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
