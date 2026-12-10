"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  BarChart3,
  CheckCircle2,
  Database,
  Gift,
  History,
  Info,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Store,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAdminToast } from "@/components/admin/AdminToastProvider";
import {
  paiseToRupees,
  type ReferralFinancialReport,
  type ReferralSettings,
  type WalletSummary,
} from "@/lib/referrals";

type AdminAccountRow = {
  user_id: string;
  referrer_type: "customer" | "business_partner" | "retailer";
  referral_code: string;
  is_suspended: boolean;
  suspension_reason: string | null;
  risk_score: number;
  risk_flags: string[];
  displayName: string;
  businessName: string | null;
  wallet: WalletSummary;
  referralsCount: number;
};

type AdminReferralRow = {
  id: string;
  referral_code: string;
  referrer_type: "customer" | "business_partner" | "retailer";
  referrer_user_id: string;
  referred_user_id: string;
  referrerName: string;
  referredName: string;
  status: string;
  first_order_id: string | null;
  firstOrderAmountRupees: number | null;
  rewardAmountRupees: number;
  delivered_at: string | null;
  eligibility_ends_at: string | null;
  reversal_reason: string | null;
  created_at: string;
};

type AdminLedgerRow = {
  id: string;
  transaction_code: string;
  user_id: string;
  userName: string;
  entry_type: string;
  direction: "CREDIT" | "DEBIT";
  amountRupees: number;
  status: string;
  order_id: string | null;
  reversal_reason: string | null;
  notes: string | null;
  available_at: string | null;
  expires_at: string | null;
  created_at: string;
};

type AdminAuditRow = {
  id: string;
  user_id: string | null;
  event_type: string;
  route: string;
  details: Record<string, unknown>;
  created_at: string;
};

type AdminReferralOverview = {
  migrationPending: boolean;
  masterSwitchEnabled: boolean;
  settings: ReferralSettings;
  financialReport: ReferralFinancialReport;
  accounts: AdminAccountRow[];
  referrals: AdminReferralRow[];
  ledger: AdminLedgerRow[];
  auditEvents: AdminAuditRow[];
};

type SettingsDraft = {
  customer_referral_enabled: boolean;
  partner_referral_enabled: boolean;
  retailer_referral_enabled: boolean;
  referrer_bonus_rupees: string;
  partner_referrer_bonus_rupees: string;
  retailer_referrer_bonus_rupees: string;
  welcome_discount_rupees: string;
  min_first_order_rupees: string;
  max_referral_reward_rupees: string;
  monthly_referral_reward_limit_rupees: string;
  reward_release_waiting_days: string;
  reward_expiry_days: string;
  max_redemption_per_order_rupees: string;
  max_redemption_pct_of_order: string;
  eligible_categories_csv: string;
  program_starts_at: string;
  program_ends_at: string;
};

