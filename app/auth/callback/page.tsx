"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  getDefaultRouteForRole,
  sanitizeRedirectPath,
} from "@/lib/auth-helpers";

function AuthCallbackContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { refreshAuth } = useAuth();

  const [message, setMessage] = useState("Signing you in…");

  useEffect(() => {
    let cancelled = false;

    async function completeLogin() {
      try {
        // Check OAuth errors returned in either query parameters or URL hash.
        const hashParams =
          typeof window !== "undefined" && window.location.hash.length > 1
            ? new URLSearchParams(window.location.hash.slice(1))
            : null;

        const oauthError =
          params.get("error_description") ||
          params.get("error") ||
          hashParams?.get("error_description") ||
          hashParams?.get("error");

        if (oauthError) {
          if (!cancelled) {
            setMessage(
              `Google sign-in was not completed: ${oauthError}. Please try signing in again.`
            );
          }
          return;
        }

        const code = params.get("code");
        const next = params.get("next");

        // Exchange the PKCE OAuth authorization code for a persistent session.
        if (code) {
          const { error: exchangeError } =
            await supabase.auth.exchangeCodeForSession(code);

          if (exchangeError) {
            // Check whether detectSessionInUrl already hydrated the session for the same code.
            const { data: existingSessionData } =
              await supabase.auth.getSession();

            if (!existingSessionData.session?.access_token) {
              if (!cancelled) {
                setMessage(
                  `Login failed: ${exchangeError.message}. Please try signing in again.`
                );
              }
              return;
            }
          }
        } else {
          // Handle implicit/magic-link redirect hashes or already-hydrated sessions.
          const { data: sessionData } = await supabase.auth.getSession();
          if (!sessionData.session?.access_token) {
            await new Promise((resolve) => setTimeout(resolve, 400));
          }
        }

        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (sessionError || !session?.access_token) {
          if (!cancelled) {
            setMessage(
              "Login session could not be restored. Please try signing in again."
            );
          }
          return;
        }

        // Sync central auth state and verify authoritative DB role on server.
        // Server route /api/auth/session also provisions missing least-privileged retail profile once.
        const synced = await refreshAuth();

        if (!synced.authenticated) {
          if (!cancelled) {
            setMessage(
              "Unable to verify your login session. Please try signing in again."
            );
          }
          return;
        }

        // Persist immutable referral attribution across email confirmation & Google OAuth
        const pendingRefCode = (
          params.get("ref") ||
          (typeof window !== "undefined"
            ? window.sessionStorage.getItem("swamy_pending_ref_code")
            : null) ||
          (typeof session.user?.user_metadata?.referred_by_code === "string"
            ? session.user.user_metadata.referred_by_code
            : "")
        )
          .trim()
          .toUpperCase();

        if (pendingRefCode) {
          await fetch("/api/referrals/attribute", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              referralCode: pendingRefCode,
              source: "auth_callback",
            }),
          }).catch(() => {});
          if (typeof window !== "undefined") {
            window.sessionStorage.removeItem("swamy_pending_ref_code");
          }
        }

        // Fire post-auth WhatsApp signup/login event (server-deduplicated; never spams refreshes)
        const pendingPhone =
          typeof session.user?.user_metadata?.phone === "string"
            ? session.user.user_metadata.phone
            : undefined;
        await fetch("/api/auth/whatsapp-events", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            action: pendingPhone ? "customer_signup" : "login_success",
            phone: pendingPhone,
            referralApplied: Boolean(pendingRefCode),
          }),
        }).catch(() => {});

        if (!synced.roleResolved || !synced.role) {
          if (!cancelled) {
            setMessage(
              synced.profileError ||
                "Unable to verify your account role. Please try signing in again or contact support."
            );
          }
          return;
        }

        if (synced.role === "business_partner" && !synced.isActive) {
          if (!cancelled) {
            router.replace("/partner");
          }
          return;
        }

        if (synced.role === "admin" && !synced.isActive) {
          if (!cancelled) {
            setMessage(
              "Your administrator account is inactive. Please contact support."
            );
          }
          return;
        }

        const defaultDest = getDefaultRouteForRole(synced.role, synced.isActive);
        const destination = sanitizeRedirectPath(
          next,
          synced.role,
          synced.isActive,
          defaultDest
        );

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
  }, [params, router, refreshAuth]);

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
          <Link
            href="/login"
            className="mt-6 inline-block rounded-xl bg-emerald-900 px-6 py-3 font-bold text-white hover:bg-emerald-800"
          >
            Back to Login
          </Link>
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
