
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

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
  const [reviews, setReviews] = useState<Review[]>([]);
  const [status, setStatus] = useState<FilterStatus>("all");
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const getAccessToken = useCallback(async () => {
    const { data, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) {
      throw new Error("లాగిన్ వివరాలను తనిఖీ చేయలేకపోయాం.");
    }

    const token = data.session?.access_token;

    if (!token) {
      throw new Error(
        "దయచేసి మీ Admin ఖాతాతో Login చేసి మళ్లీ ప్రయత్నించండి."
      );
    }

    return token;
  }, []);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotice("");

    try {
      const token = await getAccessToken();

      const response = await fetch(
        `/api/admin/reviews?status=${status}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        }
      );

      const result: ApiResponse = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "Reviews లోడ్ చేయలేకపోయాం."
        );
      }

      setReviews(result.reviews || []);
    } catch (err) {
      setReviews([]);
      setError(
        err instanceof Error
          ? err.message
          : "Reviews లోడ్ చేయడంలో సమస్య వచ్చింది."
      );
    } finally {
      setLoading(false);
    }
  }, [getAccessToken, status]);

  useEffect(() => {
    void loadReviews();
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
        throw new Error(
          result.error || "Review మార్చలేకపోయాం."
        );
      }

      const messages: Record<string, string> = {
        approve: "Review ఆమోదించబడింది.",
        hide: "Review దాచబడింది.",
        pin: "Review Pin చేయబడింది.",
        unpin: "Review Pin తొలగించబడింది.",
      };

      setNotice(messages[action]);
      await loadReviews();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Review మార్చడంలో సమస్య వచ్చింది."
      );
    } finally {
      setWorkingId(null);
    }
  };

  const pendingCount = reviews.filter(
    (review) => !review.is_visible
  ).length;

  const approvedCount = reviews.filter(
    (review) => review.is_visible
  ).length;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">
            Customer Reviews
          </h1>
          <p className="mt-2 text-sm text-gray-600">
            కస్టమర్ రేటింగ్స్ మరియు కామెంట్లను నిర్వహించండి.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setReloadKey((value) => value + 1)}
          disabled={loading}
          className="rounded-lg border border-gray-300 px-4 py-2 font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-50"
        >
          {loading ? "లోడ్ అవుతోంది..." : "మళ్లీ లోడ్ చేయండి"}
        </button>
      </header>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <p className="text-sm text-gray-600">మొత్తం Reviews</p>
          <p className="mt-2 text-3xl font-bold text-gray-900">
            {reviews.length}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm text-amber-800">Pending Reviews</p>
          <p className="mt-2 text-3xl font-bold text-amber-900">
            {pendingCount}
          </p>
        </div>

        <div className="rounded-xl border border-green-200 bg-green-50 p-4">
          <p className="text-sm text-green-800">Approved Reviews</p>
          <p className="mt-2 text-3xl font-bold text-green-900">
            {approvedCount}
          </p>
        </div>
      </section>

      <nav className="flex flex-wrap gap-2" aria-label="Review filters">
        {(
          [
            ["all", "అన్ని Reviews"],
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
                : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-100"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <p className="font-semibold">సమస్య వచ్చింది</p>
          <p className="mt-1 break-words">{error}</p>
          <button
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
            className="mt-3 rounded-md border border-red-300 px-3 py-1.5 font-medium hover:bg-red-100"
          >
            మళ్లీ ప్రయత్నించండి
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800"
        >
          {notice}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-gray-600">
          Customer Reviews లోడ్ అవుతున్నాయి...
        </div>
      ) : reviews.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center">
          <h2 className="text-lg font-semibold text-gray-900">
            Reviews ఏవీ లేవు
          </h2>
          <p className="mt-2 text-sm text-gray-600">
            కస్టమర్లు Reviews ఇచ్చిన తర్వాత ఇక్కడ కనిపిస్తాయి.
          </p>
        </div>
      ) : (
        <section className="space-y-4">
          {reviews.map((review) => (
            <article
              key={review.id}
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5"
            >
              <div className="flex flex-col justify-between gap-3 sm:flex-row">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {review.display_name}
                  </h2>

                  <p className="mt-1 text-lg tracking-wide text-amber-500">
                    {"★".repeat(
                      Math.max(0, Math.min(5, review.rating))
                    )}
                    <span className="text-gray-300">
                      {"★".repeat(
                        5 - Math.max(0, Math.min(5, review.rating))
                      )}
                    </span>
                    <span className="ml-2 text-sm font-semibold text-gray-700">
                      {review.rating}/5
                    </span>
                  </p>

                  <p className="mt-1 text-xs text-gray-500">
                    సమర్పించిన తేదీ:{" "}
                    {new Date(review.created_at).toLocaleString("te-IN")}
                  </p>
                </div>

                <div className="flex flex-wrap content-start gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      review.is_visible
                        ? "bg-green-100 text-green-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {review.is_visible ? "Approved" : "Pending"}
                  </span>

                  {review.is_pinned && (
                    <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800">
                      Pinned
                    </span>
                  )}
                </div>
              </div>

              {review.title && (
                <h3 className="mt-4 font-semibold text-gray-900">
                  {review.title}
                </h3>
              )}

              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-gray-700">
                {review.comment}
              </p>

              <p className="mt-3 break-all text-xs text-gray-400">
                Product ID: {review.product_id}
              </p>

              <div className="mt-5 flex flex-wrap gap-2 border-t border-gray-100 pt-4">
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
                    className="rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Hide
                  </button>
                )}

                {review.is_visible && !review.is_pinned && (
                  <button
                    type="button"
                    disabled={workingId === review.id}
                    onClick={() => performAction(review.id, "pin")}
                    className="rounded-lg border border-blue-300 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                  >
                    Pin
                  </button>
                )}

                {review.is_pinned && (
                  <button
                    type="button"
                    disabled={workingId === review.id}
                    onClick={() => performAction(review.id, "unpin")}
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                  >
                    Unpin
                  </button>
                )}

                {workingId === review.id && (
                  <span className="self-center text-sm text-gray-500">
                    మార్పు జరుగుతోంది...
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
