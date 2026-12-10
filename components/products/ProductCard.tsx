"use client";

import { useCart } from "@/hooks/useCart";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/i18n/LanguageProvider";

type Product = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  stock?: number | null;
  is_active?: boolean | null;
  category?: string | null;
  category_name?: string | null;
  category_slug?: string | null;
  product_type?: string | null;
  owner_id?: string | null;
  seller_name?: string | null;
  is_partner_product?: boolean;
  approval_status?: string | null;
  sf_weight_grams?: number | null;
  sf_halwa_type?: string | null;
  sf_packaging?: string | null;
  sf_mrp?: number | null;
  sf_ingredients?: string | null;
  sf_product_info?: string | null;
  sf_packaging_details?: string | null;
  sf_shipping_info?: string | null;
  sf_translations?: Record<string, unknown> | null;
};

const FAVORITES_KEY = "swamyfoods-favorites";

/**
 * Approved Madugula Halwa collection and Admin-approved Business Partner
 * marketplace products are allowed to be purchased.
 */
function isMadugulaHalwaProduct(product: Product): boolean {
  const values = [
    product.category,
    product.category_name,
    product.category_slug,
    product.product_type,
    product.name,
  ];

  const text = values
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  const approvedTerms = [
    "madugula halwa",
    "normal halwa",
    "kaju halwa",
    "badam halwa",
    "mixed dry fruits",
    "organic bellam",
  ];

  if (approvedTerms.some((term) => text.includes(term))) {
    return true;
  }

  const isPartnerOwned =
    Boolean(product.owner_id && String(product.owner_id).trim()) ||
    product.is_partner_product === true;
  if (!isPartnerOwned) return false;

  const approval = String(product.approval_status || "approved")
    .trim()
    .toLowerCase();
  return approval === "approved";
}

async function track(event_type: string, product: Product) {
  try {
    const { supabase } = await import("@/lib/supabase");
    const { data } = await supabase.auth.getSession();

    await fetch("/api/analytics/event", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(data.session?.access_token
          ? { Authorization: `Bearer ${data.session.access_token}` }
          : {}),
      },
      body: JSON.stringify({
        event_type,
        route:
          typeof window !== "undefined"
            ? window.location.pathname
            : "/shop",
        product_id: product.id,
        product_name: product.name,
      }),
    });
  } catch (error) {
    console.error("Product analytics failed:", error);
  }
}

function CartIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="h-5 w-5 shrink-0"
      aria-hidden="true"
    >
      <path
        d="M3 4h2l2.3 10.1a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 1.9-1.4L21 8H6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="10" cy="20" r="1.5" fill="currentColor" />
      <circle cx="18" cy="20" r="1.5" fill="currentColor" />
    </svg>
  );
}

function BuyNowIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className="h-5 w-5 shrink-0"
      aria-hidden="true"
    >
      <path d="M13.2 2 4.5 13h5.8L9.5 22 19.5 9.5h-6.2L13.2 2Z" />
    </svg>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      className="h-6 w-6"
      aria-hidden="true"
    >
      <path
        d="M20.8 4.8a5.5 5.5 0 0 0-7.8 0L12 5.9l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.3 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ProductCard({
  product,
  ratingSummary,
}: {
  product: Product;
  ratingSummary?: { average: number; count: number } | null;
}) {
  const { addToCart } = useCart();
  const { dict, formatCurrency, translateProduct, translateWeight } = useLanguage();
  const router = useRouter();

  const [added, setAdded] = useState(false);
  const [showDescription, setShowDescription] = useState(false);
  const [buying, setBuying] = useState(false);
  const [favorite, setFavorite] = useState(false);

  const localized = translateProduct(product);
  const weightLabel = translateWeight(product.sf_weight_grams);

  const halwaApproved = isMadugulaHalwaProduct(product);

  const unavailable =
    !halwaApproved ||
    product.is_active === false ||
    (product.stock !== undefined &&
      product.stock !== null &&
      product.stock <= 0);

  const description = localized.description;

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      try {
        const stored = localStorage.getItem(FAVORITES_KEY);
        const ids: string[] = stored ? JSON.parse(stored) : [];
        if (active) {
          setFavorite(ids.includes(product.id));
        }
      } catch (error) {
        console.error("Could not load favorites:", error);
      }
    });
    return () => {
      active = false;
    };
  }, [product.id]);

  function toggleFavorite() {
    try {
      const stored = localStorage.getItem(FAVORITES_KEY);
      const ids: string[] = stored ? JSON.parse(stored) : [];

      let updatedIds: string[];

      if (ids.includes(product.id)) {
        updatedIds = ids.filter((id) => id !== product.id);
        setFavorite(false);
      } else {
        updatedIds = [...ids, product.id];
        setFavorite(true);
      }

      localStorage.setItem(FAVORITES_KEY, JSON.stringify(updatedIds));
    } catch (error) {
      console.error("Could not save favorite:", error);
    }
  }

  function handleAddToCart() {
    if (unavailable || added || buying) return;

    addToCart({
      ...product,
      description: product.description || "",
    });

    setAdded(true);
    void track("add_to_cart", product);

    window.setTimeout(() => setAdded(false), 1800);
  }

  function handleBuyNow() {
    if (unavailable || buying || added) return;

    setBuying(true);

    try {
      addToCart({
        ...product,
        description: product.description || "",
      });

      void track("buy_now", product);
      router.push("/checkout");
    } catch (error) {
      console.error("Buy Now failed:", error);
      setBuying(false);
    }
  }

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-amber-100 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl dark:border-[#244e3c] dark:bg-[#0e261d] dark:shadow-[0_12px_28px_rgba(0,0,0,0.32)]">
      <div className="relative overflow-hidden bg-amber-50 dark:bg-[#091c15]">
        <Link
          href={`/products/${encodeURIComponent(product.id)}`}
          aria-label={localized.name}
          className="block"
        >
          <img
            src={
              product.image_url ||
              "/halwa-heritage-hero.webp"
            }
            alt={localized.name}
            referrerPolicy="no-referrer"
            className="h-56 w-full object-cover transition-transform duration-500 group-hover:scale-105 sm:h-60"
            loading="lazy"
          />
        </Link>

        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {halwaApproved ? (
            <span className="rounded-full bg-emerald-900 px-3 py-1.5 text-xs font-bold text-white shadow-md">
              {dict.shop.badgeHalwa}
            </span>
          ) : (
            <span className="rounded-full bg-amber-700 px-3 py-1.5 text-xs font-bold text-white shadow-md">
              {dict.shop.badgeComingSoon}
            </span>
          )}

          {weightLabel ? (
            <span className="rounded-full bg-amber-400 px-2.5 py-1 text-xs font-extrabold text-emerald-950 shadow">
              {weightLabel}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={toggleFavorite}
          aria-label={favorite ? dict.shop.removeFavorite : dict.shop.addFavorite}
          aria-pressed={favorite}
          title={favorite ? dict.shop.removeFavorite : dict.shop.addFavorite}
          className={`absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-lg transition-all duration-200 hover:scale-110 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:bg-[#0b231a] dark:border dark:border-[#2a5945] ${
            favorite
              ? "text-rose-600 dark:text-rose-400"
              : "text-stone-500 hover:text-rose-500 dark:text-[#c7d9ce] dark:hover:text-rose-400"
          }`}
        >
          <HeartIcon filled={favorite} />
        </button>

        {favorite && (
          <span className="absolute right-3 top-[3.7rem] rounded-full bg-rose-600 px-2 py-1 text-[10px] font-bold text-white shadow">
            ♥ {dict.shop.favorite}
          </span>
        )}

        {unavailable && (
          <span className="absolute inset-x-0 bottom-0 bg-black/65 px-3 py-2 text-center text-sm font-bold text-white">
            {halwaApproved
              ? dict.shop.currentlyUnavailable
              : dict.shop.comingSoonNotForOrder}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <h2 className="text-lg font-bold leading-snug text-stone-900 dark:text-[#fff3dc]">
          <Link
            href={`/products/${encodeURIComponent(product.id)}`}
            className="transition-colors hover:text-emerald-800 dark:hover:text-[#f4bd45]"
          >
            {localized.name}
          </Link>
        </h2>

        {ratingSummary && ratingSummary.count > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#9a5f10] dark:text-[#f4bd45]">
            <span aria-hidden="true">★</span>
            <span className="tabular-nums font-bold">
              {ratingSummary.average.toFixed(1)}
            </span>
            <span className="text-stone-500 dark:text-[#b4c8bd]">
              ({ratingSummary.count}{" "}
              {ratingSummary.count === 1 ? "verified review" : "verified reviews"})
            </span>
          </div>
        )}

        <div className="mt-2">
          <p
            className={`whitespace-pre-line break-words text-sm leading-6 text-stone-600 dark:text-[#c5d7cd] ${
              showDescription ? "" : "line-clamp-3"
            }`}
          >
            {description}
          </p>

          {description.length > 110 && (
            <button
              type="button"
              onClick={() => setShowDescription((previous) => !previous)}
              aria-expanded={showDescription}
              className="mt-2 inline-flex min-h-8 items-center gap-1.5 font-semibold text-emerald-800 transition-colors hover:text-emerald-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 dark:text-[#7ee2b8] dark:hover:text-[#f4bd45]"
            >
              {showDescription ? dict.shop.showLess : dict.shop.showMore}

              <svg
                viewBox="0 0 24 24"
                fill="none"
                className={`h-4 w-4 transition-transform duration-200 ${
                  showDescription ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              >
                <path
                  d="m6 9 6 6 6-6"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </div>

        <div className="mt-auto pt-4">
          {halwaApproved && (
            <div className="flex flex-wrap items-baseline gap-2">
              <p className="text-2xl font-extrabold tracking-tight tabular-nums text-emerald-800 dark:text-[#f4bd45]">
                {formatCurrency(Number(product.price))}
              </p>
              {product.sf_mrp != null && Number(product.sf_mrp) > Number(product.price) && (
                <>
                  <span className="text-sm font-semibold text-stone-400 line-through tabular-nums dark:text-[#7e9e8e]">
                    {formatCurrency(Number(product.sf_mrp))}
                  </span>
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                    {Math.round(
                      ((Number(product.sf_mrp) - Number(product.price)) /
                        Number(product.sf_mrp)) *
                        100
                    )}
                    % OFF
                  </span>
                </>
              )}
            </div>
          )}

          {halwaApproved &&
            product.stock != null &&
            Number(product.stock) > 0 &&
            Number(product.stock) <= 5 && (
              <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                Only {product.stock} left in stock
              </p>
            )}

          {!halwaApproved && (
            <p className="text-sm font-bold text-amber-700 dark:text-[#f4bd45]">
              {dict.shop.comingSoonLaunch}
            </p>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={unavailable || added || buying}
              onClick={handleAddToCart}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-emerald-800 bg-white px-2 py-3 text-sm font-bold text-emerald-900 transition-all hover:bg-emerald-50 hover:shadow-md active:scale-95 disabled:cursor-not-allowed disabled:border-stone-300 disabled:bg-stone-100 disabled:text-stone-400 dark:border-[#34d399] dark:bg-[#102c21] dark:text-[#d1fae5] dark:hover:bg-[#173f30] dark:disabled:border-[#2a4237] dark:disabled:bg-[#0b1c15] dark:disabled:text-[#668074]"
            >
              <CartIcon />
              <span className="text-center">
                {!halwaApproved
                  ? dict.shop.badgeComingSoon
                  : unavailable
                    ? dict.shop.unavailable
                    : added
                      ? dict.shop.added
                      : dict.shop.addToCart}
              </span>
            </button>

            <button
              type="button"
              disabled={unavailable || buying || added}
              onClick={handleBuyNow}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-2 py-3 text-sm font-bold text-white shadow-sm transition-all hover:from-amber-600 hover:to-orange-700 hover:shadow-lg active:scale-95 disabled:cursor-not-allowed disabled:bg-none disabled:bg-stone-300 disabled:text-stone-500 disabled:shadow-none dark:disabled:bg-[#1b3329] dark:disabled:text-[#668074]"
            >
              <BuyNowIcon />
              <span className="text-center">
                {!halwaApproved
                  ? dict.shop.badgeComingSoon
                  : buying
                    ? dict.shop.opening
                    : dict.shop.buyNow}
              </span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
