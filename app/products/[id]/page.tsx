"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import ProductCard from "@/components/products/ProductCard";
import { useCart } from "@/hooks/useCart";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import {
  computeSlabUnitPrice,
  normalizeBulkPriceSlabs,
  resolveBulkQuantityPrice,
  type BulkPriceSlab,
} from "@/lib/bulk-pricing";

type Product = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  stock: number | null;
  is_active: boolean | null;
  category?: string | null;
  owner_id?: string | null;
  seller_name?: string | null;
  is_partner_product?: boolean;
  approval_status?: string | null;
  min_order_qty?: number | null;
  max_order_qty?: number | null;
  bulk_price_slabs?: BulkPriceSlab[] | null;
  sf_variant_group?: string | null;
  sf_halwa_type?: string | null;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
  sf_mrp?: number | null;
  sf_ingredients?: string | null;
  sf_product_info?: string | null;
  sf_packaging_details?: string | null;
  sf_shipping_info?: string | null;
  sf_translations?: Record<string, unknown> | null;
};

type Review = {
  id: string;
  product_id: string;
  display_name: string;
  rating: number;
  title: string;
  comment: string;
  is_pinned: boolean;
  created_at: string;
};

type ReviewsResponse = {
  success: boolean;
  error?: string;
  reviews?: Review[];
  total?: number;
  averageRating?: number;
  message?: string;
};

