"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShoppingBag, Star, Zap } from "lucide-react";
import { useCart } from "@/hooks/useCart";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { ProductRatingMap } from "@/lib/homepage-config";
import { parseWeightGramsFromName } from "@/lib/shipping";

export type BestSellerProduct = {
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
  sf_weight_grams?: number | null;
  sf_halwa_type?: string | null;
  sf_packaging?: string | null;
  sf_variant_group?: string | null;
  sf_mrp?: number | null;
  sf_translations?: Record<string, unknown> | null;
};

type VariantGroup = {
  groupKey: string;
  variants: BestSellerProduct[];
};

function isApprovedHalwa(product: BestSellerProduct): boolean {
  const combined = [
    product.name,
    product.category,
    product.category_name,
    product.category_slug,
    product.product_type,
    product.sf_halwa_type,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  return [
    "madugula halwa",
    "normal halwa",
    "kaju halwa",
    "badam halwa",
    "mixed dry fruits",
    "organic bellam",
  ].some((term) => combined.includes(term));
}

function getWeightGrams(product: BestSellerProduct): number | null {
  const dbW = Number(product.sf_weight_grams);
  if (Number.isFinite(dbW) && dbW > 0) return Math.round(dbW);
  return parseWeightGramsFromName(product.name);
}

function formatWeightShort(grams: number | null): string | null {
  if (!grams || grams <= 0) return null;
  if (grams >= 1000) {
    const kg = grams / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(1)} KG`;
  }
  return `${grams} g`;
}

function stripWeightFromName(name: string): string {
  return name
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|kgs|g|gm|gms|grams)\b/gi, "")
    .replace(/[()\-–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function handleProductImageFallback(
  event: React.SyntheticEvent<HTMLImageElement>
) {
  const target = event.currentTarget;
  if (target.dataset.fallbackApplied === "1") return;
  target.dataset.fallbackApplied = "1";
  target.src = "/madugula-halwa-original.png";
}

function BestSellerCard({
  group,
  productRatings,
}: {
  group: VariantGroup;
  productRatings: ProductRatingMap;
}) {
  const { addToCart } = useCart();
  const { dict, formatCurrency, translateProduct } = useLanguage();
  const router = useRouter();

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [added, setAdded] = useState(false);
  const [buying, setBuying] = useState(false);

  const activeProduct = group.variants[selectedIndex] || group.variants[0];
  const localized = translateProduct(activeProduct);
  const approved = isApprovedHalwa(activeProduct);
  const outOfStock =
    activeProduct.is_active === false ||
    (activeProduct.stock !== undefined &&
      activeProduct.stock !== null &&
      Number(activeProduct.stock) <= 0);
  const unavailable = !approved || outOfStock;

  const rating = productRatings[activeProduct.id] || null;
  const activeWeight = formatWeightShort(getWeightGrams(activeProduct));
  const mrp = Number(activeProduct.sf_mrp || 0);
  const price = Number(activeProduct.price);
  const hasRealSavings = mrp > price && price > 0;
  const savingsPct = hasRealSavings
    ? Math.round(((mrp - price) / mrp) * 100)
    : 0;

  function handleAddToCart() {
    if (unavailable || added || buying) return;
    addToCart({
      ...activeProduct,
      description: activeProduct.description || "",
    });
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1800);
  }

  function handleBuyNow() {
    if (unavailable || buying) return;
    setBuying(true);
    addToCart({
      ...activeProduct,
      description: activeProduct.description || "",
    });
    router.push("/checkout");
  }

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-[#e8d4a7] bg-white shadow-sm transition-all duration-200 hover:-translate-y-1 hover:shadow-xl dark:border-[#244e3c] dark:bg-[#0e261d]">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#fff4dd] dark:bg-[#081b14]">
        <Link
          href={`/products/${encodeURIComponent(activeProduct.id)}`}
          className="block h-full w-full"
          aria-label={localized.name}
        >
          <img
            src={activeProduct.image_url || "/madugula-halwa-original.png"}
            alt={localized.name}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={handleProductImageFallback}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        </Link>

        {hasRealSavings && savingsPct >= 3 && (
          <span className="absolute left-3 top-3 rounded-lg bg-[#b45309] px-2.5 py-1 text-[11px] font-black tracking-wide text-white shadow">
            SAVE {savingsPct}%
          </span>
        )}

        {unavailable && (
          <span className="absolute inset-x-0 bottom-0 bg-black/70 px-3 py-2 text-center text-xs font-extrabold text-white">
            {approved ? dict.shop.currentlyUnavailable : dict.shop.badgeComingSoon}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-[0.14em]">
          <span className="text-[#a66213] dark:text-[#f4bd45]">
            {activeWeight || activeProduct.category || "Madugula Halwa"}
          </span>
          <span
            className={
              unavailable
                ? "text-rose-700 dark:text-rose-300"
                : "text-[#064531] dark:text-[#7ee2b8]"
            }
          >
            {unavailable ? "Out of Stock" : "In Stock"}
          </span>
        </div>

        <h3 className="swamy-serif mt-2 text-xl font-bold leading-snug text-[#1c130b] dark:text-[#fff3dc]">
          <Link
            href={`/products/${encodeURIComponent(activeProduct.id)}`}
            className="transition hover:text-[#064531] dark:hover:text-[#f4bd45]"
          >
            {localized.name}
          </Link>
        </h3>

        {/* Real star rating ONLY when real review rows exist */}
        {rating && rating.count > 0 && (
          <div className="mt-2 flex items-center gap-1.5 text-xs font-bold text-[#b45309] dark:text-[#f4bd45]">
            <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span className="tabular-nums">{rating.average.toFixed(1)}</span>
            <span className="font-medium text-[#6e563e] dark:text-[#a8c2b4]">
              ({rating.count} {rating.count === 1 ? "review" : "reviews"})
            </span>
          </div>
        )}

        {/* Weight / Variant Selector when sibling SKUs exist */}
        {group.variants.length > 1 && (
          <div
            className="mt-3 flex flex-wrap gap-1.5"
            role="group"
            aria-label="Choose pack weight"
          >
            {group.variants.map((variant, idx) => {
              const label =
                formatWeightShort(getWeightGrams(variant)) ||
                `Option ${idx + 1}`;
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  className={`min-h-8 rounded-lg border px-3 py-1 text-xs font-extrabold tabular-nums transition ${
                    isSelected
                      ? "border-[#064531] bg-[#064531] text-[#fff8e7] shadow-xs dark:border-[#f4bd45] dark:bg-[#f4bd45] dark:text-[#161006]"
                      : "border-[#dfc080] bg-[#fffaf0] text-[#064531] hover:border-[#064531] dark:border-[#285340] dark:bg-[#0a1f17] dark:text-[#d9ebe1]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <p className="mt-3 line-clamp-2 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
          {localized.description}
        </p>

        <div className="mt-auto pt-5">
          <div className="flex items-baseline gap-2.5">
            <span className="text-2xl font-black tracking-tight tabular-nums text-[#064531] dark:text-[#f4bd45]">
              {formatCurrency(price)}
            </span>
            {hasRealSavings && (
              <span className="text-sm font-semibold tabular-nums text-stone-400 line-through">
                {formatCurrency(mrp)}
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={unavailable || added || buying}
              onClick={handleAddToCart}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[#064531] bg-white px-3 text-xs font-extrabold text-[#064531] transition hover:bg-[#edf6f1] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm dark:border-[#34d399] dark:bg-[#102c21] dark:text-[#d1fae5] dark:hover:bg-[#163d2e]"
            >
              <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{added ? dict.shop.added : dict.shop.addToCart}</span>
            </button>

            <button
              type="button"
              disabled={unavailable || buying}
              onClick={handleBuyNow}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#f4bd45] to-[#e08e16] px-3 text-xs font-black text-[#1a1004] shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            >
              <Zap className="h-4 w-4 shrink-0 fill-current" aria-hidden="true" />
              <span>{buying ? dict.shop.opening : dict.shop.buyNow}</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function BestSellersSection({
  products,
  productRatings,
  featuredIds = [],
  eyebrow = "Most Ordered From Madugula",
  heading = "Best Selling Madugula Halwa",
  description = "Live store pricing, real pack weights, genuine stock status, and instant Add to Cart or Buy Now checkout.",
}: {
  products: BestSellerProduct[];
  productRatings: ProductRatingMap;
  featuredIds?: string[];
  eyebrow?: string;
  heading?: string;
  description?: string;
}) {
  const groups = useMemo<VariantGroup[]>(() => {
    const approvedList = products.filter(isApprovedHalwa);
    const sourceList = approvedList.length > 0 ? approvedList : products;

    // Prioritize Admin-selected featured IDs if configured
    const ordered =
      featuredIds.length > 0
        ? [
            ...featuredIds
              .map((id) => sourceList.find((p) => p.id === id))
              .filter((p): p is BestSellerProduct => Boolean(p)),
            ...sourceList.filter((p) => !featuredIds.includes(p.id)),
          ]
        : sourceList;

    const map = new Map<string, BestSellerProduct[]>();
    for (const product of ordered) {
      const key =
        product.sf_variant_group?.trim() ||
        stripWeightFromName(product.name) ||
        product.id;
      const existing = map.get(key) || [];
      existing.push(product);
      map.set(key, existing);
    }

    return Array.from(map.entries())
      .map(([groupKey, variants]) => ({
        groupKey,
        variants: [...variants].sort(
          (a, b) => (getWeightGrams(a) ?? 99999) - (getWeightGrams(b) ?? 99999)
        ),
      }))
      .slice(0, 6);
  }, [products, featuredIds]);

  return (
    <section
      id="best-sellers"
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
            <p className="mt-1.5 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
              {description}
            </p>
          </div>
          <Link
            href="/shop"
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl bg-[#064531] px-4 text-xs font-extrabold text-[#fff8e7] transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#161006]"
          >
            View All Halwa →
          </Link>
        </div>

        {groups.length === 0 ? (
          <div className="mt-7 rounded-2xl border border-[#e7d3a7] bg-white p-6 text-center dark:border-[#244e3c] dark:bg-[#0e261d]">
            <p className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
              Fresh Madugula Halwa products are being updated in our catalog.
            </p>
            <Link
              href="/shop"
              className="mt-4 inline-flex min-h-10 items-center rounded-xl bg-[#064531] px-5 text-sm font-bold text-white"
            >
              Visit Shop Page
            </Link>
          </div>
        ) : (
          <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map((group) => (
              <BestSellerCard
                key={group.groupKey}
                group={group}
                productRatings={productRatings}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
