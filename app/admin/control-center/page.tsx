"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  CreditCard,
  Database,
  History,
  Info,
  Loader2,
  Percent,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Truck,
  UserCheck,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import type {
  FeatureControlRecord,
  FeatureControlStorageMode,
  FeatureControlUiGroup,
} from "@/lib/feature-controls";
import AdminMarketplacePolicyPanel from "@/components/admin/AdminMarketplacePolicyPanel";
import { useAdminToast } from "@/components/admin/AdminToastProvider";

type AuditLogRow = {
  id: string;
  actor_email: string | null;
  action: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
};

const GROUP_META: Record<
  FeatureControlUiGroup,
  { code: string; title: string; shortLabel: string; subtitle: string; icon: typeof Store }
> = {
  marketplace: {
    code: "A",
    title: "Multi-Vendor Marketplace",
    shortLabel: "Marketplace",
    subtitle:
      "Master marketplace mode, partner portal login, product submissions, live partner sales, multi-seller cart, and bulk buying.",
    icon: Store,
  },
  storefront: {
    code: "B",
    title: "Storefront & Customer Features",
    shortLabel: "Storefront",
    subtitle:
      "Customer registration, order acceptance, festive gift boxes, custom builder, reviews, video reviews, offers, coupons, referrals, and newsletter.",
    icon: ShoppingBag,
  },
  payments_finance: {
    code: "C",
    title: "Payments & Financial Controls",
    shortLabel: "Payments & Finance",
    subtitle:
      "Razorpay LIVE checkout, Cash on Delivery, pre-dispatch cancellation, automated & partial refunds, retries, and partner settlements ledger.",
    icon: CreditCard,
  },
  shipping: {
    code: "D",
    title: "Shipping & Fulfillment",
    shortLabel: "Shipping",
    subtitle:
      "Live shipping quotes, Shiprocket courier API, gift packaging, free-shipping campaigns, and rate-fallback loss prevention.",
    icon: Truck,
  },
  notifications: {
    code: "E",
    title: "Notifications & Alerts",
    shortLabel: "Notifications",
    subtitle:
      "Email, SMS, and WhatsApp channels plus granular order, payment, cancellation, refund, shipment, AWB, delivery, and partner alerts.",
    icon: Bell,
  },
  partner_kyc: {
    code: "F",
    title: "Partner Approval & KYC",
    shortLabel: "Partner & KYC",
    subtitle:
      "Control new Business Partner registration intake and manual vs auto onboarding approval policy.",
    icon: UserCheck,
  },
  pricing_commission: {
    code: "G",
    title: "Seller Pricing & Commission",
    shortLabel: "Pricing & Commission",
    subtitle:
      "Control server-verified bulk quantity price slabs and marketplace platform commission calculation.",
    icon: Percent,
  },
  security_audit: {
    code: "H",
    title: "Security & Audit",
    shortLabel: "Security & Audit",
    subtitle:
      "Enforce mandatory Admin approval before partner products go live and immediate alerts on payment or order-save anomalies.",
    icon: ShieldCheck,
  },
};

const GROUP_ORDER: FeatureControlUiGroup[] = [
  "marketplace",
  "storefront",
  "payments_finance",
  "shipping",
  "notifications",
  "partner_kyc",
  "pricing_commission",
  "security_audit",
];

function needsConfirmation(control: FeatureControlRecord, nextValue: boolean): boolean {
  if (!control.high_impact) return false;
  // Require confirmation when turning OFF critical protections/commerce or turning ON risky options
  const riskyEnableKeys = new Set([
    "cod_enabled",
    "partner_auto_approval_enabled",
    "partner_product_sales_enabled",
    "free_shipping_campaigns_enabled",
    "shipping_fallback_enabled",
  ]);
  if (riskyEnableKeys.has(control.control_key)) {
    return nextValue === true;
  }
  return nextValue === false;
}

