"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";

type Review = {
  id: string;
  product_id: string;
  user_id: string;
  display_name: string;
  rating: number;
  title: string;
  comment: string;
  is_visible: boolean;
  is_pinned: boolean;
  created_at: string;
  updated_at?: string;
};

type ApiResponse = {
  success: boolean;
  error?: string;
  message?: string;
  reviews?: Review[];
  total?: number;
};

type FilterStatus = "all" | "pending" | "visible";

export default function AdminReviewsPage() {
  const { dict, formatDate } = useLanguage();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [status, setStatus] = useState<FilterStatus>("all");
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const getAccessToken = useCallback(async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();

    if (sessionError) {
      throw new Error("Could not verify login session.");
    }

    const token = data.session?.access_token;

    if (!token) {
      throw new Error("Please sign in with your Admin account and try again.");
    }

    return token;
  }, []);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotice("");

    try {
      const token = await getAccessToken();

      const response = await fetch(`/api/admin/reviews?status=${status}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      const result: ApiResponse = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to load reviews.");
      }

      setReviews(result.reviews || []);
    } catch (err) {
      setReviews([]);
      setError(err instanceof Error ? err.message : "Failed to load reviews.");
    } finally {
      setLoading(false);
    }
  }, [getAccessToken, status]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadReviews();
    });
    return () => {
      active = false;
    };
  }, [loadReviews, reloadKey]);

  const performAction = async (
    reviewId: string,
    action: "approve" | "hide" | "pin" | "unpin"
  ) => {
    setWorkingId(reviewId);
    setError("");
    setNotice("");

    try {
      const token = await getAccessToken();

      const response = await fetch("/api/admin/reviews", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          review_id: reviewId,
          action,
        }),
      });

      const result: ApiResponse = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Could not update review.");
      }

      const messages: Record<string, string> = {
        approve: "Review approved and visible on storefront.",
        hide: "Review hidden from storefront.",
        pin: "Review pinned to top.",
        unpin: "Review unpinned.",
      };

      setNotice(messages[action]);
      await loadReviews();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update review.");
    } finally {
      setWorkingId(null);
    }
  };

  const pendingCount = reviews.filter((review) => !review.is_visible).length;
  const approvedCount = reviews.filter((review) => review.is_visible).length;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl dark:text-[#fff3dc]">
            {dict.admin.reviewsTitle}
          </h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-emerald-200/80">
            Moderate customer ratings, approvals, and featured reviews.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin"
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 dark:border-emerald-800/70 dark:text-[#fff3dc] dark:hover:bg-white/[0.08]"
          >
            ← {dict.admin.backToDashboard}
          </Link>
          <LanguageSelector variant="compact" />
          <button
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
            disabled={loading}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-50 dark:border-emerald-800/70 dark:text-[#fff3dc] dark:hover:bg-white/[0.08]"
          >
            {loading ? dict.common.loading : dict.admin.refresh}
          </button>
        </div>
      </header>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <p className="text-sm text-gray-600 dark:text-emerald-200/80">Total Reviews</p>
          <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-[#fff3dc]">
            {reviews.length}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-950/45">
          <p className="text-sm text-amber-800 dark:text-amber-300">Pending Reviews</p>
          <p className="mt-2 text-3xl font-bold text-amber-900 dark:text-amber-200">
            {pendingCount}
          </p>
        </div>

        <div className="rounded-xl border border-green-200 bg-green-50 p-4 dark:border-emerald-800/70 dark:bg-emerald-950/60">
          <p className="text-sm text-green-800 dark:text-emerald-300">Approved Reviews</p>
          <p className="mt-2 text-3xl font-bold text-green-900 dark:text-emerald-200">
            {approvedCount}
          </p>
        </div>
      </section>

      <nav className="flex flex-wrap gap-2" aria-label="Review filters">
        {(
          [
            ["all", "All Reviews"],
            ["pending", "Pending"],
            ["visible", "Approved / Visible"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setStatus(value)}
            aria-pressed={status === value}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              status === value
                ? "bg-gray-900 text-white"
                : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-100 dark:hover:bg-white/[0.08]"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300"
        >
          <p className="font-semibold">Error</p>
          <p className="mt-1 break-words">{error}</p>
          <button
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
            className="mt-3 rounded-md border border-red-300 px-3 py-1.5 font-medium hover:bg-red-100 dark:border-red-800/70"
          >
            {dict.common.tryAgain}
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-gray-600 dark:border-emerald-900/60 dark:bg-[#0c2119] dark:text-emerald-200/80">
          {dict.common.loading}
        </div>
      ) : reviews.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-[#fff3dc]">
            No reviews found
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-emerald-200/80">
            Customer reviews will appear here once submitted.
          </p>
        </div>
      ) : (
        <section className="space-y-4">
          {reviews.map((review) => (
            <article
              key={review.id}
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5 dark:border-emerald-900/60 dark:bg-[#0c2119]"
            >
              <div className="flex flex-col justify-between gap-3 sm:flex-row">
                <div>
                  <h2 className="text-lg font-bold text-gray-900 dark:text-[#fff3dc]">
                    {review.display_name}
                  </h2>

                  <p className="mt-1 text-lg tracking-wide text-amber-500">
                    {"★".repeat(Math.max(0, Math.min(5, review.rating)))}
                    <span className="text-gray-300">
                      {"★".repeat(5 - Math.max(0, Math.min(5, review.rating)))}
                    </span>
                    <span className="ml-2 text-sm font-semibold text-gray-700 dark:text-emerald-100">
                      {review.rating}/5
                    </span>
                  </p>

                  <p className="mt-1 text-xs text-gray-500 dark:text-emerald-200/65">
                    Submitted: {formatDate(review.created_at)}
                  </p>
                </div>

                <div className="flex flex-wrap content-start gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      review.is_visible
                        ? "bg-green-100 text-green-800 dark:bg-emerald-900/50 dark:text-emerald-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-900/45 dark:text-amber-300"
                    }`}
                  >
                    {review.is_visible ? "Approved" : "Pending"}
                  </span>

                  {review.is_pinned && (
                    <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800 dark:bg-blue-900/45 dark:text-blue-300">
                      Pinned
                    </span>
                  )}
                </div>
              </div>

              {review.title && (
                <h3 className="mt-4 font-semibold text-gray-900 dark:text-[#fff3dc]">
                  {review.title}
                </h3>
              )}

              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-gray-700 dark:text-emerald-100">
                {review.comment}
              </p>

              <p className="mt-3 break-all text-xs text-gray-400">
                Product ID: {review.product_id}
              </p>

              <div className="mt-5 flex flex-wrap gap-2 border-t border-gray-100 pt-4 dark:border-emerald-900/40">
                {!review.is_visible && (
                  <button
                    type="button"
                    disabled={workingId === review.id}
                    onClick={() => performAction(review.id, "approve")}
                    className="rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
                  >
                    Approve
                  </button>
                )}

                {review.is_visible && (
                  <button
                    type="button"
                    disabled={workingId === review.id}
                    onClick={() => performAction(review.id, "hide")}
                    className="rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800/70 dark:text-red-300 dark:hover:bg-red-950/60"
                  >
                    Hide
                  </button>
                )}

                {review.is_visible && !review.is_pinned && (
                  <button
                    type="button"
                    disabled={workingId === review.id}
                    onClick={() => performAction(review.id, "pin")}
                    className="rounded-lg border border-blue-300 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300"
                  >
                    Pin
                  </button>
                )}

                {review.is_pinned && (
                  <button
                    type="button"
                    disabled={workingId === review.id}
                    onClick={() => performAction(review.id, "unpin")}
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-emerald-800/70 dark:text-emerald-100 dark:hover:bg-white/[0.08]"
                  >
                    Unpin
                  </button>
                )}

                {workingId === review.id && (
                  <span className="self-center text-sm text-gray-500 dark:text-emerald-200/65">
                    {dict.common.saving}
                  </span>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}
