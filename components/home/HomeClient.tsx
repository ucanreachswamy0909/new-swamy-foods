"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Award,
  ChefHat,
  Flame,
  Gift,
  HeartHandshake,
  Leaf,
  PackageCheck,
  ShieldCheck,
  Sparkles,
  Truck,
  Wheat,
} from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import BestSellersSection, {
  type BestSellerProduct,
} from "@/components/home/BestSellersSection";
import GiftBoxBuilderSection from "@/components/home/GiftBoxBuilderSection";
import SpecialOffersSection from "@/components/home/SpecialOffersSection";
import VideoReviewsSection from "@/components/home/VideoReviewsSection";
import CustomerReviewsSection from "@/components/home/CustomerReviewsSection";
import HomepageFaqAndNewsletter from "@/components/home/HomepageFaqAndNewsletter";
import HeritageFooterSection from "@/components/home/HeritageFooterSection";
import IndiaFoodHeritageSection from "@/components/home/IndiaFoodHeritageSection";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type {
  EnhancedHomepageReview,
  HomepageSectionConfig,
  HomepageSectionKey,
  ProductRatingMap,
  VideoReviewItem,
} from "@/lib/homepage-config";
import type { HeritageCategoryItem } from "@/lib/india-heritage-categories";
import { parseWeightGramsFromName } from "@/lib/shipping";

export type HomepageCategory = {
  id?: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  image_url?: string | null;
  is_active?: boolean | null;
  display_order?: number | null;
  sort_order?: number | null;
};

type CategoryDisplayCard = {
  name: string;
  href: string;
  description: string;
  imageUrl: string;
  accentNote: string;
};

const REQUIRED_CATEGORIES: Array<{
  matchTokens: string[];
  defaultName: string;
  defaultHref: string;
  defaultDescription: string;
  defaultImage: string;
  accentNote: string;
}> = [
  {
    matchTokens: ["normal halwa", "normal", "classic", "traditional"],
    defaultName: "Normal Halwa",
    defaultHref: "/shop?category=Normal+Halwa",
    defaultDescription:
      "Classic golden-brown Madugula wheat-milk halwa slow-simmered in pure desi ghee.",
    defaultImage: "/madugula-halwa-original.png",
    accentNote: "Signature Classic",
  },
  {
    matchTokens: ["kaju halwa", "kaju", "cashew"],
    defaultName: "Kaju Halwa",
    defaultHref: "/shop?category=Kaju+Halwa",
    defaultDescription:
      "Generously loaded with golden ghee-roasted cashew nuts in every glossy slice.",
    defaultImage: "/swamy-madugula-halwa-premium.png",
    accentNote: "Roasted Cashew",
  },
  {
    matchTokens: ["badam halwa", "badam", "almond"],
    defaultName: "Badam Halwa",
    defaultHref: "/shop?category=Badam+Halwa",
    defaultDescription:
      "Velvety Madugula halwa enriched with hand-selected roasted almonds.",
    defaultImage: "/madugula-temple-pond-golden-hour.png",
    accentNote: "Almond Rich",
  },
  {
    matchTokens: ["mixed dry fruits", "dry fruit", "mixed"],
    defaultName: "Mixed Dry Fruits Halwa",
    defaultHref: "/shop?category=Mixed+Dry+Fruits",
    defaultDescription:
      "Festive blend of cashews, almonds, and premium dry fruits folded into warm halwa.",
    defaultImage: "/swamy-madugula-halwa-premium.png",
    accentNote: "Festive Blend",
  },
  {
    matchTokens: ["organic bellam", "bellam", "jaggery"],
    defaultName: "Organic Bellam Halwa",
    defaultHref: "/shop?category=Organic+Bellam",
    defaultDescription:
      "Naturally sweetened with pure traditional bellam (jaggery) for deep caramel warmth.",
    defaultImage: "/madugula-halwa-original.png",
    accentNote: "Jaggery Sweet",
  },
  {
    matchTokens: ["gift box", "gift boxes", "gift", "hamper"],
    defaultName: "Gift Boxes",
    defaultHref: "/#gift-collections",
    defaultDescription:
      "Celebration-ready Madugula Halwa assortments & ribbon-sealed festive hampers.",
    defaultImage: "/halwa-gift-boxes.webp",
    accentNote: "Gifting Special",
  },
];

