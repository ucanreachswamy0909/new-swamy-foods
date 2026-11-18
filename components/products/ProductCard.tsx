"use client";

import { useCart } from "@/hooks/useCart";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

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
};

const FAVORITES_KEY = "swamyfoods-favorites";

/**
 * Only the currently approved Madugula Halwa collection
 * is allowed to be purchased.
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

  return approvedTerms.some((term) => text.includes(term));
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

export default function ProductCard({ product }: { product: Product }) {
  const { addToCart } = useCart();
  const router = useRouter();

  const [added, setAdded] = useState(false);
  const [showDescription, setShowDescription] = useState(false);
  const [buying, setBuying] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [isDarkTheme, setIsDarkTheme] = useState(false);

  useEffect(() => {
    const root = document.documentElement;

    const syncTheme = () => {
      setIsDarkTheme(root.classList.contains("swamy-dark"));
    };

    syncTheme();

    const observer = new MutationObserver(syncTheme);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => observer.disconnect();
  }, []);

  const halwaApproved = isMadugulaHalwaProduct(product);

  const unavailable =
    !halwaApproved ||
    product.is_active === false ||
    (product.stock !== undefined &&
      product.stock !== null &&
      product.stock <= 0);

  const description =
    product.description ||
    "Authentic Madugula Halwa, prepared with care.";

  useEffect(() => {
    try {
      const stored = localStorage.getItem(FAVORITES_KEY);
      const ids: string[] = stored ? JSON.parse(stored) : [];
      setFavorite(ids.includes(product.id));
    } catch (error) {
      console.error("Could not load favorites:", error);
    }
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
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-amber-100 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl">
      <div className="relative overflow-hidden bg-amber-50">
        <Link
          href={`/products/${encodeURIComponent(product.id)}`}
          aria-label={`View ${product.name}`}
          className="block"
        >
          <img
            src={
              product.image_url ||
              "https://placehold.co/700x500/f5ead3/634323?text=Madugula+Halwa"
            }
            alt={product.name}
            className="h-56 w-full object-cover transition-transform duration-500 group-hover:scale-105 sm:h-60"
            loading="lazy"
          />
        </Link>

        {halwaApproved ? (
          <span className="absolute left-3 top-3 rounded-full bg-emerald-900 px-3 py-1.5 text-xs font-bold text-white shadow-md">
            Madugula Halwa
          </span>
        ) : (
          <span className="absolute left-3 top-3 rounded-full bg-amber-700 px-3 py-1.5 text-xs font-bold text-white shadow-md">
            Coming Soon
          </span>
        )}

        <button
          type="button"
          onClick={toggleFavorite}
          aria-label={
            favorite
              ? `Remove ${product.name} from favorites`
              : `Add ${product.name} to favorites`
          }
          aria-pressed={favorite}
          title={favorite ? "Remove from Favorites" : "Add to Favorites"}
          className={`absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-lg transition-all duration-200 hover:scale-110 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
            favorite
              ? "text-rose-600"
              : "text-stone-500 hover:text-rose-500"
          }`}
        >
          <HeartIcon filled={favorite} />
        </button>

        {favorite && (
          <span className="absolute right-3 top-[3.7rem] rounded-full bg-rose-600 px-2 py-1 text-[10px] font-bold text-white shadow">
            ♥ Favorite
          </span>
        )}

        {unavailable && (
          <span className="absolute inset-x-0 bottom-0 bg-black/65 px-3 py-2 text-center text-sm font-bold text-white">
            {halwaApproved ? "Currently Unavailable" : "Coming Soon — Not Available for Order"}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <h2
          className="text-lg font-bold leading-snug text-stone-900"
          style={{ color: isDarkTheme ? "#2c160d" : undefined }}
        >
          <Link
            href={`/products/${encodeURIComponent(product.id)}`}
            className="transition-colors hover:text-emerald-800"
            style={{ color: isDarkTheme ? "#2c160d" : undefined }}
          >
            {product.name}
          </Link>
        </h2>

        <div className="mt-2">
          <p
            className={`whitespace-pre-line break-words text-sm leading-6 text-stone-600 ${
              showDescription ? "" : "line-clamp-3"
            }`}
            style={{ color: isDarkTheme ? "#57534e" : undefined }}
          >
            {description}
          </p>

          {description.length > 110 && (
            <button
              type="button"
              onClick={() => setShowDescription((previous) => !previous)}
              aria-expanded={showDescription}
              className="mt-2 inline-flex min-h-8 items-center gap-1.5 font-semibold text-emerald-800 transition-colors hover:text-emerald-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
              style={{ color: isDarkTheme ? "#065f46" : undefined }}
            >
              {showDescription ? "Show Less" : "Show More"}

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
            <p
              className="text-2xl font-extrabold tracking-tight text-emerald-800"
              style={{ color: isDarkTheme ? "#065f46" : undefined }}
            >
              ₹{Number(product.price).toLocaleString("en-IN")}
            </p>
          )}

          {!halwaApproved && (
            <p className="text-sm font-bold text-amber-700">
              Product launch coming soon
            </p>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={unavailable || added || buying}
              onClick={handleAddToCart}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-emerald-800 bg-white px-2 py-3 text-sm font-bold text-emerald-900 transition-all hover:bg-emerald-50 hover:shadow-md active:scale-95 disabled:cursor-not-allowed disabled:border-stone-300 disabled:bg-stone-100 disabled:text-stone-400"
            >
              <CartIcon />
              <span className="text-center">
                {!halwaApproved
                  ? "Coming Soon"
                  : unavailable
                    ? "Unavailable"
                    : added
                      ? "Added ✓"
                      : "Add to Cart"}
              </span>
            </button>

            <button
              type="button"
              disabled={unavailable || buying || added}
              onClick={handleBuyNow}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-2 py-3 text-sm font-bold text-white shadow-sm transition-all hover:from-amber-600 hover:to-orange-700 hover:shadow-lg active:scale-95 disabled:cursor-not-allowed disabled:bg-none disabled:bg-stone-300 disabled:text-stone-500 disabled:shadow-none"
            >
              <BuyNowIcon />
              <span className="text-center">
                {!halwaApproved
                  ? "Coming Soon"
                  : buying
                    ? "Opening..."
                    : "Buy Now"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}