
"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";

function AuthCallbackContent() {
  const router = useRouter();
  const params = useSearchParams();

  const [message, setMessage] = useState("Signing you in…");

  useEffect(() => {
    let cancelled = false;

    async function completeLogin() {
      try {
        const code = params.get("code");
        const next = params.get("next");

        // Exchange the OAuth authorization code for a Supabase session.
        if (code) {
          const { error } =
            await supabase.auth.exchangeCodeForSession(code);

          if (error) {
            if (!cancelled) {
              setMessage(
                "Login failed: " +
                  error.message +
                  ". Please try signing in again."
              );
            }
            return;
          }
        }

        // Verify the signed-in user.
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError || !user) {
          if (!cancelled) {
            setMessage(
              "Login session not found. Please try signing in again."
            );
          }
          return;
        }

        // Load the user's role and account status.
        const { data: profile, error: profileError } = await supabase
          .from("sf_profiles")
          .select("role, is_active")
          .eq("user_id", user.id)
          .maybeSingle();

        if (profileError) {
          if (!cancelled) {
            setMessage(
              "Unable to verify your account. Please try again or contact the administrator."
            );
          }
          return;
        }

        if (!profile || profile.is_active !== true) {
          if (!cancelled) {
            setMessage(
              "Account approval or role is pending. Please contact the administrator."
            );
          }
          return;
        }

        // Redirect according to the verified database role.
        let destination = "/account";

        if (profile.role === "admin") {
          destination = "/admin";
        } else if (profile.role === "business_partner") {
          destination = "/partner";
        } else if (profile.role === "retail") {
          destination =
            next === "/checkout" || next === "/orders"
              ? next
              : "/account";
        }

        if (!cancelled) {
          router.replace(destination);
        }
      } catch (error) {
        console.error("Auth callback failed:", error);

        if (!cancelled) {
          setMessage(
            "Something went wrong during login. Please try signing in again."
          );
        }
      }
    }

    void completeLogin();

    return () => {
      cancelled = true;
    };
  }, [params, router]);

  return (
    <main className="grid min-h-screen place-items-center bg-[#fffdf8] p-6">
      <section className="w-full max-w-md rounded-2xl border border-amber-100 bg-white p-8 text-center shadow-lg">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-800">
          SWAMY FOODS
        </p>

        <h1 className="mt-4 text-2xl font-black text-emerald-950">
          Account Sign In
        </h1>

        <p className="mt-4 break-words leading-7 text-stone-600">
          {message}
        </p>

        {message !== "Signing you in…" && (
          <a
            href="/login"
            className="mt-6 inline-block rounded-xl bg-emerald-900 px-6 py-3 font-bold text-white hover:bg-emerald-800"
          >
            Back to Login
          </a>
        )}
      </section>
    </main>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-screen place-items-center bg-[#fffdf8] p-6">
          <p className="text-stone-600">Loading sign-in page…</p>
        </main>
      }
    >
      <AuthCallbackContent />
    </Suspense>
  );
}
