
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

type Customer = {
  email: string;
  name: string;
  joinedDate: string;
};

export default function AccountPage() {
  const router = useRouter();

  const [customer, setCustomer] = useState<Customer>({
    email: "",
    name: "",
    joinedDate: "",
  });

  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem("swamy-customer-account-theme");
      if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
    } catch {
      // Theme switching still works when browser storage is unavailable.
    }
  }, []);

  function toggleTheme() {
    setTheme((current) => {
      const next = current === "light" ? "dark" : "light";
      try {
        window.localStorage.setItem("swamy-customer-account-theme", next);
      } catch {
        // Ignore storage errors; keep the selected theme for this page view.
      }
      return next;
    });
  }

  useEffect(() => {
    let active = true;

    async function loadCustomer() {
      try {
        const { data, error: authError } =
          await supabase.auth.getUser();

        if (authError || !data.user) {
          router.replace("/login");
          return;
        }

        if (!active) return;

        const user = data.user;

        setCustomer({
          email: user.email || "",
          name:
            String(
              user.user_metadata?.full_name ||
              user.user_metadata?.name ||
              ""
            ).trim() || "Valued Customer",
          joinedDate: user.created_at
            ? new Date(user.created_at).toLocaleDateString(
                "en-IN",
                {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                }
              )
            : "",
        });
      } catch {
        if (active) {
          setError(
            "Your account details could not be loaded. Please refresh the page."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadCustomer();

    return () => {
      active = false;
    };
  }, [router]);

  async function logout() {
    if (loggingOut) return;

    setLoggingOut(true);
    setError("");

    try {
      const { error: logoutError } =
        await supabase.auth.signOut();

      if (logoutError) {
        setError(logoutError.message);
        setLoggingOut(false);
        return;
      }

      router.replace("/login");
      router.refresh();
    } catch {
      setError("Sign out failed. Please try again.");
      setLoggingOut(false);
    }
  }

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f8f7f2] px-4">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-900/15 border-t-emerald-900" />
          <p className="mt-4 text-sm font-medium text-emerald-950">
            Loading your Swamy Foods account...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main data-theme={theme} className="customer-account min-h-screen bg-[#f8f7f2] text-[#18372b] transition-colors duration-300">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#073d2b] text-white shadow-lg">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-3"
          >
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-amber-300/40 bg-white text-xl">
              🍯
            </div>

            <div className="min-w-0">
              <p className="truncate text-base font-black tracking-wide sm:text-lg">
                SWAMY FOODS
              </p>
              <p className="text-[10px] font-bold tracking-[0.24em] text-amber-300 sm:text-xs">
                MADUGULA HALWA
              </p>
            </div>
          </Link>

          <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
              className="rounded-full border border-amber-300/50 bg-amber-300/10 px-3 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-300/20 sm:px-4 sm:text-sm"
            >
              {theme === "light" ? "🌙 Dark Mode" : "☀️ Light Mode"}
            </button>
            <Link
              href="/shop"
              className="rounded-full border border-white/30 px-3 py-2 text-xs font-semibold transition hover:bg-white/10 sm:px-5 sm:text-sm"
            >
              Explore Shop
            </Link>

            <button
              onClick={() => void logout()}
              disabled={loggingOut}
              className="rounded-full bg-white px-3 py-2 text-xs font-bold text-emerald-950 transition hover:bg-amber-100 disabled:opacity-60 sm:px-5 sm:text-sm"
            >
              {loggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      {/* Welcome Banner */}
      <section className="relative overflow-hidden bg-gradient-to-r from-[#073d2b] via-[#0b6040] to-[#155d3c]">
        <div className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full border border-amber-300/20" />
        <div className="pointer-events-none absolute -bottom-40 right-1/4 h-80 w-80 rounded-full border border-white/10" />

        <div className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
          <p className="text-xs font-bold uppercase tracking-[0.28em] text-amber-300">
            Your personal space
          </p>

          <h1 className="mt-3 max-w-3xl text-3xl font-black leading-tight text-white sm:text-4xl lg:text-5xl">
            Welcome back,{" "}
            <span className="text-amber-300">
              {customer.name}
            </span>
          </h1>

          <p className="mt-4 max-w-2xl text-sm leading-7 text-emerald-50/85 sm:text-base">
            Enjoy the authentic taste of Madugula Halwa.
            Manage your account, explore our collection and
            continue your shopping journey.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/shop"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-amber-300 px-6 py-3 text-sm font-extrabold text-emerald-950 shadow-lg transition hover:-translate-y-0.5 hover:bg-amber-200"
            >
              Explore Our Collection <span>→</span>
            </Link>

            <Link
              href="/orders"
              className="inline-flex items-center justify-center rounded-full border border-white/35 px-6 py-3 text-sm font-bold text-white transition hover:bg-white/10"
            >
              View My Orders
            </Link>
          </div>
        </div>
      </section>

      {/* Main Dashboard */}
      <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <div className="mb-7 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-700">
              Customer dashboard
            </p>
            <h2 className="mt-2 text-2xl font-black text-emerald-950 sm:text-3xl">
              Your Account
            </h2>
            <p className="mt-2 text-sm text-stone-600">
              Everything you need for a convenient shopping experience.
            </p>
          </div>

          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800">
            Retail Customer
          </span>
        </div>

        {/* Account Details */}
        <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex items-center gap-4">
              <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-emerald-950 text-2xl font-black text-amber-300">
                {customer.name.charAt(0).toUpperCase()}
              </div>

              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
                  My profile
                </p>
                <h3 className="mt-1 break-words text-xl font-extrabold text-emerald-950">
                  {customer.name}
                </h3>
                <p className="mt-1 break-all text-sm text-stone-600">
                  {customer.email}
                </p>
              </div>
            </div>

            <div className="mt-7 grid gap-4 border-t border-stone-100 pt-5 sm:grid-cols-2">
              <div className="rounded-2xl bg-[#f8f7f2] p-4">
                <p className="text-xs font-medium text-stone-500">
                  Account type
                </p>
                <p className="mt-2 font-bold text-emerald-950">
                  Retail Customer
                </p>
              </div>

              <div className="rounded-2xl bg-[#f8f7f2] p-4">
                <p className="text-xs font-medium text-stone-500">
                  Member since
                </p>
                <p className="mt-2 font-bold text-emerald-950">
                  {customer.joinedDate || "Member"}
                </p>
              </div>
            </div>
          </section>

          {/* Featured card */}
          <section className="relative flex min-h-64 flex-col justify-between overflow-hidden rounded-3xl bg-gradient-to-br from-[#f9e7a6] via-[#f6d97b] to-[#e8b84e] p-6 shadow-sm sm:p-8">
            <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full border border-amber-900/15" />
            <div className="pointer-events-none absolute -bottom-16 right-20 h-48 w-48 rounded-full border border-amber-900/15" />

            <div className="relative">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-amber-950/70">
                Made with tradition
              </p>
              <h3 className="mt-3 max-w-sm text-2xl font-black leading-tight text-emerald-950 sm:text-3xl">
                Bring home a little sweetness.
              </h3>
              <p className="mt-3 max-w-sm text-sm leading-6 text-emerald-950/75">
                Discover traditional Madugula Halwa and thoughtful
                gifting options for your special moments.
              </p>
            </div>

            <Link
              href="/shop"
              className="relative mt-6 inline-flex w-fit items-center gap-2 rounded-full bg-emerald-950 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-800"
            >
              Shop Halwa <span>→</span>
            </Link>
          </section>
        </div>

        {/* Quick Actions */}
        <div className="mt-10">
          <h2 className="text-xl font-black text-emerald-950 sm:text-2xl">
            Quick Actions
          </h2>
          <p className="mt-2 text-sm text-stone-600">
            Choose what you would like to do next.
          </p>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Link
              href="/orders"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-2xl">
                📦
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                My Orders
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                Check your purchases and order status.
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                View orders →
              </p>
            </Link>

            <Link
              href="/cart"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-2xl">
                🛒
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                Shopping Cart
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                Review the products you selected.
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                View cart →
              </p>
            </Link>

            <Link
              href="/checkout"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-orange-50 text-2xl">
                📍
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                Delivery & Checkout
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                Continue to checkout and review delivery details.
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                Continue →
              </p>
            </Link>

            <Link
              href="/shop"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-2xl">
                🎁
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                Gift Collection
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                Find sweets and gifts for your loved ones.
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                Explore gifts →
              </p>
            </Link>
          </div>
        </div>

        {/* Help section */}
        <section className="mt-10 flex flex-col justify-between gap-5 rounded-3xl border border-emerald-100 bg-emerald-50/70 p-6 sm:flex-row sm:items-center sm:p-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-700">
              We are here to help
            </p>
            <h2 className="mt-2 text-xl font-black text-emerald-950">
              Need help with your order?
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-stone-600">
              Keep your account details safe. If you have trouble
              signing in, return to the login page or contact the
              Swamy Foods team through the available contact options.
            </p>
          </div>

          <Link
            href="/login"
            className="inline-flex shrink-0 items-center justify-center rounded-full border border-emerald-900/20 bg-white px-5 py-3 text-sm font-bold text-emerald-950 transition hover:bg-emerald-100"
          >
            Login page
          </Link>
        </section>

        {/* Footer */}
        <footer className="mt-12 border-t border-stone-200 py-6 text-center">
          <Link
            href="/"
            className="text-sm font-black tracking-wide text-emerald-950"
          >
            SWAMY FOODS
          </Link>
          <p className="mt-2 text-xs text-stone-500">
            Authentic Madugula Halwa · Made with tradition
          </p>
          <p className="mt-1 text-xs text-stone-400">
            © {new Date().getFullYear()} Swamy Foods
          </p>
        </footer>
      </section>

      <style jsx global>{`
        .customer-account[data-theme="dark"] {
          background: #081311 !important;
          color: #e6f4ee !important;
        }

        .customer-account[data-theme="dark"] [class*="bg-[#f8f7f2]"],
        .customer-account[data-theme="dark"] [class*="bg-white"],
        .customer-account[data-theme="dark"] [class*="bg-stone-50"],
        .customer-account[data-theme="dark"] [class*="bg-emerald-50"] {
          background-color: #12211d !important;
        }

        .customer-account[data-theme="dark"] [class*="border-stone-200"],
        .customer-account[data-theme="dark"] [class*="border-stone-100"],
        .customer-account[data-theme="dark"] [class*="border-emerald-100"] {
          border-color: #29463b !important;
        }

        .customer-account[data-theme="dark"] [class*="text-[#18372b]"],
        .customer-account[data-theme="dark"] [class*="text-emerald-950"],
        .customer-account[data-theme="dark"] [class*="text-emerald-900"],
        .customer-account[data-theme="dark"] [class*="text-stone-800"] {
          color: #e6f4ee !important;
        }

        .customer-account[data-theme="dark"] [class*="text-stone-600"],
        .customer-account[data-theme="dark"] [class*="text-stone-500"],
        .customer-account[data-theme="dark"] [class*="text-stone-400"] {
          color: #a9c0b6 !important;
        }

        .customer-account[data-theme="dark"] [class*="text-emerald-700"],
        .customer-account[data-theme="dark"] [class*="text-emerald-800"] {
          color: #6ee7b7 !important;
        }

        .customer-account[data-theme="dark"] [class*="bg-emerald-950"] {
          background-color: #031d16 !important;
        }

        .customer-account[data-theme="dark"] footer {
          border-color: #29463b !important;
        }

        .customer-account[data-theme="dark"] .shadow-sm {
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.22) !important;
        }

        @media (max-width: 420px) {
          .customer-account header a,
          .customer-account header button {
            font-size: 11px;
          }
        }
      `}</style>
    </main>
  );
}