async function trackProductEvent(event_type: string, product: Product) {
  try {
    const { data } = await supabase.auth.getSession();

    await fetch("/api/analytics/event", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(data.session?.access_token
          ? {
              Authorization: `Bearer ${data.session.access_token}`,
            }
          : {}),
      },
      body: JSON.stringify({
        event_type,
        product_id: product.id,
        product_name: product.name,
        route: `/products/${product.id}`,
      }),
    });
  } catch (error) {
    console.error("Product analytics failed:", error);
  }
}

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { addToCart } = useCart();
  const {
    dict,
    formatCurrency,
    formatDate,
    translateProduct,
    translateCategory,
    translateHalwaType,
    translatePackaging,
    translateWeight,
  } = useLanguage();

  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [product, setProduct] = useState<Product | null>(null);
  const [selectedQty, setSelectedQty] = useState(1);
  const [activeImageUrl, setActiveImageUrl] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [reviews, setReviews] = useState<Review[]>([]);
  const [averageRating, setAverageRating] = useState(0);
  const [totalReviews, setTotalReviews] = useState(0);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [reviewsError, setReviewsError] = useState("");

  const [rating, setRating] = useState(5);
  const [displayName, setDisplayName] = useState("");
  const [reviewTitle, setReviewTitle] = useState("");
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewSubmitError, setReviewSubmitError] = useState("");

  const trackedViewId = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadProduct() {
      try {
        const res = await fetch("/api/products", {
          cache: "no-store",
        });

        const json = await res.json();

        if (!res.ok || !json.success) {
          throw new Error(json.error || dict.errors.productLoadError);
        }

        const list: Product[] = json.products || [];
        const found = list.find(
          (item: Product) => String(item.id) === String(params.id)
        );

        if (!found) {
          throw new Error(dict.product.notFoundTitle);
        }

        if (cancelled) return;

        setAllProducts(list);
        setProduct(found);
        setActiveImageUrl(found.image_url || "/halwa-heritage-hero.webp");
        setSelectedQty(Math.max(1, Math.floor(Number(found.min_order_qty || 1))));

        if (trackedViewId.current !== String(found.id)) {
          trackedViewId.current = String(found.id);
          void trackProductEvent("product_view", found);
        }
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof Error ? e.message : dict.errors.productLoadError
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadProduct();

    return () => {
      cancelled = true;
    };
  }, [params.id, dict.errors.productLoadError, dict.product.notFoundTitle]);

  const loadReviews = useCallback(async () => {
    if (!params.id) return;

    setReviewsLoading(true);
    setReviewsError("");

    try {
      const response = await fetch(
        `/api/reviews?product_id=${encodeURIComponent(String(params.id))}`,
        { cache: "no-store" }
      );

      const result: ReviewsResponse = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || dict.errors.generic);
      }

      setReviews(result.reviews || []);
      setAverageRating(result.averageRating || 0);
      setTotalReviews(result.total || 0);
    } catch (e) {
      setReviewsError(e instanceof Error ? e.message : dict.errors.generic);
    } finally {
      setReviewsLoading(false);
    }
  }, [params.id, dict.errors.generic]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadReviews();
    });
  }, [loadReviews]);

  const siblingVariants = useMemo(() => {
    if (!product?.sf_variant_group) return [];
    return allProducts
      .filter(
        (item) =>
          item.is_active !== false &&
          item.sf_variant_group === product.sf_variant_group
      )
      .sort(
        (a, b) => Number(a.sf_weight_grams || 0) - Number(b.sf_weight_grams || 0)
      );
  }, [allProducts, product]);

  const packagingVariants = useMemo(() => {
    if (!product?.sf_halwa_type) return [];
    const sameType = allProducts.filter(
      (item) =>
        item.is_active !== false &&
        item.sf_halwa_type === product.sf_halwa_type &&
        item.sf_packaging &&
        item.sf_packaging !== product.sf_packaging
    );
    if (sameType.length === 0) return [];
    // Prefer matching pack weight when switching between regular and gift box
    const byPackaging = new Map<string, Product>();
    for (const candidate of sameType) {
      const pkgKey = String(candidate.sf_packaging || "");
      const existing = byPackaging.get(pkgKey);
      if (
        !existing ||
        Math.abs(Number(candidate.sf_weight_grams || 0) - Number(product.sf_weight_grams || 0)) <
          Math.abs(Number(existing.sf_weight_grams || 0) - Number(product.sf_weight_grams || 0))
      ) {
        byPackaging.set(pkgKey, candidate);
      }
    }
    return Array.from(byPackaging.values());
  }, [allProducts, product]);

  const galleryImages = useMemo(() => {
    const urls = new Set<string>();
    if (product?.image_url) urls.add(product.image_url);
    for (const v of siblingVariants) {
      if (v.image_url) urls.add(v.image_url);
    }
    for (const v of packagingVariants) {
      if (v.image_url) urls.add(v.image_url);
    }
    if (urls.size === 0) urls.add("/halwa-heritage-hero.webp");
    return Array.from(urls).slice(0, 5);
  }, [product, siblingVariants, packagingVariants]);

  const relatedProducts = useMemo(() => {
    if (!product) return [];
    const seenGroups = new Set<string>();
    if (product.sf_variant_group) seenGroups.add(product.sf_variant_group);

    const candidates = allProducts.filter((item) => {
      if (item.id === product.id) return false;
      if (item.is_active === false) return false;
      if (item.stock != null && Number(item.stock) <= 0) return false;
      if (product.sf_variant_group && item.sf_variant_group === product.sf_variant_group) {
        return false;
      }
      return true;
    });

    const prioritized = [
      ...candidates.filter((item) => item.category === product.category),
      ...candidates.filter((item) => item.category !== product.category),
    ];

    const picked: Product[] = [];
    for (const item of prioritized) {
      const groupKey = item.sf_variant_group || item.id;
      if (seenGroups.has(groupKey)) continue;
      seenGroups.add(groupKey);
      picked.push(item);
      if (picked.length >= 4) break;
    }
    return picked;
  }, [allProducts, product]);

  const localized = useMemo(
    () => (product ? translateProduct(product) : null),
    [product, translateProduct]
  );

  const normalizedSlabs = useMemo(
    () => normalizeBulkPriceSlabs(product?.bulk_price_slabs),
    [product?.bulk_price_slabs]
  );

  const minOrderQty = Math.max(1, Math.floor(Number(product?.min_order_qty || 1)));
  const maxOrderQty = useMemo(() => {
    const maxCfg =
      product?.max_order_qty != null && Number(product.max_order_qty) > 0
        ? Math.floor(Number(product.max_order_qty))
        : null;
    const stockCap =
      product?.stock != null && Number(product.stock) > 0
        ? Math.floor(Number(product.stock))
        : null;
    if (maxCfg && stockCap) return Math.max(minOrderQty, Math.min(maxCfg, stockCap));
    if (maxCfg) return Math.max(minOrderQty, maxCfg);
    if (stockCap) return Math.max(minOrderQty, stockCap);
    return 999;
  }, [product?.max_order_qty, product?.stock, minOrderQty]);

  const effectivePricing = useMemo(() => {
    if (!product) return null;
    try {
      return resolveBulkQuantityPrice({
        productName: product.name,
        baseUnitPrice: Number(product.price),
        quantity: selectedQty,
        minOrderQty,
        maxOrderQty: product.max_order_qty ?? null,
        slabs: normalizedSlabs,
        bulkQuantityEnabled: true,
        bulkSlabsEnabled: true,
      });
    } catch {
      return null;
    }
  }, [product, selectedQty, minOrderQty, normalizedSlabs]);

  function handleAddToCart() {
    if (!product) return;

    addToCart(
      {
        ...product,
        description: product.description || "",
      },
      selectedQty
    );

    void trackProductEvent("add_to_cart", product);
    router.push("/cart");
  }

  function buyNow() {
    if (!product) return;

    addToCart(
      {
        ...product,
        description: product.description || "",
      },
      selectedQty
    );

    void trackProductEvent("buy_now", product);
    router.push("/checkout");
  }

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!product) return;

    setSubmitting(true);
    setReviewMessage("");
    setReviewSubmitError("");

    try {
      const { data, error: sessionError } = await supabase.auth.getSession();

      if (sessionError) {
        throw new Error(dict.errors.loginFailed);
      }

      const token = data.session?.access_token;

      if (!token) {
        throw new Error(dict.errors.loginFailed);
      }

      const response = await fetch("/api/reviews", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          product_id: product.id,
          display_name: displayName.trim(),
          rating,
          title: reviewTitle.trim(),
          comment: comment.trim(),
        }),
      });

      const result: ReviewsResponse = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || dict.errors.generic);
      }

      setReviewMessage(dict.product.reviewSubmittedSuccess);
      setDisplayName("");
      setReviewTitle("");
      setComment("");
      setRating(5);
    } catch (e) {
      setReviewSubmitError(
        e instanceof Error ? e.message : dict.errors.generic
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-[#fffdf8] text-stone-900 dark:bg-[#071711] dark:text-[#f6efe0]">
      <Header />

      <div className="mx-auto w-full max-w-6xl flex-1 px-5 py-10">
        <Link
          href="/shop"
          className="text-sm font-semibold text-emerald-800 hover:underline dark:text-[#7ee2b8]"
        >
          ← {dict.common.backToShop}
        </Link>

        {loading ? (
          <p className="py-20 text-center text-stone-600 dark:text-[#c5d7cd]">
            {dict.product.loading}
          </p>
        ) : error ? (
          <div className="mt-8 rounded-2xl bg-white p-8 text-center dark:bg-[#0e261d]">
            <h1 className="text-2xl font-bold">{dict.product.notFoundTitle}</h1>
            <p className="mt-3 text-stone-600 dark:text-[#c5d7cd]">{error}</p>
          </div>
        ) : (
          product &&
          localized && (
            <>
              <div className="mt-6 grid gap-10 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d] md:grid-cols-2 md:p-8">
                <div>
                  <div className="overflow-hidden rounded-2xl bg-amber-50 dark:bg-[#091c15]">
                    <img
                      src={
                        activeImageUrl ||
                        product.image_url ||
                        "/halwa-heritage-hero.webp"
                      }
                      alt={localized.name}
                      className="h-full max-h-[520px] min-h-[320px] w-full object-cover"
                    />
                  </div>
                  {galleryImages.length > 1 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {galleryImages.map((imgUrl, idx) => {
                        const isSelected =
                          (activeImageUrl || product.image_url || "/halwa-heritage-hero.webp") ===
                          imgUrl;
                        return (
                          <button
                            key={`${imgUrl}-${idx}`}
                            type="button"
                            onClick={() => setActiveImageUrl(imgUrl)}
                            aria-label={`View image ${idx + 1}`}
                            className={`overflow-hidden rounded-xl border-2 transition ${
                              isSelected
                                ? "border-emerald-800 dark:border-[#f4bd45]"
                                : "border-transparent opacity-75 hover:opacity-100"
                            }`}
                          >
                            <img
                              src={imgUrl}
                              alt={`${localized.name} view ${idx + 1}`}
                              className="h-16 w-16 object-cover"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex flex-col justify-center">
                  <p className="text-xs font-bold uppercase tracking-[.25em] text-amber-800 dark:text-[#f4bd45]">
                    {translateCategory(product.category || "Halwa")}
                  </p>

                  <h1 className="mt-3 text-4xl font-black text-emerald-950 dark:text-[#fff3dc]">
                    {localized.name}
                  </h1>

                  <p className="mt-2 text-xs font-semibold text-stone-600 dark:text-[#c5d7cd]">
                    Sold by:{" "}
                    <span className="font-bold text-emerald-900 dark:text-[#7ee2b8]">
                      {product.seller_name || "SWAMY FOODS"}
                    </span>
                    {product.is_partner_product ? " (Verified Business Partner)" : ""}
                  </p>

                  <div className="mt-5 flex flex-wrap items-baseline gap-3">
                    <p className="text-3xl font-black tabular-nums text-emerald-800 dark:text-[#f4bd45]">
                      {formatCurrency(
                        effectivePricing
                          ? effectivePricing.effectiveUnitPrice
                          : Number(product.price)
                      )}
                    </p>
                    {effectivePricing &&
                    effectivePricing.appliedSlab &&
                    effectivePricing.effectiveUnitPrice < Number(product.price) ? (
                      <>
                        <span className="text-base font-semibold text-stone-400 line-through">
                          {formatCurrency(Number(product.price))}
                        </span>
                        <span className="rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
                          Bulk price: {effectivePricing.appliedSlab.label}
                        </span>
                      </>
                    ) : product.sf_mrp != null && Number(product.sf_mrp) > Number(product.price) ? (
                      <>
                        <span className="text-lg font-semibold text-stone-400 line-through tabular-nums dark:text-[#7e9e8e]">
                          {formatCurrency(Number(product.sf_mrp))}
                        </span>
                        <span className="rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-extrabold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                          Save{" "}
                          {Math.round(
                            ((Number(product.sf_mrp) - Number(product.price)) /
                              Number(product.sf_mrp)) *
                              100
                          )}
                          %
                        </span>
                      </>
                    ) : null}
                  </div>

                  <p className="mt-5 leading-8 text-stone-600 dark:text-[#c5d7cd]">
                    {localized.description}
                  </p>

                  <div className="mt-5 grid grid-cols-1 gap-2 rounded-2xl border border-amber-100 bg-amber-50/60 p-4 text-sm sm:grid-cols-3">
                    {product.sf_halwa_type ? (
                      <div>
                        <p className="text-[11px] font-bold uppercase text-amber-800">
                          {dict.product.halwaType}
                        </p>
                        <p className="mt-0.5 font-bold text-emerald-950">
                          {translateHalwaType(product.sf_halwa_type)}
                        </p>
                      </div>
                    ) : null}

                    {product.sf_weight_grams ? (
                      <div>
                        <p className="text-[11px] font-bold uppercase text-amber-800">
                          {dict.product.packWeight}
                        </p>
                        <p className="mt-0.5 font-bold text-emerald-950">
                          {translateWeight(product.sf_weight_grams)}
                        </p>
                      </div>
                    ) : null}

                    {product.sf_packaging ? (
                      <div>
                        <p className="text-[11px] font-bold uppercase text-amber-800">
                          {dict.product.packaging}
                        </p>
                        <p className="mt-0.5 font-bold text-emerald-950">
                          {translatePackaging(product.sf_packaging)}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {siblingVariants.length > 1 ? (
                    <div className="mt-5">
                      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-[#c5d7cd]">
                        {dict.product.selectPackSize}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {siblingVariants.map((variant) => {
                          const isCurrent = variant.id === product.id;
                          return (
                            <Link
                              key={variant.id}
                              href={`/products/${encodeURIComponent(variant.id)}`}
                              className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                                isCurrent
                                  ? "border-emerald-800 bg-emerald-900 text-white dark:border-[#f4bd45] dark:bg-[#f4bd45] dark:text-[#171106]"
                                  : "border-stone-200 bg-white text-emerald-950 hover:border-emerald-700 dark:border-[#244e3c] dark:bg-[#091c15] dark:text-[#fff3dc]"
                              }`}
                            >
                              {translateWeight(variant.sf_weight_grams)} ·{" "}
                              {formatCurrency(Number(variant.price))}
                            </Link>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {packagingVariants.length > 0 ? (
                    <div className="mt-4">
                      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-[#c5d7cd]">
                        Switch Packaging Style
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {packagingVariants.map((variant) => (
                          <Link
                            key={variant.id}
                            href={`/products/${encodeURIComponent(variant.id)}`}
                            className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950 transition hover:bg-amber-100 dark:border-[#f4bd45]/50 dark:bg-[#221d0f] dark:text-[#f4bd45]"
                          >
                            {translatePackaging(variant.sf_packaging)} (
                            {translateWeight(variant.sf_weight_grams)}) ·{" "}
                            {formatCurrency(Number(variant.price))}
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {normalizedSlabs.length > 0 ? (
                    <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                      <p className="text-xs font-black uppercase tracking-wider text-emerald-900">
                        Bulk Quantity Pricing (Direct Savings)
                      </p>
                      <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                        {normalizedSlabs.map((slab) => {
                          const isActiveSlab =
                            Boolean(effectivePricing) &&
                            effectivePricing?.appliedSlab?.min_qty === slab.min_qty;
                          const slabUnitPrice = computeSlabUnitPrice(
                            Number(product.price),
                            slab
                          );
                          return (
                            <button
                              key={`${slab.min_qty}-${slabUnitPrice}`}
                              type="button"
                              onClick={() =>
                                setSelectedQty(
                                  Math.min(maxOrderQty, Math.max(minOrderQty, slab.min_qty))
                                )
                              }
                              className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                                isActiveSlab
                                  ? "border-emerald-700 bg-emerald-900 text-white"
                                  : "border-emerald-200 bg-white text-emerald-950 hover:border-emerald-600"
                              }`}
                            >
                              <span className="font-bold">{slab.min_qty}+ units</span>
                              <span className="font-black">
                                {formatCurrency(slabUnitPrice)} / unit
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-stone-600">
                        Quantity
                      </p>
                      <p className="text-[11px] text-stone-500">
                        {minOrderQty > 1 ? `Min ${minOrderQty}` : "Single or bulk"}
                        {product.max_order_qty
                          ? ` · Max ${product.max_order_qty}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        disabled={selectedQty <= minOrderQty}
                        onClick={() =>
                          setSelectedQty((q) => Math.max(minOrderQty, q - 1))
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 bg-white text-base font-bold text-stone-800 hover:bg-stone-100 disabled:opacity-40"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        aria-label="Order quantity"
                        min={minOrderQty}
                        max={maxOrderQty}
                        value={selectedQty}
                        onChange={(e) => {
                          const parsed = Math.floor(Number(e.target.value));
                          if (Number.isFinite(parsed)) {
                            setSelectedQty(
                              Math.max(minOrderQty, Math.min(maxOrderQty, parsed))
                            );
                          }
                        }}
                        className="h-9 w-16 rounded-lg border border-stone-300 bg-white text-center text-sm font-bold text-emerald-950"
                      />
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        disabled={selectedQty >= maxOrderQty}
                        onClick={() =>
                          setSelectedQty((q) => Math.min(maxOrderQty, q + 1))
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 bg-white text-base font-bold text-stone-800 hover:bg-stone-100 disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                    {selectedQty > 1 && effectivePricing ? (
                      <p className="w-full border-t border-stone-200 pt-2 text-right text-xs font-bold text-emerald-900">
                        Subtotal ({selectedQty} units):{" "}
                        {formatCurrency(effectivePricing.lineSubtotal)}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-4 text-sm text-stone-600">
                    {product.stock === 0
                      ? dict.product.outOfStock
                      : product.stock == null
                        ? dict.product.availabilityAtCheckout
                        : `${dict.product.stockAvailable}: ${product.stock}`}
                  </div>

                  <div className="mt-6 grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={
                        product.stock === 0 || product.is_active === false
                      }
                      onClick={handleAddToCart}
                      className="rounded-xl border border-emerald-800 px-5 py-4 font-bold text-emerald-900 hover:bg-emerald-50 disabled:opacity-40"
                    >
                      {dict.product.addToCart}
                    </button>

                    <button
                      type="button"
                      disabled={
                        product.stock === 0 || product.is_active === false
                      }
                      onClick={buyNow}
                      className="rounded-xl bg-emerald-900 px-5 py-4 font-bold text-white hover:bg-emerald-950 disabled:opacity-40"
                    >
                      {dict.product.buyNow}
                    </button>
                  </div>

                  <p className="mt-5 text-xs leading-5 text-stone-500">
                    {dict.product.checkoutCheckNote}
                  </p>
                </div>
              </div>

              {/* PRODUCT DETAILS, INGREDIENTS, PACKAGING & SHIPPING */}
              <section className="mt-8 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm sm:p-8">
                <h2 className="text-2xl font-black text-emerald-950">
                  {dict.product.detailsHeading}
                </h2>
                <div className="mt-5 grid gap-5 md:grid-cols-2">
                  <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-5">
                    <h3 className="text-sm font-black uppercase tracking-wider text-amber-900">
                      {dict.product.ingredientsTitle}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-stone-700">
                      {localized.ingredients}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-5">
                    <h3 className="text-sm font-black uppercase tracking-wider text-amber-900">
                      {dict.product.productInfoTitle}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-stone-700">
                      {localized.productInfo}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-5">
                    <h3 className="text-sm font-black uppercase tracking-wider text-amber-900">
                      {dict.product.packagingDetailsTitle}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-stone-700">
                      {localized.packagingDetails}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-5">
                    <h3 className="text-sm font-black uppercase tracking-wider text-amber-900">
                      {dict.product.shippingInfoTitle}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-stone-700">
                      {localized.shippingInfo}
                    </p>
                  </div>
                </div>
              </section>

              <section className="mt-8 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm sm:p-8">
                <div className="flex flex-col gap-3 border-b border-stone-100 pb-6 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-2xl font-black text-emerald-950">
                      {dict.product.reviewsHeading}
                    </h2>
                    <p className="mt-2 text-sm text-stone-600">
                      {dict.product.reviewsSubtitle}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-amber-50 p-4">
                    <p className="text-2xl font-black text-amber-700">
                      {totalReviews > 0
                        ? `★ ${averageRating.toFixed(1)} / 5`
                        : "☆☆☆☆☆"}
                    </p>
                    <p className="mt-1 text-sm text-stone-600">
                      {totalReviews} {dict.product.approvedReviewsLabel}
                    </p>
                  </div>
                </div>

                {reviewsLoading ? (
                  <p className="py-8 text-center text-stone-500">
                    {dict.product.reviewsLoading}
                  </p>
                ) : reviewsError ? (
                  <div className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">
                    <p>{reviewsError}</p>
                    <button
                      type="button"
                      onClick={() => void loadReviews()}
                      className="mt-3 rounded-lg border border-red-200 px-3 py-2 font-semibold"
                    >
                      {dict.common.tryAgain}
                    </button>
                  </div>
                ) : reviews.length === 0 ? (
                  <p className="py-8 text-center text-stone-500">
                    {dict.product.reviewsEmpty}
                  </p>
                ) : (
                  <div className="mt-6 space-y-4">
                    {reviews.map((review) => (
                      <article
                        key={review.id}
                        className="rounded-2xl border border-stone-100 p-4 sm:p-5"
                      >
                        <div className="flex flex-col justify-between gap-2 sm:flex-row">
                          <div>
                            <h3 className="font-bold text-emerald-950">
                              {review.display_name}
                            </h3>
                            <p className="mt-1 text-lg text-amber-500">
                              {"★".repeat(
                                Math.max(0, Math.min(5, review.rating))
                              )}
                              <span className="text-stone-200">
                                {"★".repeat(
                                  5 - Math.max(0, Math.min(5, review.rating))
                                )}
                              </span>
                            </p>
                          </div>

                          {review.is_pinned && (
                            <span className="h-fit rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                              ★ {dict.product.featuredReview}
                            </span>
                          )}
                        </div>

                        {review.title && (
                          <h4 className="mt-3 font-semibold text-stone-800">
                            {review.title}
                          </h4>
                        )}

                        <p className="mt-2 whitespace-pre-wrap break-words leading-7 text-stone-600">
                          {review.comment}
                        </p>

                        <p className="mt-3 text-xs text-stone-400">
                          {formatDate(review.created_at)}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="mt-8 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm sm:p-8">
                <h2 className="text-2xl font-black text-emerald-950">
                  {dict.product.writeReviewHeading}
                </h2>
                <p className="mt-2 text-sm leading-6 text-stone-600">
                  {dict.product.writeReviewSubtitle}
                </p>

                {reviewMessage && (
                  <div
                    role="status"
                    className="mt-5 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800"
                  >
                    {reviewMessage}
                  </div>
                )}

                {reviewSubmitError && (
                  <div
                    role="alert"
                    className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
                  >
                    {reviewSubmitError}
                  </div>
                )}

                <form onSubmit={submitReview} className="mt-6 space-y-5">
                  <div>
                    <label
                      htmlFor="review-name"
                      className="mb-2 block text-sm font-semibold text-stone-800"
                    >
                      {dict.product.yourNameLabel}
                    </label>
                    <input
                      id="review-name"
                      type="text"
                      required
                      minLength={1}
                      maxLength={80}
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder={dict.product.yourNamePlaceholder}
                      className="w-full rounded-xl border border-stone-300 px-4 py-3 outline-none focus:border-emerald-700"
                    />
                  </div>

                  <fieldset>
                    <legend className="mb-2 text-sm font-semibold text-stone-800">
                      {dict.product.ratingLabel}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {[1, 2, 3, 4, 5].map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setRating(value)}
                          aria-label={`${value} / 5`}
                          aria-pressed={rating === value}
                          className={`rounded-xl border px-3 py-2 text-2xl ${
                            rating === value
                              ? "border-amber-500 bg-amber-50"
                              : "border-stone-200 bg-white"
                          }`}
                        >
                          <span
                            className={
                              value <= rating
                                ? "text-amber-500"
                                : "text-stone-300"
                            }
                          >
                            ★
                          </span>
                        </button>
                      ))}
                      <span className="self-center text-sm text-stone-600">
                        {rating} / 5
                      </span>
                    </div>
                  </fieldset>

                  <div>
                    <label
                      htmlFor="review-title"
                      className="mb-2 block text-sm font-semibold text-stone-800"
                    >
                      {dict.product.reviewTitleLabel}
                    </label>
                    <input
                      id="review-title"
                      type="text"
                      maxLength={100}
                      value={reviewTitle}
                      onChange={(event) => setReviewTitle(event.target.value)}
                      placeholder={dict.product.reviewTitlePlaceholder}
                      className="w-full rounded-xl border border-stone-300 px-4 py-3 outline-none focus:border-emerald-700"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="review-comment"
                      className="mb-2 block text-sm font-semibold text-stone-800"
                    >
                      {dict.product.reviewCommentLabel}
                    </label>
                    <textarea
                      id="review-comment"
                      required
                      minLength={5}
                      maxLength={1500}
                      rows={5}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      placeholder={dict.product.reviewCommentPlaceholder}
                      className="w-full resize-y rounded-xl border border-stone-300 px-4 py-3 outline-none focus:border-emerald-700"
                    />
                    <p className="mt-1 text-right text-xs text-stone-500">
                      {comment.length}/1500
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full rounded-xl bg-emerald-900 px-5 py-4 font-bold text-white hover:bg-emerald-950 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                  >
                    {submitting
                      ? dict.product.submittingReview
                      : dict.product.submitReview}
                  </button>
                </form>
              </section>

              {relatedProducts.length > 0 && (
                <section className="mt-10">
                  <div className="mb-5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-800 dark:text-[#f4bd45]">
                        You May Also Like
                      </p>
                      <h2 className="mt-1 text-2xl font-black text-emerald-950 dark:text-[#fff3dc]">
                        Related Madugula Halwa Packs
                      </h2>
                    </div>
                    <Link
                      href="/shop"
                      className="text-sm font-bold text-emerald-800 hover:underline dark:text-[#7ee2b8]"
                    >
                      View All →
                    </Link>
                  </div>

                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    {relatedProducts.map((rel) => (
                      <ProductCard key={rel.id} product={rel} />
                    ))}
                  </div>
                </section>
              )}
            </>
          )
        )}
      </div>

      <SiteFooter />
    </main>
  );
}
