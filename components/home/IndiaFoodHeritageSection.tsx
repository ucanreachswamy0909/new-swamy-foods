"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  MapPin,
  Sparkles,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  getCanonicalHeritageCategoryImage,
  type HeritageCategoryItem,
} from "@/lib/india-heritage-categories";

type IndiaFoodHeritageSectionProps = {
  categories: HeritageCategoryItem[];
  eyebrow?: string;
  heading?: string;
  description?: string;
};

function HeritageCategoryPhoto({
  category,
  alt,
  className,
}: {
  category: HeritageCategoryItem;
  alt: string;
  className: string;
}) {
  const canonicalFallback = getCanonicalHeritageCategoryImage(category.slug);
  const initialSrc = category.image_url?.trim() || canonicalFallback || "";

  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [failed, setFailed] = useState(false);

  const activeSrc =
    fallbackUsed && canonicalFallback && canonicalFallback !== initialSrc
      ? canonicalFallback
      : initialSrc;

  if (!activeSrc || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0a3c2b] via-[#134e38] to-[#5e3c11] p-4 text-center text-[#fff5df]"
      >
        <span className="grid h-10 w-10 place-items-center rounded-full border border-[#f4bd45]/50 bg-[#06291d]/70 text-[#f4bd45]">
          <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="swamy-serif mt-2 line-clamp-1 text-xs font-bold tracking-wide text-[#fff3dc]">
          {category.name}
        </span>
        <span className="mt-0.5 line-clamp-1 text-[10px] font-semibold uppercase tracking-wider text-[#f4bd45]/90">
          {category.region_tag}
        </span>
      </div>
    );
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!fallbackUsed && canonicalFallback && canonicalFallback !== initialSrc) {
          setFallbackUsed(true);
        } else {
          setFailed(true);
        }
      }}
      className={className}
    />
  );
}

