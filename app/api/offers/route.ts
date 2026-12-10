import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isOfferCurrentlyActive, type OfferRecord } from "@/lib/offers";
import { isFeatureEnabled } from "@/lib/feature-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

/**
 * GET /api/offers
 * Returns currently active promotional offers & storefront banners.
 */
export async function GET() {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: true, offers: [], homepageBanner: null, checkoutBanners: [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const offersEnabled = await isFeatureEnabled("offers_enabled");
  if (!offersEnabled) {
    return NextResponse.json(
      { success: true, offers: [], homepageBanner: null, checkoutBanners: [], disabled: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_offers")
      .select("*")
      .eq("is_active", true)
      .order("priority", { ascending: true });

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          { success: true, offers: [], homepageBanner: null, checkoutBanners: [] },
          { headers: { "Cache-Control": "no-store" } }
        );
      }
      console.error("PUBLIC OFFERS FETCH ERROR:", error.message);
      return NextResponse.json(
        { success: false, error: "Unable to load offers.", offers: [] },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const activeOffers = ((data || []) as OfferRecord[]).filter((offer) =>
      isOfferCurrentlyActive(offer)
    );

    const homepageBanner =
      activeOffers.find(
        (offer) =>
          offer.show_homepage_banner === true &&
          String(offer.banner_message || offer.title || "").trim().length > 0
      ) || null;

    const checkoutBanners = activeOffers.filter(
      (offer) => offer.show_checkout_banner === true
    );

    return NextResponse.json(
      {
        success: true,
        offers: activeOffers,
        homepageBanner,
        checkoutBanners,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("PUBLIC OFFERS ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Offers service unavailable.", offers: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
