"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { buildLoginRedirectUrl, evaluateRouteAccess } from "@/lib/auth-helpers";

type ServerVerifyStatus = "checking" | "authorized" | "denied" | "error";

type ServerVerificationState = {
  key: string;
  status: Exclude<ServerVerifyStatus, "checking">;
  error: string;
};

export default function AdminGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { dict } = useLanguage();
  const {
    initialized,
    loading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    user,
    profileError,
    getValidAccessToken,
    refreshAuth,
  } = useAuth();

  const [verifyAttempt, setVerifyAttempt] = useState(0);
  const [verification, setVerification] =
    useState<ServerVerificationState | null>(null);

  const access = evaluateRouteAccess(pathname || "/admin", {
    isAuthenticated,
    role,
    isActive,
  });

  const userId = user?.id ?? null;
  const verifyKey = `${userId || ""}:${pathname || "/admin"}:${verifyAttempt}`;

  useEffect(() => {
    if (!initialized || loading) return;

    if (!isAuthenticated) {
      router.replace(buildLoginRedirectUrl(pathname || "/admin", "/login"));
      return;
    }

    if (!roleResolved || !access.allowed) {
      return;
    }

    let cancelled = false;

    async function verifyAdminOnServer() {
      try {
        let token = await getValidAccessToken();
        if (!token) {
          if (!cancelled) {
            router.replace(
              buildLoginRedirectUrl(pathname || "/admin", "/login")
            );
          }
          return;
        }

        let res = await fetch("/api/admin/verify", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        if (res.status === 401) {
          const { data: refreshed, error: refreshError } =
            await supabase.auth.refreshSession();
          if (!refreshError && refreshed.session?.access_token) {
            token = refreshed.session.access_token;
            res = await fetch("/api/admin/verify", {
              method: "GET",
              headers: { Authorization: `Bearer ${token}` },
              cache: "no-store",
            });
          }
        }

        if (cancelled) return;

        if (res.status === 401) {
          await supabase.auth.signOut({ scope: "local" }).catch(() => {});
          router.replace(buildLoginRedirectUrl(pathname || "/admin", "/login"));
          return;
        }

        const json = await res.json().catch(() => null);

        if (res.status === 403) {
          setVerification({ key: verifyKey, status: "denied", error: "" });
          return;
        }

        if (
          res.ok &&
          json?.success === true &&
          json?.authorized === true &&
          json?.role === "admin" &&
          json?.isActive === true
        ) {
          setVerification({ key: verifyKey, status: "authorized", error: "" });
          return;
        }

        setVerification({
          key: verifyKey,
          status: "error",
          error:
            (typeof json?.error === "string" && json.error) ||
            "Unable to verify administrator access on the server.",
        });
      } catch {
        if (!cancelled) {
          setVerification({
            key: verifyKey,
            status: "error",
            error:
              "Network error while verifying administrator access. Please retry.",
          });
        }
      }
    }

    void verifyAdminOnServer();

    return () => {
      cancelled = true;
    };
  }, [
    initialized,
    loading,
    roleResolved,
    isAuthenticated,
    access.allowed,
    verifyKey,
    pathname,
    router,
    getValidAccessToken,
  ]);

  let serverStatus: ServerVerifyStatus = "checking";
  let serverError = "";

  if (!initialized || loading || !isAuthenticated) {
    serverStatus = "checking";
  } else if (!roleResolved) {
    if (profileError) {
      serverStatus = "error";
      serverError = profileError;
    } else {
      serverStatus = "checking";
    }
  } else if (!access.allowed) {
    serverStatus = "denied";
  } else if (verification && verification.key === verifyKey) {
    serverStatus = verification.status;
    serverError = verification.error;
  } else {
    serverStatus = "checking";
  }

  if (serverStatus === "checking") {
    return (
      <main className="grid min-h-screen place-items-center bg-[#080e10] p-6 text-slate-100">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-400/20 border-t-emerald-400" />
          <p className="mt-4 text-sm font-semibold text-slate-300">
            {dict.common.loading}
          </p>
        </div>
      </main>
    );
  }

  if (serverStatus === "error") {
    return (
      <main className="grid min-h-screen place-items-center bg-[#080e10] p-6 text-slate-100">
        <section
          role="alert"
          className="w-full max-w-md rounded-2xl border border-amber-400/25 bg-[#101a1b] p-7 text-center shadow-2xl"
        >
          <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">
            {dict.common.brandFull}
          </p>
          <h1 className="mt-3 text-xl font-black text-white">
            Unable to Verify Admin Access
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            {serverError || "Please check your connection and try again."}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setVerification(null);
                void refreshAuth().finally(() =>
                  setVerifyAttempt((count) => count + 1)
                );
              }}
              className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-black text-emerald-950 transition hover:bg-emerald-400"
            >
              Retry Verification
            </button>
            <Link
              href="/"
              className="rounded-xl border border-white/20 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-white/10"
            >
              {dict.common.backToHome}
            </Link>
          </div>
        </section>
      </main>
    );
  }

  if (!access.allowed || serverStatus !== "authorized") {
    return (
      <main className="grid min-h-screen place-items-center bg-[#080e10] p-6 text-slate-100">
        <section
          role="alert"
          className="w-full max-w-md rounded-2xl border border-rose-400/25 bg-[#101a1b] p-7 text-center shadow-2xl"
        >
          <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">
            {dict.common.brandFull}
          </p>
          <h1 className="mt-3 text-xl font-black text-white">
            {dict.errors.adminAccessDenied}
          </h1>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/"
              className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-black text-emerald-950 transition hover:bg-emerald-400"
            >
              {dict.common.backToHome}
            </Link>
            {role === "business_partner" && isActive && (
              <Link
                href="/partner"
                className="rounded-xl border border-white/20 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-white/10"
              >
                {dict.nav.partnerDashboard}
              </Link>
            )}
          </div>
        </section>
      </main>
    );
  }

  return <>{children}</>;
}