function settingsToDraft(s: ReferralSettings): SettingsDraft {
  return {
    customer_referral_enabled: s.customer_referral_enabled,
    partner_referral_enabled: s.partner_referral_enabled,
    retailer_referral_enabled: s.retailer_referral_enabled,
    referrer_bonus_rupees: String(paiseToRupees(s.referrer_bonus_paise)),
    partner_referrer_bonus_rupees:
      s.partner_referrer_bonus_paise === null
        ? ""
        : String(paiseToRupees(s.partner_referrer_bonus_paise)),
    retailer_referrer_bonus_rupees:
      s.retailer_referrer_bonus_paise === null
        ? ""
        : String(paiseToRupees(s.retailer_referrer_bonus_paise)),
    welcome_discount_rupees: String(paiseToRupees(s.welcome_discount_paise)),
    min_first_order_rupees: String(paiseToRupees(s.min_first_order_paise)),
    max_referral_reward_rupees: String(paiseToRupees(s.max_referral_reward_paise)),
    monthly_referral_reward_limit_rupees: String(
      paiseToRupees(s.monthly_referral_reward_limit_paise)
    ),
    reward_release_waiting_days: String(s.reward_release_waiting_days),
    reward_expiry_days: String(s.reward_expiry_days),
    max_redemption_per_order_rupees: String(
      paiseToRupees(s.max_redemption_per_order_paise)
    ),
    max_redemption_pct_of_order: String(s.max_redemption_pct_of_order),
    eligible_categories_csv: (s.eligible_categories || []).join(", "),
    program_starts_at: s.program_starts_at ? s.program_starts_at.slice(0, 10) : "",
    program_ends_at: s.program_ends_at ? s.program_ends_at.slice(0, 10) : "",
  };
}

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₹${safe.toLocaleString("en-IN", {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function badgeClass(status: string): string {
  switch (status.toUpperCase()) {
    case "AVAILABLE":
      return "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200";
    case "PENDING":
      return "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200";
    case "REDEEMED":
      return "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200";
    case "REVERSED":
    case "CANCELLED":
      return "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200";
    default:
      return "border-stone-200 bg-stone-100 text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300";
  }
}

export default function AdminReferralsPage() {
  const { getValidAccessToken } = useAuth();
  const { pushToast } = useAdminToast();

  const [tab, setTab] = useState<"overview" | "settings" | "ledger" | "fraud">(
    "overview"
  );
  const [data, setData] = useState<AdminReferralOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  // Settings form & confirmation modal
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [confirmSettingsOpen, setConfirmSettingsOpen] = useState(false);
  const [settingsAuditReason, setSettingsAuditReason] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  // Master toggle confirmation modal
  const [pendingMasterToggle, setPendingMasterToggle] = useState<boolean | null>(null);
  const [togglingMaster, setTogglingMaster] = useState(false);

  // Sweep runner
  const [runningSweep, setRunningSweep] = useState(false);

  // Suspend modal
  const [suspendTarget, setSuspendTarget] = useState<{
    account: AdminAccountRow;
    suspend: boolean;
  } | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [submittingSuspend, setSubmittingSuspend] = useState(false);

  // Manual credit/debit form
  const [adjTargetUserId, setAdjTargetUserId] = useState("");
  const [adjDirection, setAdjDirection] = useState<"CREDIT" | "DEBIT">("CREDIT");
  const [adjAmountRupees, setAdjAmountRupees] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [submittingAdj, setSubmittingAdj] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getValidAccessToken();
      if (!token) {
        setError("Admin session required.");
        setLoading(false);
        return;
      }
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (categoryFilter !== "all") params.set("category", categoryFilter);
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (flaggedOnly) params.set("flaggedOnly", "1");

      const res = await fetch(`/api/admin/referrals?${params.toString()}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Unable to load referral programme overview.");
      }
      const overview = json as AdminReferralOverview;
      setData(overview);
      setDraft((prev) => prev || settingsToDraft(overview.settings));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load referral programme overview."
      );
    } finally {
      setLoading(false);
    }
  }, [getValidAccessToken, search, categoryFilter, statusFilter, flaggedOnly]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOverview();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOverview]);

  const handleConfirmMasterSwitch = async () => {
    if (pendingMasterToggle === null) return;
    setTogglingMaster(true);
    try {
      const token = await getValidAccessToken();
      const res = await fetch("/api/admin/referrals", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "toggle_master_switch",
          isEnabled: pendingMasterToggle,
          confirmed: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to toggle master referral switch.");
      }
      pushToast({
        tone: "success",
        title: `Referral Programme ${pendingMasterToggle ? "Enabled" : "Paused"}`,
        description: "Master switch updated and recorded in audit log.",
      });
      setPendingMasterToggle(null);
      await loadOverview();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Switch Update Failed",
        description: err instanceof Error ? err.message : "Unable to update switch.",
      });
    } finally {
      setTogglingMaster(false);
    }
  };

  const handleSaveSettingsConfirmed = async () => {
    if (!draft) return;
    setSavingSettings(true);
    try {
      const token = await getValidAccessToken();
      const eligibleCategories = draft.eligible_categories_csv
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

      const res = await fetch("/api/admin/referrals", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "update_settings",
          confirmed: true,
          reason: settingsAuditReason.trim() || "Admin updated referral rules",
          settings: {
            customer_referral_enabled: draft.customer_referral_enabled,
            partner_referral_enabled: draft.partner_referral_enabled,
            retailer_referral_enabled: draft.retailer_referral_enabled,
            referrer_bonus_rupees: Number(draft.referrer_bonus_rupees || 0),
            partner_referrer_bonus_rupees:
              draft.partner_referrer_bonus_rupees.trim() === ""
                ? null
                : Number(draft.partner_referrer_bonus_rupees),
            retailer_referrer_bonus_rupees:
              draft.retailer_referrer_bonus_rupees.trim() === ""
                ? null
                : Number(draft.retailer_referrer_bonus_rupees),
            welcome_discount_rupees: Number(draft.welcome_discount_rupees || 0),
            min_first_order_rupees: Number(draft.min_first_order_rupees || 0),
            max_referral_reward_rupees: Number(draft.max_referral_reward_rupees || 0),
            monthly_referral_reward_limit_rupees: Number(
              draft.monthly_referral_reward_limit_rupees || 0
            ),
            reward_release_waiting_days: Number(draft.reward_release_waiting_days || 0),
            reward_expiry_days: Number(draft.reward_expiry_days || 180),
            max_redemption_per_order_rupees: Number(
              draft.max_redemption_per_order_rupees || 0
            ),
            max_redemption_pct_of_order: Number(draft.max_redemption_pct_of_order || 50),
            eligible_categories: eligibleCategories,
            program_starts_at: draft.program_starts_at
              ? new Date(`${draft.program_starts_at}T00:00:00.000Z`).toISOString()
              : null,
            program_ends_at: draft.program_ends_at
              ? new Date(`${draft.program_ends_at}T23:59:59.000Z`).toISOString()
              : null,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to save referral settings.");
      }
      pushToast({
        tone: "success",
        title: "Programme Settings Saved",
        description: "New referral rules are active and logged in the audit trail.",
      });
      setConfirmSettingsOpen(false);
      setSettingsAuditReason("");
      if (json.settings) {
        setDraft(settingsToDraft(json.settings as ReferralSettings));
      }
      await loadOverview();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Settings Save Failed",
        description: err instanceof Error ? err.message : "Could not save settings.",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunSweep = async () => {
    setRunningSweep(true);
    try {
      const token = await getValidAccessToken();
      const res = await fetch("/api/admin/referrals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "run_lifecycle_sweep" }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Lifecycle sweep failed.");
      }
      pushToast({
        tone: "success",
        title: "Lifecycle Sweep Complete",
        description: `Released ${json.releasedCount || 0} rewards, expired ${json.expiredEntriesCount || 0}, sent ${json.expiryRemindersSent || 0} expiry reminders.`,
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Lifecycle Sweep Error",
        description: err instanceof Error ? err.message : "Sweep failed.",
      });
    } finally {
      setRunningSweep(false);
    }
  };

  const handleConfirmSuspend = async () => {
    if (!suspendTarget) return;
    if (suspendReason.trim().length < 5) {
      pushToast({
        tone: "error",
        title: "Audit Reason Required",
        description: "Please enter a clear reason (at least 5 characters).",
      });
      return;
    }
    setSubmittingSuspend(true);
    try {
      const token = await getValidAccessToken();
      const res = await fetch("/api/admin/referrals", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: suspendTarget.suspend ? "suspend_account" : "unsuspend_account",
          targetUserId: suspendTarget.account.user_id,
          reason: suspendReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Could not update account suspension status.");
      }
      pushToast({
        tone: "success",
        title: suspendTarget.suspend ? "Account Suspended" : "Account Reinstated",
        description: `${suspendTarget.account.referral_code} updated with audit record.`,
      });
      setSuspendTarget(null);
      setSuspendReason("");
      await loadOverview();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Action Failed",
        description: err instanceof Error ? err.message : "Unable to update account.",
      });
    } finally {
      setSubmittingSuspend(false);
    }
  };

  const handleManualAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjTargetUserId.trim()) {
      pushToast({
        tone: "error",
        title: "User Required",
        description: "Select or enter a target User ID.",
      });
      return;
    }
    if (adjReason.trim().length < 5) {
      pushToast({
        tone: "error",
        title: "Audit Reason Required",
        description: "Enter a clear reason (minimum 5 characters).",
      });
      return;
    }
    setSubmittingAdj(true);
    try {
      const token = await getValidAccessToken();
      const res = await fetch("/api/admin/referrals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "manual_adjust",
          targetUserId: adjTargetUserId.trim(),
          direction: adjDirection,
          amountRupees: Number(adjAmountRupees || 0),
          reason: adjReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Manual adjustment failed.");
      }
      pushToast({
        tone: "success",
        title: `Manual ${adjDirection} Recorded`,
        description: `₹${Number(adjAmountRupees).toFixed(2)} ${adjDirection.toLowerCase()}ed to immutable ledger.`,
      });
      setAdjAmountRupees("");
      setAdjReason("");
      await loadOverview();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Adjustment Rejected",
        description: err instanceof Error ? err.message : "Adjustment failed.",
      });
    } finally {
      setSubmittingAdj(false);
    }
  };

  const report = data?.financialReport;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-[#064531] dark:text-[#f4bd45]">
            <Gift className="h-3.5 w-3.5" aria-hidden="true" />
            SWAMY FOODS Growth &amp; Financial Controls
          </p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-[#11211a] sm:text-3xl dark:text-[#fff6e3]">
            Referral Programme &amp; Store Credit Wallet
          </h1>
          <p className="mt-1 text-sm text-stone-600 dark:text-emerald-100/75">
            Manage Customer, Business Partner &amp; Retailer referral bonuses, delivery-gated
            unlock windows, immutable ledger accounting, and anti-fraud controls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningSweep || loading}
            onClick={() => void handleRunSweep()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#064531] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#085c41] disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#141006] dark:hover:bg-[#ffd066]"
          >
            {runningSweep ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Run Release &amp; Expiry Sweep
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-bold text-stone-700 transition hover:bg-stone-50 dark:border-emerald-800 dark:bg-[#0d241b] dark:text-emerald-100"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Migration Pending Banner */}
      {data?.migrationPending && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100">
          <Database className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
          <div>
            <p className="font-bold">Referral Programme Database Migration Pending</p>
            <p className="mt-1 leading-5">
              Apply{" "}
              <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">
                database/migrations/20261201_referral_programme_rewards_wallet.sql
              </code>{" "}
              in your Supabase SQL editor to activate live referral wallets, ledger persistence,
              and atomic checkout reservations.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-stone-200 pb-3 dark:border-emerald-900/60">
        {(
          [
            { id: "overview", label: "Overview & Accounting", icon: BarChart3 },
            { id: "settings", label: "Programme Settings", icon: Settings2 },
            { id: "ledger", label: "Referrals & Immutable Ledger", icon: Wallet },
            { id: "fraud", label: "Fraud Review & Manual Adjustments", icon: ShieldAlert },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                active
                  ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                  : "bg-white text-stone-700 hover:bg-stone-100 dark:bg-[#0c2119] dark:text-emerald-100 dark:hover:bg-white/10"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading && !data ? (
        <div className="flex items-center gap-2 rounded-2xl border border-stone-200 bg-white p-8 text-sm font-semibold text-emerald-900 dark:border-emerald-900/60 dark:bg-[#0c2119] dark:text-emerald-100">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading SWAMY FOODS Referral Programme data...
        </div>
      ) : data && report ? (
        <>
          {/* TAB 1: OVERVIEW & FINANCIAL ACCOUNTING */}
          {tab === "overview" && (
            <div className="space-y-6">
              {/* Master Switch + Category Switches Row */}
              <div className="grid gap-4 lg:grid-cols-4">
                <div className="rounded-2xl border-2 border-[#064531]/30 bg-white p-5 shadow-sm dark:border-[#f4bd45]/40 dark:bg-[#0c2119]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/70">
                      Master Switch
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-black ${
                        data.masterSwitchEnabled
                          ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200"
                          : "bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-200"
                      }`}
                    >
                      {data.masterSwitchEnabled ? "ON" : "OFF"}
                    </span>
                  </div>
                  <p className="mt-2 text-sm font-black text-[#11211a] dark:text-[#fff6e3]">
                    referral_program_enabled
                  </p>
                  <button
                    type="button"
                    onClick={() => setPendingMasterToggle(!data.masterSwitchEnabled)}
                    className={`mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                      data.masterSwitchEnabled
                        ? "border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                        : "bg-emerald-800 text-white hover:bg-emerald-900"
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    {data.masterSwitchEnabled
                      ? "Pause Programme"
                      : "Enable Programme"}
                  </button>
                </div>

                {(
                  [
                    {
                      key: "customer",
                      title: "Customer Referrals",
                      enabled: data.settings.customer_referral_enabled,
                      bonus: paiseToRupees(data.settings.referrer_bonus_paise),
                      icon: Users,
                    },
                    {
                      key: "business_partner",
                      title: "Business Partner Referrals",
                      enabled: data.settings.partner_referral_enabled,
                      bonus: paiseToRupees(
                        data.settings.partner_referrer_bonus_paise ??
                          data.settings.referrer_bonus_paise
                      ),
                      icon: Store,
                    },
                    {
                      key: "retailer",
                      title: "Retailer Referrals",
                      enabled: data.settings.retailer_referral_enabled,
                      bonus: paiseToRupees(
                        data.settings.retailer_referrer_bonus_paise ??
                          data.settings.referrer_bonus_paise
                      ),
                      icon: Gift,
                    },
                  ] as const
                ).map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.key}
                      className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Icon
                          className="h-4 w-4 text-[#064531] dark:text-[#f4bd45]"
                          aria-hidden="true"
                        />
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            card.enabled
                              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                              : "bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300"
                          }`}
                        >
                          {card.enabled ? "Active" : "Paused"}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-black text-[#11211a] dark:text-[#fff6e3]">
                        {card.title}
                      </p>
                      <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/70">
                        Bonus: <strong className="font-mono">{formatInr(card.bonus)}</strong> ·{" "}
                        {report.byCategory[card.key].referralsCount} referrals
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Financial Accounting Separation Notice */}
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-100">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-[#f4bd45]" />
                <p className="leading-5">
                  <strong>Financial Accounting Separation:</strong> All SWAMY FOODS
                  referral bonuses and checkout reward redemptions are booked exclusively as
                  SWAMY FOODS platform marketing expense (
                  <code className="font-mono">platform_funded_discount</code> /{" "}
                  <code className="font-mono">reward_discount_amount</code>). Partner seller
                  earnings and commission payouts (
                  <code className="font-mono">net_seller_payable</code>) are never reduced.
                  All wallet balances are strictly store credit — zero bank withdrawal path.
                </p>
              </div>

              {/* Financial KPI Grid */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: "Total Rewards Created",
                    value: report.totalRewardsCreatedRupees,
                    sub: "Gross issued bonuses & credits",
                  },
                  {
                    label: "Pending Liability",
                    value: report.pendingLiabilityRupees,
                    sub: "Awaiting delivery + waiting window",
                  },
                  {
                    label: "Available Liability",
                    value: report.availableLiabilityRupees,
                    sub: "Spendable wallet store credit",
                  },
                  {
                    label: "Redeemed Store Credit",
                    value: report.redeemedRewardsRupees,
                    sub: "Used on SWAMY FOODS orders",
                  },
                  {
                    label: "Reversed Rewards",
                    value: report.reversedRewardsRupees,
                    sub: "Refunds, cancellations & RTO",
                  },
                  {
                    label: "Expired Rewards",
                    value: report.expiredRewardsRupees,
                    sub: "Past validity window",
                  },
                  {
                    label: "Referral-Attributed Sales",
                    value: report.referralAttributedSalesRupees,
                    sub: "Qualified first-order GMV",
                  },
                  {
                    label: "Net Contribution",
                    value: report.netReferralContributionRupees,
                    sub: `Sales minus ${formatInr(report.referralMarketingExpenseRupees)} expense`,
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/70">
                      {kpi.label}
                    </p>
                    <p className="mt-2 font-mono text-2xl font-black tabular-nums text-[#064531] dark:text-[#f4bd45]">
                      {formatInr(kpi.value)}
                    </p>
                    <p className="mt-1 text-xs text-stone-500 dark:text-emerald-100/65">
                      {kpi.sub}
                    </p>
                  </div>
                ))}
              </div>

              {/* Category Breakdown Table */}
              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <div className="border-b border-stone-200 px-5 py-4 dark:border-emerald-900/60">
                  <h2 className="text-sm font-black text-[#11211a] dark:text-[#fff6e3]">
                    Performance by Referral Category
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-stone-200 text-left text-xs dark:divide-emerald-900/50">
                    <thead className="bg-stone-50 text-[11px] font-bold uppercase text-stone-500 dark:bg-emerald-950/60 dark:text-emerald-200/70">
                      <tr>
                        <th className="px-5 py-3">Category</th>
                        <th className="px-5 py-3 text-right">Total Referrals</th>
                        <th className="px-5 py-3 text-right">Qualified First Orders</th>
                        <th className="px-5 py-3 text-right">Attributed Sales</th>
                        <th className="px-5 py-3 text-right">Rewards Issued</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                      {(
                        [
                          ["customer", "Customer Referrals"],
                          ["business_partner", "Business Partner Referrals"],
                          ["retailer", "Retailer Referrals"],
                        ] as const
                      ).map(([key, label]) => {
                        const row = report.byCategory[key];
                        return (
                          <tr key={key}>
                            <td className="px-5 py-3 font-bold">{label}</td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums">
                              {row.referralsCount}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums">
                              {row.qualifiedOrdersCount}
                            </td>
                            <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums">
                              {formatInr(row.attributedSalesRupees)}
                            </td>
                            <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums">
                              {formatInr(row.rewardsCreatedRupees)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PROGRAMME SETTINGS */}
          {tab === "settings" && draft && (
            <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4 dark:border-emerald-900/60">
                <div>
                  <h2 className="text-lg font-black text-[#11211a] dark:text-[#fff6e3]">
                    Referral Programme Rules &amp; Financial Limits
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/70">
                    All settings are persisted in <code className="font-mono">sf_referral_settings</code>{" "}
                    with explicit Admin confirmation and full audit logging.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDraft(settingsToDraft(data.settings))}
                  className="rounded-xl border border-stone-300 px-3 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50 dark:border-emerald-800 dark:text-emerald-100"
                >
                  Reset Unsaved Changes
                </button>
              </div>

              <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {/* Category Toggles */}
                <label className="flex items-center justify-between rounded-xl border border-stone-200 p-3.5 dark:border-emerald-900/60">
                  <span className="text-xs font-bold">Customer Referrals Enabled</span>
                  <input
                    type="checkbox"
                    checked={draft.customer_referral_enabled}
                    onChange={(e) =>
                      setDraft({ ...draft, customer_referral_enabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl border border-stone-200 p-3.5 dark:border-emerald-900/60">
                  <span className="text-xs font-bold">Business Partner Referrals Enabled</span>
                  <input
                    type="checkbox"
                    checked={draft.partner_referral_enabled}
                    onChange={(e) =>
                      setDraft({ ...draft, partner_referral_enabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl border border-stone-200 p-3.5 dark:border-emerald-900/60">
                  <span className="text-xs font-bold">Retailer Referrals Enabled</span>
                  <input
                    type="checkbox"
                    checked={draft.retailer_referral_enabled}
                    onChange={(e) =>
                      setDraft({ ...draft, retailer_referral_enabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>

                {/* Numeric Controls */}
                {(
                  [
                    ["referrer_bonus_rupees", "Default Referrer Bonus (₹)", "100"],
                    [
                      "partner_referrer_bonus_rupees",
                      "Business Partner Bonus Override (₹, optional)",
                      "Leave blank to use default",
                    ],
                    [
                      "retailer_referrer_bonus_rupees",
                      "Retailer Bonus Override (₹, optional)",
                      "Leave blank to use default",
                    ],
                    ["welcome_discount_rupees", "Referred Friend Welcome Credit (₹)", "50"],
                    ["min_first_order_rupees", "Minimum Qualifying First Order (₹)", "500"],
                    ["max_referral_reward_rupees", "Max Reward Cap Per Referral (₹)", "500"],
                    [
                      "monthly_referral_reward_limit_rupees",
                      "Monthly Referrer Limit (₹)",
                      "5000",
                    ],
                    [
                      "reward_release_waiting_days",
                      "Waiting Days After Delivery (Return Window)",
                      "7",
                    ],
                    ["reward_expiry_days", "Reward Validity / Expiry Days", "180"],
                    [
                      "max_redemption_per_order_rupees",
                      "Max Checkout Redemption Per Order (₹)",
                      "500",
                    ],
                    [
                      "max_redemption_pct_of_order",
                      "Max Checkout Redemption % of Order",
                      "50",
                    ],
                  ] as const
                ).map(([field, label, placeholder]) => (
                  <div key={field}>
                    <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                      {label}
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={draft[field]}
                      onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                      placeholder={placeholder}
                      className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-900 focus:border-emerald-700 focus:outline-none dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                    />
                  </div>
                ))}

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                    Eligible Categories (CSV, blank = all)
                  </label>
                  <input
                    type="text"
                    value={draft.eligible_categories_csv}
                    onChange={(e) =>
                      setDraft({ ...draft, eligible_categories_csv: e.target.value })
                    }
                    placeholder="e.g. Halwa, Sweets, Snacks"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-emerald-700 focus:outline-none dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                    Programme Start Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={draft.program_starts_at}
                    onChange={(e) =>
                      setDraft({ ...draft, program_starts_at: e.target.value })
                    }
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-emerald-700 focus:outline-none dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                    Programme End Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={draft.program_ends_at}
                    onChange={(e) =>
                      setDraft({ ...draft, program_ends_at: e.target.value })
                    }
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-emerald-700 focus:outline-none dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                  />
                </div>
              </div>

              <div className="mt-6 flex justify-end border-t border-stone-200 pt-5 dark:border-emerald-900/60">
                <button
                  type="button"
                  onClick={() => setConfirmSettingsOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#064531] px-5 py-3 text-xs font-bold text-white transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#141006]"
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Review &amp; Save Programme Settings
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: REFERRALS & IMMUTABLE LEDGER */}
          {tab === "ledger" && (
            <div className="space-y-6">
              {/* Filter Bar */}
              <div className="grid gap-3 rounded-2xl border border-stone-200 bg-white p-4 sm:grid-cols-3 dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search code, user, order ID, txn..."
                    className="w-full rounded-xl border border-stone-300 bg-white py-2 pl-9 pr-3 text-xs dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                  />
                </div>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                >
                  <option value="all">All Categories</option>
                  <option value="customer">Customer</option>
                  <option value="business_partner">Business Partner</option>
                  <option value="retailer">Retailer</option>
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="REGISTERED">REGISTERED</option>
                  <option value="PENDING">PENDING</option>
                  <option value="AVAILABLE">AVAILABLE</option>
                  <option value="REDEEMED">REDEEMED</option>
                  <option value="REVERSED">REVERSED</option>
                  <option value="EXPIRED">EXPIRED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>

              {/* Referrals Table */}
              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <div className="border-b border-stone-200 px-5 py-3.5 dark:border-emerald-900/60">
                  <h2 className="text-sm font-black">
                    Attributed Referrals ({data.referrals.length})
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-stone-200 text-left text-xs dark:divide-emerald-900/50">
                    <thead className="bg-stone-50 text-[11px] font-bold uppercase text-stone-500 dark:bg-emerald-950/60">
                      <tr>
                        <th className="px-4 py-3">Referrer</th>
                        <th className="px-4 py-3">Referred Customer</th>
                        <th className="px-4 py-3">Category</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">First Order</th>
                        <th className="px-4 py-3 text-right">Reward</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                      {data.referrals.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                            No referrals matching the current filters.
                          </td>
                        </tr>
                      ) : (
                        data.referrals.map((r) => (
                          <tr key={r.id}>
                            <td className="px-4 py-3">
                              <p className="font-bold">{r.referrerName}</p>
                              <p className="font-mono text-[11px] text-stone-500">
                                {r.referral_code}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-semibold">{r.referredName}</p>
                              <p className="text-[11px] text-stone-500">
                                {formatDate(r.created_at)}
                              </p>
                            </td>
                            <td className="px-4 py-3 uppercase text-[11px] font-bold">
                              {r.referrer_type.replace("_", " ")}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${badgeClass(
                                  r.status
                                )}`}
                              >
                                {r.status}
                              </span>
                              {r.reversal_reason && (
                                <p className="mt-1 max-w-xs text-[11px] text-rose-600">
                                  {r.reversal_reason}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px]">
                              {r.first_order_id ? (
                                <>
                                  <p>#{r.first_order_id.slice(0, 8)}</p>
                                  {r.firstOrderAmountRupees !== null && (
                                    <p className="text-stone-500">
                                      {formatInr(r.firstOrderAmountRupees)}
                                    </p>
                                  )}
                                </>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                              {formatInr(r.rewardAmountRupees)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Immutable Ledger Table */}
              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <div className="border-b border-stone-200 px-5 py-3.5 dark:border-emerald-900/60">
                  <h2 className="text-sm font-black">
                    Immutable Rewards Ledger ({data.ledger.length})
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-stone-200 text-left text-xs dark:divide-emerald-900/50">
                    <thead className="bg-stone-50 text-[11px] font-bold uppercase text-stone-500 dark:bg-emerald-950/60">
                      <tr>
                        <th className="px-4 py-3">Txn Code</th>
                        <th className="px-4 py-3">Wallet Owner</th>
                        <th className="px-4 py-3">Entry Type</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Created</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                      {data.ledger.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                            No ledger entries matching the current filters.
                          </td>
                        </tr>
                      ) : (
                        data.ledger.map((l) => (
                          <tr key={l.id}>
                            <td className="px-4 py-3 font-mono text-[11px] font-semibold">
                              {l.transaction_code}
                              {l.order_id && (
                                <p className="text-stone-400">#{l.order_id.slice(0, 8)}</p>
                              )}
                            </td>
                            <td className="px-4 py-3 font-semibold">{l.userName}</td>
                            <td className="px-4 py-3">
                              <p className="font-bold">{l.entry_type}</p>
                              {l.notes && (
                                <p className="max-w-sm text-[11px] text-stone-500">
                                  {l.notes}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${badgeClass(
                                  l.status
                                )}`}
                              >
                                {l.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[11px] text-stone-500">
                              {formatDate(l.created_at)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                              <span
                                className={`inline-flex items-center gap-0.5 ${
                                  l.direction === "CREDIT"
                                    ? "text-emerald-700 dark:text-emerald-300"
                                    : "text-rose-700 dark:text-rose-300"
                                }`}
                              >
                                {l.direction === "CREDIT" ? (
                                  <ArrowDownRight className="h-3.5 w-3.5" />
                                ) : (
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                )}
                                {l.direction === "CREDIT" ? "+" : "−"}{" "}
                                {formatInr(l.amountRupees)}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: FRAUD REVIEW & MANUAL ADJUSTMENTS */}
          {tab === "fraud" && (
            <div className="space-y-6">
              {/* Manual Credit / Debit Form */}
              <form
                onSubmit={handleManualAdjustment}
                className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]"
              >
                <h2 className="text-base font-black text-[#11211a] dark:text-[#fff6e3]">
                  Audited Manual Store Credit Adjustment
                </h2>
                <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/70">
                  Every manual credit or debit creates an immutable ledger entry, sends an
                  in-app wallet notification, prevents negative balances, and requires a
                  mandatory audit reason.
                </p>

                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-bold">
                      Target Wallet Account (User ID)
                    </label>
                    <input
                      type="text"
                      list="referral-account-options"
                      value={adjTargetUserId}
                      onChange={(e) => setAdjTargetUserId(e.target.value)}
                      placeholder="Select account or paste Supabase User UUID"
                      className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-mono dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                      required
                    />
                    <datalist id="referral-account-options">
                      {data.accounts.map((acc) => (
                        <option
                          key={acc.user_id}
                          value={acc.user_id}
                          label={`${acc.displayName} (${acc.referral_code})`}
                        />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold">Direction</label>
                    <select
                      value={adjDirection}
                      onChange={(e) =>
                        setAdjDirection(e.target.value as "CREDIT" | "DEBIT")
                      }
                      className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-bold dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                    >
                      <option value="CREDIT">CREDIT (+ Store Credit)</option>
                      <option value="DEBIT">DEBIT (− Deduct Credit)</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold">Amount (₹)</label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={adjAmountRupees}
                      onChange={(e) => setAdjAmountRupees(e.target.value)}
                      placeholder="e.g. 100"
                      className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-mono font-bold dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                      required
                    />
                  </div>

                  <div className="sm:col-span-2 lg:col-span-3">
                    <label className="mb-1 block text-xs font-bold">
                      Mandatory Audit Reason (min 5 chars)
                    </label>
                    <input
                      type="text"
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      placeholder="e.g. Goodwill store credit for delayed referral attribution verification"
                      className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
                      required
                    />
                  </div>

                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={submittingAdj}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#064531] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#085c41] disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#141006]"
                    >
                      {submittingAdj && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Apply {adjDirection}
                    </button>
                  </div>
                </div>
              </form>

              {/* Accounts & Fraud Risk Table */}
              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5 dark:border-emerald-900/60">
                  <h2 className="text-sm font-black">
                    Referral Accounts &amp; Risk Signals ({data.accounts.length})
                  </h2>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={flaggedOnly}
                      onChange={(e) => setFlaggedOnly(e.target.checked)}
                      className="h-4 w-4 accent-amber-600"
                    />
                    Show Flagged / Suspended Only
                  </label>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-stone-200 text-left text-xs dark:divide-emerald-900/50">
                    <thead className="bg-stone-50 text-[11px] font-bold uppercase text-stone-500 dark:bg-emerald-950/60">
                      <tr>
                        <th className="px-4 py-3">Account &amp; Code</th>
                        <th className="px-4 py-3">Category</th>
                        <th className="px-4 py-3 text-right">Available / Pending</th>
                        <th className="px-4 py-3">Risk &amp; Status</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                      {data.accounts.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                            No referral accounts match this filter.
                          </td>
                        </tr>
                      ) : (
                        data.accounts.map((acc) => (
                          <tr key={acc.user_id}>
                            <td className="px-4 py-3">
                              <p className="font-bold">{acc.displayName}</p>
                              <p className="font-mono text-[11px] text-stone-500">
                                {acc.referral_code} · {acc.referralsCount} referrals
                              </p>
                            </td>
                            <td className="px-4 py-3 text-[11px] font-bold uppercase">
                              {acc.referrer_type.replace("_", " ")}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <p className="font-bold text-emerald-800 dark:text-emerald-300">
                                {formatInr(acc.wallet.spendableAvailableRupees)}
                              </p>
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                Pending: {formatInr(acc.wallet.pendingRupees)}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                    acc.is_suspended
                                      ? "bg-rose-100 text-rose-900"
                                      : acc.risk_score >= 40
                                        ? "bg-amber-100 text-amber-900"
                                        : "bg-emerald-50 text-emerald-800"
                                  }`}
                                >
                                  {acc.is_suspended
                                    ? "SUSPENDED"
                                    : `Risk ${acc.risk_score}`}
                                </span>
                              </div>
                              {acc.suspension_reason && (
                                <p className="mt-1 text-[11px] text-rose-700">
                                  {acc.suspension_reason}
                                </p>
                              )}
                              {acc.risk_flags.length > 0 && (
                                <p className="mt-1 text-[11px] text-amber-800">
                                  {acc.risk_flags.join(" · ")}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setSuspendTarget({
                                    account: acc,
                                    suspend: !acc.is_suspended,
                                  });
                                  setSuspendReason("");
                                }}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-bold ${
                                  acc.is_suspended
                                    ? "bg-emerald-700 text-white hover:bg-emerald-800"
                                    : "border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                                }`}
                              >
                                {acc.is_suspended ? (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Reinstate
                                  </>
                                ) : (
                                  <>
                                    <Ban className="h-3.5 w-3.5" />
                                    Suspend
                                  </>
                                )}
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Audit Trail */}
              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <div className="flex items-center gap-2 border-b border-stone-200 px-5 py-3.5 dark:border-emerald-900/60">
                  <History className="h-4 w-4 text-[#064531] dark:text-[#f4bd45]" />
                  <h2 className="text-sm font-black">
                    Recent Referral Audit Events ({data.auditEvents.length})
                  </h2>
                </div>
                <div className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                  {data.auditEvents.length === 0 ? (
                    <p className="px-5 py-6 text-xs text-stone-500">
                      No referral audit events recorded yet.
                    </p>
                  ) : (
                    data.auditEvents.slice(0, 20).map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-xs"
                      >
                        <div>
                          <p className="font-mono font-bold text-[#064531] dark:text-[#f4bd45]">
                            {ev.event_type}
                          </p>
                          <p className="mt-0.5 text-[11px] text-stone-600 dark:text-emerald-100/75">
                            {typeof ev.details?.reason === "string"
                              ? `Reason: ${ev.details.reason}`
                              : ev.route}
                          </p>
                        </div>
                        <span className="text-[11px] text-stone-400">
                          {formatDate(ev.created_at)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      ) : null}

      {/* MODAL 1: Confirm Master Switch */}
      {pendingMasterToggle !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl dark:border-emerald-800 dark:bg-[#0c2119]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-700 dark:text-[#f4bd45]">
                <AlertTriangle className="h-5 w-5" />
                <h3 className="text-base font-black text-[#11211a] dark:text-[#fff6e3]">
                  Confirm Master Switch Change
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingMasterToggle(null)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-5 text-stone-600 dark:text-emerald-100/80">
              You are about to{" "}
              <strong>{pendingMasterToggle ? "ENABLE" : "PAUSE"}</strong> the SWAMY FOODS
              Referral Programme globally (<code className="font-mono">referral_program_enabled</code>).
              Existing available store credit in customer wallets remains safely preserved.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingMasterToggle(null)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={togglingMaster}
                onClick={() => void handleConfirmMasterSwitch()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#064531] px-4 py-2 text-xs font-bold text-white dark:bg-[#f4bd45] dark:text-[#141006]"
              >
                {togglingMaster && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm {pendingMasterToggle ? "Enable" : "Pause"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Confirm Settings Save */}
      {confirmSettingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl dark:border-emerald-800 dark:bg-[#0c2119]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-[#f4bd45]">
                <Info className="h-5 w-5" />
                <h3 className="text-base font-black text-[#11211a] dark:text-[#fff6e3]">
                  Confirm Referral Settings Update
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmSettingsOpen(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-5 text-stone-600 dark:text-emerald-100/80">
              Updated bonus amounts, waiting windows, and redemption caps will apply to
              subsequent referral calculations and be recorded in the Admin audit log.
            </p>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-bold">
                Audit Note (Recommended)
              </label>
              <input
                type="text"
                value={settingsAuditReason}
                onChange={(e) => setSettingsAuditReason(e.target.value)}
                placeholder="e.g. Festive referral campaign adjustment"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSettingsOpen(false)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleSaveSettingsConfirmed()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#064531] px-4 py-2 text-xs font-bold text-white dark:bg-[#f4bd45] dark:text-[#141006]"
              >
                {savingSettings && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm &amp; Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Suspend / Reinstate Account */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl dark:border-emerald-800 dark:bg-[#0c2119]">
            <h3 className="text-base font-black text-[#11211a] dark:text-[#fff6e3]">
              {suspendTarget.suspend
                ? "Suspend Referral Account"
                : "Reinstate Referral Account"}
            </h3>
            <p className="mt-2 text-xs text-stone-600 dark:text-emerald-100/80">
              Account:{" "}
              <strong className="font-mono">{suspendTarget.account.referral_code}</strong> (
              {suspendTarget.account.displayName})
            </p>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-bold">
                Mandatory Audit Reason (min 5 chars)
              </label>
              <input
                type="text"
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Document why this account is being suspended or reinstated"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-emerald-800 dark:bg-[#071812] dark:text-white"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingSuspend}
                onClick={() => void handleConfirmSuspend()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                {submittingSuspend && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
