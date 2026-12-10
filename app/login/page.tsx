"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import {
  getDefaultRouteForRole,
  sanitizeOAuthNextParam,
  sanitizeRedirectPath,
} from "@/lib/auth-helpers";

type LoginMethod = "email" | "mobile_password" | "mobile_otp";
type LoginMode = "email" | "mobile";
type MobileAuthMode = "password" | "otp";
type OtpChannel = "whatsapp" | "sms";

type OtpCapabilities = {
  whatsappAvailable: boolean;
  smsConfigured: boolean;
  smsLoginAvailable: boolean;
  preferredLoginChannel: OtpChannel | null;
  smsStatusNotice: string;
};

async function trackLoginEvent(
  eventType: "login_success" | "login_failed",
  method: LoginMethod,
  reason?: string
) {
  try {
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
        event_type: eventType,
        route: "/login",
        details: { method, ...(reason ? { reason } : {}) },
      }),
    });
  } catch (error) {
    console.error("Login analytics failed:", error);
  }
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { dict } = useLanguage();
  const {
    initialized,
    loading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    refreshAuth,
  } = useAuth();

  const [mode, setMode] = useState<LoginMode>("mobile");
  const [mobileAuthMode, setMobileAuthMode] = useState<MobileAuthMode>("password");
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
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState<"error" | "success">("error");
  const [darkMode, setDarkMode] = useState(true);

  const requestedNext = searchParams.get("next");

  useEffect(() => {
    if (!initialized || loading || !roleResolved || !isAuthenticated || !role) {
      return;
    }

    if (role === "business_partner" && !isActive) {
      router.replace("/partner");
      return;
    }

    if (role === "admin" && !isActive) {
      notify("Your administrator account is inactive. Please contact support.");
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
    loading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    requestedNext,
    router,
  ]);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const savedTheme = window.localStorage.getItem("swamy-foods-login-theme");
        if (savedTheme === "light") setDarkMode(false);
        else if (savedTheme === "dark") setDarkMode(true);
      } catch {
        // Keep the default theme if browser storage is unavailable.
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/auth/otp/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.ok) return;
        const caps: OtpCapabilities = {
          whatsappAvailable: Boolean(data.whatsappAvailable),
          smsConfigured: Boolean(data.smsConfigured),
          smsLoginAvailable: Boolean(data.smsLoginAvailable),
          preferredLoginChannel:
            data.preferredLoginChannel === "sms" || data.preferredLoginChannel === "whatsapp"
              ? data.preferredLoginChannel
              : null,
          smsStatusNotice: String(data.smsStatusNotice || ""),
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
    const timer = window.setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpCooldown]);

  function toggleTheme() {
    setDarkMode((current) => {
      const next = !current;
      try {
        window.localStorage.setItem("swamy-foods-login-theme", next ? "dark" : "light");
      } catch {
        // Theme still changes for the current page if storage is unavailable.
      }
      return next;
    });
  }

  function notify(text: string, type: "error" | "success" = "error") {
    setMessage(text);
    setMessageType(type);
  }

  function cleanPhone(value: string) {
    const digits = value.replace(/\D/g, "");
    if (digits.startsWith("91") && digits.length === 12) {
      return `+${digits}`;
    }
    if (digits.length === 10) {
      return `+91${digits}`;
    }
    return value.trim().startsWith("+") ? value.trim() : `+${digits}`;
  }

  async function eventLogin(method: LoginMethod) {
    const synced = await refreshAuth();

    if (!synced.authenticated) {
      await trackLoginEvent("login_failed", method, "user_verification_failed");
      notify(dict.errors.loginFailed);
      return;
    }

    if (!synced.roleResolved || !synced.role) {
      await trackLoginEvent("login_failed", method, "role_verification_failed");
      notify(
        synced.profileError ||
          "Could not verify your account role. Please try signing in again."
      );
      return;
    }

    if (synced.role === "business_partner" && !synced.isActive) {
      await trackLoginEvent("login_failed", method, "partner_pending_approval");
      notify(dict.partner.pendingApprovalNote);
      return;
    }

    if (synced.role === "admin" && !synced.isActive) {
      await trackLoginEvent("login_failed", method, "admin_inactive");
      notify("Your administrator account is inactive. Please contact support.");
      return;
    }

    await trackLoginEvent("login_success", method);

    // Non-blocking WhatsApp opt-in login alert & one-time referrer first-login check
    void supabase.auth.getSession().then(({ data }) => {
      if (!data.session?.access_token) return;
      void fetch("/api/auth/whatsapp-events", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({ action: "login_success" }),
      }).catch(() => {});
    });

    const defaultDest = getDefaultRouteForRole(synced.role, synced.isActive);
    const destination = sanitizeRedirectPath(
      requestedNext,
      synced.role,
      synced.isActive,
      defaultDest
    );

    router.replace(destination);
  }

  async function emailLogin(e: FormEvent<HTMLFormElement>) {

    e.preventDefault();

    if (busy) return;

    setBusy(true);

    setMessage("");

    try {

      const { error } = await supabase.auth.signInWithPassword({

        email: email.trim(),

        password,

      });

      if (error) {

        await trackLoginEvent("login_failed", "email", "authentication_failed");

        notify(error.message);

        return;

      }

      await eventLogin("email");

    } catch {

      notify(dict.errors.loginFailed);

    } finally {

      setBusy(false);

    }

  }

  async function mobilePasswordLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;

    const normalizedPhone = cleanPhone(phone);
    if (!/^\+91[6-9]\d{9}$/.test(normalizedPhone)) {
      notify(dict.errors.invalidPhone);
      return;
    }

    if (!mobilePassword) {
      notify("Please enter your password.");
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const res = await fetch("/api/auth/login/mobile-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: normalizedPhone,
          password: mobilePassword,
          portal: "customer",
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.ok || !json.session?.access_token || !json.session?.refresh_token) {
        await trackLoginEvent("login_failed", "mobile_password", "authentication_failed");
        notify(json.error || "Invalid mobile number or password.");
        return;
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: json.session.access_token,
        refresh_token: json.session.refresh_token,
      });

      if (sessionError) {
        await trackLoginEvent("login_failed", "mobile_password", "session_init_failed");
        notify(sessionError.message || dict.errors.loginFailed);
        return;
      }

      await eventLogin("mobile_password");
    } catch {
      notify(dict.errors.loginFailed);
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp() {
    if (busy || otpCooldown > 0) return;

    const normalizedPhone = cleanPhone(phone);
    if (!/^\+91[6-9]\d{9}$/.test(normalizedPhone)) {
      notify(dict.errors.invalidPhone);
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const res = await fetch("/api/auth/login/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_otp",
          phone: normalizedPhone,
          channel: otpChannel,
          portal: "customer",
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.ok) {
        if (json.retryAfterSeconds) {
          setOtpCooldown(Number(json.retryAfterSeconds));
        }
        notify(json.error || "Unable to send verification code.");
        return;
      }

      setPhone(normalizedPhone);
      setOtpChallengeId(String(json.challengeId || ""));
      setSent(true);
      setOtpCooldown(60);
      notify(
        json.message ||
          (otpChannel === "sms"
            ? "If an active account matches this number, a 6-digit SMS OTP has been queued."
            : "If an active account matches this number, a 6-digit WhatsApp OTP has been queued."),
        "success"
      );
    } catch {
      notify(dict.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp() {
    if (busy) return;

    const normalizedPhone = cleanPhone(phone);
    if (!/^\+91[6-9]\d{9}$/.test(normalizedPhone)) {
      notify(dict.errors.invalidPhone);
      return;
    }

    if (!/^\d{6}$/.test(otp.trim())) {
      notify(dict.errors.invalidOtp);
      return;
    }

    if (!otpChallengeId) {
      notify("Please request an OTP first.");
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const res = await fetch("/api/auth/login/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_otp",
          challengeId: otpChallengeId,
          phone: normalizedPhone,
          otp: otp.trim(),
          portal: "customer",
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.ok || !json.session?.access_token || !json.session?.refresh_token) {
        await trackLoginEvent("login_failed", "mobile_otp", "otp_verification_failed");
        notify(json.error || dict.errors.invalidOtp);
        return;
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: json.session.access_token,
        refresh_token: json.session.refresh_token,
      });

      if (sessionError) {
        await trackLoginEvent("login_failed", "mobile_otp", "session_init_failed");
        notify(sessionError.message || dict.errors.loginFailed);
        return;
      }

      await eventLogin("mobile_otp");
    } catch {
      notify(dict.errors.invalidOtp);
    } finally {
      setBusy(false);
    }
  }

  async function googleLogin() {
    if (busy) return;
    setMessage("");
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
        notify(error.message);
        setBusy(false);
      }
    } catch {
      notify(dict.errors.loginFailed);
      setBusy(false);
    }
  }

  return (

    <main className={`sf-login ${darkMode ? "sf-theme-dark" : "sf-theme-light"}`}>

      <div className="sf-background" />

      <header className="sf-header">

        <Link href="/" className="sf-brand" aria-label="Swamy Foods Home">
          <img
            className="sf-brand-image"
            src="/swamy-foods-logo.png"
            alt="Swamy Foods — Madugula Halwa"
          />
        </Link>

        <div className="sf-header-actions">
          <LanguageSelector variant="compact" />
          <button
            type="button"
            className="sf-theme-toggle"
            onClick={toggleTheme}
            aria-label={darkMode ? dict.common.lightMode : dict.common.darkMode}
            aria-pressed={!darkMode}
            title={darkMode ? dict.common.lightMode : dict.common.darkMode}
          >
            <span className="sf-theme-toggle-icon" aria-hidden="true">{darkMode ? "☀" : "☾"}</span>
            <span className="sf-theme-toggle-label">{darkMode ? dict.common.lightMode : dict.common.darkMode}</span>
          </button>
          <Link href="/shop" className="sf-explore">
            {dict.account.exploreShop} <span>↗</span>
          </Link>
        </div>

      </header>

      <div className="sf-layout">

        <section className="sf-hero">

          <div className="sf-eyebrow">

            <span className="sf-dot" />

            {dict.auth.heroEyebrow}

          </div>

          <p className="sf-heritage">{dict.auth.heroHeritage}</p>

          <h1>

            {dict.auth.heroHeadline1}

            <br />

            {dict.auth.heroHeadline2}

            <br />

            <span>{dict.auth.heroHeadline3}</span>

            <br />

            <span>{dict.auth.heroHeadline4}</span>

          </h1>

          <p className="sf-description">

            {dict.auth.heroDescription}

          </p>

          <div className="sf-hero-actions">

            <Link href="/shop" className="sf-gold-button">

              {dict.auth.exploreCollection} <span>→</span>

            </Link>

            <Link href="/#our-story" className="sf-story-button">

              {dict.auth.ourStory}

            </Link>

          </div>

          <div className="sf-features">

            <div>

              <span>✿</span>

              <strong>{dict.auth.featureTraditional}</strong>

              <small>{dict.auth.featureRecipe}</small>

            </div>

            <div>

              <span>♧</span>

              <strong>{dict.auth.featureCarefully}</strong>

              <small>{dict.auth.featurePacked}</small>

            </div>

            <div>

              <span>♙</span>

              <strong>{dict.auth.featureGiftingLabel}</strong>

              <small>{dict.auth.featureGifting}</small>

            </div>

            <div>

              <span>♧</span>

              <strong>{dict.auth.featurePanIndia}</strong>

              <small>{dict.auth.featureDelivery}</small>

            </div>

          </div>

          <div className="sf-hero-bottom">

            <span className="sf-bottom-seal">SF</span>

            <div>

              <strong>{dict.auth.heroBottomTitle}</strong>

              <small>{dict.auth.heroBottomSubtitle}</small>

            </div>

          </div>

        </section>

        <section className="sf-auth-card">

          <div className="sf-card-topline" />

          <div className="sf-card-heading">

            <div className="sf-logo-mark">
              <img src="/swamy-foods-logo.png" alt={dict.common.brandName} />
            </div>

            <p className="sf-card-kicker">{dict.common.brandSubName}</p>

            <h2>{dict.auth.welcomeBack}</h2>

            <p>{dict.auth.signInSubtitle}</p>

          </div>

          <div className="sf-account-types">

            <div className="sf-account-active">

              <span>🛒</span>

              <span>

                <strong>{dict.auth.customerLogin}</strong>

                <small>{dict.auth.buyProducts}</small>

              </span>

            </div>

            <Link href="/partner-login" className="sf-account-option">

              <span>🏪</span>

              <span>

                <strong>{dict.auth.businessPartner}</strong>

                <small>{dict.auth.sellWithUs}</small>

              </span>

            </Link>

          </div>

          <div className="sf-benefits">

            <span><b>✓</b> {dict.auth.benefit1}</span>

            <span><b>✓</b> {dict.auth.benefit2}</span>

            <span><b>✓</b> {dict.auth.benefit3}</span>

          </div>

          <div className="sf-method-tabs">

            <button

              type="button"

              onClick={() => {

                setMode("mobile");

                setMessage("");

              }}

              className={mode === "mobile" ? "selected" : ""}

            >

              <span>▯</span> {dict.auth.mobileTab}

            </button>

            <button

              type="button"

              onClick={() => {

                setMode("email");

                setMessage("");

              }}

              className={mode === "email" ? "selected" : ""}

            >

              <span>✉</span> {dict.auth.emailTab}

            </button>

          </div>

          {mode === "mobile" ? (
            <div className="sf-mobile-panel">
              {/* Clear segmented switcher between Password Login and OTP Login */}
              <div
                className="sf-mobile-subtabs"
                role="tablist"
                aria-label="Mobile login method"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileAuthMode === "password"}
                  className={mobileAuthMode === "password" ? "selected" : ""}
                  onClick={() => {
                    setMobileAuthMode("password");
                    setMessage("");
                  }}
                >
                  Login with Password
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileAuthMode === "otp"}
                  className={mobileAuthMode === "otp" ? "selected" : ""}
                  onClick={() => {
                    setMobileAuthMode("otp");
                    setMessage("");
                  }}
                >
                  Login with OTP
                </button>
              </div>

              {mobileAuthMode === "password" ? (
                <form className="sf-form" onSubmit={mobilePasswordLogin}>
                  <div className="sf-label-row">
                    <label htmlFor="sf-phone">{dict.auth.mobileLabel}</label>
                    <span>Registered mobile number</span>
                  </div>

                  <div className="sf-input-wrap">
                    <span className="sf-country" aria-label="India country code">
                      <span className="sf-flag" role="img" aria-label="India flag">
                        <i />
                        <i />
                        <i />
                      </span>
                      <b>+91</b>
                    </span>

                    <input
                      id="sf-phone"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      placeholder={dict.auth.mobilePlaceholder}
                      value={phone.replace(/^\+91/, "")}
                      onChange={(e) => {
                        setPhone(e.target.value.replace(/\D/g, "").slice(0, 10));
                        setSent(false);
                        setOtp("");
                        setOtpChallengeId("");
                      }}
                      disabled={busy}
                      required
                    />
                  </div>

                  <div className="sf-label-row sf-password-label">
                    <label htmlFor="sf-mobile-password">{dict.auth.passwordLabel}</label>
                  </div>

                  <div className="sf-input-wrap">
                    <span className="sf-input-icon" aria-hidden="true">
                      🔒
                    </span>

                    <input
                      id="sf-mobile-password"
                      type={showMobilePassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder={dict.auth.passwordPlaceholder}
                      value={mobilePassword}
                      onChange={(e) => setMobilePassword(e.target.value)}
                      disabled={busy}
                      required
                    />

                    <button
                      type="button"
                      className="sf-change"
                      aria-label={
                        showMobilePassword
                          ? dict.auth.hidePassword
                          : dict.auth.showPassword
                      }
                      aria-pressed={showMobilePassword}
                      onClick={() => setShowMobilePassword((v) => !v)}
                    >
                      {showMobilePassword
                        ? dict.auth.hidePassword
                        : dict.auth.showPassword}
                    </button>
                  </div>

                  {/* Forgot Password link directly below password field */}
                  <div className="sf-forgot-row">
                    <Link href="/forgot-password" className="sf-forgot-link">
                      {dict.auth.forgotPassword}
                    </Link>
                  </div>

                  <button className="sf-primary-button" type="submit" disabled={busy}>
                    {busy ? dict.auth.pleaseWait : "Login"}
                    <span>→</span>
                  </button>
                </form>
              ) : (
                <form
                  className="sf-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (sent) void verifyOtp();
                    else void sendOtp();
                  }}
                >
                  <div className="sf-label-row">
                    <label htmlFor="sf-phone-otp">{dict.auth.mobileLabel}</label>
                    <span>
                      {sent ? "Enter 6-digit verification code" : "One-time code sign in"}
                    </span>
                  </div>

                  <div className="sf-input-wrap">
                    <span className="sf-country" aria-label="India country code">
                      <span className="sf-flag" role="img" aria-label="India flag">
                        <i />
                        <i />
                        <i />
                      </span>
                      <b>+91</b>
                    </span>

                    <input
                      id="sf-phone-otp"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      placeholder={dict.auth.mobilePlaceholder}
                      value={phone.replace(/^\+91/, "")}
                      onChange={(e) => {
                        setPhone(e.target.value.replace(/\D/g, "").slice(0, 10));
                        setSent(false);
                        setOtp("");
                        setOtpChallengeId("");
                      }}
                      disabled={sent || busy}
                      required
                    />

                    {sent && (
                      <button
                        type="button"
                        className="sf-change"
                        onClick={() => {
                          setSent(false);
                          setOtp("");
                          setOtpChallengeId("");
                          setMessage("");
                        }}
                      >
                        {dict.auth.changePhone}
                      </button>
                    )}
                  </div>

                  {!sent && (
                    <div className="sf-otp-channel-wrap">
                      <div className="sf-otp-channel-row" role="radiogroup" aria-label="OTP delivery channel">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={otpChannel === "whatsapp"}
                          className={otpChannel === "whatsapp" ? "selected" : ""}
                          onClick={() => {
                            setOtpChannel("whatsapp");
                            setMessage("");
                          }}
                        >
                          WhatsApp OTP
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={otpChannel === "sms"}
                          className={otpChannel === "sms" ? "selected" : ""}
                          onClick={() => {
                            setOtpChannel("sms");
                            setMessage("");
                          }}
                        >
                          SMS OTP
                        </button>
                      </div>
                      {otpChannel === "sms" &&
                        otpCapabilities &&
                        !otpCapabilities.smsLoginAvailable && (
                          <p className="sf-otp-channel-hint">
                            SMS OTP awaits official MSGINFO SMS &amp; TRAI DLT setup. Use WhatsApp OTP or Login with Password.
                          </p>
                        )}
                    </div>
                  )}

                  {sent && (
                    <label className="sf-otp-label" htmlFor="sf-otp">
                      {dict.auth.otpLabel}
                      <input
                        id="sf-otp"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder={dict.auth.otpPlaceholder}
                        value={otp}
                        onChange={(e) =>
                          setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                        }
                        required
                      />
                    </label>
                  )}

                  <button
                    className="sf-primary-button"
                    type="submit"
                    disabled={
                      busy ||
                      (!sent && otpCooldown > 0) ||
                      (!sent &&
                        otpChannel === "sms" &&
                        Boolean(otpCapabilities && !otpCapabilities.smsLoginAvailable))
                    }
                  >
                    {busy
                      ? dict.auth.pleaseWait
                      : sent
                        ? "Verify & Login"
                        : otpCooldown > 0
                          ? `Wait ${otpCooldown}s`
                          : dict.auth.sendOtp}
                    <span>→</span>
                  </button>

                  {sent && (
                    <button
                      type="button"
                      className="sf-resend"
                      disabled={busy || otpCooldown > 0}
                      onClick={() => {
                        setOtp("");
                        setMessage("");
                        void sendOtp();
                      }}
                    >
                      {otpCooldown > 0
                        ? `Resend OTP in ${otpCooldown}s`
                        : dict.auth.resendOtp}
                    </button>
                  )}
                </form>
              )}
            </div>
          ) : (
            <form className="sf-form" onSubmit={emailLogin}>
              <label className="sf-field-label" htmlFor="sf-email">
                {dict.auth.emailLabel}
              </label>

              <div className="sf-input-wrap">
                <span className="sf-input-icon">✉</span>

                <input
                  id="sf-email"
                  type="email"
                  autoComplete="username"
                  placeholder={dict.auth.emailPlaceholder}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="sf-label-row sf-password-label">
                <label htmlFor="sf-password">{dict.auth.passwordLabel}</label>
              </div>

              <div className="sf-input-wrap">
                <span className="sf-input-icon" aria-hidden="true">
                  🔒
                </span>

                <input
                  id="sf-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder={dict.auth.passwordPlaceholder}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />

                <button
                  type="button"
                  className="sf-change"
                  aria-label={
                    showPassword ? dict.auth.hidePassword : dict.auth.showPassword
                  }
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? dict.auth.hidePassword : dict.auth.showPassword}
                </button>
              </div>

              <div className="sf-forgot-row">
                <Link href="/forgot-password" className="sf-forgot-link">
                  {dict.auth.forgotPassword}
                </Link>
              </div>

              <button className="sf-primary-button" type="submit" disabled={busy}>
                {busy ? dict.auth.pleaseWait : dict.auth.loginWithEmail}
                <span>→</span>
              </button>
            </form>
          )}

          {message && (

            <p

              role="alert"

              aria-live="polite"

              className={`sf-message ${messageType === "success" ? "success" : ""}`}

            >

              {message}

            </p>

          )}

          <div className="sf-divider"><span>{dict.auth.orContinueWith}</span></div>

          <button

            type="button"

            className="sf-google-button"

            onClick={() => void googleLogin()}

            disabled={busy}

          >

            <span className="sf-google-g" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="22" height="22" role="img" aria-label="Google">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 3.23 13.22l7.98 6.19C13.1 13.72 18.11 9.5 24 9.5Z" transform="translate(0 5)"/>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.76 7.18l7.73 6C44.42 37.86 46.98 31.78 46.98 24.55Z"/>
                <path fill="#FBBC05" d="M10.62 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a23.9 23.9 0 0 0 0 21.56l7.98-6.19Z" transform="translate(0 0)"/>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.14 1.44-4.88 2.3-8.18 2.3-5.89 0-10.9-4.22-12.79-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/>
              </svg>
            </span>

            <strong>{dict.auth.continueWithGoogle}</strong>

            <span className="sf-chevron">›</span>

          </button>

          <div className="sf-create-account">

            <div className="sf-create-icon">♙</div>

            <div className="sf-create-copy">

              <strong>{dict.auth.newToSwamy}</strong>

              <p>{dict.auth.createAccountPrompt}</p>

            </div>

            <Link
              href={
                requestedNext
                  ? `/register?next=${encodeURIComponent(requestedNext)}`
                  : "/register"
              }
              className="sf-create-link"
            >
              {dict.auth.createAccountButton} <span>→</span>
            </Link>

          </div>

          <div className="sf-business-box">

            <div className="sf-business-heading">

              <span className="sf-store-icon">🏪</span>

              <div>

                <strong>{dict.auth.forBusinessPartners}</strong>

                <small>{dict.auth.partnerSubtitle}</small>

              </div>

            </div>

            <div className="sf-business-actions">

              <Link href="/partner-login" className="sf-partner-login">

                {dict.auth.partnerLogin} <span>→</span>

              </Link>

              <Link href="/partner-register" className="sf-partner-signup">

                {dict.auth.partnerSignup} <span>→</span>

              </Link>

            </div>

          </div>

          <p className="sf-security-note">

            {dict.auth.securityNote}

          </p>

        </section>

      </div>

      <footer className="sf-footer">

        <span>{dict.common.brandName}</span>

        <span>{dict.auth.heroHeritage}</span>

        <Link href="/">{dict.common.backToHome} ↗</Link>

      </footer>

      <style jsx>{`

        .sf-login {

          --green: #07583f;

          --green-dark: #043a2b;

          --gold: #e8b84e;

          --cream: #fffaf0;

          min-height: 100vh;

          position: relative;

          overflow: hidden;

          isolation: isolate;

          background: #063e2c;

          color: #fff;

          font-family: Arial, Helvetica, sans-serif;

        }

        .sf-background {

          position: absolute;

          inset: 0;

          z-index: -2;

          background:

            linear-gradient(90deg, rgba(2, 39, 28, .42) 0%, rgba(3, 62, 43, .28) 43%, rgba(4, 45, 31, .20) 100%),

            url("/halwa-heritage-hero.webp")

            center / cover no-repeat;

          transform: scale(1.02);

        }

        .sf-login::before,

        .sf-login::after {

          content: "";

          position: absolute;

          z-index: -1;

          width: 420px;

          height: 420px;

          border: 1px solid rgba(239, 198, 93, .17);

          border-radius: 50%;

          pointer-events: none;

        }

        .sf-login::before { top: -280px; left: -150px; }

        .sf-login::after { bottom: -280px; right: -130px; }

        .sf-header {

          min-height: 76px;

          padding: 15px clamp(18px, 4vw, 64px);

          display: flex;

          align-items: center;

          justify-content: space-between;

          gap: 18px;

          border-bottom: 1px solid rgba(255,255,255,.13);

          background: rgba(0, 31, 22, .22);

          backdrop-filter: blur(14px);

        }

        .sf-brand {
          display: flex !important;
          flex-direction: row !important;
          flex-wrap: nowrap !important;
          align-items: center !important;
          justify-content: flex-start;
          gap: 11px;
          min-width: 0;
          color: #fff;
          text-decoration: none;
        }

        .sf-brand-copy {
          display: flex !important;
          flex-direction: column !important;
          align-items: flex-start !important;
          justify-content: center;
          flex: 0 0 auto;
          min-width: 0;
          line-height: 1.2;
        }

        .sf-brand-icon {

          width: 43px;

          height: 43px;

          display: grid;

          place-items: center;

          border-radius: 13px;

          background: #fffaf0;

          color: var(--green);

          font-size: 23px;

          box-shadow: 0 4px 18px rgba(0,0,0,.13);

        }

        .sf-brand-copy > strong {
          display: block !important;
          margin: 0 !important;
          padding: 0 !important;
          font-size: 15px;
          line-height: 1.25;
          letter-spacing: .12em;
          white-space: nowrap;
        }

        .sf-brand-copy > small {
          display: block !important;
          margin: 4px 0 0 !important;
          padding: 0 !important;
          color: #f5d779;
          font-size: 9px;
          line-height: 1.4;
          font-weight: 800;
          letter-spacing: .2em;
          white-space: nowrap;
        }

        .sf-explore {

          padding: 11px 17px;

          border: 1px solid rgba(255,255,255,.38);

          border-radius: 999px;

          color: #fff;

          text-decoration: none;

          font-size: 12px;

          font-weight: 700;

          transition: background .2s, transform .2s;

        }

        .sf-explore:hover { background: rgba(255,255,255,.12); transform: translateY(-1px); }

        .sf-layout {

          width: min(1420px, 100%);

          margin: 0 auto;

          padding: clamp(22px, 4vw, 56px) clamp(16px, 4vw, 58px);

          display: grid;

          grid-template-columns: minmax(0, 1fr) minmax(400px, 490px);

          align-items: center;

          gap: clamp(28px, 5vw, 76px);

        }

        .sf-hero { padding: 12px 0 20px; }

        .sf-eyebrow {

          width: fit-content;

          display: flex;

          align-items: center;

          gap: 9px;

          padding: 9px 14px;

          border: 1px solid rgba(245, 210, 112, .5);

          border-radius: 999px;

          background: rgba(255,255,255,.07);

          color: #ffe19a;

          font-size: 10px;

          font-weight: 800;

          letter-spacing: .18em;

        }

        .sf-dot {

          width: 7px;

          height: 7px;

          border-radius: 50%;

          background: #f7c849;

          box-shadow: 0 0 12px rgba(247,200,73,.8);

        }

        .sf-heritage {

          margin: 29px 0 10px;

          color: #f5d779;

          font-size: 11px;

          letter-spacing: .35em;

          font-weight: 800;

        }

        .sf-hero h1 {

          margin: 0;

          font-family: Georgia, "Times New Roman", serif;

          font-size: clamp(40px, 5.1vw, 76px);

          line-height: .99;

          letter-spacing: -.045em;

          font-weight: 700;

          text-wrap: balance;

          text-shadow: 0 4px 30px rgba(0,0,0,.18);

        }

        .sf-hero h1 span { color: #f7d778; }

        .sf-description {

          max-width: 570px;

          margin: 22px 0 0;

          color: rgba(255,255,255,.84);

          font-size: 15px;

          line-height: 1.85;

        }

        .sf-hero-actions {

          display: flex;

          flex-wrap: wrap;

          gap: 12px;

          margin-top: 25px;

        }

        .sf-gold-button,

        .sf-story-button {

          min-height: 46px;

          display: inline-flex;

          align-items: center;

          justify-content: center;

          gap: 14px;

          padding: 0 21px;

          border-radius: 999px;

          text-decoration: none;

          font-size: 12px;

          font-weight: 800;

          transition: transform .2s, box-shadow .2s;

        }

        .sf-gold-button {

          background: linear-gradient(135deg, #ffe39a, #e9b83e);

          color: #173b2c;

          box-shadow: 0 9px 26px rgba(0,0,0,.13);

        }

        .sf-story-button {

          border: 1px solid rgba(255,255,255,.42);

          color: #fff;

          background: rgba(255,255,255,.05);

        }

        .sf-gold-button:hover,

        .sf-story-button:hover { transform: translateY(-2px); }

        .sf-features {

          display: grid;

          grid-template-columns: repeat(4, minmax(0, 1fr));

          gap: 10px;

          max-width: 630px;

          margin-top: 37px;

          padding-top: 24px;

          border-top: 1px solid rgba(255,255,255,.18);

        }

        .sf-features > div {

          display: flex;

          flex-direction: column;

          gap: 5px;

          color: rgba(255,255,255,.86);

          font-size: 11px;

        }

        .sf-features > div + div {

          padding-left: 12px;

          border-left: 1px solid rgba(255,255,255,.15);

        }

        .sf-features span {

          margin-bottom: 3px;

          color: #f4d474;

          font-size: 25px;

        }

        .sf-features strong { color: #fff; font-size: 11px; }

        .sf-features small { color: rgba(255,255,255,.72); font-size: 11px; }

        .sf-hero-bottom {

          display: flex;

          align-items: center;

          gap: 12px;

          margin-top: 35px;

        }

        .sf-bottom-seal {

          width: 42px;

          height: 42px;

          display: grid;

          place-items: center;

          flex-shrink: 0;

          border: 1px solid #d7b65b;

          border-radius: 50%;

          color: #f6d982;

          font-family: Georgia, serif;

          font-weight: 800;

        }

        .sf-hero-bottom strong,

        .sf-hero-bottom small { display: block; }

        .sf-hero-bottom strong { font-size: 12px; }

        .sf-hero-bottom small { margin-top: 5px; color: rgba(255,255,255,.67); font-size: 11px; }

        .sf-auth-card {

          position: relative;

          overflow: hidden;

          padding: 30px;

          border: 1px solid rgba(255,255,255,.8);

          border-radius: 28px;

          background: rgba(255, 253, 247, .97);

          color: #20362d;

          box-shadow: 0 28px 90px rgba(0,0,0,.3), 0 0 0 6px rgba(255,255,255,.035);

        }

        .sf-card-topline {

          position: absolute;

          top: 0;

          left: 0;

          right: 0;

          height: 4px;

          background: linear-gradient(90deg, #0c6a48, #e7b83e, #0c6a48);

        }

        .sf-card-heading { text-align: center; }

        .sf-logo-mark {

          width: 47px;

          height: 47px;

          display: grid;

          place-items: center;

          margin: 0 auto 9px;

          border: 1px solid #ecd18b;

          border-radius: 15px;

          background: #fffaf0;

          font-size: 22px;

          box-shadow: 0 5px 15px rgba(73,52,9,.07);

        }

        .sf-card-kicker {

          margin: 0;

          color: #a9551e;

          font-size: 9px;

          font-weight: 900;

          letter-spacing: .28em;

        }

        .sf-card-heading h2 {

          margin: 11px 0 5px;

          color: #093f2f;

          font-family: Georgia, "Times New Roman", serif;

          font-size: clamp(29px, 3vw, 37px);

          letter-spacing: -.035em;

        }

        .sf-card-heading > p:last-child {

          margin: 0;

          color: #77756f;

          font-size: 12px;

          line-height: 1.6;

        }

        .sf-account-types {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          align-items: stretch;
          gap: 10px;
          width: 100%;
          margin-top: 24px;
        }

        .sf-account-active,
        .sf-account-option {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          min-height: 66px;
          display: flex;
          align-items: center;
          justify-content: flex-start;
          gap: 9px;
          padding: 11px 12px;
          border: 1px solid #e8e7e0;
          border-radius: 13px;
          text-decoration: none;
          text-align: left;
          overflow-wrap: anywhere;
          transition: transform .2s, border-color .2s, box-shadow .2s;
        }

        .sf-account-active {
          border-color: #07583f;
          background: linear-gradient(135deg, #096344, #034b35);
          color: #fff;
          box-shadow: 0 5px 13px rgba(5,88,63,.16);
        }

        .sf-account-option {
          background: #f5f4ef;
          color: #2c493b;
        }

        .sf-account-option:hover {
          transform: translateY(-1px);
          border-color: #0b7651;
          box-shadow: 0 5px 12px rgba(5,88,63,.08);
        }

        .sf-account-active > span:first-child,
        .sf-account-option > span:first-child {
          flex: 0 0 25px;
          width: 25px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 20px;
          line-height: 1;
        }

        .sf-account-active > span:last-child,
        .sf-account-option > span:last-child {
          display: block;
          flex: 1 1 auto;
          min-width: 0;
        }

        .sf-account-active strong,
        .sf-account-option strong {
          display: block;
          font-size: 11px;
          font-weight: 800;
          line-height: 1.35;
          overflow-wrap: anywhere;
        }

        .sf-account-active small,
        .sf-account-option small {
          display: block;
          margin-top: 4px;
          font-size: 10px;
          line-height: 1.35;
          opacity: .86;
          overflow-wrap: anywhere;
        }

        .sf-benefits {

          display: grid;

          gap: 10px;

          margin-top: 15px;

          padding: 15px;

          border: 1px solid #e5ead8;

          border-radius: 14px;

          background: linear-gradient(120deg, #f1f7e9, #faf9ef);

        }

        .sf-benefits span {

          display: flex;

          align-items: center;

          gap: 9px;

          color: #315343;

          font-size: 11px;

        }

        .sf-benefits b {

          width: 17px;

          height: 17px;

          display: grid;

          place-items: center;

          border-radius: 50%;

          background: #dbecc7;

          color: #176343;

          font-size: 10px;

        }

        .sf-method-tabs {

          display: grid;

          grid-template-columns: 1fr 1fr;

          gap: 4px;

          margin-top: 20px;

          padding: 4px;

          border-radius: 13px;

          background: #f0f0eb;

        }

        .sf-method-tabs button {

          min-height: 39px;

          border: 0;

          border-radius: 10px;

          background: transparent;

          color: #686c67;

          font-size: 11px;

          font-weight: 700;

          cursor: pointer;

          transition: background .2s, color .2s;

        }

        .sf-method-tabs button span { margin-right: 5px; font-size: 14px; }

        .sf-method-tabs button.selected {

          background: #fff;

          color: #07583f;

          box-shadow: 0 2px 8px rgba(0,0,0,.07);

        }

        .sf-mobile-panel {
          margin-top: 12px;
        }

        .sf-mobile-subtabs {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 6px;
          padding: 3px;
          border-radius: 11px;
          border: 1px solid #e4e1d6;
          background: #f6f4ec;
        }

        .sf-mobile-subtabs button {
          min-height: 34px;
          border: 0;
          border-radius: 8px;
          background: transparent;
          color: #556159;
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
          cursor: pointer;
          transition: background .2s, color .2s, box-shadow .2s;
        }

        .sf-mobile-subtabs button.selected {
          background: #07583f;
          color: #fff;
          box-shadow: 0 2px 6px rgba(7, 88, 63, .18);
        }

        .sf-forgot-row {
          display: flex;
          justify-content: flex-end;
          margin-top: 8px;
        }

        .sf-forgot-link {
          color: #08714e;
          font-size: 11px;
          font-weight: 700;
          text-decoration: underline;
          text-underline-offset: 3px;
        }

        .sf-forgot-link:hover {
          color: #044731;
        }

        .sf-otp-channel-wrap {
          margin-top: 10px;
        }

        .sf-otp-channel-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 6px;
        }

        .sf-otp-channel-row button {
          min-height: 32px;
          border: 1px solid #dcd9ce;
          border-radius: 9px;
          background: #faf9f4;
          color: #4b5a51;
          font-size: 10.5px;
          font-weight: 700;
          white-space: nowrap;
          cursor: pointer;
          transition: border-color .2s, background .2s, color .2s;
        }

        .sf-otp-channel-row button.selected {
          border-color: #08714e;
          background: #eaf5ef;
          color: #07583f;
        }

        .sf-otp-channel-hint {
          margin: 8px 0 0;
          padding: 8px 10px;
          border: 1px solid #f0dfb4;
          border-radius: 9px;
          background: #fff9eb;
          color: #79451a;
          font-size: 10.5px;
          line-height: 1.45;
        }

        .sf-resend:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        .sf-form { margin-top: 15px; }

        .sf-label-row {

          display: flex;

          align-items: center;

          justify-content: space-between;

          gap: 8px;

          margin-bottom: 8px;

        }

        .sf-label-row label,

        .sf-field-label {

          color: #263d32;

          font-size: 11px;

          font-weight: 800;

        }

        .sf-label-row > span,

        .sf-label-row a {

          color: #6e776f;

          font-size: 10px;

          text-decoration: none;

        }

        .sf-label-row a { color: #08714e; font-weight: 700; }

        .sf-password-label { margin-top: 16px; }

        .sf-input-wrap {

          min-height: 49px;

          display: flex;

          align-items: center;

          gap: 9px;

          padding: 0 12px;

          border: 1px solid #dcd9ce;

          border-radius: 12px;

          background: #fff;

          transition: border-color .2s, box-shadow .2s;

        }

        .sf-input-wrap:focus-within {

          border-color: #13825a;

          box-shadow: 0 0 0 3px rgba(19,130,90,.1);

        }

        .sf-input-wrap input {

          width: 100%;

          min-width: 0;

          border: 0;

          outline: 0;

          background: transparent;

          color: #253a30;

          font: inherit;

          font-size: 12px;

        }

        .sf-input-wrap input::placeholder { color: #a3a39d; }

        .sf-input-wrap input:disabled { color: #85877f; }

        .sf-country { display: flex; align-items: center; gap: 7px; white-space: nowrap; font-size: 12px; }

        .sf-country b { color: #35473c; }

        .sf-input-icon { color: #607367; font-size: 16px; }

        .sf-change {

          flex-shrink: 0;

          border: 0;

          background: transparent;

          color: #08714e;

          font-size: 10px;

          font-weight: 800;

          cursor: pointer;

        }

        .sf-otp-label {

          display: block;

          margin-top: 13px;

          color: #263d32;

          font-size: 11px;

          font-weight: 800;

        }

        .sf-otp-label input {

          width: 100%;

          box-sizing: border-box;

          margin-top: 7px;

          padding: 13px;

          border: 1px solid #dcd9ce;

          border-radius: 11px;

          outline-color: #13825a;

          background: white;

          font-size: 14px;

          letter-spacing: .25em;

        }

        .sf-primary-button {

          width: 100%;

          min-height: 49px;

          display: flex;

          align-items: center;

          justify-content: center;

          gap: 12px;

          margin-top: 13px;

          padding: 0 17px;

          border: 0;

          border-radius: 12px;

          background: linear-gradient(110deg, #08764f, #04563c);

          color: #fff;

          font-size: 12px;

          font-weight: 800;

          cursor: pointer;

          box-shadow: 0 7px 17px rgba(5,88,63,.17);

          transition: transform .2s, box-shadow .2s, opacity .2s;

        }

        .sf-primary-button span { margin-left: auto; font-size: 17px; }

        .sf-primary-button:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 10px 22px rgba(5,88,63,.23); }

        .sf-primary-button:disabled { opacity: .65; cursor: wait; }

        .sf-resend {

          display: block;

          margin: 10px auto 0;

          border: 0;

          background: transparent;

          color: #08714e;

          font-size: 11px;

          font-weight: 800;

          cursor: pointer;

        }

        .sf-message {

          margin: 12px 0 0;

          padding: 11px 12px;

          border: 1px solid #f1d6c9;

          border-radius: 10px;

          background: #fff3ed;

          color: #8b341d;

          font-size: 11px;

          line-height: 1.6;

          overflow-wrap: anywhere;

        }

        .sf-message.success {

          border-color: #cfe8d4;

          background: #edf8ef;

          color: #17613c;

        }

        .sf-divider {

          display: flex;

          align-items: center;

          gap: 12px;

          margin: 19px 0 15px;

          color: #99958c;

          font-size: 9px;

          font-weight: 800;

          letter-spacing: .18em;

          white-space: nowrap;

        }

        .sf-divider::before,

        .sf-divider::after {

          content: "";

          flex: 1;

          height: 1px;

          background: #e7e3d9;

        }

        .sf-google-button {

          width: 100%;

          min-height: 47px;

          display: flex;

          align-items: center;

          justify-content: center;

          gap: 11px;

          padding: 0 14px;

          border: 1px solid #ddd9d0;

          border-radius: 12px;

          background: #fff;

          color: #263b31;

          cursor: pointer;

          transition: border-color .2s, background .2s;

        }

        .sf-google-button:hover:not(:disabled) { border-color: #a9bdb0; background: #fcfdfb; }

        .sf-google-button:disabled { opacity: .6; cursor: wait; }

        .sf-google-button strong { font-size: 11px; }

        .sf-google-g { color: #4285f4; font-size: 22px; font-weight: 900; }

        .sf-chevron { margin-left: auto; color: #37644d; font-size: 23px; }

        .sf-create-account {

          display: grid;

          grid-template-columns: 34px minmax(0, 1fr);

          gap: 10px;

          align-items: center;

          margin-top: 17px;

          padding: 14px;

          border: 1px solid #e1ead7;

          border-radius: 14px;

          background: linear-gradient(110deg, #f0f7e8, #fbf8e9);

        }

        .sf-create-icon {

          width: 34px;

          height: 34px;

          display: grid;

          place-items: center;

          border-radius: 10px;

          background: #dfeecf;

          color: #07583f;

          font-size: 19px;

        }

        .sf-create-copy strong { color: #1c4835; font-size: 11px; }

        .sf-create-copy p { margin: 4px 0 0; color: #68756a; font-size: 10px; line-height: 1.5; }

        .sf-create-link {

          grid-column: 1 / -1;

          display: flex;

          align-items: center;

          justify-content: space-between;

          gap: 8px;

          padding: 11px 13px;

          border: 1px solid #91b89b;

          border-radius: 10px;

          color: #07583f;

          text-decoration: none;

          font-size: 11px;

          font-weight: 800;

          transition: background .2s;

        }

        .sf-create-link:hover { background: rgba(255,255,255,.8); }

        .sf-business-box {

          margin-top: 13px;

          padding: 15px;

          border: 1px solid #f0dfb4;

          border-radius: 14px;

          background: linear-gradient(130deg, #fff6df, #fffaf0);

        }

        .sf-business-heading {

          display: flex;

          align-items: center;

          gap: 10px;

          margin-bottom: 12px;

        }

        .sf-store-icon { font-size: 23px; }

        .sf-business-heading strong,

        .sf-business-heading small { display: block; }

        .sf-business-heading strong { color: #79451a; font-size: 11px; }

        .sf-business-heading small { margin-top: 4px; color: #96734e; font-size: 10px; }

        .sf-business-actions {

          display: grid;

          grid-template-columns: 1fr 1fr;

          gap: 8px;

        }

        .sf-partner-login,

        .sf-partner-signup {

          min-height: 42px;

          display: flex;

          align-items: center;

          justify-content: center;

          gap: 6px;

          padding: 8px;

          border: 1px solid #438766;

          border-radius: 10px;

          color: #07583f;

          text-decoration: none;

          text-align: center;

          font-size: 10px;

          font-weight: 800;

          transition: transform .2s, background .2s;

        }

        .sf-partner-signup {

          border-color: #d97745;

          color: #a44720;

        }

        .sf-partner-login:hover,

        .sf-partner-signup:hover { transform: translateY(-1px); background: white; }

        .sf-security-note {

          margin: 15px 0 0;

          color: #99968d;

          text-align: center;

          font-size: 9px;

        }

        .sf-footer {

          width: min(1420px, 100%);

          box-sizing: border-box;

          display: flex;

          flex-wrap: wrap;

          align-items: center;

          justify-content: space-between;

          gap: 12px;

          margin: 0 auto;

          padding: 16px clamp(18px, 4vw, 58px) 22px;

          border-top: 1px solid rgba(255,255,255,.14);

          color: rgba(255,255,255,.7);

          font-size: 10px;

        }

        .sf-footer span:first-child {

          color: #f5d779;

          font-weight: 900;

          letter-spacing: .15em;

        }

        .sf-footer a { color: #fff; text-decoration: none; }

        .sf-footer a:hover { color: #f5d779; }


        .sf-header-actions {
          display: flex !important;
          align-items: center !important;
          justify-content: flex-end !important;
          gap: 10px !important;
          min-width: 0 !important;
        }
        .sf-theme-toggle {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 8px !important;
          min-height: 42px !important;
          padding: 0 14px !important;
          border: 1px solid rgba(255,255,255,.38) !important;
          border-radius: 999px !important;
          background: rgba(0,0,0,.16) !important;
          color: #fff !important;
          font: inherit !important;
          font-size: 11px !important;
          font-weight: 800 !important;
          white-space: nowrap !important;
          cursor: pointer !important;
          transition: background .2s, border-color .2s, transform .2s !important;
        }
        .sf-theme-toggle {
          position: relative !important;
          z-index: 20 !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 8px !important;
          min-height: 40px !important;
          padding: 0 14px !important;
          visibility: visible !important;
          opacity: 1 !important;
          cursor: pointer !important;
          white-space: nowrap !important;
          flex-shrink: 0 !important;
        }
        .sf-theme-toggle:hover {
          background: rgba(255,255,255,.15) !important;
          border-color: rgba(255,255,255,.65) !important;
          transform: translateY(-1px) !important;
        }
        .sf-theme-toggle:focus-visible {
          outline: 3px solid #f5d779 !important;
          outline-offset: 3px !important;
        }
        .sf-theme-toggle-icon {
          display: inline-grid !important;
          place-items: center !important;
          width: 18px !important;
          font-size: 17px !important;
          line-height: 1 !important;
        }
        .sf-theme-toggle-label { line-height: 1 !important; }

        /* Light theme: brighten the background and switch text/card colors without changing login behavior. */
        .sf-login.sf-theme-light {
          color: #173d2e !important;
          background: #f5f2e8 !important;
        }
        .sf-theme-light .sf-background {
          background-image:
            linear-gradient(90deg, rgba(245,242,232,.48), rgba(238,246,237,.30) 52%, rgba(249,246,235,.20)),
            url("/madugula-temple-pond-golden-hour.png") !important;
        }
        .sf-theme-light .sf-theme-toggle {
          color: #064b36 !important;
          background: rgba(255,255,255,.92) !important;
          border: 1px solid rgba(6,75,54,.42) !important;
          box-shadow: 0 2px 10px rgba(0,0,0,.08) !important;
        }
        .sf-theme-light .sf-theme-toggle:hover {
          background: #ffffff !important;
          border-color: #064b36 !important;
        }
        .sf-theme-light .sf-header {
          background: rgba(255,253,247,.78) !important;
          border-bottom-color: rgba(13,75,51,.18) !important;
          backdrop-filter: blur(14px) !important;
        }
        .sf-theme-light .sf-explore {
          border-color: rgba(7,88,63,.38) !important;
          color: #07583f !important;
          background: rgba(255,255,255,.64) !important;
        }
        .sf-theme-light .sf-explore:hover { background: #fff !important; }
        .sf-theme-light .sf-hero h1 {
          color: #073e2d !important;
          text-shadow: 0 2px 16px rgba(255,255,255,.28) !important;
        }
        .sf-theme-light .sf-hero h1 span { color: #986019 !important; }
        .sf-theme-light .sf-description { color: #244b3b !important; }
        .sf-theme-light .sf-eyebrow {
          background: rgba(255,255,255,.68) !important;
          color: #83551b !important;
          border-color: rgba(157,112,29,.4) !important;
        }
        .sf-theme-light .sf-heritage { color: #86571d !important; }
        .sf-theme-light .sf-story-button {
          color: #07583f !important;
          border-color: rgba(7,88,63,.45) !important;
          background: rgba(255,255,255,.62) !important;
        }
        .sf-theme-light .sf-features,
        .sf-theme-light .sf-hero-bottom { color: #214936 !important; }
        .sf-theme-light .sf-features strong,
        .sf-theme-light .sf-hero-bottom strong { color: #173d2e !important; }
        .sf-theme-light .sf-features small,
        .sf-theme-light .sf-hero-bottom small { color: #426553 !important; }
        .sf-theme-light .sf-features { border-top-color: rgba(7,88,63,.23) !important; }
        .sf-theme-light .sf-features > div + div { border-left-color: rgba(7,88,63,.2) !important; }
        .sf-theme-light .sf-footer {
          color: #315642 !important;
          border-top-color: rgba(7,88,63,.18) !important;
        }
        .sf-theme-light .sf-footer span:first-child { color: #86571d !important; }
        .sf-theme-light .sf-footer a { color: #07583f !important; }
        .sf-theme-light .sf-footer a:hover { color: #986019 !important; }

        @media (min-width: 1500px) {

          .sf-layout { grid-template-columns: minmax(0, 1fr) 500px; }

        }

        @media (max-width: 1000px) {

          .sf-layout {

            grid-template-columns: minmax(0, 1fr) minmax(360px, 440px);

            gap: 24px;

            padding: 28px 20px;

          }

          .sf-auth-card { padding: 24px; }

          .sf-hero h1 { font-size: clamp(38px, 5vw, 54px); }

          .sf-description { font-size: 13px; }

          .sf-features { grid-template-columns: repeat(2, 1fr); }

        }

        @media (max-width: 760px) {

          .sf-header { min-height: 65px; padding: 11px 16px; }

          .sf-brand-icon { width: 38px; height: 38px; }

          .sf-brand-copy > strong { font-size: 12px; }

          .sf-brand-copy > small { font-size: 8px; letter-spacing: .14em; }

          .sf-explore { padding: 9px 12px; font-size: 10px; }

          .sf-layout {

            grid-template-columns: 1fr;

            gap: 25px;

            padding: 28px 15px 22px;

          }

          .sf-hero { padding: 5px 5px 0; }

          .sf-heritage { margin-top: 22px; }

          .sf-hero h1 { font-size: clamp(43px, 10vw, 65px); }

          .sf-description { max-width: 520px; font-size: 13px; }

          .sf-features { max-width: 520px; margin-top: 27px; }

          .sf-hero-bottom { margin-top: 22px; }

          .sf-auth-card { width: 100%; max-width: 490px; box-sizing: border-box; margin: 0 auto; padding: 23px 19px; }

          .sf-footer { justify-content: center; text-align: center; }

        }

        @media (max-width: 390px) {

          .sf-auth-card { padding: 19px 14px; border-radius: 22px; }

          .sf-account-active,

          .sf-account-option { gap: 6px; padding: 8px 5px; }

          .sf-account-active strong,

          .sf-account-option strong { font-size: 10px; }

          .sf-features > div + div { padding-left: 7px; }

          .sf-business-actions { grid-template-columns: 1fr; }

          .sf-hero h1 { font-size: 41px; }

        }

        @media (prefers-reduced-motion: reduce) {

          .sf-login *,

          .sf-login *::before,

          .sf-login *::after {

            scroll-behavior: auto !important;

            transition-duration: .01ms !important;

            animation-duration: .01ms !important;

          }

        }


        /* Consolidated final layout fixes: preserve the existing login logic above. */
        .sf-login {
          width: 100% !important;
          min-height: 100vh !important;
          min-height: 100svh !important;
          overflow-x: hidden !important;
          isolation: isolate;
        }

        .sf-background {
          position: absolute !important;
          z-index: -2 !important;
          inset: 0 !important;
          width: 100% !important;
          min-height: 100% !important;
          pointer-events: none !important;
          background-image:
            linear-gradient(90deg, rgba(2, 39, 28, .42), rgba(3, 62, 43, .28) 52%, rgba(4, 45, 31, .18)),
            url("/madugula-temple-pond-background.png") !important;
          background-position: center !important;
          background-size: cover !important;
          background-repeat: no-repeat !important;
          transform: none !important;
        }

        .sf-header {
          position: relative !important;
          z-index: 5 !important;
          box-sizing: border-box !important;
          width: 100% !important;
          min-height: 76px !important;
          height: 76px !important;
          padding: 10px clamp(18px, 4vw, 58px) !important;
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 18px !important;
          overflow: visible !important;
        }

        .sf-brand {
          display: flex !important;
          align-items: center !important;
          justify-content: flex-start !important;
          flex: 0 0 190px !important;
          width: 190px !important;
          min-width: 0 !important;
          max-width: 190px !important;
          height: 54px !important;
          overflow: hidden !important;
          line-height: 0 !important;
        }

        .sf-brand-image {
          display: block !important;
          width: auto !important;
          height: auto !important;
          max-width: clamp(150px, 24vw, 270px) !important;
          max-height: 48px !important;
          object-fit: contain !important;
          object-position: left center !important;
        }
        .sf-header-actions { flex-shrink: 0 !important; }
        .sf-theme-toggle { min-width: 108px !important; }
        .sf-theme-toggle-label { display: inline !important; visibility: visible !important; }
        @media (max-width: 560px) {
          .sf-header { padding-left: 12px !important; padding-right: 12px !important; gap: 8px !important; }
          .sf-brand-image { max-width: 132px !important; max-height: 38px !important; }
          .sf-header-actions { gap: 6px !important; }
          .sf-theme-toggle { min-width: 42px !important; min-height: 40px !important; padding: 0 9px !important; }
          .sf-theme-toggle-label { display: inline !important; font-size: 10px !important; }
          .sf-explore { font-size: 11px !important; }
        }

        .sf-layout {
          position: relative !important;
          z-index: 1 !important;
          box-sizing: border-box !important;
          width: min(1500px, 100%) !important;
          min-height: calc(100svh - 76px) !important;
          margin: 0 auto !important;
          padding: clamp(24px, 3vh, 38px) clamp(20px, 4vw, 60px) !important;
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(420px, 480px) !important;
          align-items: center !important;
          gap: clamp(28px, 4vw, 64px) !important;
        }

        .sf-hero {
          position: relative !important;
          isolation: isolate !important;
          width: 100% !important;
          min-width: 0 !important;
          padding: 12px 0 20px !important;
        }

        .sf-hero h1 {
          position: relative !important;
          z-index: 1 !important;
          max-width: 760px !important;
          font-size: clamp(44px, 4.2vw, 70px) !important;
          line-height: .99 !important;
          letter-spacing: -.04em !important;
          overflow-wrap: normal !important;
        }

        .sf-description {
          position: relative !important;
          z-index: 1 !important;
          max-width: 610px !important;
          font-size: clamp(13px, 1.02vw, 16px) !important;
          line-height: 1.8 !important;
        }

        .sf-hero-actions,
        .sf-features,
        .sf-hero-bottom,
        .sf-eyebrow,
        .sf-heritage {
          position: relative !important;
          z-index: 1 !important;
        }

        .sf-auth-card {
          position: relative !important;
          box-sizing: border-box !important;
          width: 100% !important;
          min-width: 0 !important;
          max-width: 480px !important;
          margin: 0 auto !important;
          padding: clamp(22px, 2vw, 29px) !important;
          border: 1px solid rgba(255,255,255,.82) !important;
          border-radius: 25px !important;
          overflow: hidden !important;
        }

        .sf-logo-mark {
          display: grid !important;
          place-items: center !important;
          box-sizing: border-box !important;
          width: 112px !important;
          height: 62px !important;
          margin: 0 auto 8px !important;
          padding: 0 !important;
          overflow: hidden !important;
          background: transparent !important;
          border: 0 !important;
          box-shadow: none !important;
        }

        .sf-logo-mark img {
          display: block !important;
          width: 100% !important;
          height: 100% !important;
          object-fit: contain !important;
          object-position: center !important;
        }

        .sf-account-types {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          align-items: stretch !important;
          gap: 10px !important;
          width: 100% !important;
          margin-top: 20px !important;
        }

        .sf-account-active,
        .sf-account-option {
          display: flex !important;
          align-items: center !important;
          box-sizing: border-box !important;
          gap: 8px !important;
          width: 100% !important;
          min-width: 0 !important;
          min-height: 66px !important;
          padding: 10px 11px !important;
          overflow: hidden !important;
          border-radius: 12px !important;
        }

        .sf-account-active > span:first-child,
        .sf-account-option > span:first-child {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          flex: 0 0 24px !important;
          width: 24px !important;
          font-size: 18px !important;
        }

        .sf-account-active > span:last-child,
        .sf-account-option > span:last-child {
          display: block !important;
          flex: 1 1 0 !important;
          min-width: 0 !important;
          overflow-wrap: anywhere !important;
        }

        .sf-account-active strong,
        .sf-account-option strong {
          display: block !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          font-size: 11px !important;
          line-height: 1.35 !important;
        }

        .sf-account-active small,
        .sf-account-option small {
          display: block !important;
          margin-top: 4px !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          font-size: 10px !important;
          line-height: 1.35 !important;
        }

        .sf-create-account {
          display: grid !important;
          grid-template-columns: 34px minmax(0, 1fr) !important;
          align-items: center !important;
          gap: 10px !important;
        }

        .sf-create-copy {
          min-width: 0 !important;
        }

        .sf-create-link {
          grid-column: 1 / -1 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 10px !important;
          width: 100% !important;
          min-width: 0 !important;
          box-sizing: border-box !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          line-height: 1.4 !important;
        }

        .sf-business-heading {
          min-width: 0 !important;
        }

        .sf-business-heading > div {
          min-width: 0 !important;
          flex: 1 1 auto !important;
        }

        .sf-business-actions {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          gap: 9px !important;
          width: 100% !important;
        }

        .sf-partner-login,
        .sf-partner-signup {
          box-sizing: border-box !important;
          min-width: 0 !important;
          width: 100% !important;
          white-space: normal !important;
          overflow-wrap: anywhere !important;
          line-height: 1.4 !important;
          text-align: center !important;
        }

        .sf-google-button {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 11px !important;
        }

        .sf-google-button strong {
          flex: 0 1 auto !important;
          min-width: 0 !important;
        }

        .sf-google-g {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          flex: 0 0 23px !important;
          width: 23px !important;
          height: 23px !important;
        }

        .sf-google-g svg {
          display: block !important;
          width: 22px !important;
          height: 22px !important;
        }

        .sf-footer {
          position: relative !important;
          z-index: 1 !important;
          box-sizing: border-box !important;
          width: min(1500px, 100%) !important;
          margin: 0 auto !important;
          padding: 14px clamp(18px, 4vw, 58px) 18px !important;
        }

        @media (min-width: 1500px) {
          .sf-layout {
            grid-template-columns: minmax(0, 1fr) 490px !important;
          }
        }

        @media (max-width: 1100px) {
          .sf-layout {
            grid-template-columns: minmax(0, 1fr) minmax(380px, 440px) !important;
            gap: 24px !important;
            padding: 26px 22px !important;
          }

          .sf-hero h1 {
            font-size: clamp(40px, 4.6vw, 55px) !important;
          }

          .sf-auth-card {
            padding: 22px !important;
          }
        }

        @media (max-width: 820px) {
          .sf-header {
            min-height: 66px !important;
            height: 66px !important;
            padding: 8px 16px !important;
          }

          .sf-brand {
            flex-basis: 160px !important;
            width: 160px !important;
            max-width: 160px !important;
            height: 46px !important;
          }

          .sf-layout {
            min-height: auto !important;
            grid-template-columns: minmax(0, 1fr) !important;
            gap: 28px !important;
            padding: 28px 18px 34px !important;
          }

          .sf-hero {
            padding: 6px 4px 0 !important;
          }

          .sf-hero h1 {
            font-size: clamp(42px, 8.5vw, 62px) !important;
          }

          .sf-features {
            max-width: 620px !important;
          }

          .sf-auth-card {
            width: 100% !important;
            max-width: 490px !important;
          }

          .sf-footer {
            justify-content: center !important;
            text-align: center !important;
          }
        }

        @media (max-width: 480px) {
          .sf-header-actions { gap: 6px !important; }
          .sf-theme-toggle { min-height: 38px !important; padding: 0 9px !important; gap: 5px !important; }
          .sf-theme-toggle-label { font-size: 9px !important; }
          .sf-theme-toggle-icon { width: 15px !important; font-size: 15px !important; }
          .sf-header {
            padding: 8px 12px !important;
          }

          .sf-brand {
            flex-basis: 145px !important;
            width: 145px !important;
            max-width: 145px !important;
            height: 43px !important;
          }

          .sf-explore {
            padding: 9px 12px !important;
            font-size: 10px !important;
          }

          .sf-layout {
            padding: 22px 12px 28px !important;
          }

          .sf-hero h1 {
            font-size: clamp(39px, 10vw, 48px) !important;
          }

          .sf-heritage {
            font-size: 9px !important;
            letter-spacing: .2em !important;
          }

          .sf-auth-card {
            padding: 18px 13px !important;
            border-radius: 20px !important;
          }

          .sf-account-types {
            gap: 7px !important;
          }

          .sf-account-active,
          .sf-account-option {
            gap: 6px !important;
            padding: 8px 7px !important;
          }

          .sf-account-active > span:first-child,
          .sf-account-option > span:first-child {
            flex-basis: 20px !important;
            width: 20px !important;
            font-size: 16px !important;
          }

          .sf-account-active strong,
          .sf-account-option strong {
            font-size: 10px !important;
          }

          .sf-account-active small,
          .sf-account-option small {
            font-size: 9px !important;
          }

          .sf-business-actions {
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
            gap: 7px !important;
          }

          .sf-partner-login,
          .sf-partner-signup {
            padding: 8px 5px !important;
            font-size: 10px !important;
          }

          .sf-features > div + div {
            padding-left: 7px !important;
          }
        }

        @media (max-width: 360px) {
          .sf-business-actions {
            grid-template-columns: minmax(0, 1fr) !important;
          }

          .sf-account-active,
          .sf-account-option {
            gap: 4px !important;
            padding: 8px 5px !important;
          }

          .sf-account-active strong,
          .sf-account-option strong {
            font-size: 9px !important;
          }
        }

        /* Final image/theme overrides use the exact filenames in public/. */
        .sf-login .sf-background {
          background-image:
            linear-gradient(90deg, rgba(2, 39, 28, .52), rgba(3, 62, 43, .36) 52%, rgba(4, 45, 31, .28)),
            url("/madugula-temple-pond-background.png") !important;
          background-position: center center !important;
          background-size: cover !important;
          background-repeat: no-repeat !important;
        }
        .sf-login.sf-theme-light .sf-background {
          background-image:
            linear-gradient(90deg, rgba(245,242,232,.56), rgba(238,246,237,.42) 52%, rgba(249,246,235,.30)),
            url("/madugula-temple-pond-golden-hour.png") !important;
          background-position: center center !important;
          background-size: cover !important;
          background-repeat: no-repeat !important;
        }
        .sf-login .sf-brand-image,
        .sf-login .sf-logo-mark img {
          display: block !important;
          object-fit: contain !important;
          object-position: center !important;
        }
        .sf-login .sf-logo-mark img {
          width: 100% !important;
          height: 100% !important;
          max-width: 100% !important;
          max-height: 100% !important;
        }
        .sf-login .sf-header-actions {
          display: flex !important;
          align-items: center !important;
          justify-content: flex-end !important;
          gap: 10px !important;
          flex-shrink: 0 !important;
          position: relative !important;
          z-index: 30 !important;
        }
        .sf-login .sf-theme-toggle {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 8px !important;
          min-width: 112px !important;
          min-height: 42px !important;
          padding: 0 14px !important;
          visibility: visible !important;
          opacity: 1 !important;
          position: relative !important;
          z-index: 31 !important;
          cursor: pointer !important;
          white-space: nowrap !important;
        }
        .sf-login .sf-theme-toggle-label { display: inline !important; visibility: visible !important; }
        @media (max-width: 560px) {
          .sf-login .sf-header-actions { gap: 6px !important; }
          .sf-login .sf-theme-toggle { min-width: 42px !important; padding: 0 9px !important; }
          .sf-login .sf-theme-toggle-label { display: inline !important; font-size: 9px !important; }
          .sf-login .sf-explore { padding: 8px 9px !important; font-size: 10px !important; }
        }
        @media (prefers-reduced-motion: reduce) {
          .sf-login *,
          .sf-login *::before,
          .sf-login *::after {
            scroll-behavior: auto !important;
            transition-duration: .01ms !important;
            animation-duration: .01ms !important;
          }
        }

      `}</style>

    </main>

  );

}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-screen place-items-center bg-[#063e2c] text-white">
          <p>Loading…</p>
        </main>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}