export default function AdminControlCenterPage() {
  const { pushToast } = useAdminToast();
  const [controls, setControls] = useState<FeatureControlRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [storageMode, setStorageMode] = useState<FeatureControlStorageMode>("primary_table");
  const [dedicatedTablePending, setDedicatedTablePending] = useState(false);
  const [migrationPending, setMigrationPending] = useState(false);
  const [activeGroup, setActiveGroup] = useState<"all" | FeatureControlUiGroup>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "on" | "off">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    control: FeatureControlRecord;
    nextValue: boolean;
  } | null>(null);
  const [showMigrationNote, setShowMigrationNote] = useState(false);
  const [error, setError] = useState("");

  // Read optional ?q= parameter when navigating from Global Admin Search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const params = new URLSearchParams(window.location.search);
        const q = params.get("q");
        if (q) setSearch(q);
      } catch {
        // Ignore
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const getAuthToken = useCallback(async () => {
    const { data, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !data.session?.access_token) {
      throw new Error("Admin session expired. Please sign in again.");
    }
    return data.session.access_token;
  }, []);

  const fetchControlsData = useCallback(async () => {
    const token = await getAuthToken();
    const res = await fetch("/api/admin/controls", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || "Unable to load feature controls.");
    }
    return {
      controls: (json.controls || []) as FeatureControlRecord[],
      auditLogs: (json.auditLogs || []) as AuditLogRow[],
      migrationPending: Boolean(json.migrationPending),
      storageMode: (json.storageMode || "primary_table") as FeatureControlStorageMode,
      dedicatedTablePending: Boolean(json.dedicatedTablePending),
    };
  }, [getAuthToken]);

  const loadControls = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await fetchControlsData();
      setControls(result.controls);
      setAuditLogs(result.auditLogs);
      setMigrationPending(result.migrationPending);
      setStorageMode(result.storageMode);
      setDedicatedTablePending(result.dedicatedTablePending);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load feature controls.");
    } finally {
      setLoading(false);
    }
  }, [fetchControlsData]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadControls();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadControls]);

  const executeToggle = useCallback(
    async (control: FeatureControlRecord, nextValue: boolean) => {
      setSavingKey(control.control_key);
      setError("");

      try {
        const token = await getAuthToken();
        const res = await fetch("/api/admin/controls", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            control_key: control.control_key,
            is_enabled: nextValue,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "Could not save feature switch update.");
        }

        // Update state strictly from server-confirmed response
        if (Array.isArray(json.controls)) {
          setControls(json.controls as FeatureControlRecord[]);
        }
        if (Array.isArray(json.auditLogs)) {
          setAuditLogs(json.auditLogs as AuditLogRow[]);
        }
        if (json.storageMode) {
          setStorageMode(json.storageMode as FeatureControlStorageMode);
        }
        if (typeof json.dedicatedTablePending === "boolean") {
          setDedicatedTablePending(json.dedicatedTablePending);
        }
        setMigrationPending(false);

        pushToast({
          tone: "success",
          title: `${control.label}: ${nextValue ? "Active (ON)" : "Paused (OFF)"}`,
          description: `Saved to database and recorded in audit log (${
            control.is_enabled ? "ON" : "OFF"
          } -> ${nextValue ? "ON" : "OFF"}).`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to update feature control.";
        setError(msg);
        pushToast({
          tone: "error",
          title: `Could not update ${control.label}`,
          description: msg,
        });
      } finally {
        setSavingKey(null);
      }
    },
    [getAuthToken, pushToast]
  );

  const requestToggle = useCallback(
    (control: FeatureControlRecord) => {
      const nextValue = !control.is_enabled;
      if (needsConfirmation(control, nextValue)) {
        setConfirmTarget({ control, nextValue });
        return;
      }
      void executeToggle(control, nextValue);
    },
    [executeToggle]
  );

  const filteredControls = useMemo(() => {
    const q = search.trim().toLowerCase();
    return controls.filter((c) => {
      if (activeGroup !== "all" && c.ui_group !== activeGroup) return false;
      if (statusFilter === "on" && !c.is_enabled) return false;
      if (statusFilter === "off" && c.is_enabled) return false;
      if (!q) return true;
      return (
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.control_key.toLowerCase().includes(q) ||
        (c.enforced_in || "").toLowerCase().includes(q)
      );
    });
  }, [controls, activeGroup, statusFilter, search]);

  const groupedControls = useMemo(() => {
    const groups = new Map<FeatureControlUiGroup, FeatureControlRecord[]>();
    for (const grp of GROUP_ORDER) {
      const items = filteredControls.filter((c) => c.ui_group === grp);
      if (items.length > 0) groups.set(grp, items);
    }
    return groups;
  }, [filteredControls]);

  const enabledCount = controls.filter((c) => c.is_enabled).length;
  const pausedCount = controls.length - enabledCount;
  const highImpactCount = controls.filter((c) => c.high_impact).length;

  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Executive Header */}
      <section className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-[#f4bd45]">
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Platform Control Center
            </p>
            <h1 className="swamy-serif mt-1 text-2xl font-bold tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
              46 Server-Enforced Feature Switches
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-stone-600 dark:text-emerald-100/75">
              Every switch loads its authoritative database state, updates only after verified Admin API confirmation, and writes an immutable before/after audit record.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-xl border border-stone-200 bg-[#faf8f3] px-4 py-2.5 dark:border-emerald-900/60 dark:bg-[#081711]">
              <p className="text-[11px] font-medium text-stone-500 dark:text-emerald-200/65">
                Active ON
              </p>
              <p className="tabular-nums text-xl font-bold text-emerald-700 dark:text-emerald-400">
                {enabledCount}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-[#faf8f3] px-4 py-2.5 dark:border-emerald-900/60 dark:bg-[#081711]">
              <p className="text-[11px] font-medium text-stone-500 dark:text-emerald-200/65">
                Paused OFF
              </p>
              <p className="tabular-nums text-xl font-bold text-amber-700 dark:text-[#f4bd45]">
                {pausedCount}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-[#faf8f3] px-4 py-2.5 dark:border-emerald-900/60 dark:bg-[#081711]">
              <p className="text-[11px] font-medium text-stone-500 dark:text-emerald-200/65">
                Protected
              </p>
              <p className="tabular-nums text-xl font-bold text-[#064531] dark:text-[#fff3dc]">
                {highImpactCount}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadControls()}
              disabled={loading}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#064531] px-4 py-2 text-xs font-semibold text-[#064531] transition hover:bg-[#064531] hover:text-white disabled:opacity-50 dark:border-[#f4bd45] dark:text-[#f4bd45] dark:hover:bg-[#f4bd45] dark:hover:text-[#141006]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>

        {/* Persistence Health Strip */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200/80 pt-4 text-xs dark:border-emerald-900/60">
          <div className="flex items-center gap-2 text-stone-600 dark:text-emerald-100/80">
            <Database
              className="h-4 w-4 shrink-0 text-[#064531] dark:text-[#f4bd45]"
              aria-hidden="true"
            />
            {storageMode === "primary_table" && (
              <span>
                <strong className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Database Persistence Active
                </strong>{" "}
                · Backed by <code className="font-mono text-[11px]">public.sf_feature_controls</code>{" "}
                &amp; audited in <code className="font-mono text-[11px]">sf_audit_events</code>.
              </span>
            )}
            {storageMode === "audit_ledger" && (
              <span>
                <strong className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Live Persistence Active (PostgreSQL Audit Ledger Mode)
                </strong>{" "}
                · All 46 switches save and persist immediately across refreshes and sessions via{" "}
                <code className="font-mono text-[11px]">sf_audit_events</code>.
              </span>
            )}
            {storageMode === "unconfigured" && (
              <span className="text-amber-800 dark:text-amber-300">
                Server database credentials are not configured in this environment. Configure Supabase server keys to persist changes.
              </span>
            )}
          </div>

          {dedicatedTablePending && (
            <button
              type="button"
              onClick={() => setShowMigrationNote((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#064531] underline underline-offset-4 hover:opacity-80 dark:text-[#f4bd45]"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              {showMigrationNote ? "Hide Dedicated Table SQL Info" : "Dedicated Table Optimization Info"}
            </button>
          )}
        </div>

        {showMigrationNote && dedicatedTablePending && (
          <div className="mt-3 rounded-xl border border-stone-200 bg-[#faf8f3] p-4 text-xs leading-relaxed text-stone-700 dark:border-emerald-900/60 dark:bg-[#081711] dark:text-emerald-100/80">
            <p className="font-semibold text-[#064531] dark:text-[#fff3dc]">
              Optional Production Optimization: Dedicated Table Migration
            </p>
            <p className="mt-1">
              Switches are already persisting safely via your existing{" "}
              <code className="font-mono">public.sf_audit_events</code> table. When you are ready to promote to the dedicated{" "}
              <code className="font-mono">public.sf_feature_controls</code> table, run{" "}
              <code className="font-mono">
                database/migrations/20261130_feature_controls_complete_46_sync.sql
              </code>{" "}
              in Supabase SQL Editor — it automatically seeds all 46 rows and replays your latest switch states with zero data loss.
            </p>
          </div>
        )}
      </section>

      {migrationPending && storageMode === "unconfigured" && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <p className="font-bold">Database Tables Unavailable</p>
            <p className="mt-0.5 text-xs">
              Apply{" "}
              <code className="font-mono">
                database/migrations/20261130_feature_controls_complete_46_sync.sql
              </code>{" "}
              in Supabase SQL Editor to install the feature control table.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-200">
          {error}
        </div>
      )}

      {/* Search, Status & 8-Group Filter Toolbar */}
      <section className="mt-6 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-md">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by switch name, key, or enforced route..."
              className="h-11 w-full rounded-xl border border-stone-200 bg-white pl-10 pr-4 text-sm text-[#11211a] outline-none transition focus:border-[#064531] dark:border-emerald-900/70 dark:bg-[#0b1f17] dark:text-[#fff3dc] dark:focus:border-[#f4bd45]"
            />
          </div>

          <div
            role="group"
            aria-label="Filter by switch state"
            className="inline-flex self-start rounded-xl border border-stone-200 bg-white p-1 dark:border-emerald-900/70 dark:bg-[#0b1f17]"
          >
            {(
              [
                { id: "all", label: `All (${controls.length})` },
                { id: "on", label: `Active ON (${enabledCount})` },
                { id: "off", label: `Paused OFF (${pausedCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  statusFilter === opt.id
                    ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                    : "text-stone-600 hover:text-[#064531] dark:text-emerald-100/70 dark:hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 8 Executive Group Filter Tabs */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveGroup("all")}
            className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition ${
              activeGroup === "all"
                ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                : "border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-emerald-900/60 dark:bg-[#0b1f17] dark:text-emerald-100/80 dark:hover:bg-[#112c22]"
            }`}
          >
            All Groups ({controls.length})
          </button>
          {GROUP_ORDER.map((grp) => {
            const count = controls.filter((c) => c.ui_group === grp).length;
            const meta = GROUP_META[grp];
            return (
              <button
                key={grp}
                type="button"
                onClick={() => setActiveGroup(grp)}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition ${
                  activeGroup === grp
                    ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                    : "border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-emerald-900/60 dark:bg-[#0b1f17] dark:text-emerald-100/80 dark:hover:bg-[#112c22]"
                }`}
              >
                {meta.code}. {meta.shortLabel} ({count})
              </button>
            );
          })}
        </div>
      </section>

      {/* Switch Groups */}
      <section className="mt-6 space-y-6">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]"
              >
                <div className="h-5 w-52 animate-pulse rounded bg-stone-200 dark:bg-emerald-900/60" />
                <div className="mt-4 space-y-3">
                  <div className="h-14 w-full animate-pulse rounded-lg bg-stone-100 dark:bg-emerald-950/60" />
                  <div className="h-14 w-full animate-pulse rounded-lg bg-stone-100 dark:bg-emerald-950/60" />
                </div>
              </div>
            ))}
          </div>
        ) : groupedControls.size === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center dark:border-emerald-900/60 dark:bg-[#0b1f17]">
            <p className="text-sm font-semibold text-[#064531] dark:text-[#fff3dc]">
              No feature switches match your current search or filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setActiveGroup("all");
                setStatusFilter("all");
              }}
              className="mt-3 rounded-lg bg-[#064531] px-4 py-2 text-xs font-semibold text-white dark:bg-[#f4bd45] dark:text-[#141006]"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          Array.from(groupedControls.entries()).map(([grp, items]) => {
            const meta = GROUP_META[grp];
            const Icon = meta.icon;
            const grpOn = items.filter((i) => i.is_enabled).length;

            return (
              <div
                key={grp}
                className="overflow-hidden rounded-2xl border border-stone-200 bg-white dark:border-emerald-900/60 dark:bg-[#0b1f17]"
              >
                <div className="flex flex-col gap-2 border-b border-stone-200/80 bg-[#faf8f3] px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-[#081711]">
                  <div className="flex items-start gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#064531] text-[#f4bd45]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                        {meta.code}. {meta.title}
                      </h2>
                      <p className="mt-0.5 text-xs text-stone-600 dark:text-emerald-100/70">
                        {meta.subtitle}
                      </p>
                    </div>
                  </div>
                  <p className="tabular-nums shrink-0 text-xs font-semibold text-stone-500 dark:text-emerald-200/70">
                    {grpOn} / {items.length} active
                  </p>
                </div>

                <div className="divide-y divide-stone-200/70 dark:divide-emerald-900/50">
                  {items.map((ctrl) => {
                    const isBusy = savingKey === ctrl.control_key;
                    return (
                      <div
                        key={ctrl.control_key}
                        className="flex flex-col gap-4 px-5 py-4 transition-colors hover:bg-stone-50/70 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-white/[0.02]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <h3 className="text-sm font-bold text-[#11211a] dark:text-[#fff3dc]">
                              {ctrl.label}
                            </h3>
                            <span
                              className={`text-xs font-bold ${
                                ctrl.is_enabled
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : "text-stone-500 dark:text-stone-400"
                              }`}
                            >
                              {ctrl.is_enabled ? "Active · ON" : "Paused · OFF"}
                            </span>
                            {ctrl.high_impact && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-[#f4bd45]">
                                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                                High impact
                              </span>
                            )}
                          </div>

                          <p className="mt-1 text-xs leading-relaxed text-stone-600 dark:text-emerald-100/75">
                            {ctrl.description}
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500 dark:text-emerald-200/60">
                            <code className="font-mono">{ctrl.control_key}</code>
                            <span aria-hidden="true">·</span>
                            <span>Enforced in: {ctrl.enforced_in}</span>
                            {ctrl.updated_at && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  Updated {new Date(ctrl.updated_at).toLocaleString("en-IN")}
                                  {ctrl.updated_by_email ? ` by ${ctrl.updated_by_email}` : ""}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          {isBusy && (
                            <Loader2
                              className="h-4 w-4 animate-spin text-[#064531] dark:text-[#f4bd45]"
                              aria-hidden="true"
                            />
                          )}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={ctrl.is_enabled}
                            aria-label={`Toggle ${ctrl.label}`}
                            disabled={isBusy || savingKey !== null}
                            onClick={() => requestToggle(ctrl)}
                            className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                              ctrl.is_enabled
                                ? "bg-[#0a6b49]"
                                : "bg-stone-300 dark:bg-stone-700"
                            }`}
                          >
                            <span
                              className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                                ctrl.is_enabled ? "translate-x-6" : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Pricing Modes, Order Alerts & Timeout Escalation Policies */}
      <AdminMarketplacePolicyPanel />

      {/* Immutable Audit Trail */}
      <section className="mt-8 rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
        <div className="flex items-center gap-2">
          <History
            className="h-5 w-5 text-[#064531] dark:text-[#f4bd45]"
            aria-hidden="true"
          />
          <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
            Recent Control Change Audit Trail
          </h2>
        </div>
        <p className="mt-1 text-xs text-stone-600 dark:text-emerald-100/70">
          Every switch update records Admin identity, timestamp, previous state, and new state in{" "}
          <code className="font-mono">sf_audit_events</code>.
        </p>

        {auditLogs.length === 0 ? (
          <p className="mt-4 rounded-xl border border-stone-200 bg-[#faf8f3] p-4 text-xs text-stone-500 dark:border-emerald-900/50 dark:bg-[#081711] dark:text-emerald-200/65">
            No feature switch updates recorded yet. Toggle any switch above to verify audit tracking.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] font-semibold text-stone-500 dark:border-emerald-900/60 dark:text-emerald-200/65">
                  <th className="py-2.5 pr-4">Timestamp</th>
                  <th className="py-2.5 pr-4">Admin User</th>
                  <th className="py-2.5 pr-4">Feature Switch</th>
                  <th className="py-2.5">Transition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                {auditLogs.map((log) => {
                  const details = log.details || {};
                  const prev = details.previous_value;
                  const next = details.new_value;
                  return (
                    <tr
                      key={log.id}
                      className="hover:bg-stone-50/70 dark:hover:bg-white/[0.02]"
                    >
                      <td className="tabular-nums whitespace-nowrap py-2.5 pr-4 text-stone-500 dark:text-emerald-200/65">
                        {new Date(log.created_at).toLocaleString("en-IN")}
                      </td>
                      <td className="py-2.5 pr-4 font-medium text-[#11211a] dark:text-[#fff3dc]">
                        {log.actor_email || "Admin"}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="font-semibold text-[#11211a] dark:text-[#fff3dc]">
                          {String(details.label || log.entity_id || "")}
                        </span>
                        {log.entity_id && (
                          <span className="ml-2 font-mono text-[11px] text-stone-400">
                            {log.entity_id}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2.5 font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2
                            className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                            aria-hidden="true"
                          />
                          <span className="text-stone-500 dark:text-emerald-200/60">
                            {prev === true ? "ON" : prev === false ? "OFF" : String(prev)}
                          </span>
                          <span aria-hidden="true">-&gt;</span>
                          <span
                            className={
                              next
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-amber-700 dark:text-[#f4bd45]"
                            }
                          >
                            {next ? "ON" : "OFF"}
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* High-Impact Confirmation Dialog */}
      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm high-impact feature switch change"
          onClick={() => setConfirmTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl dark:border-emerald-800/80 dark:bg-[#0c2119]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-[#f4bd45]">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#11211a] dark:text-[#fff3dc]">
                    Confirm High-Impact Change
                  </h3>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/70">
                    {confirmTarget.control.label} ({confirmTarget.control.is_enabled ? "ON" : "OFF"}{" "}
                    -&gt; {confirmTarget.nextValue ? "ON" : "OFF"})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                aria-label="Cancel change"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs leading-relaxed text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100">
              {confirmTarget.control.impact_warning ||
                "This platform setting affects live customer or Business Partner workflows immediately."}
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                className="min-h-[40px] rounded-xl border border-stone-200 px-4 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50 dark:border-emerald-800 dark:text-emerald-100 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmTarget;
                  setConfirmTarget(null);
                  void executeToggle(target.control, target.nextValue);
                }}
                className="min-h-[40px] rounded-xl bg-[#064531] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#141006]"
              >
                Confirm &amp; Save
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
