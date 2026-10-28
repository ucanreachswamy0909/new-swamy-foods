
"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function PartnerLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg("");

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.user) {
        setMsg(error?.message || "Login కాలేదు. వివరాలు తనిఖీ చేయండి.");
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from("sf_profiles")
        .select("role, is_active")
        .eq("user_id", data.user.id)
        .maybeSingle();

      if (profileError) {
        console.error("Partner profile error:", profileError);
        setMsg(`Database సమస్య: ${profileError.message}`);
        await supabase.auth.signOut();
        return;
      }

      if (!profile) {
        setMsg("మీ account profile database‌లో లేదు. Admin‌ను సంప్రదించండి.");
        await supabase.auth.signOut();
        return;
      }

      if (profile.role !== "business_partner") {
        setMsg(
          `మీ account role "${profile.role}". Business Partner role అవసరం.`
        );
        await supabase.auth.signOut();
        return;
      }

      if (profile.is_active !== true) {
        setMsg("మీ Business Partner account‌కు Admin approval ఇంకా రాలేదు.");
        await supabase.auth.signOut();
        return;
      }

      window.location.href = "/partner";
    } catch (error) {
      console.error("Partner login error:", error);
      setMsg("Login సమయంలో సమస్య వచ్చింది. మళ్లీ ప్రయత్నించండి.");
      await supabase.auth.signOut();
    } finally {
      setBusy(false);
    }
  }

  async function googleLogin() {
    setMsg("");

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=/partner`,
        },
      });

      if (error) {
        setMsg(`Google Login సమస్య: ${error.message}`);
      }
    } catch (error) {
      console.error("Google login error:", error);
      setMsg("Google Login ప్రారంభించడంలో సమస్య వచ్చింది.");
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-950 to-amber-700 p-4">
      <section className="bg-white w-full max-w-md rounded-3xl p-8 shadow-2xl">
        <p className="text-center text-xs tracking-[.25em] font-bold text-amber-700">
          MADUGULA HALWA
        </p>

        <h1 className="text-3xl text-center font-bold text-emerald-950 mt-2">
          Business Partner Login
        </h1>

        <p className="text-center text-stone-600 mt-2">
          మీ business account ద్వారా మీ products అమ్మండి
        </p>

        <form onSubmit={login} className="space-y-4 mt-7">
          <label className="block text-sm font-semibold">
            Business email
            <input
              required
              type="email"
              autoComplete="username"
              className="mt-1 border rounded-xl p-3 w-full"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          <label className="block text-sm font-semibold">
            Password
            <div className="mt-1 flex border rounded-xl overflow-hidden">
              <input
                required
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                className="p-3 w-full outline-none"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />

              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Password దాచు" : "Password చూపించు"}
                className="px-3 text-sm text-emerald-900"
              >
                {showPassword ? "Hide" : "👁 Show"}
              </button>
            </div>

            <Link
              href="/forgot-password"
              className="mt-2 inline-block text-xs underline"
            >
              Forgot password?
            </Link>
          </label>

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-emerald-900 text-white rounded-xl py-3 font-bold disabled:opacity-60"
          >
            {busy ? "తనిఖీ చేస్తున్నాం…" : "Login as Business Partner"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => void googleLogin()}
          className="w-full border rounded-xl py-3 mt-3"
        >
          Continue with Google
        </button>

        {msg && (
          <p
            role="alert"
            className="mt-4 bg-red-50 text-red-700 p-3 rounded-lg text-sm break-words"
          >
            {msg}
          </p>
        )}

        <p className="mt-6 text-sm text-center">
          New partner?{" "}
          <Link
            href="/partner-register"
            className="font-bold text-emerald-900 underline"
          >
            Apply for partner account
          </Link>
        </p>

        <p className="mt-3 text-sm text-center">
          <Link href="/login" className="underline">
            Retail customer login
          </Link>
        </p>
      </section>
    </main>
  );
}
