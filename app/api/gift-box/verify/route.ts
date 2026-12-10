import { NextResponse } from "next/server";
import {
  loadShippingConfig,
  verifyProductsFromDatabase,
  type RawCartItem,
} from "@/lib/shipping-store";
import { parseWeightGramsFromName, roundMoney } from "@/lib/shipping";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { getFeatureControls } from "@/lib/feature-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_BOX_TARGETS = new Set([1000, 2000, 5000]);

/**
 * POST /api/gift-box/verify
 * Authoritative server-side verification for the Build Your Own Halwa Gift Box section.
 * Re-reads actual product prices, weights, and stock from the database and loads
 * Admin-configured gift packaging settings so clients never fabricate box pricing.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const { map: controls } = await getFeatureControls();
  if (!controls.gift_boxes_enabled || !controls.custom_gift_boxes_enabled) {
    return NextResponse.json(
      {
        success: false,
        error: "Custom Gift Box Builder is currently turned off by the administrator.",
      },
      { status: 403 }
    );
  }

  const rawItems = Array.isArray(body.items) ? (body.items as RawCartItem[]) : [];
  const rawTarget = Number(body.targetWeightGrams);
  const targetWeightGrams = ALLOWED_BOX_TARGETS.has(rawTarget) ? rawTarget : 1000;
  const packagingType: "standard" | "gift" =
    body.packagingType === "gift" && controls.gift_packaging_enabled
      ? "gift"
      : "standard";

  const shippingConfig = await loadShippingConfig();
  const giftPackagingCharge =
    packagingType === "gift"
      ? roundMoney(Math.max(0, shippingConfig.settings.gift_packaging_charge))
      : 0;
  const giftPackagingExtraGrams =
    packagingType === "gift"
      ? Math.max(0, Math.round(shippingConfig.settings.gift_packaging_extra_grams))
      : 0;

  if (rawItems.length === 0) {
    return NextResponse.json({
      success: true,
      targetWeightGrams,
      packagingType,
      totalProductWeightGrams: 0,
      remainingWeightGrams: targetWeightGrams,
      targetMet: false,
      subtotal: 0,
      giftPackagingCharge,
      giftPackagingExtraGrams,
      configuredGiftFee: roundMoney(
        Math.max(0, shippingConfig.settings.gift_packaging_charge)
      ),
      estimatedTotalBeforeShipping: giftPackagingCharge,
      items: [],
    });
  }

  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      {
        success: false,
        error: "Server product verification is currently unavailable.",
      },
      { status: 503 }
    );
  }

  try {
    const verified = await verifyProductsFromDatabase(rawItems, {
      checkAvailability: true,
    });

    let totalProductWeightGrams = 0;

    const verifiedItems = verified.snapshots.map((snap) => {
      const resolvedUnitWeight =
        snap.weight_grams > 0
          ? snap.weight_grams
          : parseWeightGramsFromName(snap.name) ??
            shippingConfig.settings.default_product_weight_grams;
      const lineWeightGrams = resolvedUnitWeight * snap.quantity;
      totalProductWeightGrams += lineWeightGrams;

      return {
        id: snap.id,
        name: snap.name,
        price: snap.price,
        quantity: snap.quantity,
        image_url: snap.image_url,
        sf_weight_grams: resolvedUnitWeight,
        sf_packaging: snap.sf_packaging,
        line_weight_grams: lineWeightGrams,
        line_total: roundMoney(snap.price * snap.quantity),
      };
    });

    const subtotal = roundMoney(verified.subtotal);
    const estimatedTotalBeforeShipping = roundMoney(
      subtotal + giftPackagingCharge
    );
    const remainingWeightGrams = Math.max(
      0,
      targetWeightGrams - totalProductWeightGrams
    );

    return NextResponse.json(
      {
        success: true,
        targetWeightGrams,
        packagingType,
        totalProductWeightGrams,
        remainingWeightGrams,
        targetMet: totalProductWeightGrams >= targetWeightGrams,
        subtotal,
        giftPackagingCharge,
        giftPackagingExtraGrams,
        configuredGiftFee: roundMoney(
          Math.max(0, shippingConfig.settings.gift_packaging_charge)
        ),
        estimatedTotalBeforeShipping,
        items: verifiedItems,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not verify selected gift box items.",
      },
      { status: 400 }
    );
  }
}

/**
 * GET /api/gift-box/verify
 * Returns Admin-configured gift box packaging surcharge & supported bundle targets.
 */
export async function GET() {
  const shippingConfig = await loadShippingConfig();
  return NextResponse.json(
    {
      success: true,
      supportedTargetsGrams: [1000, 2000, 5000],
      configuredGiftFee: roundMoney(
        Math.max(0, shippingConfig.settings.gift_packaging_charge)
      ),
      giftPackagingExtraGrams: Math.max(
        0,
        Math.round(shippingConfig.settings.gift_packaging_extra_grams)
      ),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
