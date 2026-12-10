import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  filterVisibleCouponsForCustomer,
  type CouponCartItem,
  type CouponRecord,
} from "@/lib/coupons";
import {
  getCustomerOrderAndRedemptionStats,
  verifyProductsFromDatabase,
  type RawCartItem,
} from "@/lib/shipping-store";
import { isFeatureEnabled } from "@/lib/feature-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

async function resolveOptionalCustomerContext(request: Request): Promise<{
  userId: string | null;
  priorValidOrderCount: number;
  redemptionsByCouponId: Map<string, number>;
}> {
  const token = getBearerToken(request);
  if (!token || !isSupabaseAdminConfigured) {
    return {
      userId: null,
      priorValidOrderCount: -1,
      redemptionsByCouponId: new Map(),
    };
  }

  const {
    data: { user },
    error,
  } = await supabaseAdmin.auth.getUser(token);

  if (error || !user?.id) {
    return {
      userId: null,
      priorValidOrderCount: -1,
      redemptionsByCouponId: new Map(),
    };
  }

  const stats = await getCustomerOrderAndRedemptionStats({ userId: user.id });

  const redemptionsByCouponId = new Map<string, number>();
  const { data: redemptions } = await supabaseAdmin
    .from("sf_coupon_redemptions")
    .select("coupon_id")
    .eq("user_id", user.id)
    .eq("status", "redeemed")
    .limit(500);

  if (Array.isArray(redemptions)) {
    for (const row of redemptions) {
      const cid = String(row.coupon_id || "");
      if (cid) {
        redemptionsByCouponId.set(cid, (redemptionsByCouponId.get(cid) || 0) + 1);
      }
    }
  }

  return {
    userId: user.id,
    priorValidOrderCount: stats.priorValidOrderCount,
    redemptionsByCouponId,
  };
}

async function handleVisibleCoupons(
  request: Request,
  rawItems: RawCartItem[] = []
) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: true, coupons: [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const couponsEnabled = await isFeatureEnabled("coupons_enabled");
  if (!couponsEnabled) {
    return NextResponse.json(
      { success: true, coupons: [], disabled: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const [couponsRes, customerCtx] = await Promise.all([
      supabaseAdmin
        .from("sf_coupons")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: false }),
      resolveOptionalCustomerContext(request),
    ]);

    if (couponsRes.error) {
      console.error("Available coupons fetch failed:", couponsRes.error.message);
      return NextResponse.json(
        { success: false, error: "Unable to load available coupons.", coupons: [] },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    let verifiedItems: CouponCartItem[] = [];
    let subtotal = 0;

    if (Array.isArray(rawItems) && rawItems.length > 0) {
      try {
        const verified = await verifyProductsFromDatabase(rawItems, {
          checkAvailability: false,
        });
        subtotal = verified.subtotal;
        verifiedItems = verified.snapshots.map((snap) => ({
          id: snap.id,
          name: snap.name,
          price: snap.price,
          quantity: snap.quantity,
          weight_grams: snap.weight_grams,
          line_weight_grams: snap.line_weight_grams,
          category: snap.category ?? null,
          sf_halwa_type: snap.sf_halwa_type ?? null,
        }));
      } catch {
        // Ignore transient invalid cart items when listing coupons
        verifiedItems = [];
      }
    }

    const rawCoupons = (couponsRes.data || []) as CouponRecord[];
    const visibleCoupons = rawCoupons.flatMap((coupon) => {
      const perCouponCount = customerCtx.redemptionsByCouponId.get(coupon.id) || 0;
      return filterVisibleCouponsForCustomer({
        coupons: [coupon],
        customer: customerCtx.userId
          ? {
              userId: customerCtx.userId,
              priorValidOrderCount: customerCtx.priorValidOrderCount,
              customerRedemptionCount: perCouponCount,
            }
          : undefined,
        items: verifiedItems,
        subtotal,
      });
    });

    // Best-effort non-blocking view event tracking for eligible coupons shown to signed-in users
    if (customerCtx.userId && visibleCoupons.length > 0) {
      const rows = visibleCoupons.slice(0, 10).map((c) => ({
        coupon_id: c.id,
        coupon_code: c.code,
        user_id: customerCtx.userId,
        event_type: "viewed",
        metadata: {
          eligible_now: c.eligible_now,
          subtotal,
        },
      }));
      void supabaseAdmin
        .from("sf_coupon_events")
        .insert(rows)
        .then(() => {});
    }

    return NextResponse.json(
      {
        success: true,
        coupons: visibleCoupons,
        customerEligibleForWelcome:
          Boolean(customerCtx.userId) && customerCtx.priorValidOrderCount === 0,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error(
      "Available coupons API failed:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Unable to load available coupons.", coupons: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * GET /api/coupons
 * Returns strictly server-filtered eligible coupons for the requesting customer.
 * MADUGULA HALWA and any new-customer/restricted coupons are completely hidden
 * from unauthenticated visitors and existing customers with prior valid orders.
 */
export async function GET(request: Request) {
  return handleVisibleCoupons(request);
}

/**
 * POST /api/coupons
 * Evaluates visible coupons against the current cart items (for weight & eligibility
 * progress such as the 5 kg MADUGULA HALWA welcome campaign).
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const items = Array.isArray(body?.items) ? (body.items as RawCartItem[]) : [];
  return handleVisibleCoupons(request, items);
}
