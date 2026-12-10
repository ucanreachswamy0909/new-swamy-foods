"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import {
  getDefaultRouteForRole,
  sanitizeRedirectPath,
} from "@/lib/auth-helpers";

function RegisterContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { dict } = useLanguage();
  const {
    initialized,
    loading: authLoading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    refreshAuth,
  } = useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsappMobile, setWhatsappMobile] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const urlRefCode = (searchParams.get("ref") || "").trim().toUpperCase();
  const [referralCode, setReferralCode] = useState(urlRefCode);
  const [refPreview, setRefPreview] = useState<{
    valid: boolean;
    referrerDisplayName?: string;
    welcomeDiscountRupees?: number;
    minFirstOrderRupees?: number;
    reason?: string;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [registrationEnabled, setRegistrationEnabled] = useState(true);

  const requestedNext = searchParams.get("next");

  useEffect(() => {
    let active = true;
    void fetch("/api/admin/controls?public=1", { cache: "no-store" })
      .then((res) => res.json())
      .then((json) => {
        if (!active || !json?.success || !json.flags) return;
        setRegistrationEnabled(json.flags.customer_registration_enabled !== false);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (urlRefCode) {
      window.sessionStorage.setItem("swamy_pending_ref_code", urlRefCode);
      return;
    }
    const stored = window.sessionStorage.getItem("swamy_pending_ref_code");
    if (stored) {
      const timer = window.setTimeout(() => setReferralCode(stored), 0);
      return () => window.clearTimeout(timer);
    }
  }, [urlRefCode]);

  useEffect(() => {
    const clean = referralCode.trim().toUpperCase();
    if (!clean || clean.length < 4) {
      const timer = window.setTimeout(() => setRefPreview(null), 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void fetch(`/api/referrals/attribute?code=${encodeURIComponent(clean)}`, {
        cache: "no-store",
      })
        .then((res) => res.json())
        .then((json) => {
          if (!active) return;
          setRefPreview(json);
        })
        .catch(() => {
          if (active) setRefPreview(null);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [referralCode]);

  useEffect(() => {
    if (!initialized || authLoading || !roleResolved || !isAuthenticated || !role) {
      return;
    }
    const defaultDest = getDefaultRouteForRole(role, isActive);
    const dest = sanitizeRedirectPath(
      requestedNext,
      role,
      isActive,
      defaultDest
    );
    router.replace(dest);
  }, [
    initialized,
    authLoading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    requestedNext,
    router,
  ]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;

    setLoading(true);
    setMessage("");
    setIsError(false);

    const cleanRef = referralCode.trim().toUpperCase();
    if (cleanRef && typeof window !== "undefined") {
      window.sessionStorage.setItem("swamy_pending_ref_code", cleanRef);
    }

    const callbackParams = new URLSearchParams();
    if (requestedNext) callbackParams.set("next", requestedNext);
    if (cleanRef) callbackParams.set("ref", cleanRef);
    const callbackQuery = callbackParams.toString();

    const cleanPhone = whatsappMobile.replace(/\D/g, "").trim();

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
          ...(cleanPhone ? { phone: cleanPhone } : {}),
          whatsapp_opt_in: whatsappOptIn,
          ...(cleanRef ? { referred_by_code: cleanRef } : {}),
        },
        emailRedirectTo: `${window.location.origin}/auth/callback${
          callbackQuery ? `?${callbackQuery}` : ""
        }`,
      },
    });

    if (error) {
      setLoading(false);
      setIsError(true);
      setMessage(error.message);
      return;
    }

    if (data.session?.access_token) {
      if (cleanRef) {
        await fetch("/api/referrals/attribute", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${data.session.access_token}`,
          },
          body: JSON.stringify({
            referralCode: cleanRef,
            source: urlRefCode ? "register_link" : "manual_code",
          }),
        }).catch(() => {});
        if (typeof window !== "undefined") {
          window.sessionStorage.removeItem("swamy_pending_ref_code");
        }
      }

      // Non-blocking customer welcome WhatsApp notification (deduplicated server-side)
      void fetch("/api/auth/whatsapp-events", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          action: "customer_signup",
          phone: cleanPhone || undefined,
          whatsappOptIn,
          referralApplied: Boolean(cleanRef),
        }),
      }).catch(() => {});

      const synced = await refreshAuth();
      setLoading(false);
      const defaultDest = getDefaultRouteForRole(synced.role, synced.isActive);
      const dest = sanitizeRedirectPath(
        requestedNext,
        synced.role,
        synced.isActive,
        defaultDest
      );
      router.replace(dest);
      return;
    }

    setLoading(false);
    setMessage(dict.auth.accountCreatedSuccess);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-r from-green-900 to-yellow-700 p-4">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-8">
        <div className="flex justify-end mb-3">
          <LanguageSelector variant="compact" />
        </div>

        <h1 className="text-3xl font-bold text-center text-green-800">
          {dict.common.brandName}
        </h1>

        <p className="text-center text-gray-500 mt-2">
          {dict.auth.registerHeading}
        </p>

        {!registrationEnabled ? (
          <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-center text-sm text-amber-950">
            <p className="font-bold">Customer Registration Temporarily Paused</p>
            <p className="mt-1 text-xs leading-5">
              New customer signups are currently paused by the administrator. Existing customers can still sign in below.
            </p>
            <Link
              href="/login"
              className="mt-3 inline-block rounded-lg bg-green-800 px-4 py-2 text-xs font-bold text-white"
            >
              Go to Login
            </Link>
          </div>
        ) : (
        <form onSubmit={handleRegister} className="mt-8 space-y-5">
          {refPreview?.valid && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
              <p className="font-bold">
                Invited by {refPreview.referrerDisplayName || "SWAMY FOODS Member"}
              </p>
              <p className="mt-0.5 text-emerald-800">
                {refPreview.welcomeDiscountRupees && refPreview.welcomeDiscountRupees > 0
                  ? `Complete your first order of ₹${refPreview.minFirstOrderRupees ?? 500}+ to unlock ₹${refPreview.welcomeDiscountRupees} store credit after delivery.`
                  : "Your referral invite code is verified and will be linked on signup."}
              </p>
            </div>
          )}

          <input
            type="text"
            placeholder={dict.auth.fullNamePlaceholder}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full border rounded-lg px-4 py-3"
            required
          />

          <input
            type="email"
            placeholder={dict.auth.emailLabel}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full border rounded-lg px-4 py-3"
            required
          />

          <div>
            <input
              type="tel"
              inputMode="numeric"
              placeholder="WhatsApp Mobile Number (Optional, 10 digits)"
              value={whatsappMobile}
              onChange={(e) => setWhatsappMobile(e.target.value)}
              className="w-full border rounded-lg px-4 py-3 text-sm"
              maxLength={15}
            />
            <label className="mt-2 flex items-center gap-2 text-xs text-stone-600">
              <input
                type="checkbox"
                checked={whatsappOptIn}
                onChange={(e) => setWhatsappOptIn(e.target.checked)}
                className="rounded border-stone-300"
              />
              Receive order confirmation, invoice PDF &amp; shipping updates on WhatsApp
            </label>
          </div>

          <div className="flex items-center border rounded-lg overflow-hidden">
            <input
              type={showPassword ? "text" : "password"}
              placeholder={dict.auth.passwordLabel}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-4 py-3 outline-none"
              required
              minLength={6}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="px-3 text-xs font-bold text-green-800"
            >
              {showPassword ? dict.auth.hidePassword : dict.auth.showPassword}
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1">
              Referral Code (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. SWAMYAB12CD"
              value={referralCode}
              onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
              className="w-full border rounded-lg px-4 py-2.5 text-sm uppercase tracking-wider"
              maxLength={24}
            />
            {referralCode.trim().length >= 4 && refPreview && !refPreview.valid && (
              <p className="mt-1 text-xs text-amber-700">
                {refPreview.reason || "Referral code could not be verified."}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-green-700 hover:bg-green-800 text-white py-3 rounded-lg font-bold disabled:opacity-60"
          >
            {loading ? dict.auth.creatingAccount : dict.auth.createAccountButton}
          </button>
        </form>
        )}

        {message && (
          <p
            role="status"
            className={`text-center mt-4 font-medium ${
              isError ? "text-red-700" : "text-green-700"
            }`}
          >
            {message}
          </p>
        )}

        <p className="text-center mt-6 text-sm">
          {dict.auth.alreadyHaveAccount}{" "}
          <Link
            href={
              requestedNext
                ? `/login?next=${encodeURIComponent(requestedNext)}`
                : "/login"
            }
            className="text-green-700 font-bold underline"
          >
            {dict.nav.login}
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-r from-green-900 to-yellow-700 p-4 text-white">
          <p>Loading…</p>
        </div>
      }
    >
      <RegisterContent />
    </Suspense>
  );
}