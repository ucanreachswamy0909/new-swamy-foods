"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Lock,
  Save,
  Scale,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { MarketplacePolicyRecord } from "@/lib/marketplace-policy-controls";

export default function AdminMarketplacePolicyPanel() {
  const [policies, setPolicies] = useState<MarketplacePolicyRecord[]>([]);
  const [numericDrafts, setNumericDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !data.session?.access_token) {
      throw new Error("Admin session expired. Please sign in again.");
    }
    return data.session.access_token;
  }, []);

  const loadPolicies = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/marketplace-controls", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to load pricing & alert policies.");
      }
      const rows = (json.policies || []) as MarketplacePolicyRecord[];
      setPolicies(rows);
      setMigrationPending(Boolean(json.migrationPending));
      const drafts: Record<string, string> = {};
      for (const r of rows) {
        if (r.numeric_value !== null && r.numeric_value !== undefined) {
          drafts[r.policy_key] = String(r.numeric_value);
        }
      }
      setNumericDrafts(drafts);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load policy controls."
      );
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPolicies();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPolicies]);

  const updatePolicy = async (
    record: MarketplacePolicyRecord,
    nextEnabled: boolean,
    numericValue?: number
  ) => {
    setBusyKey(record.policy_key);
    setError("");
    setMessage("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/marketplace-controls", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          policy_key: record.policy_key,
          is_enabled: nextEnabled,
          numeric_value: numericValue,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not update policy.");
      }
      setPolicies((json.policies || []) as MarketplacePolicyRecord[]);
      setMessage(
        `${record.label} updated (${nextEnabled ? "ON" : "OFF"}${
          numericValue !== undefined ? `, value: ${numericValue}` : ""
        }).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const pricingPolicies = policies.filter(
    (p) => p.category === "pricing_modes" || p.category === "commercial_models"
  );
  const alertPolicies = policies.filter((p) => p.category === "order_alerts");

  return (
    <section className="mt-8 space-y-6">
      <div className="rounded-3xl border border-[#e3cca0] bg-white p-6 shadow-sm dark:border-[#1f4234] dark:bg-[#0d221a]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-[#b45309] dark:text-[#f4bd45]">
              <Scale className="h-3.5 w-3.5" />
              Pricing Governance, Margin Safety &amp; Order Sound Alerts
            </p>
            <h2 className="swamy-serif mt-1 text-xl font-black text-[#064531] dark:text-[#fff3dc]">
              Database-Backed Marketplace Pricing &amp; Partner Alert Controls
            </h2>
            <p className="mt-1 text-xs text-[#5c4632] dark:text-[#bfd3c8]">
              Control Seller price submissions, Admin Final Price mode, mandatory Seller approval, sound/push order alerts, reminder intervals, and Admin timeout escalation.
            </p>
          </div>
        </div>

        {migrationPending && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <span>
              Showing safe defaults. Apply{" "}
              <code className="font-mono">
                database/migrations/20261128_hybrid_commission_pricing_order_alerts.sql
              </code>{" "}
              to persist changes to <code className="font-mono">sf_marketplace_policy_controls</code>.
            </span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900 dark:border-red-800/70 dark:bg-red-950/40 dark:text-red-200">
            {error}
          </div>
        )}

        {message && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {message}
          </div>
        )}

        {loading ? (
          <p className="mt-4 text-xs text-stone-500 dark:text-stone-400">
            Loading marketplace pricing &amp; order alert policies...
          </p>
        ) : (
          <div className="mt-5 grid gap-6 lg:grid-cols-2">
            {/* Pricing Modes & Protections */}
            <div className="rounded-2xl border border-[#f0e2c3] bg-[#fffaf0] p-4 dark:border-[#1c3d2f] dark:bg-[#0a1c15]">
              <h3 className="flex items-center gap-2 text-sm font-black text-[#064531] dark:text-[#fff3dc]">
                <Scale className="h-4 w-4" />
                Pricing Modes &amp; Payout Protections ({pricingPolicies.length})
              </h3>
              <div className="mt-3 divide-y divide-[#e9dbb9] dark:divide-[#1a382c]">
                {pricingPolicies.map((p) => {
                  const locked = p.policy_key === "minimum_seller_payout_protection";
                  const busy = busyKey === p.policy_key;
                  return (
                    <div
                      key={p.policy_key}
                      className="flex items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-extrabold text-[#12261e] dark:text-[#fff3dc]">
                            {p.label}
                          </span>
                          {locked && (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-black text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200">
                              <Lock className="h-2.5 w-2.5" />
                              Always Protected
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#5c4632] dark:text-[#bfd3c8]">
                          {p.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={p.is_enabled}
                        disabled={busy || locked}
                        onClick={() => void updatePolicy(p, !p.is_enabled)}
                        className={`relative inline-flex h-6 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-60 ${
                          p.is_enabled
                            ? "bg-[#0a6b49]"
                            : "bg-stone-300 dark:bg-stone-700"
                        }`}
                      >
                        <span className="sr-only">Toggle {p.label}</span>
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                            p.is_enabled ? "translate-x-6" : "translate-x-1"
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Order Alerts, Sound Reminders & Timeout Escalation */}
            <div className="rounded-2xl border border-[#f0e2c3] bg-[#fffaf0] p-4 dark:border-[#1c3d2f] dark:bg-[#0a1c15]">
              <h3 className="flex items-center gap-2 text-sm font-black text-[#064531] dark:text-[#fff3dc]">
                <BellRing className="h-4 w-4" />
                Real-Time Order Alerts &amp; Escalation ({alertPolicies.length})
              </h3>
              <div className="mt-3 divide-y divide-[#e9dbb9] dark:divide-[#1a382c]">
                {alertPolicies.map((p) => {
                  const busy = busyKey === p.policy_key;
                  const hasNumber = p.numeric_value !== null && p.numeric_value !== undefined;
                  return (
                    <div
                      key={p.policy_key}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-extrabold text-[#12261e] dark:text-[#fff3dc]">
                          {p.label}
                        </span>
                        <p className="mt-0.5 text-[11px] text-[#5c4632] dark:text-[#bfd3c8]">
                          {p.description}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {hasNumber && (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={p.policy_key === "reminder_frequency_seconds" ? 10 : 5}
                              max={p.policy_key === "reminder_frequency_seconds" ? 300 : 240}
                              value={numericDrafts[p.policy_key] ?? String(p.numeric_value)}
                              onChange={(e) =>
                                setNumericDrafts((prev) => ({
                                  ...prev,
                                  [p.policy_key]: e.target.value,
                                }))
                              }
                              className="w-16 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-bold text-stone-900 dark:border-emerald-800 dark:bg-[#081510] dark:text-[#fff3dc]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void updatePolicy(
                                  p,
                                  p.is_enabled,
                                  Number(numericDrafts[p.policy_key] ?? p.numeric_value)
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-[#064531] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#0a5c41] disabled:opacity-50"
                            >
                              <Save className="h-3 w-3" />
                              Save
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={p.is_enabled}
                          disabled={busy}
                          onClick={() =>
                            void updatePolicy(
                              p,
                              !p.is_enabled,
                              hasNumber
                                ? Number(numericDrafts[p.policy_key] ?? p.numeric_value)
                                : undefined
                            )
                          }
                          className={`relative inline-flex h-6 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:opacity-60 ${
                            p.is_enabled
                              ? "bg-[#0a6b49]"
                              : "bg-stone-300 dark:bg-stone-700"
                          }`}
                        >
                          <span className="sr-only">Toggle {p.label}</span>
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                              p.is_enabled ? "translate-x-6" : "translate-x-1"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
