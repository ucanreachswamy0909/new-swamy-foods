import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  calculateServerShipping,
  isShiprocketConfigured,
  loadShippingConfig,
  verifyCouponDiscount,
  verifyProductsFromDatabase,
  type RawCartItem,
} from "@/lib/shipping-store";
import { type PackagingSelection, type PaymentType } from "@/lib/shipping";
import { getFeatureControls } from "@/lib/feature-controls";
import {
  resolveDiscountStacking,
  selectHighestPriorityOffer,
  type OfferRecord,
} from "@/lib/offers";
import { evaluateCheckoutRewardsForUser } from "@/lib/referrals-store";
import { paiseToRupees, rupeesToPaise } from "@/lib/referrals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [config, { map: controls }] = await Promise.all([
      loadShippingConfig(),
      getFeatureControls(),
    ]);

    return NextResponse.json({
      success: true,
      shippingModuleEnabled: controls.shipping_module_enabled === true,
      giftPackagingEnabled: controls.gift_packaging_enabled === true,
      source: config.source,
      pickupPincode: config.settings.pickup_pincode,
      packagingWeightGrams: config.settings.packaging_weight_grams,
      additionalPackagingWeightGrams:
        config.settings.additional_packaging_weight_grams,
      giftPackagingExtraGrams: config.settings.gift_packaging_extra_grams,
      giftPackagingCharge: config.settings.gift_packaging_charge,
      freeShippingEnabled:
        controls.free_shipping_campaigns_enabled === true &&
        config.settings.free_shipping_enabled === true,
      freeShippingThreshold:
        controls.free_shipping_campaigns_enabled === true &&
        config.settings.free_shipping_enabled === true
          ? config.settings.free_shipping_threshold
          : null,
      freeShippingAppliesToDiscounted:
        config.settings.free_shipping_applies_to_discounted,
      defaultPackageLengthCm: config.settings.default_package_length_cm,
      defaultPackageBreadthCm: config.settings.default_package_breadth_cm,
      defaultPackageHeightCm: config.settings.default_package_height_cm,
      volumetricDivisor: config.settings.volumetric_divisor,
      requireDimensionsForCheckout:
        config.settings.require_dimensions_for_checkout === true,
      serviceabilityMode: config.settings.serviceability_mode,
      courierProvider: config.settings.courier_provider,
      useVerifiedCourierApi: config.settings.use_verified_courier_api,
      courierFallbackToRateTable:
        config.settings.courier_fallback_to_rate_table === true,
      shiprocketConfigured: isShiprocketConfigured(),
      codEnabled:
        controls.cod_enabled === true && config.settings.cod_enabled === true,
      codCharge: config.settings.cod_charge,
    });
  } catch (error) {
    console.error("SHIPPING META GET ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Unable to load shipping configuration." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Database is not configured to verify products and shipping rates.",
        },
        { status: 503 }
      );
    }

    const { map: controls } = await getFeatureControls();
    if (!controls.shipping_module_enabled) {
      return NextResponse.json(
        {
          success: false,
          error: "Shipping quotes are temporarily paused by the administrator.",
        },
        { status: 403 }
      );
    }

    const body = await request.json();
    const items: RawCartItem[] = Array.isArray(body.items) ? body.items : [];
    const destinationPincode = String(
      body.destinationPincode ?? body.pincode ?? ""
    ).trim();
    const packagingType: PackagingSelection =
      body.packagingType === "gift" && controls.gift_packaging_enabled
        ? "gift"
        : "standard";
    const paymentType: PaymentType =
      body.paymentType === "cod" ? "cod" : "prepaid";
    const couponCode =
      typeof body.couponCode === "string" ? body.couponCode.trim() : "";

    if (paymentType === "cod" && !controls.cod_enabled) {
      return NextResponse.json(
        { success: false, error: "Cash on Delivery (COD) is currently disabled." },
        { status: 403 }
      );
    }

    const { subtotal, weightedInputs, snapshots } =
      await verifyProductsFromDatabase(items, { checkAvailability: true });

    let verifiedUserId: string | null = null;
    const authHeader = request.headers.get("authorization") || "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch?.[1]?.trim()) {
      const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(
        bearerMatch[1].trim()
      );
      if (!authErr && authData.user?.id) {
        verifiedUserId = authData.user.id;
      }
    }

    let appliedCouponCode: string | null = null;
    let discount = 0;
    let couponError: string | null = null;

    if (couponCode) {
      if (!controls.coupons_enabled) {
        couponError = "Coupons are currently disabled by the administrator.";
      } else {
        try {
          const couponResult = await verifyCouponDiscount(couponCode, subtotal, {
            userId: verifiedUserId,
            items: snapshots,
          });

          let activeOffers: OfferRecord[] = [];
          if (controls.offers_enabled) {
            const offersRes = await supabaseAdmin
              .from("sf_offers")
              .select("*")
              .eq("is_active", true)
              .order("priority", { ascending: true });
            if (!offersRes.error && Array.isArray(offersRes.data)) {
              activeOffers = offersRes.data as OfferRecord[];
            }
          }

          const bestOffer =
            activeOffers.length > 0
              ? selectHighestPriorityOffer({
                  offers: activeOffers,
                  items: snapshots.map((s) => ({
                    id: s.id,
                    name: s.name,
                    price: s.price,
                    quantity: s.quantity,
                    weight_grams: s.weight_grams,
                    category: s.category ?? null,
                  })),
                  subtotal,
                })
              : null;

          const stacking = resolveDiscountStacking({
            subtotal,
            offer: bestOffer,
            couponDiscount: couponResult.discount,
            couponStackableWithOffers: couponResult.stackableWithOffers,
            couponDisplayName: couponResult.displayName,
          });

          appliedCouponCode = stacking.couponKept
            ? couponResult.couponCode
            : null;
          discount = stacking.finalDiscount;
        } catch (err) {
          couponError =
            err instanceof Error ? err.message : "Coupon could not be applied.";
        }
      }
    }

    const useRewards = body.useRewards === true;
    const requestedRewardAmount =
      body.rewardAmount !== undefined &&
      body.rewardAmount !== null &&
      String(body.rewardAmount).trim() !== ""
        ? Number(body.rewardAmount)
        : null;

    const rewardEval = await evaluateCheckoutRewardsForUser({
      userId: verifiedUserId,
      useRewards,
      requestedRewardRupees: requestedRewardAmount,
      subtotalRupees: subtotal,
      couponAndOfferDiscountRupees: discount,
      items: snapshots.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category ?? null,
        price: s.price,
        quantity: s.quantity,
      })),
    });

    const rewardDiscount = rewardEval.error ? 0 : rewardEval.appliedRupees;
    const totalDiscount = paiseToRupees(
      rupeesToPaise(discount) + rupeesToPaise(rewardDiscount)
    );

    const quote = await calculateServerShipping({
      items: weightedInputs,
      destinationPincode,
      packagingType,
      paymentType,
      subtotal,
      discount: totalDiscount,
    });

    return NextResponse.json({
      success: true,
      quote,
      couponCode: appliedCouponCode,
      couponDiscount: discount,
      couponError,
      rewardDiscount,
      availableRewardBalance: rewardEval.availableRupees,
      spendableRewardBalance: rewardEval.spendableAvailableRupees,
      maxRedeemableReward: rewardEval.maxRedeemableRupees,
      rewardError: rewardEval.error || null,
      items: snapshots,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unable to calculate shipping quote.";

    const clientErrorPrefixes = [
      "Cart items are required.",
      "Cart contains an invalid product or quantity.",
      "Total quantity for a product cannot exceed 99.",
      "Some products are unavailable.",
      "Not enough stock for",
      "Invalid price for",
      "Invalid cart total.",
    ];

    const isClientError =
      clientErrorPrefixes.some((prefix) => message.startsWith(prefix)) ||
      message.endsWith("is unavailable.");

    return NextResponse.json(
      { success: false, error: message },
      { status: isClientError ? 400 : 503 }
    );
  }
}
