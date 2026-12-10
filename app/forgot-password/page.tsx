"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Eye, EyeOff } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";

type ResetMode = "whatsapp" | "sms" | "email";
type OtpStep = "request" | "verify" | "reset" | "done";

type OtpCapabilities = {
  whatsappAvailable: boolean;
  smsConfigured: boolean;
  smsLoginAvailable: boolean;
  smsForgotPasswordAvailable: boolean;
  preferredResetChannel: "whatsapp" | "sms" | null;
  smsStatusNotice: string;
};

export default function ForgotPasswordPage() {
  const { dict } = useLanguage();
  const [mode, setMode] = useState<ResetMode>("whatsapp");
  const [capabilities, setCapabilities] = useState<OtpCapabilities | null>(null);

  // Preserved Email Reset state
  const [email, setEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState("");

  // Mobile OTP Reset state (strictly password reset — never logs user in directly)
  const [phone, setPhone] = useState("");
  const [otpStep, setOtpStep] = useState<OtpStep>("request");
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [waBusy, setWaBusy] = useState(false);
  const [waMessage, setWaMessage] = useState("");
  const [waError, setWaError] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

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
          smsForgotPasswordAvailable: Boolean(data.smsForgotPasswordAvailable),
          preferredResetChannel:
            data.preferredResetChannel === "sms" || data.preferredResetChannel === "whatsapp"
              ? data.preferredResetChannel
              : null,
          smsStatusNotice: String(data.smsStatusNotice || ""),
        };
        setCapabilities(caps);
        if (caps.preferredResetChannel) {
          setMode(caps.preferredResetChannel);
        } else {
          setMode("email");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSeconds]);

  async function submitEmailReset(e: React.FormEvent) {
    e.preventDefault();
    setEmailBusy(true);
    setEmailMessage("");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setEmailBusy(false);
    setEmailMessage(error ? error.message : dict.auth.resetEmailSent);
  }

  async function requestResetOtp(e: React.FormEvent) {
    e.preventDefault();
    if (waBusy || cooldownSeconds > 0) return;

    const digits = phone.replace(/\D/g, "");
    const normalized10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!/^[6-9]\d{9}$/.test(normalized10)) {
      setWaError("Please enter a valid 10-digit Indian mobile number.");
      return;
    }

    setWaBusy(true);
    setWaError("");
    setWaMessage("");
    const isSms = mode === "sms";
    try {
      const res = await fetch(
        isSms ? "/api/auth/otp/sms" : "/api/auth/forgot-password/whatsapp",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isSms
              ? { action: "request_otp", purpose: "forgot_password", phone: normalized10 }
              : { action: "request_otp", phone: normalized10 }
          ),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        if (json.retryAfterSeconds) {
          setCooldownSeconds(Number(json.retryAfterSeconds));
        }
        setWaError(
          json.error ||
            (isSms ? "Unable to send SMS OTP." : "Unable to send WhatsApp OTP.")
        );
        return;
      }
      setChallengeId(String(json.challengeId || ""));
      setCooldownSeconds(60);
      setOtpStep("verify");
      setWaMessage(
        json.message ||
          (isSms
            ? "If an active account matches that number, a 6-digit SMS code has been queued."
            : "If an active account matches that number, a 6-digit code has been queued on WhatsApp.")
      );
    } catch {
      setWaError(
        isSms
          ? "Network error while requesting SMS OTP."
          : "Network error while requesting WhatsApp OTP."
      );
    } finally {
      setWaBusy(false);
    }
  }

  async function verifyResetOtp(e: React.FormEvent) {
    e.preventDefault();
    if (waBusy) return;
    setWaBusy(true);
    setWaError("");
    setWaMessage("");
    const isSms = mode === "sms";
    try {
      const res = await fetch(
        isSms ? "/api/auth/otp/sms" : "/api/auth/forgot-password/whatsapp",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isSms
              ? {
                  action: "verify_otp",
                  purpose: "forgot_password",
                  phone,
                  challengeId,
                  otp,
                }
              : { action: "verify_otp", challengeId, otp }
          ),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setWaError(json.error || "Invalid or expired verification code.");
        return;
      }
      setResetToken(String(isSms ? json.actionToken || "" : json.resetToken || ""));
      setOtpStep("reset");
      setWaMessage(json.message || "Code verified. Choose your new password.");
    } catch {
      setWaError("Network error while verifying code.");
    } finally {
      setWaBusy(false);
    }
  }

  async function submitNewPassword(e: React.FormEvent) {
    e.preventDefault();
    if (waBusy) return;
    setWaError("");
    setWaMessage("");

    if (newPassword.length < 8) {
      setWaError("Password must be at least 8 characters long.");
      return;
    }
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setWaError("Password must include at least one letter and one number.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setWaError("New password and confirm password do not match.");
      return;
    }

    setWaBusy(true);
    const isSms = mode === "sms";
    try {
      const res = await fetch(
        isSms ? "/api/auth/otp/sms" : "/api/auth/forgot-password/whatsapp",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isSms
              ? {
                  action: "reset_password",
                  purpose: "forgot_password",
                  phone,
                  challengeId,
                  actionToken: resetToken,
                  newPassword,
                }
              : {
                  action: "reset_password",
                  challengeId,
                  resetToken,
                  newPassword,
                }
          ),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setWaError(json.error || "Unable to update password.");
        return;
      }
      setOtpStep("done");
      setWaMessage(
        json.message ||
          "Password updated successfully. Please return to login and sign in with your new password."
      );
      setNewPassword("");
      setConfirmPassword("");
      setOtp("");
    } catch {
      setWaError("Network error while updating password.");
    } finally {
      setWaBusy(false);
    }
  }

  const smsUnavailable = Boolean(capabilities && !capabilities.smsForgotPasswordAvailable);

  return (
    <main className="min-h-screen grid place-items-center bg-stone-100 p-4">
      <section className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-7 shadow-xl sm:p-8">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900 hover:text-emerald-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Login</span>
          </Link>
          <LanguageSelector variant="compact" />
        </div>

        <p className="mt-4 text-xs font-bold tracking-widest text-amber-700">
          {dict.common.brandSubName}
        </p>
        <h1 className="mt-2 text-2xl font-bold text-emerald-950">
          {dict.auth.forgotPasswordHeading}
        </h1>
        <p className="mt-1.5 text-sm text-stone-600">
          Reset your Swamy Foods account password securely via verified OTP or email reset link.
        </p>

        {/* Tri-mode selector: WhatsApp OTP, SMS OTP, or Email Reset Link */}
        <div
          role="tablist"
          aria-label="Password reset method"
          className="mt-5 grid grid-cols-3 gap-1.5 rounded-xl bg-stone-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "whatsapp"}
            onClick={() => {
              setMode("whatsapp");
              setOtpStep("request");
              setWaError("");
              setWaMessage("");
            }}
            className={`whitespace-nowrap rounded-lg py-2 text-xs font-bold transition ${
              mode === "whatsapp"
                ? "bg-emerald-900 text-white shadow"
                : "text-stone-700 hover:bg-white/70"
            }`}
          >
            WhatsApp OTP
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "sms"}
            onClick={() => {
              setMode("sms");
              setOtpStep("request");
              setWaError("");
              setWaMessage("");
            }}
            className={`whitespace-nowrap rounded-lg py-2 text-xs font-bold transition ${
              mode === "sms"
                ? "bg-emerald-900 text-white shadow"
                : "text-stone-700 hover:bg-white/70"
            }`}
          >
            SMS OTP
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "email"}
            onClick={() => {
              setMode("email");
              setWaError("");
              setWaMessage("");
            }}
            className={`whitespace-nowrap rounded-lg py-2 text-xs font-bold transition ${
              mode === "email"
                ? "bg-emerald-900 text-white shadow"
                : "text-stone-700 hover:bg-white/70"
            }`}
          >
            Email Link
          </button>
        </div>

        {mode === "whatsapp" || mode === "sms" ? (
          <div className="mt-6 space-y-4">
            {mode === "sms" && smsUnavailable && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                SMS OTP is not yet active on the server (official MSGINFO SMS API &amp; TRAI DLT templates pending). Please use <strong>WhatsApp OTP</strong> or <strong>Email Link</strong> to reset your password right now.
              </div>
            )}

            {otpStep === "request" && (
              <form onSubmit={requestResetOtp} className="space-y-4">
                <div>
                  <label
                    htmlFor="forgot-phone"
                    className="mb-1.5 block text-xs font-semibold text-stone-700"
                  >
                    {mode === "sms"
                      ? "Registered Mobile Number (SMS)"
                      : "Registered WhatsApp Mobile Number"}
                  </label>
                  <div className="flex items-center rounded-xl border border-stone-300 bg-white px-3 focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/15">
                    <span className="mr-2 border-r border-stone-200 pr-2.5 text-sm font-bold text-stone-700">
                      +91
                    </span>
                    <input
                      id="forgot-phone"
                      required
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      value={phone}
                      onChange={(e) =>
                        setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                      }
                      placeholder="10-digit mobile number"
                      className="w-full py-3 text-sm text-stone-900 outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={waBusy || cooldownSeconds > 0 || (mode === "sms" && smsUnavailable)}
                  className="w-full rounded-xl bg-emerald-900 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {waBusy
                    ? "Sending reset OTP…"
                    : cooldownSeconds > 0
                      ? `Wait ${cooldownSeconds}s`
                      : mode === "sms"
                        ? "Send 6-Digit SMS Reset OTP"
                        : "Send 6-Digit WhatsApp Reset OTP"}
                </button>
              </form>
            )}

            {otpStep === "verify" && (
              <form onSubmit={verifyResetOtp} className="space-y-4">
                <div>
                  <label
                    htmlFor="forgot-otp"
                    className="mb-1.5 block text-xs font-semibold text-stone-700"
                  >
                    {mode === "sms"
                      ? "Enter 6-Digit SMS Reset Code"
                      : "Enter 6-Digit WhatsApp Reset Code"}
                  </label>
                  <input
                    id="forgot-otp"
                    required
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="6-digit code"
                    className="w-full rounded-xl border border-stone-300 p-3 text-center text-lg font-bold tracking-[0.35em] focus:border-emerald-700 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={waBusy || otp.length !== 6}
                  className="w-full rounded-xl bg-emerald-900 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {waBusy ? "Verifying…" : "Verify Reset Code"}
                </button>
                <div className="flex items-center justify-between text-xs text-stone-600">
                  <button
                    type="button"
                    onClick={() => {
                      setOtpStep("request");
                      setOtp("");
                      setWaError("");
                    }}
                    className="underline hover:text-emerald-900"
                  >
                    Change mobile number
                  </button>
                  <button
                    type="button"
                    disabled={cooldownSeconds > 0 || waBusy}
                    onClick={(ev) => void requestResetOtp(ev)}
                    className="font-semibold text-emerald-800 underline disabled:opacity-40"
                  >
                    {cooldownSeconds > 0
                      ? `Resend in ${cooldownSeconds}s`
                      : "Resend OTP"}
                  </button>
                </div>
              </form>
            )}

            {otpStep === "reset" && (
              <form onSubmit={submitNewPassword} className="space-y-4">
                <div>
                  <label
                    htmlFor="forgot-new-password"
                    className="mb-1.5 block text-xs font-semibold text-stone-700"
                  >
                    New Password
                  </label>
                  <div className="flex items-center rounded-xl border border-stone-300 bg-white pr-2 focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/15">
                    <input
                      id="forgot-new-password"
                      required
                      type={showNewPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters (letter + number)"
                      className="w-full rounded-xl p-3 text-sm outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                      aria-pressed={showNewPassword}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-800 hover:bg-stone-100"
                    >
                      {showNewPassword ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{showNewPassword ? "Hide" : "Show"}</span>
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-stone-500">
                    Use at least 8 characters with at least one letter and one number.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="forgot-confirm-password"
                    className="mb-1.5 block text-xs font-semibold text-stone-700"
                  >
                    Confirm New Password
                  </label>
                  <div className="flex items-center rounded-xl border border-stone-300 bg-white pr-2 focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/15">
                    <input
                      id="forgot-confirm-password"
                      required
                      type={showConfirmPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full rounded-xl p-3 text-sm outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={
                        showConfirmPassword
                          ? "Hide confirm password"
                          : "Show confirm password"
                      }
                      aria-pressed={showConfirmPassword}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-800 hover:bg-stone-100"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{showConfirmPassword ? "Hide" : "Show"}</span>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={waBusy}
                  className="w-full rounded-xl bg-emerald-900 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {waBusy ? "Updating password…" : "Update Password"}
                </button>
              </form>
            )}

            {otpStep === "done" && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
                <CheckCircle2
                  className="mx-auto h-8 w-8 text-emerald-700"
                  aria-hidden="true"
                />
                <p className="mt-2 text-base font-bold text-emerald-950">
                  Password Updated Successfully
                </p>
                <p className="mt-1 text-xs text-emerald-800">
                  Your password has been updated. Use your new password to sign in.
                </p>
                <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
                  <Link
                    href="/login"
                    className="inline-flex items-center justify-center rounded-xl bg-emerald-900 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    Back to Customer Login
                  </Link>
                  <Link
                    href="/partner-login"
                    className="inline-flex items-center justify-center rounded-xl border border-emerald-800/30 bg-white px-5 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                  >
                    Partner Login
                  </Link>
                </div>
              </div>
            )}

            {waError && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800"
              >
                {waError}
              </p>
            )}
            {waMessage && otpStep !== "done" && (
              <p
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-stone-800"
              >
                {waMessage}
              </p>
            )}
            <p className="text-[11px] leading-4 text-stone-500">
              Verification codes expire in 5 minutes and are valid for a single password reset only. You can also switch to the Email Link tab at any time.
            </p>
          </div>
        ) : (
          <>
            <form onSubmit={submitEmailReset} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="forgot-email"
                  className="mb-1.5 block text-xs font-semibold text-stone-700"
                >
                  {dict.auth.emailLabel}
                </label>
                <input
                  id="forgot-email"
                  required
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={dict.auth.emailPlaceholder}
                  className="w-full rounded-xl border border-stone-300 p-3 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={emailBusy}
                className="w-full rounded-xl bg-emerald-900 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
              >
                {emailBusy ? dict.auth.sending : dict.auth.sendResetLink}
              </button>
            </form>
            {emailMessage && (
              <p
                role="status"
                className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-stone-800"
              >
                {emailMessage}
              </p>
            )}
          </>
        )}

        <p className="mt-6 border-t border-stone-100 pt-4 text-center text-xs text-stone-600">
          <Link href="/login" className="font-semibold text-emerald-900 underline">
            {dict.auth.backToRetailLogin}
          </Link>{" "}
          ·{" "}
          <Link href="/partner-login" className="font-semibold text-emerald-900 underline">
            {dict.auth.partnerLogin}
          </Link>
        </p>
      </section>
    </main>
  );
}

