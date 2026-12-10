"use client";

import { useEffect, useMemo, useState } from "react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import ProductCard from "@/components/products/ProductCard";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import {
  findHeritageCategoryBySlugOrName,
  INDIA_FOOD_HERITAGE_CATEGORIES,
} from "@/lib/india-heritage-categories";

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
  sf_weight_grams?: number | null;
  sf_halwa_type?: string | null;
  sf_packaging?: string | null;
  sf_mrp?: number | null;
  sf_translations?: Record<string, unknown> | null;
};

type SortMode =
  | "featured"
  | "price_asc"
  | "price_desc"
  | "weight_asc"
  | "weight_desc";

type PackagingFilter = "all" | "regular" | "gift";

const PAGE_SIZE = 12;

export default function ShopPage() {
  const { dict, translateProduct, translateCategory } = useLanguage();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [packagingFilter, setPackagingFilter] =
    useState<PackagingFilter>("all");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>("featured");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q") || "";
    const requestedCategory = params.get("category") || "All";

    queueMicrotask(() => {
      setQuery(q);
      setCategory(requestedCategory);
    });

    void (async () => {
      try {
        const res = await fetch("/api/products", { cache: "no-store" });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || dict.errors.productLoadError);
        }
        setProducts(json.products || []);
      } catch (e) {
        setError(e instanceof Error ? e.message : dict.errors.productLoadError);
      } finally {
        setLoading(false);
      }
    })();
  }, [dict.errors.productLoadError]);

  const categories = useMemo(
    () => [
      "All",
      ...Array.from(
        new Set(
          products
            .map((p) => p.category)
            .filter((v): v is string => Boolean(v))
        )
      ),
    ],
    [products]
  );

  const hasActiveFilters =
    query.trim() !== "" ||
    category !== "All" ||
    packagingFilter !== "all" ||
    inStockOnly ||
    sortMode !== "featured";

  function clearFilters() {
    setQuery("");
    setCategory("All");
    setPackagingFilter("all");
    setInStockOnly(false);
    setSortMode("featured");
    setVisibleCount(PAGE_SIZE);
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      if (p.is_active === false) return false;
      if (category !== "All" && p.category !== category) return false;
      if (inStockOnly && p.stock != null && Number(p.stock) <= 0) return false;
      if (packagingFilter !== "all") {
        const pkg = String(p.sf_packaging || "").toLowerCase();
        const nameLower = String(p.name || "").toLowerCase();
        if (packagingFilter === "gift") {
          if (pkg !== "gift" && !nameLower.includes("gift")) return false;
        } else if (packagingFilter === "regular") {
          if (pkg === "gift" || nameLower.includes("gift box")) return false;
        }
      }
      if (!q) return true;
      const localized = translateProduct(p);
      const haystack = `${p.name} ${p.description || ""} ${p.category || ""} ${localized.name} ${localized.description}`.toLowerCase();
      return haystack.includes(q);
    });

    if (sortMode === "price_asc") {
      return [...list].sort((a, b) => Number(a.price) - Number(b.price));
    }
    if (sortMode === "price_desc") {
      return [...list].sort((a, b) => Number(b.price) - Number(a.price));
    }
    if (sortMode === "weight_asc") {
      return [...list].sort(
        (a, b) => Number(a.sf_weight_grams || 0) - Number(b.sf_weight_grams || 0)
      );
    }
    if (sortMode === "weight_desc") {
      return [...list].sort(
        (a, b) => Number(b.sf_weight_grams || 0) - Number(a.sf_weight_grams || 0)
      );
    }
    return list;
  }, [
    products,
    category,
    packagingFilter,
    inStockOnly,
    query,
    sortMode,
    translateProduct,
  ]);

  const visibleProducts = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );

  const comingSoonCategory = useMemo(() => {
    if (category === "All") return null;
    const match = findHeritageCategoryBySlugOrName(
      [...INDIA_FOOD_HERITAGE_CATEGORIES],
      category
    );
    return match && match.launch_status === "coming_soon" ? match : null;
  }, [category]);

  return (
    <main className="flex min-h-screen flex-col bg-[#fffdf8] text-stone-900 dark:bg-[#071711] dark:text-[#f6efe0]">
      <Header />

      <section className="bg-emerald-950 px-5 py-12 text-white md:py-16">
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-bold uppercase tracking-[.3em] text-amber-300">
            {dict.shop.eyebrow}
          </p>
          <h1 className="mt-3 text-4xl font-black md:text-5xl">
            {dict.shop.heading}
          </h1>
          <p className="mt-3 max-w-2xl text-emerald-100">
            {dict.shop.subtitle}
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 md:px-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder={dict.shop.searchPlaceholder}
            aria-label={dict.shop.searchPlaceholder}
            className="w-full max-w-md rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-900 outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#0e261d] dark:text-[#fff3dc]"
          />

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label={dict.shop.allCategories}
              className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm font-medium text-stone-900 outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#0e261d] dark:text-[#fff3dc]"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === "All" ? dict.shop.allCategories : translateCategory(c)}
                </option>
              ))}
            </select>

            <select
              value={packagingFilter}
              onChange={(e) => {
                setPackagingFilter(e.target.value as PackagingFilter);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Filter by packaging"
              className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm font-medium text-stone-900 outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#0e261d] dark:text-[#fff3dc]"
            >
              <option value="all">All Packs</option>
              <option value="regular">Regular Packs</option>
              <option value="gift">Gift Boxes</option>
            </select>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              aria-label={dict.shop.sortFeatured}
              className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm font-medium text-stone-900 outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#0e261d] dark:text-[#fff3dc]"
            >
              <option value="featured">{dict.shop.sortFeatured}</option>
              <option value="price_asc">{dict.shop.sortPriceLow}</option>
              <option value="price_desc">{dict.shop.sortPriceHigh}</option>
              <option value="weight_asc">{dict.shop.sortWeightAsc}</option>
              <option value="weight_desc">{dict.shop.sortWeightDesc}</option>
            </select>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-white px-3.5 py-3 text-sm font-medium text-stone-800 dark:border-[#244e3c] dark:bg-[#0e261d] dark:text-[#d9ebe1]">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => {
                  setInStockOnly(e.target.checked);
                  setVisibleCount(PAGE_SIZE);
                }}
                className="h-4 w-4 accent-emerald-700"
              />
              <span>In stock only</span>
            </label>
          </div>
        </div>

        {!loading && !error && !comingSoonCategory && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600 dark:text-[#c5d7cd]">
            <p>
              Showing{" "}
              <strong className="text-emerald-950 dark:text-[#fff3dc]">
                {visibleProducts.length}
              </strong>{" "}
              of{" "}
              <strong className="text-emerald-950 dark:text-[#fff3dc]">
                {filtered.length}
              </strong>{" "}
              product{filtered.length === 1 ? "" : "s"}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="font-semibold text-emerald-800 hover:underline dark:text-[#f4bd45]"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {loading ? (
          <p className="py-16 text-center text-stone-600 dark:text-[#c5d7cd]">
            {dict.shop.loading}
          </p>
        ) : error ? (
          <div className="rounded-xl border border-red-200 bg-white p-6 text-red-700 dark:border-red-900/50 dark:bg-[#0e261d] dark:text-red-300">
            {error}
            <p className="mt-2 text-sm text-stone-500 dark:text-[#c5d7cd]">
              {dict.shop.configHint}
            </p>
          </div>
        ) : comingSoonCategory ? (
          <div className="rounded-3xl border border-[#e3cca0] bg-[#fffaf0] p-10 text-center shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d]">
            <span className="inline-flex rounded-lg bg-[#f4bd45] px-3 py-1 text-xs font-black uppercase tracking-wider text-[#171106]">
              COMING SOON · PREPARING FOR LAUNCH
            </span>
            <h2 className="swamy-serif mt-4 text-3xl font-black text-[#064531] dark:text-[#fff3dc]">
              {comingSoonCategory.name}
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
              {comingSoonCategory.description}
            </p>
            <p className="mx-auto mt-2 max-w-xl text-xs text-stone-500 dark:text-[#9cb8aa]">
              Products and pricing will be listed once Admin completes quality verification and officially launches this category.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => setCategory("All")}
                className="rounded-xl bg-[#064531] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#0a5c41] dark:bg-[#f4bd45] dark:text-[#171106]"
              >
                Shop Live Madugula Halwa →
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center dark:border-[#244e3c] dark:bg-[#0e261d]">
            <h2 className="text-xl font-bold text-emerald-950 dark:text-[#fff3dc]">
              {dict.shop.noMatchesTitle}
            </h2>
            <p className="mt-2 text-stone-500 dark:text-[#c5d7cd]">
              {dict.shop.noMatchesBody}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-5 rounded-xl bg-emerald-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-950 dark:bg-[#f4bd45] dark:text-[#171106]"
              >
                Reset all filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {visibleProducts.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>

            {visibleCount < filtered.length && (
              <div className="mt-10 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                  className="rounded-xl border-2 border-emerald-800 bg-white px-7 py-3 text-sm font-bold text-emerald-900 transition hover:bg-emerald-900 hover:text-white dark:border-[#34d399] dark:bg-[#0e261d] dark:text-[#d1fae5] dark:hover:bg-[#173f30]"
                >
                  Load More Products ({filtered.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </section>

      <SiteFooter />
    </main>
  );
}
