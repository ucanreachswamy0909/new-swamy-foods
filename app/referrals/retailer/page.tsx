"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Store } from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import ReferralRewardsPanel from "@/components/referrals/ReferralRewardsPanel";
import { useAuth } from "@/components/auth/AuthProvider";

export default function RetailerReferralsPage() {
  const router = useRouter();
  const { initialized, isAuthenticated } = useAuth();

  useEffect(() => {
    if (!initialized) return;
    if (!isAuthenticated) {
      router.replace("/login?next=%2Freferrals%2Fretailer");
    }
  }, [initialized, isAuthenticated, router]);

  return (
    <main className="flex min-h-screen flex-col bg-[#f8f7f2] text-stone-900">
      <Header />

      <section className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-emerald-800">
              <Store className="h-3.5 w-3.5" aria-hidden="true" />
              SWAMY FOODS Retailer Network
            </p>
            <h1 className="mt-1 text-2xl font-black text-emerald-950 sm:text-3xl">
              Retailer Referrals &amp; Store Credit Wallet
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/account"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-bold text-stone-700 transition hover:bg-stone-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              My Account
            </Link>
            <Link
              href="/shop"
              className="inline-flex items-center rounded-xl bg-emerald-950 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-900"
            >
              Browse Storefront
            </Link>
          </div>
        </div>

        {!initialized ? (
          <div className="rounded-3xl border border-stone-200 bg-white p-8 text-sm font-semibold text-emerald-900 shadow-sm">
            Verifying your SWAMY FOODS session...
          </div>
        ) : !isAuthenticated ? (
          <div className="rounded-3xl border border-stone-200 bg-white p-8 text-sm text-stone-700 shadow-sm">
            Redirecting you to SWAMY FOODS Login...
          </div>
        ) : (
          <ReferralRewardsPanel mode="retailer" />
        )}
      </section>

      <SiteFooter />
    </main>
  );
}