const BRAND_BENEFITS = [
  {
    icon: Flame,
    title: "Freshly Made",
    description: "Small batches in Madugula",
  },
  {
    icon: Leaf,
    title: "Pure Ingredients",
    description: "Wheat milk, desi ghee & nuts",
  },
  {
    icon: Award,
    title: "Traditional Taste",
    description: "Authentic Andhra recipe",
  },
  {
    icon: Gift,
    title: "Beautiful Packaging",
    description: "Safe packs & gift boxes",
  },
  {
    icon: Truck,
    title: "Delivery Options",
    description: "Shiprocket across India",
  },
  {
    icon: ShieldCheck,
    title: "Secure Shopping",
    description: "Verified Razorpay checkout",
  },
];

const WHY_CHOOSE_ITEMS = [
  {
    icon: Sparkles,
    title: "Traditional Madugula Halwa",
    description:
      "Prepared directly in Madugula so you taste the authentic deep-amber glaze and rich chew.",
  },
  {
    icon: ChefHat,
    title: "Thoughtful Product Varieties",
    description:
      "Choose from Normal, Kaju, Badam, Mixed Dry Fruits, Organic Bellam, and custom Gift Boxes.",
  },
  {
    icon: Wheat,
    title: "Honest Ingredients",
    description:
      "Selected wheat milk, pure desi ghee, and crunchy roasted dry fruits with zero shortcuts.",
  },
  {
    icon: PackageCheck,
    title: "Hygienic Safe Packaging",
    description:
      "Food-grade sealed containers cushioned for transit so every pack arrives neat and fresh.",
  },
  {
    icon: Gift,
    title: "Festive Gift Options",
    description:
      "Build your own 1 KG, 2 KG, or 5 KG custom assortment with optional Festive Gift Box wrapping.",
  },
  {
    icon: HeartHandshake,
    title: "Dedicated Customer Service",
    description:
      "Direct WhatsApp and phone assistance from our Madugula team for family & bulk orders.",
  },
];

const PREPARATION_STEPS = [
  {
    step: "01",
    title: "Wheat Milk Extraction",
    description:
      "Selected wheat grains are soaked and gently pressed to draw smooth wheat milk — the true foundation of Madugula Halwa.",
    image: "/madugula-halwa-original.png",
  },
  {
    step: "02",
    title: "Slow-Simmering in Pure Ghee",
    description:
      "Stirred patiently over controlled heat with pure desi ghee and sweetness until it develops its deep-amber gloss.",
    image: "/madugula-temple-pond-golden-hour.png",
  },
  {
    step: "03",
    title: "Roasted Cashews & Almonds",
    description:
      "Golden ghee-roasted cashews, almonds, and dry fruits are folded into the warm halwa for rich crunch and aroma.",
    image: "/swamy-madugula-halwa-premium.png",
  },
  {
    step: "04",
    title: "Fresh Cooling & Hygienic Packing",
    description:
      "Cooled to ideal consistency, weighed accurately, and sealed cleanly in food-grade packs or festive gift boxes.",
    image: "/halwa-gift-boxes.webp",
  },
];

function handleImgFallback(event: React.SyntheticEvent<HTMLImageElement>) {
  const target = event.currentTarget;
  if (target.dataset.fallbackApplied === "1") return;
  target.dataset.fallbackApplied = "1";
  target.src = "/madugula-halwa-original.png";
}

