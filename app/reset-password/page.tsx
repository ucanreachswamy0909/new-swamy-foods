
"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [success, setSuccess] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;

      if (
        event === "PASSWORD_RECOVERY" ||
        (session && event === "SIGNED_IN")
      ) {
        setRecoveryReady(true);
        setChecking(false);
      }
    });

    async function initializeRecovery() {
      try {
        const url = new URL(window.location.href);
        const code = url.searchParams.get("code");
        const errorDescription =
          url.searchParams.get("error_description") ||
          url.searchParams.get("error");

        if (errorDescription) {
          if (active) {
            setMessage(
              "ఈ reset link చెల్లదు లేదా గడువు ముగిసింది. Forgot Password ద్వారా కొత్త link పొందండి."
            );
            setChecking(false);
          }
          return;
        }

        if (code) {
          const { data, error } =
            await supabase.auth.exchangeCodeForSession(code);

          if (error || !data.session) {
            if (active) {
              setMessage(
                "Reset link ద్వారా session ఏర్పడలేదు. కొత్త password-reset link పొందండి."
              );
              setChecking(false);
            }
            return;
          }

          if (active) {
            setRecoveryReady(true);
            setChecking(false);
          }

          // Remove the one-time code from the address bar.
          url.searchParams.delete("code");
          window.history.replaceState(
            window.history.state,
            "",
            `${url.pathname}${url.search}${url.hash}`
          );

          return;
        }

        // Supabase may have already processed the recovery link.
        const { data, error } = await supabase.auth.getSession();

        if (!active) return;

        if (!error && data.session) {
          setRecoveryReady(true);
          setChecking(false);
          return;
        }

        setMessage(
          "Reset session దొరకలేదు. Email‌లో వచ్చిన తాజా reset link‌ను మళ్లీ తెరవండి."
        );
        setChecking(false);
      } catch {
        if (active) {
          setMessage(
            "Reset link‌ను తెరవడంలో సమస్య వచ్చింది. Forgot Password ద్వారా కొత్త link పొందండి."
          );
          setChecking(false);
        }
      }
    }

    void initializeRecovery();

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (busy) return;

    setMessage("");

    if (!recoveryReady) {
      setMessage(
        "Password reset session సిద్ధంగా లేదు. Email reset link‌ను మళ్లీ తెరవండి."
      );
      return;
    }

    if (password.length < 8) {
      setMessage("Password కనీసం 8 అక్షరాలు ఉండాలి.");
      return;
    }

    if (password !== confirmPassword) {
      setMessage("రెండు password‌లు ఒకేలా లేవు.");
      return;
    }

    setBusy(true);

    try {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();

      if (sessionError || !sessionData.session) {
        setRecoveryReady(false);
        setMessage(
          "మీ reset session గడువు ముగిసింది. కొత్త reset link పొందండి."
        );
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password,
      });

      if (error) {
        setMessage(
          `Password update కాలేదు: ${error.message}`
        );
        return;
      }

      setSuccess(true);
      setPassword("");
      setConfirmPassword("");
      setMessage(
        "మీ password విజయవంతంగా మార్చబడింది. ఇప్పుడు మీ email మరియు కొత్త password‌తో login చేయండి."
      );
    } catch {
      setMessage(
        "Password మార్చడంలో సమస్య వచ్చింది. మళ్లీ முயற்சி செய்யுங்கள்."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-emerald-950 via-green-900 to-amber-700 px-4 py-10">
      <div className="pointer-events-none absolute -left-24 top-10 h-72 w-72 rounded-full border border-white/10" />
      <div className="pointer-events-none absolute -bottom-24 -right-20 h-96 w-96 rounded-full border border-amber-200/20" />

      <section className="relative w-full max-w-lg overflow-hidden rounded-[28px] border border-white/60 bg-white p-7 shadow-2xl sm:p-10">
        <div className="absolute left-0 top-0 h-1.5 w-full bg-gradient-to-r from-emerald-900 via-green-600 to-amber-400" />

        <div className="text-center">
          <p className="text-xs font-bold uppercase tracking-[0.3em] text-amber-700">
            MADUGULA HALWA
          </p>

          <h1 className="mt-3 text-3xl font-black tracking-tight text-emerald-950">
            Create New Password
          </h1>

          <p className="mt-3 text-sm leading-6 text-stone-600">
            మీ Swamy Foods account కోసం కొత్త password సెట్ చేయండి.
          </p>
        </div>

        {checking ? (
          <div
            className="mt-8 rounded-xl bg-stone-50 p-5 text-center text-sm text-stone-600"
            role="status"
          >
            మీ reset link‌ను verify చేస్తున్నాం. దయచేసి వేచి ఉండండి…
          </div>
        ) : success ? (
          <div className="mt-8">
            <div
              role="status"
              className="rounded-xl border border-green-200 bg-green-50 p-5 text-sm leading-6 text-green-900"
            >
              <p className="font-bold">Password Updated Successfully</p>
              <p className="mt-2">{message}</p>
            </div>

            <Link
              href="/login"
              className="mt-5 flex min-h-[50px] w-full items-center justify-center rounded-xl bg-emerald-900 px-5 py-3 font-bold text-white transition hover:bg-emerald-800"
            >
              Go to Login
            </Link>
          </div>
        ) : recoveryReady ? (
          <form onSubmit={submit} className="mt-8 space-y-5">
            <label className="block text-sm font-semibold text-stone-700">
              New Password

              <div className="mt-2 flex overflow-hidden rounded-xl border border-stone-300 focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-100">
                <input
                  required
                  minLength={8}
                  autoComplete="new-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter new password (8+ characters)"
                  className="min-w-0 flex-1 px-4 py-3.5 outline-none"
                />

                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  className="px-4 text-sm font-bold text-emerald-800"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </label>

            <label className="block text-sm font-semibold text-stone-700">
              Confirm New Password

              <input
                required
                minLength={8}
                autoComplete="new-password"
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="mt-2 min-h-[52px] w-full rounded-xl border border-stone-300 px-4 py-3.5 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-emerald-900 px-5 py-3 font-bold text-white shadow-lg transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? "Updating Password…" : "Save New Password"}
            </button>

            {message && (
              <p
                role="alert"
                className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"
              >
                {message}
              </p>
            )}
          </form>
        ) : (
          <div className="mt-8">
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-900"
            >
              {message ||
                "ఈ reset link‌ను ఉపయోగించలేము. కొత్త link పొందండి."}
            </div>

            <Link
              href="/forgot-password"
              className="mt-5 flex min-h-[50px] w-full items-center justify-center rounded-xl bg-emerald-900 px-5 py-3 font-bold text-white hover:bg-emerald-800"
            >
              Request New Reset Link
            </Link>
          </div>
        )}

        <div className="mt-7 border-t border-stone-200 pt-5 text-center">
          <Link
            href="/login"
            className="text-sm font-semibold text-emerald-800 underline underline-offset-4"
          >
            Back to Login
          </Link>
        </div>
      </section>
    </main>
  );
}