export default function IndiaFoodHeritageSection({
  categories,
  eyebrow = "Discover India's Food Heritage",
  heading = "Authentic Regional Foods — Starting With Madugula Halwa",
  description = "Madugula Halwa is LIVE today. Fourteen more authentic Indian food heritage categories are preparing for launch under strict SWAMY FOODS quality standards.",
}: IndiaFoodHeritageSectionProps) {
  const [selectedComingSoon, setSelectedComingSoon] =
    useState<HeritageCategoryItem | null>(null);

  const visibleCategories = categories.filter(
    (cat) => cat.launch_status !== "hidden" && cat.is_active !== false
  );

  if (visibleCategories.length === 0) return null;

  const liveCount = visibleCategories.filter(
    (cat) => cat.launch_status === "live"
  ).length;
  const comingSoonCount = visibleCategories.filter(
    (cat) => cat.launch_status === "coming_soon"
  ).length;

  return (
    <section
      id="india-food-heritage"
      aria-label="Discover India's Food Heritage"
      className="border-y border-[#e7d0a0] bg-gradient-to-b from-[#fffaf0] via-[#fff5e1] to-[#fffaf0] py-12 sm:py-16 dark:border-[#1e4031] dark:from-[#071811] dark:via-[#0a2118] dark:to-[#071811]"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {eyebrow}
            </p>
            <h2 className="swamy-serif mt-2 text-2xl font-black tracking-tight text-[#064531] sm:text-4xl dark:text-[#fff3dc]">
              {heading}
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#5c4632] sm:text-base dark:text-[#c5d7cd]">
              {description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs font-extrabold">
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {liveCount} Live Now
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#e3c37f] bg-[#fff3d1] px-3.5 py-2 text-[#804806] dark:border-[#6e521d] dark:bg-[#2a1f0a] dark:text-[#f4bd45]">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {comingSoonCount} Preparing for Launch
            </span>
          </div>
        </div>

        {/* 15 Heritage Category Grid */}
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
          {visibleCategories.map((cat) => {
            const isLive = cat.launch_status === "live";

            if (isLive) {
              return (
                <Link
                  key={cat.slug}
                  href={
                    cat.slug === "madugula-halwa"
                      ? "/shop"
                      : `/shop?category=${encodeURIComponent(cat.name)}`
                  }
                  className="group relative flex h-full flex-col overflow-hidden rounded-2xl border-2 border-[#0a6b49] bg-white shadow-md transition-all duration-200 hover:-translate-y-1 hover:shadow-xl dark:border-[#f4bd45] dark:bg-[#0e261d]"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#063626]">
                    <HeritageCategoryPhoto
                      key={`${cat.slug}:${cat.image_url}`}
                      category={cat}
                      alt={cat.name}
                      className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
                    />
                    <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-[#0a6b49] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white shadow-sm">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#7ee2b8]" />
                      LIVE
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#b45309] dark:text-[#f4bd45]">
                        <MapPin className="h-3 w-3" aria-hidden="true" />
                        {cat.region_tag}
                      </p>
                      <h3 className="swamy-serif mt-1 text-base font-black text-[#064531] group-hover:text-[#b45309] dark:text-[#fff3dc] dark:group-hover:text-[#f4bd45]">
                        {cat.name}
                      </h3>
                      <p className="mt-1.5 line-clamp-3 text-xs leading-5 text-[#5c4632] dark:text-[#bfd3c8]">
                        {cat.description}
                      </p>
                    </div>

                    <span className="mt-3 inline-flex items-center gap-1 text-xs font-extrabold text-[#064531] dark:text-[#7ee2b8]">
                      Explore &amp; Shop
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                </Link>
              );
            }

            // COMING SOON Category — NO fake products, NO prices, NO Add to Cart, NO Buy Now
            return (
              <button
                key={cat.slug}
                type="button"
                onClick={() => setSelectedComingSoon(cat)}
                className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-[#e5cb94] bg-white/95 text-left shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-[#cfa53d] hover:shadow-md dark:border-[#214737] dark:bg-[#0d221a]/95"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#1a130b]">
                  <HeritageCategoryPhoto
                    key={`${cat.slug}:${cat.image_url}`}
                    category={cat}
                    alt={`${cat.name} — Coming Soon`}
                    className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#052319]/55 via-transparent to-transparent" />
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-[#f4bd45] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#171106] shadow-sm">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    COMING SOON
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#8f6224] dark:text-[#d8b46c]">
                      <MapPin className="h-3 w-3" aria-hidden="true" />
                      {cat.region_tag}
                    </p>
                    <h3 className="swamy-serif mt-1 text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                      {cat.name}
                    </h3>
                    <p className="mt-1.5 line-clamp-3 text-xs leading-5 text-[#5c4632] dark:text-[#bfd3c8]">
                      {cat.description}
                    </p>
                  </div>

                  <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-extrabold text-[#9a5b0c] dark:text-[#f4bd45]">
                    Preparing for Launch
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Preparing for Launch Modal for COMING SOON Categories */}
      {selectedComingSoon && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="coming-soon-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setSelectedComingSoon(null)}
        >
          <div
            className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-[#e3cca0] bg-white shadow-2xl dark:border-[#244e3c] dark:bg-[#0d221a]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelectedComingSoon(null)}
              aria-label="Close modal"
              className="absolute right-4 top-4 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/50 text-white hover:bg-black/70"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="relative h-48 w-full overflow-hidden bg-[#063626]">
              <HeritageCategoryPhoto
                key={`modal:${selectedComingSoon.slug}:${selectedComingSoon.image_url}`}
                category={selectedComingSoon}
                alt={selectedComingSoon.name}
                className="h-full w-full object-cover object-center"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#041d15]/90 via-[#041d15]/30 to-transparent" />
              <div className="absolute bottom-4 left-5 right-5">
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#f4bd45] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#171106]">
                  <Clock className="h-3 w-3" />
                  COMING SOON · PREPARING FOR LAUNCH
                </span>
                <h3
                  id="coming-soon-title"
                  className="swamy-serif mt-2 text-2xl font-black text-white"
                >
                  {selectedComingSoon.name}
                </h3>
              </div>
            </div>

            <div className="p-6">
              <p className="text-sm leading-6 text-[#4c3926] dark:text-[#d2e2da]">
                {selectedComingSoon.description}
              </p>

              <div className="mt-4 rounded-2xl border border-[#ebd7ad] bg-[#fffaf0] p-4 text-xs leading-5 text-[#5c4632] dark:border-[#214737] dark:bg-[#091a13] dark:text-[#bfd3c8]">
                <p className="font-extrabold text-[#064531] dark:text-[#f4bd45]">
                  Quality &amp; Authenticity First
                </p>
                <p className="mt-1">
                  SWAMY FOODS is onboarding verified regional artisans and traditional food makers before opening{" "}
                  <strong>{selectedComingSoon.name}</strong> for orders. Products and pricing will appear only after Admin quality verification and official category launch.
                </p>
                {selectedComingSoon.launch_date && (
                  <p className="mt-2 font-bold text-[#064531] dark:text-[#7ee2b8]">
                    Expected Launch Window: {selectedComingSoon.launch_date}
                  </p>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
                <Link
                  href="/partner-register"
                  onClick={() => setSelectedComingSoon(null)}
                  className="rounded-xl border border-[#064531] px-4 py-2.5 text-xs font-extrabold text-[#064531] hover:bg-[#064531] hover:text-white dark:border-[#f4bd45] dark:text-[#f4bd45]"
                >
                  Are You a Maker? Apply as Partner
                </Link>
                <Link
                  href="/shop"
                  onClick={() => setSelectedComingSoon(null)}
                  className="rounded-xl bg-[#064531] px-4 py-2.5 text-xs font-extrabold text-white hover:bg-[#0a5c41] dark:bg-[#f4bd45] dark:text-[#171106]"
                >
                  Shop Live Madugula Halwa →
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
