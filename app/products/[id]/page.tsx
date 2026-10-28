
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Header from "@/components/layout/Header";
import { useCart } from "@/hooks/useCart";
import { supabase } from "@/lib/supabase";

type Product = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  stock: number | null;
  is_active: boolean | null;
  category?: string | null;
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

async function trackProductEvent(
  event_type: string,
  product: Product
) {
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

  const [product, setProduct] = useState<Product | null>(null);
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
          throw new Error(json.error || "Unable to load product");
        }

        const found = (json.products || []).find(
          (item: Product) => String(item.id) === String(params.id)
        );

        if (!found) {
          throw new Error("This product is not available.");
        }

        if (cancelled) return;

        setProduct(found);

        if (trackedViewId.current !== String(found.id)) {
          trackedViewId.current = String(found.id);
          void trackProductEvent("product_view", found);
        }
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof Error ? e.message : "Unable to load product"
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
  }, [params.id]);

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
        throw new Error(result.error || "Reviews could not be loaded.");
      }

      setReviews(result.reviews || []);
      setAverageRating(result.averageRating || 0);
      setTotalReviews(result.total || 0);
    } catch (e) {
      setReviewsError(
        e instanceof Error ? e.message : "Reviews could not be loaded."
      );
    } finally {
      setReviewsLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  function handleAddToCart() {
    if (!product) return;

    addToCart({
      ...product,
      description: product.description || "",
    });

    void trackProductEvent("add_to_cart", product);
    router.push("/cart");
  }

  function buyNow() {
    if (!product) return;

    addToCart({
      ...product,
      description: product.description || "",
    });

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
      const { data, error: sessionError } =
        await supabase.auth.getSession();

      if (sessionError) {
        throw new Error("లాగిన్ వివరాలను తనిఖీ చేయలేకపోయాం.");
      }

      const token = data.session?.access_token;

      if (!token) {
        throw new Error(
          "Review ఇవ్వడానికి ముందుగా మీ Customer ఖాతాలో Login చేయండి."
        );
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
        throw new Error(result.error || "Review సమర్పించలేకపోయాం.");
      }

      setReviewMessage(
        result.message ||
          "మీ Review సమర్పించబడింది. Admin ఆమోదించిన తర్వాత కనిపిస్తుంది."
      );

      setDisplayName("");
      setReviewTitle("");
      setComment("");
      setRating(5);
    } catch (e) {
      setReviewSubmitError(
        e instanceof Error ? e.message : "Review సమర్పించలేకపోయాం."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#fffdf8]">
      <Header />

      <div className="mx-auto max-w-6xl px-5 py-10">
        <a
          href="/shop"
          className="text-sm font-semibold text-emerald-800"
        >
          ← Back to shop
        </a>

        {loading ? (
          <p className="py-20 text-center">Loading product…</p>
        ) : error ? (
          <div className="mt-8 rounded-2xl bg-white p-8 text-center">
            <h1 className="text-2xl font-bold">Product unavailable</h1>
            <p className="mt-3 text-stone-600">{error}</p>
          </div>
        ) : (
          product && (
            <>
              <div className="mt-6 grid gap-10 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm md:grid-cols-2 md:p-8">
                <div className="overflow-hidden rounded-2xl bg-amber-50">
                  <img
                    src={
                      product.image_url ||
                      "https://placehold.co/900x900/f5ead3/634323?text=Madugula+Halwa"
                    }
                    alt={product.name}
                    className="h-full max-h-[560px] min-h-[320px] w-full object-cover"
                  />
                </div>

                <div className="flex flex-col justify-center">
                  <p className="text-xs font-bold uppercase tracking-[.25em] text-amber-800">
                    {product.category || "Traditional sweet"}
                  </p>

                  <h1 className="mt-3 text-4xl font-black text-emerald-950">
                    {product.name}
                  </h1>

                  <p className="mt-5 text-3xl font-black text-emerald-800">
                    ₹{Number(product.price).toLocaleString("en-IN")}
                  </p>

                  <p className="mt-5 leading-8 text-stone-600">
                    {product.description ||
                      "Authentic Madugula Halwa, prepared with care and packed for sharing."}
                  </p>

                  <div className="mt-5 text-sm text-stone-600">
                    {product.stock === 0
                      ? "Out of stock"
                      : product.stock == null
                        ? "Availability confirmed at checkout"
                        : `Stock available: ${product.stock}`}
                  </div>

                  <div className="mt-8 grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={
                        product.stock === 0 || product.is_active === false
                      }
                      onClick={handleAddToCart}
                      className="rounded-xl border border-emerald-800 px-5 py-4 font-bold text-emerald-900 disabled:opacity-40"
                    >
                      Add to cart
                    </button>

                    <button
                      type="button"
                      disabled={
                        product.stock === 0 || product.is_active === false
                      }
                      onClick={buyNow}
                      className="rounded-xl bg-emerald-900 px-5 py-4 font-bold text-white hover:bg-emerald-950 disabled:opacity-40"
                    >
                      Buy now
                    </button>
                  </div>

                  <p className="mt-5 text-xs leading-5 text-stone-500">
                    Final availability and price are checked again when
                    creating the payment order.
                  </p>
                </div>
              </div>

              <section className="mt-10 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm sm:p-8">
                <div className="flex flex-col gap-3 border-b border-stone-100 pb-6 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-2xl font-black text-emerald-950">
                      Customer Ratings & Reviews
                    </h2>
                    <p className="mt-2 text-sm text-stone-600">
                      ఈ ఉత్పత్తి గురించి కస్టమర్ల అభిప్రాయాలు.
                    </p>
                  </div>

                  <div className="rounded-2xl bg-amber-50 p-4">
                    <p className="text-2xl font-black text-amber-700">
                      {totalReviews > 0
                        ? `★ ${averageRating.toFixed(1)} / 5`
                        : "☆☆☆☆☆"}
                    </p>
                    <p className="mt-1 text-sm text-stone-600">
                      {totalReviews} approved{" "}
                      {totalReviews === 1 ? "review" : "reviews"}
                    </p>
                  </div>
                </div>

                {reviewsLoading ? (
                  <p className="py-8 text-center text-stone-500">
                    Reviews లోడ్ అవుతున్నాయి...
                  </p>
                ) : reviewsError ? (
                  <div className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">
                    <p>{reviewsError}</p>
                    <button
                      type="button"
                      onClick={() => void loadReviews()}
                      className="mt-3 rounded-lg border border-red-200 px-3 py-2 font-semibold"
                    >
                      మళ్లీ ప్రయత్నించండి
                    </button>
                  </div>
                ) : reviews.length === 0 ? (
                  <p className="py-8 text-center text-stone-500">
                    ఇంకా ఆమోదించిన Reviews లేవు. మీ అభిప్రాయాన్ని మొదటగా
                    తెలియజేయండి.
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
                              ★ Featured Review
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
                          {new Date(review.created_at).toLocaleDateString(
                            "te-IN"
                          )}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="mt-8 rounded-3xl border border-amber-100 bg-white p-5 shadow-sm sm:p-8">
                <h2 className="text-2xl font-black text-emerald-950">
                  మీ Review ఇవ్వండి
                </h2>
                <p className="mt-2 text-sm leading-6 text-stone-600">
                  మీ నిజమైన అభిప్రాయాన్ని పంచుకోండి. మీ Review Admin
                  ఆమోదించిన తర్వాత వెబ్‌సైట్‌లో కనిపిస్తుంది.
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

                <form
                  onSubmit={submitReview}
                  className="mt-6 space-y-5"
                >
                  <div>
                    <label
                      htmlFor="review-name"
                      className="mb-2 block text-sm font-semibold text-stone-800"
                    >
                      మీ పేరు *
                    </label>
                    <input
                      id="review-name"
                      type="text"
                      required
                      minLength={1}
                      maxLength={80}
                      value={displayName}
                      onChange={(event) =>
                        setDisplayName(event.target.value)
                      }
                      placeholder="మీ పేరు నమోదు చేయండి"
                      className="w-full rounded-xl border border-stone-300 px-4 py-3 outline-none focus:border-emerald-700"
                    />
                  </div>

                  <fieldset>
                    <legend className="mb-2 text-sm font-semibold text-stone-800">
                      మీ రేటింగ్ ఎంచుకోండి *
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {[1, 2, 3, 4, 5].map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setRating(value)}
                          aria-label={`${value} star rating`}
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
                      Review Title (ఐచ్ఛికం)
                    </label>
                    <input
                      id="review-title"
                      type="text"
                      maxLength={100}
                      value={reviewTitle}
                      onChange={(event) =>
                        setReviewTitle(event.target.value)
                      }
                      placeholder="ఉదా: చాలా రుచిగా ఉంది"
                      className="w-full rounded-xl border border-stone-300 px-4 py-3 outline-none focus:border-emerald-700"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="review-comment"
                      className="mb-2 block text-sm font-semibold text-stone-800"
                    >
                      మీ అభిప్రాయం *
                    </label>
                    <textarea
                      id="review-comment"
                      required
                      minLength={5}
                      maxLength={1500}
                      rows={5}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      placeholder="ఈ ఉత్పత్తి గురించి మీ అభిప్రాయం రాయండి..."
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
                      ? "Review సమర్పిస్తోంది..."
                      : "Review సమర్పించండి"}
                  </button>
                </form>
              </section>
            </>
          )
        )}
      </div>
    </main>
  );
}
