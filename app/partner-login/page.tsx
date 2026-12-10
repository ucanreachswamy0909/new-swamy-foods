"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Store,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import PartnerFoodShowcaseCanvas from "@/components/partner/PartnerFoodShowcaseCanvas";
import {
  sanitizeOAuthNextParam,
  sanitizeRedirectPath,
} from "@/lib/auth-helpers";

type PartnerLoginTab = "email" | "mobile";
type PartnerMobileMode = "password" | "otp";
type OtpChannel = "whatsapp" | "sms";

type OtpCapabilities = {
  whatsappAvailable: boolean;
  smsLoginAvailable: boolean;
  preferredLoginChannel: OtpChannel | null;
};

function PartnerLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, dict } = useLanguage();
  const {
    initialized,
    loading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    refreshAuth,
  } = useAuth();

  const [tab, setTab] = useState<PartnerLoginTab>("email");
  const [mobileMode, setMobileMode] = useState<PartnerMobileMode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [phone, setPhone] = useState("");
  const [mobilePassword, setMobilePassword] = useState("");
  const [showMobilePassword, setShowMobilePassword] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpChallengeId, setOtpChallengeId] = useState("");
  const [otpChannel, setOtpChannel] = useState<OtpChannel>("whatsapp");
  const [otpCapabilities, setOtpCapabilities] = useState<OtpCapabilities | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);

  const [msg, setMsg] = useState("");
  const [msgType, setMsgType] = useState<"error" | "success">("error");
  const [busy, setBusy] = useState(false);

  const requestedNext = searchParams.get("next");

  useEffect(() => {
    let active = true;
    void fetch("/api/auth/otp/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.ok) return;
        const caps: OtpCapabilities = {
          whatsappAvailable: Boolean(data.whatsappAvailable),
          smsLoginAvailable: Boolean(data.smsLoginAvailable),
          preferredLoginChannel:
            data.preferredLoginChannel === "sms" || data.preferredLoginChannel === "whatsapp"
              ? data.preferredLoginChannel
              : null,
        };
        setOtpCapabilities(caps);
        if (caps.preferredLoginChannel) {
          setOtpChannel(caps.preferredLoginChannel);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = window.setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [otpCooldown]);

  useEffect(() => {
    if (!initialized || loading || !roleResolved || !isAuthenticated || !role) {
      return;
    }

    if (role === "business_partner" && isActive) {
      const dest = sanitizeRedirectPath(
        requestedNext,
        "business_partner",
        true,
        "/partner"
      );
      router.replace(dest);
    } else if (role === "admin" && isActive) {
      router.replace("/admin");
    }
  }, [
    initialized,
    loading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    requestedNext,
    router,
  ]);

  function showNotice(text: string, type: "error" | "success" = "error") {
    setMsg(text);
    setMsgType(type);
  }

  async function finalizePartnerSession() {
    const synced = await refreshAuth();

    if (!synced.authenticated) {
      showNotice(dict.errors.loginFailed);
      return;
    }

    if (!synced.roleResolved || !synced.role) {
      showNotice(
        synced.profileError ||
          "Could not verify your account role. Please try signing in again."
      );
      return;
    }

    if (synced.role === "business_partner") {
      if (!synced.isActive) {
        showNotice(dict.partner.pendingApprovalNote);
        return;
      }
      const dest = sanitizeRedirectPath(
        requestedNext,
        "business_partner",
        true,
        "/partner"
      );
      router.replace(dest);
      return;
    }

    if (synced.role === "admin") {
      if (!synced.isActive) {
        showNotice("Your administrator account is inactive. Please contact support.");
        return;
      }
      router.replace("/admin");
      return;
    }

    showNotice(dict.errors.partnerAccessDenied);
  }

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg("");

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.user) {
        showNotice(error?.message || dict.errors.loginFailed);
        return;
      }

      await finalizePartnerSession();
    } catch (error) {
      console.error("Partner login error:", error);
      showNotice(dict.errors.loginFailed);
    } finally {
      setBusy(false);
    }
  }

  async function loginWithMobilePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;

    const digits = phone.replace(/\D/g, "");
    const clean10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!/^[6-9]\d{9}$/.test(clean10)) {
      showNotice(dict.errors.invalidPhone);
      return;
    }
    if (!mobilePassword) {
      showNotice("Please enter your password.");
      return;
    }

    setBusy(true);
    setMsg("");

    try {
      const res = await fetch("/api/auth/login/mobile-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: `+91${clean10}`,
          password: mobilePassword,
          portal: "partner",
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.ok || !json.session?.access_token || !json.session?.refresh_token) {
        showNotice(json.error || "Invalid mobile number or password.");
        return;
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: json.session.access_token,
        refresh_token: json.session.refresh_token,
      });
      if (sessionError) {
        showNotice(sessionError.message || dict.errors.loginFailed);
        return;
      }

      await finalizePartnerSession();
    } catch {
      showNotice(dict.errors.loginFailed);
    } finally {
      setBusy(false);
    }
  }

  async function sendPartnerOtp() {
    if (busy || otpCooldown > 0) return;

    const digits = phone.replace(/\D/g, "");
    const clean10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!/^[6-9]\d{9}$/.test(clean10)) {
      showNotice(dict.errors.invalidPhone);
      return;
    }

    setBusy(true);
    setMsg("");

    try {
      const res = await fetch("/api/auth/login/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_otp",
          phone: `+91${clean10}`,
          channel: otpChannel,
          portal: "partner",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        if (json.retryAfterSeconds) {
          setOtpCooldown(Number(json.retryAfterSeconds));
        }
        showNotice(json.error || "Unable to send verification code.");
        return;
      }

      setOtpChallengeId(String(json.challengeId || ""));
      setOtpSent(true);
      setOtpCooldown(60);
      showNotice(
        json.message || "If an active partner account matches this number, a 6-digit OTP has been queued.",
        "success"
      );
    } catch {
      showNotice(dict.errors.loginFailed);
    } finally {
      setBusy(false);
    }
  }

  async function verifyPartnerOtp() {
    if (busy) return;
    const digits = phone.replace(/\D/g, "");
    const clean10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!/^[6-9]\d{9}$/.test(clean10) || !/^\d{6}$/.test(otp.trim()) || !otpChallengeId) {
      showNotice(dict.errors.invalidOtp);
      return;
    }

    setBusy(true);
    setMsg("");

    try {
      const res = await fetch("/api/auth/login/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_otp",
          challengeId: otpChallengeId,
          phone: `+91${clean10}`,
          otp: otp.trim(),
          portal: "partner",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.session?.access_token || !json.session?.refresh_token) {
        showNotice(json.error || dict.errors.invalidOtp);
        return;
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: json.session.access_token,
        refresh_token: json.session.refresh_token,
      });
      if (sessionError) {
        showNotice(sessionError.message || dict.errors.loginFailed);
        return;
      }

      await finalizePartnerSession();
    } catch {
      showNotice(dict.errors.invalidOtp);
    } finally {
      setBusy(false);
    }
  }

  async function googleLogin() {
    if (busy) return;
    setMsg("");
    setBusy(true);

    try {
      const safeNext = sanitizeOAuthNextParam(requestedNext);
      const callbackUrl = safeNext
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(
            safeNext
          )}`
        : `${window.location.origin}/auth/callback`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl,
        },
      });

      if (error) {
        showNotice(error.message);
        setBusy(false);
      }
    } catch (error) {
      console.error("Google login error:", error);
      showNotice(dict.errors.loginFailed);
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-clip bg-[#041d14] text-[#fff8ea]">
      {/* Preserved Signature 5-Layer Floating Indian Food Photography Background (z-0, pointer-events-none) */}
      <PartnerFoodShowcaseCanvas />

      {/* Foreground Content Layer — Strictly Above All Decorative Background Elements (z-20) */}
      <div className="relative z-20 flex min-h-[100dvh] flex-col justify-between">
        {/* Clean Minimal Top Bar */}
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-3.5 py-2 sm:gap-4 sm:px-8 sm:py-2.5">
          <Link
            href="/"
            className="group inline-flex min-w-0 items-center gap-2 rounded-xl px-1.5 py-1 text-sm font-semibold text-[#fff3dc] transition-colors duration-200 hover:text-[#f4bd45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45]"
          >
            <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[#f4bd45]/65 bg-[#072b1e] shadow-sm">
              <Image
                src="/swamy-foods-logo.png"
                alt="SWAMY FOODS"
                fill
                sizes="32px"
                priority
                referrerPolicy="no-referrer"
                className="object-cover"
              />
            </span>
            <span className="flex min-w-0 items-center gap-1 whitespace-nowrap">
              <ArrowLeft
                className="h-3.5 w-3.5 shrink-0 text-[#f4bd45] transition-transform duration-200 group-hover:-translate-x-0.5"
                aria-hidden="true"
              />
              <span className="swamy-serif truncate text-sm font-bold tracking-wide text-[#fff3dc] sm:text-base">
                SWAMY FOODS
              </span>
            </span>
          </Link>

          <div className="shrink-0">
            <LanguageSelector variant="footer" />
          </div>
        </header>

        {/* Centered Signature Business Partner Login Experience */}
        <main className="relative z-30 mx-auto flex w-full max-w-[500px] flex-1 flex-col items-center justify-center px-3.5 py-1.5 sm:px-6 sm:py-2.5">
          {/* Centered Brand Attraction Copy */}
          <div className="mb-2.5 w-full text-center sm:mb-3">
            <h2 className="swamy-serif text-balance text-lg font-bold leading-tight text-[#fff8ea] drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)] sm:text-[1.45rem]">
              Grow Your Business with SWAMY FOODS
            </h2>
            <p className="mx-auto mt-1 max-w-[460px] text-xs leading-snug text-[#ece4d2] sm:text-[13px]">
              మీ ఉత్పత్తులను మరింత మంది కస్టమర్లకు పరిచయం చేయండి. SWAMY FOODSతో మీ వ్యాపారాన్ని అభివృద్ధి చేసుకోండి.
            </p>
            <p className="swamy-serif mt-0.5 text-xs font-semibold italic tracking-wide text-[#f4bd45] sm:text-[13px]">
              Sell More. Grow Together.
            </p>
          </div>

          {/* Centered Premium Cream-White & Gold Business Partner Login Card */}
          <section
            aria-labelledby="partner-login-heading"
            data-testid="partner-login-card"
            className="sf-partner-card-enter relative z-30 mx-auto w-full max-w-[440px] overflow-hidden rounded-[24px] border border-[#dfbe74]/85 bg-[#fffdf8] p-4 text-[#1a261f] shadow-[0_30px_76px_rgba(0,0,0,0.56),0_0_0_1px_rgba(244,189,69,0.22)] sm:px-7 sm:py-5"
          >
            {/* Subtle Brushed Gold Top Accent Hairline */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#064531] via-[#d99b26] to-[#064531]"
            />

            {/* Login Card Branding Header */}
            <div className="flex flex-col items-center text-center">
              <div className="relative h-11 w-11 overflow-hidden rounded-full border-2 border-[#d9a63c]/85 bg-[#063827] shadow-[0_8px_20px_rgba(6,69,49,0.24)] sm:h-12 sm:w-12">
                <Image
                  src="/swamy-foods-logo.png"
                  alt="SWAMY FOODS Logo"
                  fill
                  sizes="48px"
                  priority
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[10.5px] font-bold tracking-[0.16em] text-[#9a6715]">
                <span>SWAMY FOODS</span>
                <span aria-hidden="true" className="text-[#c99b3b]">
                  ·
                </span>
                <span>MADUGULA HALWA</span>
              </div>

              <p className="mt-0.5 text-[10.5px] font-semibold tracking-[0.15em] text-[#0a523b]">
                BUSINESS PARTNER LOGIN
              </p>

              <h1
                id="partner-login-heading"
                className="swamy-serif mt-1 text-balance text-xl font-bold leading-tight tracking-tight text-[#063a29] sm:text-[1.5rem]"
              >
                {locale === "en"
                  ? "Business Partner Login"
                  : dict.auth.partnerLoginHeading}
              </h1>

              <p className="mt-0.5 text-xs leading-snug text-[#4f4335] sm:text-[13px]">
                మీ Business Account ద్వారా మీ Products అమ్మండి
              </p>
              {locale === "hi" && (
                <p className="mt-0.5 text-xs text-[#6a5b4a]">
                  {dict.auth.partnerLoginSubtitle}
                </p>
              )}
            </div>

            {/* Compact Email / Mobile Switcher */}
            <div
              role="tablist"
              aria-label="Partner login identifier"
              className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-[#e6d8ba] bg-[#f6f1e4] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "email"}
                onClick={() => {
                  setTab("email");
                  setMsg("");
                }}
                className={`whitespace-nowrap rounded-lg py-1.5 text-xs font-bold transition ${
                  tab === "email"
                    ? "bg-white text-[#064531] shadow-xs"
                    : "text-[#5f5446] hover:text-[#064531]"
                }`}
              >
                Business Email
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "mobile"}
                onClick={() => {
                  setTab("mobile");
                  setMsg("");
                }}
                className={`whitespace-nowrap rounded-lg py-1.5 text-xs font-bold transition ${
                  tab === "mobile"
                    ? "bg-white text-[#064531] shadow-xs"
                    : "text-[#5f5446] hover:text-[#064531]"
                }`}
              >
                Mobile Number
              </button>
            </div>

            {tab === "email" ? (
              /* Preserved Business Email Form — All Existing Controls Maintained */
              <form onSubmit={login} className="mt-3 space-y-2.5 sm:mt-3.5 sm:space-y-3">
                <div>
                  <label
                    htmlFor="partner-email"
                    className="block text-xs font-semibold text-[#183328] sm:text-[13px]"
                  >
                    {dict.auth.businessEmailLabel}
                  </label>
                  <div className="group relative mt-1">
                    <Mail
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6b7b72] transition-colors duration-200 group-focus-within:text-[#064531]"
                      aria-hidden="true"
                    />
                    <input
                      id="partner-email"
                      required
                      type="email"
                      autoComplete="username"
                      placeholder="partner@yourbusiness.com"
                      className="h-11 w-full min-w-0 rounded-xl border border-[#dfd1b5] bg-white pl-10 pr-3 text-sm text-[#14251e] placeholder:text-[#968978] transition-all duration-200 hover:border-[#c9ad76] focus:border-[#064531] focus:outline-none focus:ring-3 focus:ring-[#f4bd45]/35"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="partner-password"
                    className="block text-xs font-semibold text-[#183328] sm:text-[13px]"
                  >
                    {dict.auth.passwordLabel}
                  </label>

                  <div className="group relative mt-1 flex items-center rounded-xl border border-[#dfd1b5] bg-white transition-all duration-200 hover:border-[#c9ad76] focus-within:border-[#064531] focus-within:ring-3 focus-within:ring-[#f4bd45]/35">
                    <Lock
                      className="pointer-events-none ml-3.5 h-4 w-4 shrink-0 text-[#6b7b72] transition-colors duration-200 group-focus-within:text-[#064531]"
                      aria-hidden="true"
                    />
                    <input
                      id="partner-password"
                      required
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="••••••••"
                      className="h-11 w-full min-w-0 bg-transparent px-2.5 text-sm text-[#14251e] placeholder:text-[#968978] outline-none"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={
                        showPassword
                          ? dict.auth.hidePassword
                          : dict.auth.showPassword
                      }
                      aria-pressed={showPassword}
                      className="mr-1.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#0a523b] transition-colors duration-150 hover:bg-[#f6edd8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4a038]"
                    >
                      {showPassword ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {showPassword
                          ? dict.auth.hidePassword
                          : dict.auth.showPassword}
                      </span>
                    </button>
                  </div>

                  {/* Forgot Password link directly below password input */}
                  <div className="mt-1.5 flex justify-end">
                    <Link
                      href="/forgot-password"
                      className="rounded text-xs font-semibold text-[#9a6312] underline decoration-[#d6a343]/60 underline-offset-4 transition-colors duration-150 hover:text-[#064531] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4a038]"
                    >
                      {dict.auth.forgotPassword}
                    </Link>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="group relative flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#d9a63c]/75 bg-gradient-to-r from-[#064531] via-[#09573e] to-[#064531] px-4 text-sm font-bold text-[#fff8ea] shadow-[0_10px_24px_rgba(6,69,49,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#f4bd45] hover:shadow-[0_14px_28px_rgba(6,69,49,0.34),0_0_16px_rgba(244,189,69,0.24)] active:translate-y-0 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[#f4bd45] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
                >
                  {busy ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin text-[#f4bd45]"
                        aria-hidden="true"
                      />
                      <span>{dict.auth.pleaseWait}</span>
                    </>
                  ) : (
                    <>
                      <span>{dict.auth.partnerLogin}</span>
                      <ArrowRight
                        className="h-4 w-4 text-[#f4bd45] transition-transform duration-200 group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </>
                  )}
                </button>
              </form>
            ) : (
              /* Partner Mobile Login: Password or Server-Verified OTP */
              <div className="mt-3 space-y-2.5">
                <div
                  role="tablist"
                  aria-label="Partner mobile login method"
                  className="grid grid-cols-2 gap-1 rounded-lg bg-[#f3ede0] p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mobileMode === "password"}
                    onClick={() => {
                      setMobileMode("password");
                      setMsg("");
                    }}
                    className={`whitespace-nowrap rounded-md py-1.5 text-[11px] font-bold transition ${
                      mobileMode === "password"
                        ? "bg-[#064531] text-white"
                        : "text-[#4b5a51] hover:text-[#064531]"
                    }`}
                  >
                    Login with Password
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mobileMode === "otp"}
                    onClick={() => {
                      setMobileMode("otp");
                      setMsg("");
                    }}
                    className={`whitespace-nowrap rounded-md py-1.5 text-[11px] font-bold transition ${
                      mobileMode === "otp"
                        ? "bg-[#064531] text-white"
                        : "text-[#4b5a51] hover:text-[#064531]"
                    }`}
                  >
                    Login with OTP
                  </button>
                </div>

                {mobileMode === "password" ? (
                  <form onSubmit={loginWithMobilePassword} className="space-y-2.5">
                    <div>
                      <label
                        htmlFor="partner-mobile"
                        className="block text-xs font-semibold text-[#183328]"
                      >
                        Registered Partner Mobile
                      </label>
                      <div className="mt-1 flex items-center rounded-xl border border-[#dfd1b5] bg-white px-3 focus-within:border-[#064531] focus-within:ring-3 focus-within:ring-[#f4bd45]/35">
                        <Phone className="mr-2 h-4 w-4 shrink-0 text-[#6b7b72]" aria-hidden="true" />
                        <span className="mr-2 border-r border-[#e8dcc4] pr-2 text-xs font-bold text-[#183328]">
                          +91
                        </span>
                        <input
                          id="partner-mobile"
                          required
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          placeholder="10-digit mobile number"
                          value={phone}
                          onChange={(e) =>
                            setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                          }
                          className="h-11 w-full min-w-0 bg-transparent text-sm text-[#14251e] outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="partner-mobile-password"
                        className="block text-xs font-semibold text-[#183328]"
                      >
                        {dict.auth.passwordLabel}
                      </label>
                      <div className="mt-1 flex items-center rounded-xl border border-[#dfd1b5] bg-white focus-within:border-[#064531] focus-within:ring-3 focus-within:ring-[#f4bd45]/35">
                        <Lock className="ml-3.5 h-4 w-4 shrink-0 text-[#6b7b72]" aria-hidden="true" />
                        <input
                          id="partner-mobile-password"
                          required
                          type={showMobilePassword ? "text" : "password"}
                          autoComplete="current-password"
                          placeholder="••••••••"
                          value={mobilePassword}
                          onChange={(e) => setMobilePassword(e.target.value)}
                          className="h-11 w-full min-w-0 bg-transparent px-2.5 text-sm text-[#14251e] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowMobilePassword((v) => !v)}
                          aria-pressed={showMobilePassword}
                          className="mr-1.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#0a523b] hover:bg-[#f6edd8]"
                        >
                          {showMobilePassword ? (
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {showMobilePassword
                              ? dict.auth.hidePassword
                              : dict.auth.showPassword}
                          </span>
                        </button>
                      </div>
                      <div className="mt-1.5 flex justify-end">
                        <Link
                          href="/forgot-password"
                          className="rounded text-xs font-semibold text-[#9a6312] underline decoration-[#d6a343]/60 underline-offset-4 hover:text-[#064531]"
                        >
                          {dict.auth.forgotPassword}
                        </Link>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#d9a63c]/75 bg-gradient-to-r from-[#064531] via-[#09573e] to-[#064531] px-4 text-sm font-bold text-[#fff8ea] shadow-[0_10px_24px_rgba(6,69,49,0.28)] disabled:opacity-60"
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#f4bd45]" aria-hidden="true" />
                      ) : (
                        <>
                          <span>{dict.auth.partnerLogin}</span>
                          <ArrowRight className="h-4 w-4 text-[#f4bd45]" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (otpSent) void verifyPartnerOtp();
                      else void sendPartnerOtp();
                    }}
                    className="space-y-2.5"
                  >
                    <div>
                      <label
                        htmlFor="partner-mobile-otp"
                        className="block text-xs font-semibold text-[#183328]"
                      >
                        Registered Partner Mobile
                      </label>
                      <div className="mt-1 flex items-center rounded-xl border border-[#dfd1b5] bg-white px-3 focus-within:border-[#064531]">
                        <span className="mr-2 border-r border-[#e8dcc4] pr-2 text-xs font-bold text-[#183328]">
                          +91
                        </span>
                        <input
                          id="partner-mobile-otp"
                          required
                          type="tel"
                          inputMode="numeric"
                          disabled={otpSent || busy}
                          placeholder="10-digit mobile number"
                          value={phone}
                          onChange={(e) => {
                            setPhone(e.target.value.replace(/\D/g, "").slice(0, 10));
                            setOtpSent(false);
                            setOtp("");
                            setOtpChallengeId("");
                          }}
                          className="h-11 w-full min-w-0 bg-transparent text-sm text-[#14251e] outline-none disabled:text-stone-400"
                        />
                        {otpSent && (
                          <button
                            type="button"
                            onClick={() => {
                              setOtpSent(false);
                              setOtp("");
                              setOtpChallengeId("");
                              setMsg("");
                            }}
                            className="shrink-0 text-xs font-bold text-[#0a523b] underline"
                          >
                            Change
                          </button>
                        )}
                      </div>
                    </div>

                    {!otpSent && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setOtpChannel("whatsapp")}
                          className={`rounded-lg border py-1.5 text-[11px] font-bold ${
                            otpChannel === "whatsapp"
                              ? "border-[#064531] bg-[#eaf5ef] text-[#064531]"
                              : "border-[#dfd1b5] bg-white text-[#5f5446]"
                          }`}
                        >
                          WhatsApp OTP
                        </button>
                        <button
                          type="button"
                          onClick={() => setOtpChannel("sms")}
                          className={`rounded-lg border py-1.5 text-[11px] font-bold ${
                            otpChannel === "sms"
                              ? "border-[#064531] bg-[#eaf5ef] text-[#064531]"
                              : "border-[#dfd1b5] bg-white text-[#5f5446]"
                          }`}
                        >
                          SMS OTP
                        </button>
                      </div>
                    )}

                    {otpSent && (
                      <div>
                        <label
                          htmlFor="partner-otp-code"
                          className="block text-xs font-semibold text-[#183328]"
                        >
                          6-Digit Verification Code
                        </label>
                        <input
                          id="partner-otp-code"
                          required
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          value={otp}
                          onChange={(e) =>
                            setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                          }
                          placeholder="Enter 6-digit OTP"
                          className="mt-1 h-11 w-full rounded-xl border border-[#dfd1b5] bg-white px-3 text-center text-base font-bold tracking-[0.3em] text-[#14251e] outline-none focus:border-[#064531]"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={
                        busy ||
                        (!otpSent && otpCooldown > 0) ||
                        (!otpSent &&
                          otpChannel === "sms" &&
                          Boolean(otpCapabilities && !otpCapabilities.smsLoginAvailable))
                      }
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#d9a63c]/75 bg-gradient-to-r from-[#064531] via-[#09573e] to-[#064531] px-4 text-sm font-bold text-[#fff8ea] disabled:opacity-60"
                    >
                      {busy
                        ? dict.auth.pleaseWait
                        : otpSent
                          ? "Verify & Login"
                          : otpCooldown > 0
                            ? `Wait ${otpCooldown}s`
                            : "Send OTP"}
                    </button>

                    {otpSent && (
                      <button
                        type="button"
                        disabled={busy || otpCooldown > 0}
                        onClick={() => {
                          setOtp("");
                          void sendPartnerOtp();
                        }}
                        className="w-full text-center text-xs font-bold text-[#0a523b] underline disabled:opacity-45"
                      >
                        {otpCooldown > 0
                          ? `Resend OTP in ${otpCooldown}s`
                          : "Resend OTP"}
                      </button>
                    )}
                  </form>
                )}
              </div>
            )}

            {/* Subtle Divider */}
            <div className="my-2.5 flex items-center gap-3 sm:my-3">
              <div className="h-px flex-1 bg-[#e8dcc4]" />
              <span className="text-[11px] font-medium text-[#7b6c59]">or</span>
              <div className="h-px flex-1 bg-[#e8dcc4]" />
            </div>

            {/* Continue with Google */}
            <button
              type="button"
              disabled={busy}
              onClick={() => void googleLogin()}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#d9cbb0] bg-white px-4 text-sm font-semibold text-[#1c2b23] shadow-xs transition-all duration-200 hover:border-[#c99b3b] hover:bg-[#fffaf0] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[#f4bd45]/50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-[#0a5c41]"
                aria-hidden="true"
              />
              <span>{dict.auth.continueWithGoogle}</span>
            </button>

            {/* Accessible Auth / Role Error Alert */}
            {msg && (
              <p
                role="alert"
                className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium break-words sm:text-sm ${
                  msgType === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-red-200 bg-red-50 text-red-800"
                }`}
              >
                {msg}
              </p>
            )}

            {/* Apply for Partner Account & Retail Customer Login */}
            <div className="mt-3 space-y-2 border-t border-[#ede1ca] pt-3 text-center sm:mt-3.5 sm:pt-3.5">
              <Link
                href="/partner-register"
                className="group flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#064531]/20 bg-[#f6f1e4] px-4 text-sm font-bold text-[#064531] transition-all duration-200 hover:border-[#c99b3b] hover:bg-[#f2e8cf] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4a038]"
              >
                <Store
                  className="h-4 w-4 shrink-0 text-[#a36a14]"
                  aria-hidden="true"
                />
                <span>{dict.partner.partnerRegistrationLink}</span>
              </Link>

              <p className="text-xs text-[#5d4f3f]">
                <Link
                  href="/login"
                  className="rounded font-semibold text-[#0a523b] underline decoration-[#0a523b]/40 underline-offset-4 transition-colors duration-150 hover:text-[#9a6312] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4a038]"
                >
                  {dict.auth.backToRetailLogin}
                </Link>
              </p>
            </div>
          </section>
        </main>

        {/* Quiet Heritage Footer Line */}
        <footer className="mx-auto w-full max-w-6xl px-4 py-2 text-center text-[11px] text-[#b8cabf] sm:px-8 sm:text-xs">
          <span>SWAMY FOODS</span>
          <span aria-hidden="true" className="mx-1.5 text-[#f4bd45]/60">
            ·
          </span>
          <span>Madugula Halwa Marketplace</span>
          <span aria-hidden="true" className="mx-1.5 text-[#f4bd45]/60">
            ·
          </span>
          <span>Business Partner Portal</span>
        </footer>
      </div>
    </div>
  );
}

export default function PartnerLogin() {
  return (
    <Suspense
      fallback={
        <main className="sf-partner-backdrop flex min-h-[100dvh] items-center justify-center p-4 text-[#fff8ea]">
          <div className="flex items-center gap-2.5 text-sm font-semibold">
            <Loader2 className="h-4 w-4 animate-spin text-[#f4bd45]" />
            <span>Loading Business Partner Portal…</span>
          </div>
        </main>
      }
    >
      <PartnerLoginContent />
    </Suspense>
  );
}
