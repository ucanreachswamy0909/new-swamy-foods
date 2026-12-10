"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, Percent, Tag } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";

type PublicOffer = {
  id: string;
  title: string;
  description?: string | null;
  banner_message?: string | null;
  image_url?: string | null;
  offer_type?: string | null;
  discount_type?: string | null;
  discount_value?: number | null;
  min_order_amount?: number | null;
  badge_text?: string | null;
  cta_url?: string | null;
};

type EligibleCoupon = {
  id: string;
  code: string;
  display_name?: string | null;
  description?: string | null;
  discount_type?: string | null;
  discount_value?: number | null;
  min_weight_grams?: number | null;
  min_eligible_weight_grams?: number | null;
  min_order_amount?: number | null;
  is_welcome_campaign?: boolean;
  campaign_type?: string | null;
};

export default function SpecialOffersSection({
  eyebrow = "Special Offers & Coupons",
  heading = "Special Offers & Eligible Savings",
  description = "Live active store promotions and coupons currently available for your order.",
}: {
  eyebrow?: string;
  heading?: string;
  description?: string;
}) {
  const { initialized, isAuthenticated, getValidAccessToken } = useAuth();
  const [offers, setOffers] = useState<PublicOffer[]>([]);
  const [coupons, setCoupons] = useState<EligibleCoupon[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadPromos() {
      try {
        const token = isAuthenticated ? await getValidAccessToken() : null;

        const [offersRes, couponsRes] = await Promise.all([
          fetch("/api/offers", { cache: "no-store" }),
          fetch("/api/coupons", {
            cache: "no-store",
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          }),
        ]);

        const offersJson = offersRes.ok
          ? await offersRes.json().catch(() => null)
          : null;
        const couponsJson = couponsRes.ok
          ? await couponsRes.json().catch(() => null)
          : null;

        if (!active) return;
        setOffers(
          Array.isArray(offersJson?.offers) ? offersJson.offers : []
        );
        setCoupons(
          Array.isArray(couponsJson?.coupons) ? couponsJson.coupons : []
        );
      } catch {
        if (!active) return;
        setOffers([]);
        setCoupons([]);
      } finally {
        if (active) setLoaded(true);
      }
    }

    if (initialized) {
      void loadPromos();
    }

    return () => {
      active = false;
    };
  }, [initialized, isAuthenticated, getValidAccessToken]);

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Clipboard may be restricted in embedded preview iframes
    }
  }

  const totalItems = offers.length + coupons.length;

  // Gracefully hide the section while loading or when zero active offers/coupons exist
  // (never render empty skeleton boxes or fabricated offers).
  if (!loaded || totalItems === 0) {
    return null;
  }

  const gridClass =
    totalItems === 1
      ? "mt-6 grid grid-cols-1 gap-5 max-w-xl"
      : totalItems === 2
        ? "mt-6 grid grid-cols-1 gap-5 md:grid-cols-2"
        : "mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3";

  return (
    <section
      id="special-offers"
      className="bg-[#fffaf0] py-10 sm:py-12 dark:bg-[#071711]"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
              {eyebrow}
            </p>
            <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
              {heading}
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-[#5c4632] sm:text-base dark:text-[#c5d7cd]">
              {description}
            </p>
          </div>
          <Link
            href="/#build-your-box"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-[#064531] px-5 text-xs font-extrabold text-[#064531] transition hover:bg-[#064531] hover:text-white sm:text-sm dark:border-[#f4bd45] dark:text-[#f4bd45] dark:hover:bg-[#f4bd45] dark:hover:text-[#161006]"
          >
            Build a Gift Box →
          </Link>
        </div>

        <div className={gridClass}>
          {/* Eligible Server-Verified Coupons */}
          {coupons.map((coupon) => {
            const displayCode = coupon.display_name || coupon.code;
            const isCopied = copiedCode === displayCode;
            const minWeightGrams =
              Number(
                coupon.min_eligible_weight_grams ?? coupon.min_weight_grams ?? 0
              ) || 0;
            const minKg =
              minWeightGrams > 0 ? `${minWeightGrams / 1000} kg` : null;
            const minOrder =
              Number(coupon.min_order_amount ?? 0) > 0
                ? `₹${Number(coupon.min_order_amount)}`
                : null;

            return (
              <article
                key={coupon.id}
                className="flex flex-col justify-between rounded-2xl border-2 border-[#d9a63a] bg-gradient-to-br from-[#063827] via-[#094a34] to-[#05291d] p-6 text-[#fff9ed] shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#f4bd45]">
                      <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                      {coupon.is_welcome_campaign ||
                      coupon.campaign_type === "welcome"
                        ? "Eligible Welcome Coupon"
                        : "Active Store Coupon"}
                    </span>
                    {coupon.discount_value ? (
                      <span className="rounded-lg bg-[#f4bd45]/15 px-2.5 py-1 font-mono text-sm font-extrabold tabular-nums text-[#f4bd45]">
                        {coupon.discount_type === "percentage"
                          ? `${coupon.discount_value}% OFF`
                          : `₹${coupon.discount_value} OFF`}
                      </span>
                    ) : null}
                  </div>

                  <h3 className="swamy-serif mt-3 text-2xl font-black tracking-wide text-white">
                    {displayCode}
                  </h3>

                  <p className="mt-2 text-sm leading-6 text-emerald-100/90">
                    {coupon.description ||
                      (coupon.discount_value
                        ? `Save ${
                            coupon.discount_type === "percentage"
                              ? `${coupon.discount_value}%`
                              : `₹${coupon.discount_value}`
                          } on eligible SWAMY FOODS Madugula Halwa orders at checkout.`
                        : "Verified store coupon applicable at checkout.")}
                  </p>

                  {(minKg || minOrder) && (
                    <p className="mt-2 text-xs font-bold text-[#ffd978]">
                      {minKg ? `Minimum Halwa weight: ${minKg}` : ""}
                      {minKg && minOrder ? " · " : ""}
                      {minOrder ? `Minimum order: ${minOrder}` : ""}
                    </p>
                  )}
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-white/15 pt-4">
                  <button
                    type="button"
                    onClick={() => void handleCopyCode(displayCode)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#f4bd45] px-4 text-xs font-black text-[#1a1004] transition hover:bg-[#ffd166]"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Code
                      </>
                    )}
                  </button>
                  <Link
                    href={minKg ? "/#build-your-box" : "/shop"}
                    className="inline-flex min-h-11 items-center rounded-xl border border-white/30 px-4 text-xs font-extrabold text-white transition hover:bg-white/10"
                  >
                    Apply at Checkout →
                  </Link>
                </div>
              </article>
            );
          })}

          {/* Active Admin-Configured Storefront Offers */}
          {offers.map((offer) => (
            <article
              key={offer.id}
              className="flex flex-col justify-between overflow-hidden rounded-2xl border border-[#e5c98e] bg-gradient-to-br from-[#fffdf7] to-[#fff2d6] shadow-sm transition hover:shadow-lg dark:border-[#244e3c] dark:from-[#0f2a1f] dark:to-[#0a1d16]"
            >
              {offer.image_url && (
                <div className="aspect-[16/9] w-full overflow-hidden bg-[#1a1008]">
                  <img
                    src={offer.image_url}
                    alt={offer.title}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </div>
              )}
              <div className="flex flex-1 flex-col justify-between p-6">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#b45309] dark:text-[#f4bd45]">
                      <Percent className="h-3.5 w-3.5" aria-hidden="true" />
                      {offer.badge_text || "Active Store Offer"}
                    </span>
                    {offer.discount_value ? (
                      <span className="font-mono text-sm font-extrabold tabular-nums text-[#064531] dark:text-[#7ee2b8]">
                        {offer.discount_type === "percentage"
                          ? `${offer.discount_value}% OFF`
                          : `₹${offer.discount_value} OFF`}
                      </span>
                    ) : null}
                  </div>

                  <h3 className="swamy-serif mt-3 text-xl font-bold text-[#064531] dark:text-[#fff3dc]">
                    {offer.title}
                  </h3>

                  {(offer.banner_message || offer.description) && (
                    <p className="mt-2 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
                      {offer.banner_message || offer.description}
                    </p>
                  )}
                </div>

                <div className="mt-5 border-t border-[#ebd7ad] pt-4 dark:border-[#1e4031]">
                  <Link
                    href={offer.cta_url || "/shop"}
                    className="inline-flex min-h-11 items-center rounded-xl bg-[#064531] px-5 text-xs font-extrabold text-[#fff8e7] transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#161006]"
                  >
                    Explore Offer →
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
