"use client";

import { useState } from "react";
import Link from "next/link";
import { BadgeCheck, Star, ThumbsUp, X } from "lucide-react";
import type { EnhancedHomepageReview } from "@/lib/homepage-config";

const HELPFUL_STORAGE_KEY = "swamy-helpful-reviews-v1";

function loadVotedIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(HELPFUL_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function saveVotedId(id: string) {
  if (typeof window === "undefined") return;
  try {
    const current = loadVotedIds();
    current.add(id);
    window.localStorage.setItem(
      HELPFUL_STORAGE_KEY,
      JSON.stringify(Array.from(current).slice(-100))
    );
  } catch {
    // Ignore storage errors
  }
}

export default function CustomerReviewsSection({
  reviews,
  productNameById,
  eyebrow = "Verified Customer Voices",
  heading = "Customer Photo & Written Reviews",
  description = "Every star rating, review, and photo below comes strictly from moderated SWAMY FOODS customer submissions.",
}: {
  reviews: EnhancedHomepageReview[];
  productNameById: Record<string, string>;
  eyebrow?: string;
  heading?: string;
  description?: string;
}) {
  const [helpfulCounts, setHelpfulCounts] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        reviews.map((r) => [r.id, Math.max(0, Number(r.helpful_count || 0))])
      )
  );
  const [votedIds, setVotedIds] = useState<Set<string>>(() => loadVotedIds());
  const [votingId, setVotingId] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    src: string;
    alt: string;
  } | null>(null);

  async function handleHelpful(reviewId: string) {
    if (votedIds.has(reviewId) || votingId === reviewId) return;

    setVotingId(reviewId);
    try {
      const response = await fetch("/api/reviews/helpful", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ review_id: reviewId }),
      });
      const json = await response.json().catch(() => null);
      if (response.ok && json?.success) {
        setHelpfulCounts((prev) => ({
          ...prev,
          [reviewId]:
            typeof json.helpful_count === "number"
              ? json.helpful_count
              : (prev[reviewId] || 0) + 1,
        }));
        saveVotedId(reviewId);
        setVotedIds((prev) => new Set(prev).add(reviewId));
      }
    } catch {
      // Non-blocking
    } finally {
      setVotingId(null);
    }
  }

  // Hide section gracefully when zero genuine moderated reviews exist
  if (reviews.length === 0) {
    return null;
  }

  return (
    <section
      id="customer-reviews"
      className="border-y border-[#ebd8b0] bg-[#fff5e1] py-10 sm:py-12 dark:border-[#1e4031] dark:bg-[#091d16]"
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
            href="/shop"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-[#064531] px-5 text-xs font-extrabold text-[#064531] transition hover:bg-[#064531] hover:text-white sm:text-sm dark:border-[#f4bd45] dark:text-[#f4bd45] dark:hover:bg-[#f4bd45] dark:hover:text-[#161006]"
          >
            Read Product Reviews →
          </Link>
        </div>

        <div className="mt-7 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {reviews.map((review) => {
              const stars = Math.min(5, Math.max(1, Math.round(review.rating)));
              const productLabel =
                review.product_name ||
                (review.product_id ? productNameById[review.product_id] : null);
              const count = helpfulCounts[review.id] ?? 0;
              const alreadyVoted = votedIds.has(review.id);

              return (
                <article
                  key={review.id}
                  className="flex flex-col rounded-2xl border border-[#e7d3a7] bg-white p-6 shadow-sm transition hover:shadow-lg dark:border-[#244e3c] dark:bg-[#0e261d]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="flex items-center gap-0.5 text-[#d97706] dark:text-[#f4bd45]"
                      aria-label={`${stars} out of 5 stars`}
                    >
                      {Array.from({ length: 5 }).map((_, idx) => (
                        <Star
                          key={idx}
                          className={`h-4 w-4 ${
                            idx < stars
                              ? "fill-current"
                              : "text-stone-300 dark:text-[#2a4a3c]"
                          }`}
                          aria-hidden="true"
                        />
                      ))}
                    </div>

                    {review.is_verified_purchase && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#064531] dark:text-[#7ee2b8]">
                        <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Verified Purchase
                      </span>
                    )}
                  </div>

                  {productLabel && (
                    <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#a66213] dark:text-[#f4bd45]">
                      {productLabel}
                    </p>
                  )}

                  {review.title && (
                    <h3 className="mt-1.5 text-base font-extrabold text-[#1c130b] dark:text-[#fff3dc]">
                      {review.title}
                    </h3>
                  )}

                  {review.comment && (
                    <p className="mt-2 text-sm leading-6 text-[#54402d] dark:text-[#c7d9ce]">
                      “{review.comment}”
                    </p>
                  )}

                  {review.photo_url && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxPhoto({
                          src: review.photo_url!,
                          alt: review.title || "Customer review photo",
                        })
                      }
                      className="mt-4 overflow-hidden rounded-xl border border-[#e8d5ae] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] dark:border-[#254e3c]"
                    >
                      <img
                        src={review.photo_url}
                        alt={review.title || "Customer review photo"}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="h-40 w-full object-cover transition hover:scale-105"
                      />
                    </button>
                  )}

                  <div className="mt-auto flex items-center justify-between gap-3 border-t border-[#f2e4c7] pt-4 dark:border-[#1e4031]">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-[#064531] dark:text-[#fff3dc]">
                        {review.display_name || "SWAMY FOODS Customer"}
                      </p>
                      {review.created_at && (
                        <p className="text-[11px] text-[#7a6148] dark:text-[#98b2a4]">
                          {new Date(review.created_at).toLocaleDateString(
                            "en-IN",
                            {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            }
                          )}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={alreadyVoted || votingId === review.id}
                      onClick={() => void handleHelpful(review.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                        alreadyVoted
                          ? "border-[#064531]/30 bg-[#eaf5ef] text-[#064531] dark:border-[#34d399]/40 dark:bg-[#123326] dark:text-[#7ee2b8]"
                          : "border-[#e3c88f] text-[#5c4632] hover:border-[#064531] hover:text-[#064531] dark:border-[#2a5442] dark:text-[#c4d6cc] dark:hover:border-[#f4bd45] dark:hover:text-[#f4bd45]"
                      }`}
                    >
                      <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Helpful</span>
                      {count > 0 && (
                        <span className="tabular-nums">({count})</span>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
      </div>

      {/* Photo Lightbox */}
      {lightboxPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Customer review photo"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="relative max-h-[88vh] max-w-2xl overflow-hidden rounded-2xl border border-[#cfa53d]/50 bg-[#071c14]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              aria-label="Close photo"
              className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full bg-black/70 text-white hover:bg-black"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <img
              src={lightboxPhoto.src}
              alt={lightboxPhoto.alt}
              referrerPolicy="no-referrer"
              className="max-h-[85vh] w-full object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}