export default function HomeClient({
  visibleProducts,
  categories,
  heritageCategories = [],
  sections,
  videoReviews,
  reviews,
  productRatings,
  featureFlags = {},
}: {
  visibleProducts: BestSellerProduct[];
  categories: HomepageCategory[];
  heritageCategories?: HeritageCategoryItem[];
  sections: HomepageSectionConfig[];
  videoReviews: VideoReviewItem[];
  reviews: EnhancedHomepageReview[];
  productRatings: ProductRatingMap;
  featureFlags?: Record<string, boolean>;
}) {
  const { formatCurrency, translateProduct } = useLanguage();

  const isFlagOn = (key: string): boolean => featureFlags[key] !== false;

  const sectionMap = useMemo(() => {
    const map = new Map<HomepageSectionKey, HomepageSectionConfig>();
    for (const s of sections) {
      map.set(s.section_key, s);
    }
    return map;
  }, [sections]);

  const isSectionEnabled = (key: HomepageSectionKey): boolean => {
    const found = sectionMap.get(key);
    return found ? found.is_enabled !== false : true;
  };

  const productNameById = useMemo(() => {
    const lookup: Record<string, string> = {};
    for (const p of visibleProducts) {
      lookup[p.id] = p.name;
    }
    return lookup;
  }, [visibleProducts]);

  // Merge Admin-managed categories and real DB product photos with the 6 core SWAMY FOODS categories
  const categoryCards = useMemo<CategoryDisplayCard[]>(() => {
    const activeDbCategories = (categories || []).filter(
      (c) => c.is_active !== false
    );

    const cards = REQUIRED_CATEGORIES.map((req, index) => {
      const dbMatch = activeDbCategories.find((cat) => {
        const hay = `${cat.name || ""} ${cat.slug || ""}`.toLowerCase();
        return req.matchTokens.some((tok) => hay.includes(tok));
      });

      const matchingProductImage =
        req.defaultName === "Gift Boxes"
          ? null
          : visibleProducts.find((prod) => {
              if (!prod.image_url) return false;
              const hay = `${prod.name} ${prod.category || ""} ${prod.sf_halwa_type || ""}`.toLowerCase();
              return req.matchTokens.some((tok) => hay.includes(tok));
            })?.image_url || null;

      const categoryName = dbMatch?.name?.trim() || req.defaultName;
      const href =
        req.defaultName === "Gift Boxes" && !dbMatch
          ? "/#gift-collections"
          : `/shop?category=${encodeURIComponent(categoryName)}`;

      return {
        name: categoryName,
        href,
        description: dbMatch?.description?.trim() || req.defaultDescription,
        imageUrl:
          dbMatch?.image_url?.trim() ||
          matchingProductImage ||
          req.defaultImage,
        accentNote: req.accentNote,
        sortOrder: Number(
          dbMatch?.display_order ?? dbMatch?.sort_order ?? (index + 1) * 10
        ),
      };
    });

    return cards.sort((a, b) => a.sortOrder - b.sortOrder);
  }, [categories, visibleProducts]);

  const giftCollectionProducts = useMemo(() => {
    const giftPreferred = visibleProducts.filter((p) => {
      const txt =
        `${p.name} ${p.category || ""} ${p.sf_packaging || ""}`.toLowerCase();
      return (
        txt.includes("gift") ||
        txt.includes("1 kg") ||
        txt.includes("1kg") ||
        txt.includes("500")
      );
    });
    const list = giftPreferred.length >= 3 ? giftPreferred : visibleProducts;
    return list.slice(0, 4);
  }, [visibleProducts]);

  const heroSection = sectionMap.get("hero");
  const bestSellerSection = sectionMap.get("best_sellers");
  const featuredIds = Array.isArray(bestSellerSection?.config_json?.product_ids)
    ? (bestSellerSection?.config_json?.product_ids as string[])
    : [];

  // Always prefer HD Madugula Halwa imagery over low-res thumbnails
  const rawHeroUrl = heroSection?.image_url?.trim() || "";
  const heroBgImage =
    rawHeroUrl && !rawHeroUrl.includes("halwa-heritage-hero.webp")
      ? rawHeroUrl
      : "/madugula-temple-pond-golden-hour.png";

  return (
    <div className="swamy-home flex min-h-screen flex-col overflow-x-hidden bg-[#fffaf0] text-[#23140b] dark:bg-[#071711] dark:text-[#f6efe0]">
      <Header />

      <main className="flex-1">
        {/* ================================================================
            SECTION 1 — PREMIUM FULL-WIDTH MADUGULA HALWA HERO BANNER
            Immediately visible (opacity: 1), balanced visual hierarchy,
            light readability scrim preserving vivid Madugula Halwa imagery
            ================================================================ */}
        {isSectionEnabled("hero") && (
          <section className="relative overflow-hidden bg-[#05291d] text-[#fff9ec]">
            {/* Real HD Madugula Halwa background image — clearly visible */}
            <img
              src={heroBgImage}
              alt="Authentic Madugula Halwa in a brass bowl with Madugula heritage backdrop"
              referrerPolicy="no-referrer"
              onError={handleImgFallback}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
            {/* Balanced readability scrim: protects text contrast on left without hiding the halwa */}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#031d14]/86 via-[#042419]/56 to-[#042419]/12"
            />

            <div className="relative mx-auto grid max-w-7xl items-center gap-8 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-12 lg:px-8 lg:py-16">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.26em] text-[#f4bd45] sm:text-sm">
                  {heroSection?.eyebrow ||
                    "SWAMY FOODS · MADUGULA, ANDHRA PRADESH"}
                </p>

                <h1 className="swamy-serif mt-3 text-4xl font-black leading-[1.06] tracking-tight text-white drop-shadow-sm sm:text-5xl lg:text-[3.5rem]">
                  {heroSection?.heading || "Authentic Madugula Halwa"}
                </h1>

                <p className="mt-3 max-w-xl text-lg font-bold text-[#ffe8ad] sm:text-xl">
                  A Timeless Sweet from Andhra Pradesh
                </p>

                <p className="mt-3 max-w-xl text-base leading-7 text-[#fff8e7]/95 sm:text-lg sm:leading-8">
                  {heroSection?.description ||
                    "Slow-simmered wheat milk, pure desi ghee, and hand-roasted cashews & almonds — freshly prepared in Madugula and delivered safely across India."}
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3.5">
                  <Link
                    href={heroSection?.cta_url || "/shop"}
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-[#f4bd45] via-[#f5b429] to-[#e08e16] px-7 py-3 text-sm font-black text-[#1a1004] shadow-[0_10px_28px_rgba(244,189,69,0.36)] transition hover:-translate-y-0.5 hover:brightness-105 sm:text-base"
                  >
                    <span>{heroSection?.cta_label || "Shop Now"}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>

                  <Link
                    href="/#gift-collections"
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-[#f4bd45]/90 bg-[#052c1f]/85 px-6 py-3 text-sm font-extrabold text-[#fff8e7] backdrop-blur-sm transition hover:bg-[#094430] sm:text-base"
                  >
                    <Gift className="h-4 w-4 text-[#f4bd45]" aria-hidden="true" />
                    <span>Explore Gift Boxes</span>
                  </Link>
                </div>

                <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/20 pt-4 text-xs font-bold tracking-wide text-emerald-50/95 sm:text-sm">
                  <span>Fresh Small-Batch Craft</span>
                  <span aria-hidden="true" className="text-[#f4bd45]">•</span>
                  <span>Direct from Madugula (531027)</span>
                  <span aria-hidden="true" className="text-[#f4bd45]">•</span>
                  <span>Razorpay &amp; Shiprocket Verified</span>
                </div>
              </div>

              {/* Crisp Authentic Madugula Halwa Feature Showcase */}
              <div className="mx-auto w-full max-w-lg lg:max-w-none">
                <div className="overflow-hidden rounded-3xl border-2 border-[#e0b248]/90 bg-[#072a1e]/90 p-2.5 shadow-[0_24px_60px_rgba(0,0,0,0.46)]">
                  <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-[#1a0f08]">
                    <img
                      src="/madugula-halwa-original.png"
                      alt="Glossy cashew-loaded Authentic Madugula Halwa prepared fresh by SWAMY FOODS"
                      referrerPolicy="no-referrer"
                      onError={handleImgFallback}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#041b13]/85 via-[#041b13]/30 to-transparent px-5 pb-4 pt-10">
                      <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#f4bd45]">
                        Pure Desi Ghee &amp; Roasted Dry Fruits
                      </p>
                      <p className="swamy-serif mt-0.5 text-xl font-bold text-white sm:text-2xl">
                        Fresh From Our Madugula Kitchen
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ================================================================
            SECTION 2 — COMPACT BRAND BENEFITS STRIP
            ================================================================ */}
        <section
          aria-label="SWAMY FOODS Brand Benefits"
          className="border-b border-[#e8d4a7] bg-[#fffdf7] py-5 sm:py-6 dark:border-[#1e4031] dark:bg-[#0a1f17]"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {BRAND_BENEFITS.map((benefit) => {
                const Icon = benefit.icon;
                return (
                  <div
                    key={benefit.title}
                    className="flex items-center gap-3 rounded-xl border border-[#ebd7ad] bg-white px-3 py-2.5 shadow-xs dark:border-[#214737] dark:bg-[#0e261d]"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#064531] text-[#f4bd45] dark:bg-[#163b2c]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-xs font-extrabold text-[#064531] dark:text-[#fff3dc]">
                        {benefit.title}
                      </h2>
                      <p className="truncate text-[11px] text-[#5c4632] dark:text-[#bfd3c8]">
                        {benefit.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ================================================================
            SECTION 3 — SHOP BY CATEGORY (COMPACT 6-COLUMN VISUAL ROW)
            ================================================================ */}
        {isSectionEnabled("categories") && (
          <section
            id="categories"
            className="bg-[#fff5e1] py-10 sm:py-12 dark:bg-[#081b14]"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="max-w-2xl">
                  <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
                    {sectionMap.get("categories")?.eyebrow ||
                      "Explore Varieties"}
                  </p>
                  <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
                    {sectionMap.get("categories")?.heading ||
                      "Shop by Category"}
                  </h2>
                  <p className="mt-1.5 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
                    {sectionMap.get("categories")?.description ||
                      "From classic Normal Halwa to roasted Kaju, Badam, Mixed Dry Fruits, Organic Bellam, and festive Gift Boxes."}
                  </p>
                </div>
                <Link
                  href="/shop"
                  className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-[#064531] px-4 text-xs font-extrabold text-[#064531] transition hover:bg-[#064531] hover:text-white dark:border-[#f4bd45] dark:text-[#f4bd45] dark:hover:bg-[#f4bd45] dark:hover:text-[#161006]"
                >
                  Browse Full Shop →
                </Link>
              </div>

              <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {categoryCards.map((cat) => (
                  <Link
                    key={cat.name}
                    href={cat.href}
                    className="group flex h-full flex-col overflow-hidden rounded-2xl border border-[#e5cb94] bg-white shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-[#cfa53d] hover:shadow-lg dark:border-[#244e3c] dark:bg-[#0e261d]"
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#1a1008]">
                      <img
                        src={cat.imageUrl}
                        alt={cat.name}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={handleImgFallback}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-4">
                      <div>
                        <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#b45309] dark:text-[#f4bd45]">
                          {cat.accentNote}
                        </p>
                        <h3 className="swamy-serif mt-1 text-base font-bold leading-snug text-[#064531] transition group-hover:text-[#b45309] dark:text-[#fff3dc] dark:group-hover:text-[#f4bd45]">
                          {cat.name}
                        </h3>
                      </div>
                      <span className="mt-2.5 inline-flex items-center gap-1 text-xs font-extrabold text-[#064531] dark:text-[#7ee2b8]">
                        Explore
                        <ArrowRight
                          className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ================================================================
            SECTION 4 — BEST SELLING PRODUCTS (REAL DB PRODUCTS & PRICES)
            ================================================================ */}
        {isSectionEnabled("best_sellers") && (
          <BestSellersSection
            products={visibleProducts}
            productRatings={productRatings}
            featuredIds={featuredIds}
            eyebrow={bestSellerSection?.eyebrow || "Most Ordered From Madugula"}
            heading={bestSellerSection?.heading || "Our Best Sellers"}
            description={
              bestSellerSection?.description ||
              "Actual Admin-managed prices, available pack weights, stock status, and instant Add to Cart or Buy Now."
            }
          />
        )}

        {/* ================================================================
            SECTION 4B — DISCOVER INDIA'S FOOD HERITAGE (15-CATEGORY ROADMAP)
            ================================================================ */}
        {isSectionEnabled("india_heritage") && heritageCategories.length > 0 && (
          <IndiaFoodHeritageSection
            categories={heritageCategories}
            eyebrow={
              sectionMap.get("india_heritage")?.eyebrow ||
              "Discover India's Food Heritage"
            }
            heading={
              sectionMap.get("india_heritage")?.heading ||
              "Authentic Regional Foods — Starting With Madugula Halwa"
            }
            description={
              sectionMap.get("india_heritage")?.description ||
              "Madugula Halwa is LIVE today. Fourteen more traditional Indian food heritage categories are preparing for launch under strict SWAMY FOODS quality standards."
            }
          />
        )}

        {/* ================================================================
            SECTION 5 — BUILD YOUR OWN HALWA GIFT BOX
            ================================================================ */}
        {isFlagOn("gift_boxes_enabled") &&
          isFlagOn("custom_gift_boxes_enabled") && (
            <GiftBoxBuilderSection products={visibleProducts} />
          )}

        {/* ================================================================
            SECTION 6 — SPECIAL OFFERS & FESTIVAL COLLECTIONS
            ================================================================ */}
        {isSectionEnabled("special_offers") && isFlagOn("offers_enabled") && (
          <SpecialOffersSection
            eyebrow={
              sectionMap.get("special_offers")?.eyebrow ||
              "Special Offers & Coupons"
            }
            heading={
              sectionMap.get("special_offers")?.heading ||
              "Special Offers & Festival Collections"
            }
            description={
              sectionMap.get("special_offers")?.description ||
              "Live festive campaigns, custom gift packaging, and eligible customer coupons verified from our server."
            }
          />
        )}

        {/* ================================================================
            SECTION 7 — WHY CHOOSE SWAMY FOODS?
            ================================================================ */}
        {isSectionEnabled("why_choose") && (
          <section
            id="why-choose"
            className="border-y border-[#e7d3a7] bg-gradient-to-br from-[#052e20] via-[#073f2c] to-[#042419] py-10 text-[#fff9ec] sm:py-12 dark:border-[#1e4031]"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="grid gap-8 lg:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)] lg:items-center">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#f4bd45]">
                    {sectionMap.get("why_choose")?.eyebrow ||
                      "The SWAMY FOODS Standard"}
                  </p>
                  <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-white sm:text-3xl">
                    {sectionMap.get("why_choose")?.heading ||
                      "Why Choose SWAMY FOODS?"}
                  </h2>
                  <p className="mt-2.5 text-sm leading-6 text-emerald-100/90">
                    {sectionMap.get("why_choose")?.description ||
                      "Authentic Madugula taste, transparent ingredients, hygienic packaging, and attentive service for every family and festival order."}
                  </p>

                  <div className="mt-5 grid grid-cols-2 gap-3">
                    <div className="overflow-hidden rounded-2xl border border-[#cfa53d]/55">
                      <img
                        src="/madugula-halwa-original.png"
                        alt="Freshly prepared Madugula Halwa"
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={handleImgFallback}
                        className="h-36 w-full object-cover"
                      />
                    </div>
                    <div className="overflow-hidden rounded-2xl border border-[#cfa53d]/55">
                      <img
                        src="/swamy-madugula-halwa-premium.png"
                        alt="SWAMY FOODS premium Madugula Halwa presentation"
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={handleImgFallback}
                        className="h-36 w-full object-cover"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  {WHY_CHOOSE_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.title}
                        className="rounded-2xl border border-white/15 bg-white/[0.06] p-4 backdrop-blur-sm transition hover:border-[#f4bd45]/55"
                      >
                        <div className="flex items-center gap-3">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#f4bd45]/15 text-[#f4bd45]">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <h3 className="text-sm font-extrabold text-white">
                            {item.title}
                          </h3>
                        </div>
                        <p className="mt-2 text-xs leading-5 text-emerald-100/85">
                          {item.description}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ================================================================
            SECTION 8 — CUSTOMER VIDEO REVIEWS
            ================================================================ */}
        {isSectionEnabled("video_testimonials") &&
          isFlagOn("video_reviews_enabled") && (
            <VideoReviewsSection
              videos={videoReviews}
              productNameById={productNameById}
              eyebrow={
                sectionMap.get("video_testimonials")?.eyebrow ||
                "Customer Video Reviews"
              }
              heading={
                sectionMap.get("video_testimonials")?.heading ||
                "Real Unboxings & Taste Moments"
              }
              description={
                sectionMap.get("video_testimonials")?.description ||
                "Watch approved customer video stories shared by families enjoying authentic Madugula Halwa."
              }
            />
          )}

        {/* ================================================================
            SECTION 9 — CUSTOMER PHOTO AND WRITTEN REVIEWS
            ================================================================ */}
        {isSectionEnabled("customer_reviews") && isFlagOn("reviews_enabled") && (
          <CustomerReviewsSection
            reviews={reviews}
            productNameById={productNameById}
            eyebrow={
              sectionMap.get("customer_reviews")?.eyebrow ||
              "Verified Customer Feedback"
            }
            heading={
              sectionMap.get("customer_reviews")?.heading ||
              "What Our Customers Say"
            }
            description={
              sectionMap.get("customer_reviews")?.description ||
              "Genuine ratings, photos, and written reviews moderated for authenticity."
            }
          />
        )}

        {/* ================================================================
            SECTION 10 — OUR MADUGULA HALWA STORY
            ================================================================ */}
        {isSectionEnabled("our_story") && (
          <section
            id="our-story"
            className="bg-[#fffaf0] py-10 sm:py-12 dark:bg-[#071711]"
          >
            <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
              <div className="relative overflow-hidden rounded-3xl border-2 border-[#dfc07a] bg-[#062d20] p-2 shadow-lg dark:border-[#2a5945]">
                <img
                  src="/madugula-temple-pond-golden-hour.png"
                  alt="Golden hour view of Madugula heritage and traditional halwa"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  onError={handleImgFallback}
                  className="aspect-[16/10] w-full rounded-2xl object-cover"
                />
              </div>

              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
                  {sectionMap.get("our_story")?.eyebrow ||
                    "Our Madugula Connection"}
                </p>
                <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
                  {sectionMap.get("our_story")?.heading ||
                    "Our Madugula Halwa Story"}
                </h2>
                <p className="mt-3 text-sm leading-7 text-[#55402d] sm:text-base dark:text-[#c7d9ce]">
                  Born in the traditional town of Madugula in Andhra Pradesh&apos;s
                  Anakapalli region, Madugula Halwa has long been celebrated
                  across Telugu households for its glossy wheat-milk texture,
                  pure desi ghee aroma, and memorable taste.
                </p>
                <p className="mt-2.5 text-sm leading-7 text-[#55402d] sm:text-base dark:text-[#c7d9ce]">
                  SWAMY FOODS brings this regional speciality directly from
                  Madugula to homes across India, pairing traditional
                  preparation with hygienic packing, transparent shipping, and
                  warm personal care.
                </p>

                <div className="mt-5 flex flex-wrap gap-3">
                  <Link
                    href="/shop"
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#064531] px-5 text-sm font-extrabold text-[#fff8e7] transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#161006]"
                  >
                    <span>Explore Our Halwa</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    href="/contact"
                    className="inline-flex min-h-11 items-center rounded-xl border border-[#064531] px-5 text-sm font-extrabold text-[#064531] transition hover:bg-[#064531] hover:text-white dark:border-[#f4bd45] dark:text-[#f4bd45]"
                  >
                    Contact Madugula Kitchen
                  </Link>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ================================================================
            SECTION 11 — TRADITIONAL HALWA PREPARATION PROCESS
            ================================================================ */}
        {isSectionEnabled("preparation_process") && (
          <section
            id="preparation-process"
            className="border-y border-[#ebd8b0] bg-[#fff5e1] py-10 sm:py-12 dark:border-[#1e4031] dark:bg-[#091d16]"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="mx-auto max-w-2xl text-center">
                <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
                  {sectionMap.get("preparation_process")?.eyebrow ||
                    "Crafted With Patience"}
                </p>
                <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
                  {sectionMap.get("preparation_process")?.heading ||
                    "Our Traditional Preparation Process"}
                </h2>
                <p className="mt-1.5 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
                  Four unhurried stages give authentic Madugula Halwa its
                  signature glossy amber colour, smooth stretch, and pure-ghee
                  aroma.
                </p>
              </div>

              <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {PREPARATION_STEPS.map((stage) => (
                  <article
                    key={stage.step}
                    className="flex flex-col overflow-hidden rounded-2xl border border-[#e6cf9c] bg-white shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d]"
                  >
                    <div className="relative aspect-[16/10] overflow-hidden bg-[#06291d]">
                      <img
                        src={stage.image}
                        alt={stage.title}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={handleImgFallback}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute left-3 top-3 rounded-lg bg-[#064531]/92 px-2.5 py-1 font-mono text-xs font-extrabold text-[#f4bd45]">
                        STEP {stage.step}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col p-4">
                      <h3 className="swamy-serif text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                        {stage.title}
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[#5c4632] dark:text-[#c5d7cd]">
                        {stage.description}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ================================================================
            SECTION 12 — PREMIUM GIFT BOX COLLECTIONS
            ================================================================ */}
        {isSectionEnabled("gift_collections") && isFlagOn("gift_boxes_enabled") && (
          <section
            id="gift-collections"
            className="bg-[#fffaf0] py-10 sm:py-12 dark:bg-[#071711]"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="overflow-hidden rounded-3xl border-2 border-[#d9b25f] bg-gradient-to-br from-[#052e20] via-[#084430] to-[#05261b] text-[#fff9ec] shadow-xl">
                <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
                  <div>
                    <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#f4bd45]">
                      {sectionMap.get("gift_collections")?.eyebrow ||
                        "Festivals · Weddings · Family Gifting"}
                    </p>
                    <h2 className="swamy-serif mt-1.5 text-2xl font-black text-white sm:text-3xl">
                      {sectionMap.get("gift_collections")?.heading ||
                        "Premium Gift Box Collections"}
                    </h2>
                    <p className="mt-2.5 text-sm leading-6 text-emerald-100/90">
                      {sectionMap.get("gift_collections")?.description ||
                        "Share authentic Madugula sweetness for Sankranti, Diwali, weddings, and family milestones with neatly presented Festive Gift Box packaging."}
                    </p>
                    <div className="mt-5 flex flex-wrap gap-3">
                      <Link
                        href="/#build-your-box"
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-[#f4bd45] to-[#e08e16] px-5 text-sm font-black text-[#1a1004] shadow-lg transition hover:brightness-105"
                      >
                        <Gift className="h-4 w-4" aria-hidden="true" />
                        <span>Shop Gift Boxes</span>
                      </Link>
                      <Link
                        href="/shop"
                        className="inline-flex min-h-11 items-center rounded-xl border border-white/30 px-5 text-sm font-extrabold text-white transition hover:bg-white/10"
                      >
                        View All Pack Weights →
                      </Link>
                    </div>
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-[#f4bd45]/50 shadow-lg">
                    <img
                      src="/halwa-gift-boxes.webp"
                      alt="SWAMY FOODS Premium Madugula Halwa Gift Boxes"
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={handleImgFallback}
                      className="aspect-[16/9] w-full object-cover"
                    />
                  </div>
                </div>

                {/* Live DB Gift-Ready Product Highlights */}
                {giftCollectionProducts.length > 0 && (
                  <div className="grid gap-3.5 border-t border-white/15 bg-black/20 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
                    {giftCollectionProducts.map((product) => {
                      const localized = translateProduct(product);
                      const grams =
                        Number(product.sf_weight_grams) > 0
                          ? Math.round(Number(product.sf_weight_grams))
                          : parseWeightGramsFromName(product.name);
                      const weightText = grams
                        ? grams >= 1000
                          ? `${grams / 1000} KG`
                          : `${grams} g`
                        : "Fresh Pack";

                      return (
                        <Link
                          key={product.id}
                          href={`/products/${encodeURIComponent(product.id)}`}
                          className="group flex items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.06] p-3 transition hover:border-[#f4bd45]/60 hover:bg-white/[0.11]"
                        >
                          <img
                            src={product.image_url || "/halwa-gift-boxes.webp"}
                            alt={localized.name}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={handleImgFallback}
                            className="h-14 w-14 shrink-0 rounded-xl object-cover"
                          />
                          <div className="min-w-0">
                            <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#f4bd45]">
                              {weightText}
                            </p>
                            <p className="truncate text-sm font-bold text-white group-hover:text-[#f4bd45]">
                              {localized.name}
                            </p>
                            <p className="mt-0.5 text-sm font-black tabular-nums text-emerald-200">
                              {formatCurrency(Number(product.price))}
                            </p>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ================================================================
            SECTION 13 (FAQ) & SECTION 14 (NEWSLETTER) — SIDE-BY-SIDE COMPACT
            ================================================================ */}
        <HomepageFaqAndNewsletter />

        {/* ================================================================
            SECTION 15 — FINAL HERITAGE SECTION IMMEDIATELY BEFORE FOOTER
            Exact Order:
            1. Original Founder Photo (Muchakarla Swamy)
            2. Original Sri Modha Kondamma Ammavaru Photo
            3. Halwa Charithra Book prominently displayed BELOW both
            ================================================================ */}
        <HeritageFooterSection />
      </main>

      <SiteFooter hideNewsletter />
    </div>
  );
}
