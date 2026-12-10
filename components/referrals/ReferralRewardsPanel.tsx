"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  Info,
  MessageCircle,
  RefreshCw,
  Share2,
  ShieldAlert,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";

export type ReferralDashboardMode = "customer" | "business_partner" | "retailer";

type WalletSummary = {
  availablePaise: number;
  availableRupees: number;
  spendableAvailablePaise: number;
  spendableAvailableRupees: number;
  reservedPaise: number;
  reservedRupees: number;
  pendingPaise: number;
  pendingRupees: number;
  totalEarnedPaise: number;
  totalEarnedRupees: number;
  totalRedeemedPaise: number;
  totalRedeemedRupees: number;
  reversedPaise: number;
  reversedRupees: number;
  expiredPaise: number;
  expiredRupees: number;
  expiringSoonPaise: number;
  expiringSoonRupees: number;
};

type ReferralDashboardResponse = {
  migrationPending: boolean;
  programActive: boolean;
  programInactiveReason?: string | null;
  account: {
    user_id: string;
    referrer_type: ReferralDashboardMode;
    referral_code: string;
    is_suspended: boolean;
    suspension_reason: string | null;
  } | null;
  shareUrl: string;
  whatsappShareUrl: string;
  wallet: WalletSummary;
  rules: {
    referrerBonusRupees: number;
    welcomeDiscountRupees: number;
    minFirstOrderRupees: number;
    waitingDays: number;
    expiryDays: number;
    maxRedemptionPerOrderRupees: number;
    maxRedemptionPctOfOrder: number;
    monthlyLimitRupees: number;
    eligibleCategories: string[];
  };
  stats: {
    totalReferrals: number;
    qualifiedFirstOrders: number;
    pendingRewardsCount: number;
    availableRewardsCount: number;
  };
  referrals: Array<{
    id: string;
    referredDisplayName: string;
    referrer_type: string;
    status: string;
    first_order_id: string | null;
    first_order_amount_rupees: number | null;
    delivered_at: string | null;
    eligibility_ends_at: string | null;
    reward_amount_rupees: number;
    reversal_reason: string | null;
    created_at: string;
  }>;
  ledger: Array<{
    id: string;
    transaction_code: string;
    entry_type: string;
    direction: "CREDIT" | "DEBIT";
    amount_rupees: number;
    status: string;
    order_id: string | null;
    available_at: string | null;
    redeemed_at: string | null;
    reversed_at: string | null;
    expires_at: string | null;
    reversal_reason: string | null;
    notes: string | null;
    created_at: string;
  }>;
  notifications: Array<{
    id: string;
    event_type: string;
    title: string;
    message: string;
    is_read: boolean;
    created_at: string;
  }>;
  unreadNotificationsCount: number;
};

const MODE_META: Record<
  ReferralDashboardMode,
  { badge: string; heading: string; subheading: string }
> = {
  customer: {
    badge: "Customer Referral Programme",
    heading: "Invite Friends & Earn SWAMY FOODS Store Credit",
    subheading:
      "Share your unique link with family and friends. Once their first eligible order is delivered and clears the return window, your reward unlocks in your SWAMY FOODS Rewards Wallet.",
  },
  business_partner: {
    badge: "Business Partner Referral Programme",
    heading: "Refer Customers & Grow Your Store Credit Wallet",
    subheading:
      "Share your partner referral link with new customers. Earned rewards are funded by SWAMY FOODS as store credit and never affect your seller payout settlements.",
  },
  retailer: {
    badge: "Retailer Referral Programme",
    heading: "Retailer Referral & Store Credit Rewards Wallet",
    subheading:
      "Invite new customers to SWAMY FOODS with your retailer referral code and earn verified store credit usable on SWAMY FOODS orders.",
  },
};

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₹${safe.toLocaleString("en-IN", {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function statusBadgeStyle(status: string): string {
  switch (status.toUpperCase()) {
    case "AVAILABLE":
      return "border-emerald-200 bg-emerald-50 text-emerald-900";
    case "PENDING":
      return "border-amber-200 bg-amber-50 text-amber-900";
    case "REDEEMED":
      return "border-sky-200 bg-sky-50 text-sky-900";
    case "REVERSED":
    case "CANCELLED":
      return "border-rose-200 bg-rose-50 text-rose-900";
    case "EXPIRED":
      return "border-stone-300 bg-stone-100 text-stone-700";
    default:
      return "border-stone-200 bg-stone-50 text-stone-700";
  }
}

function formatEntryType(entryType: string): string {
  return entryType
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function ReferralRewardsPanel({
  mode,
}: {
  mode: ReferralDashboardMode;
}) {
  const { initialized, isAuthenticated, getValidAccessToken } = useAuth();
  const [data, setData] = useState<ReferralDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<"referrals" | "ledger" | "notifications">(
    "referrals"
  );
  const [copiedField, setCopiedField] = useState<"code" | "link" | null>(null);
  const [shareFeedback, setShareFeedback] = useState("");
  const [markingRead, setMarkingRead] = useState(false);

  const meta = MODE_META[mode];

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getValidAccessToken();
      if (!token) {
        setData(null);
        setLoading(false);
        return;
      }
      const res = await fetch(`/api/referrals/me?mode=${encodeURIComponent(mode)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Unable to load referral rewards wallet.");
      }
      setData(json as ReferralDashboardResponse);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load referral rewards wallet."
      );
    } finally {
      setLoading(false);
    }
  }, [getValidAccessToken, mode]);

  useEffect(() => {
    if (!initialized) return;
    if (!isAuthenticated) {
      const timer = window.setTimeout(() => {
        setLoading(false);
        setData(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialized, isAuthenticated, loadDashboard]);

  const handleCopy = async (value: string, field: "code" | "link") => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setShareFeedback(
        field === "code" ? "Referral code copied!" : "Referral link copied!"
      );
      window.setTimeout(() => {
        setCopiedField(null);
        setShareFeedback("");
      }, 2400);
    } catch {
      setShareFeedback("Copy not supported in this browser. Please select and copy manually.");
    }
  };

  const handleNativeShare = async () => {
    if (!data?.shareUrl || !data.account) return;
    const shareText = `Order authentic Madugula Halwa & traditional Andhra sweets from SWAMY FOODS using my referral code ${data.account.referral_code}: ${data.shareUrl}`;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "SWAMY FOODS Referral Invitation",
          text: shareText,
          url: data.shareUrl,
        });
        return;
      } catch {
        // User cancelled or native share unavailable; fall back to copy
      }
    }
    await handleCopy(data.shareUrl, "link");
  };

  const handleMarkNotificationsRead = async () => {
    if (!data || data.unreadNotificationsCount === 0) return;
    setMarkingRead(true);
    try {
      const token = await getValidAccessToken();
      if (!token) return;
      const res = await fetch("/api/referrals/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "mark_notifications_read" }),
      });
      if (res.ok) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                unreadNotificationsCount: 0,
                notifications: prev.notifications.map((n) => ({
                  ...n,
                  is_read: true,
                })),
              }
            : prev
        );
      }
    } finally {
      setMarkingRead(false);
    }
  };

  if (!initialized || loading) {
    return (
      <div className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3 text-sm font-semibold text-emerald-900">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading SWAMY FOODS Referral &amp; Rewards Wallet...
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  if (error) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-rose-950 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm font-semibold">
            <ShieldAlert className="h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="rounded-xl bg-rose-900 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const reversedAndExpired =
    Number(data.wallet.reversedRupees || 0) +
    Number(data.wallet.expiredRupees || 0);

  return (
    <div className="overflow-hidden rounded-3xl border border-emerald-900/15 bg-white shadow-sm">
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#064531] via-[#083828] to-[#052319] p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-[#f4bd45]">
              <Gift className="h-3.5 w-3.5" aria-hidden="true" />
              {meta.badge}
            </p>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-[#fff8ea] sm:text-3xl">
              {meta.heading}
            </h2>
            <p className="mt-2 text-sm leading-6 text-emerald-100/85">
              {meta.subheading}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/20"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
            <Link
              href="/checkout"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f4bd45] px-4 py-2 text-xs font-extrabold text-[#141006] transition hover:bg-[#ffd066]"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              Redeem at Checkout
            </Link>
          </div>
        </div>

        {/* Store Credit Only Policy Notice */}
        <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-[#f4bd45]/35 bg-[#f4bd45]/10 px-4 py-3 text-xs leading-5 text-[#fff4d6]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#f4bd45]" aria-hidden="true" />
          <p>
            <strong className="font-bold text-[#f4bd45]">Store Credit Only:</strong>{" "}
            SWAMY FOODS Rewards Wallet credits can only be redeemed for purchases on
            SWAMY FOODS checkout. Rewards are non-transferable and cannot be withdrawn
            to any bank account, UPI, or cash.
          </p>
        </div>

        {data.migrationPending && (
          <div className="mt-4 rounded-2xl border border-amber-300/40 bg-amber-500/20 px-4 py-3 text-xs font-medium text-amber-100">
            Referral Programme database tables are pending activation by the administrator.
            Preview balances and referral tools will go live immediately after migration.
          </div>
        )}

        {!data.migrationPending && !data.programActive && (
          <div className="mt-4 rounded-2xl border border-amber-300/40 bg-amber-500/20 px-4 py-3 text-xs font-medium text-amber-100">
            <strong>Programme Notice:</strong>{" "}
            {data.programInactiveReason ||
              "New referral bonuses are currently paused by SWAMY FOODS. Existing available store credit remains usable at checkout."}
          </div>
        )}

        {data.account?.is_suspended && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-300/50 bg-rose-950/60 px-4 py-3 text-xs text-rose-100">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
            <div>
              <p className="font-bold">Rewards Account Temporarily Suspended</p>
              <p className="mt-0.5 text-rose-200/90">
                {data.account.suspension_reason ||
                  "This referral account is under review by SWAMY FOODS Admin. Reward release and redemption are paused during review."}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Main Content Body */}
      <div className="space-y-6 p-5 sm:p-7">
        {/* Unique Code & Sharing Bar */}
        {data.account && (
          <div className="rounded-2xl border border-stone-200 bg-[#faf8f3] p-4 sm:p-5">
            <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-center">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-bold uppercase tracking-[0.14em] text-stone-500">
                    Your Unique Referral Code
                  </span>
                  <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 font-mono text-base font-black tracking-wider text-emerald-950">
                    {data.account.referral_code}
                  </span>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-700">
                  <span className="truncate font-mono">{data.shareUrl}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy(data.account!.referral_code, "code")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-bold text-stone-800 transition hover:bg-stone-50"
                >
                  {copiedField === "code" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Copy Code
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopy(data.shareUrl, "link")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-900/20 bg-emerald-950 px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-900"
                >
                  {copiedField === "link" ? (
                    <Check className="h-3.5 w-3.5 text-[#f4bd45]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Copy Link
                </button>

                {data.whatsappShareUrl && (
                  <a
                    href={data.whatsappShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#128c4b] px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-[#0e743d]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    WhatsApp
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => void handleNativeShare()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-bold text-stone-800 transition hover:bg-stone-50"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Share
                </button>
              </div>
            </div>

            {shareFeedback && (
              <p className="mt-2.5 text-xs font-semibold text-emerald-800">
                {shareFeedback}
              </p>
            )}
          </div>
        )}

        {/* Wallet Balance KPI Grid */}
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <div className="rounded-2xl border-2 border-emerald-800 bg-emerald-950 p-4 text-white">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#f4bd45]">
              Available to Spend
            </p>
            <p className="mt-2 font-mono text-2xl font-black tabular-nums">
              {formatInr(data.wallet.spendableAvailableRupees)}
            </p>
            <p className="mt-1 text-[11px] text-emerald-200/80">
              Usable on SWAMY FOODS checkout
            </p>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
              Pending Unlock
            </p>
            <p className="mt-2 font-mono text-2xl font-black tabular-nums text-amber-950">
              {formatInr(data.wallet.pendingRupees)}
            </p>
            <p className="mt-1 text-[11px] text-amber-800">
              Unlocks {data.rules.waitingDays}d after delivery
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Reserved in Checkout
            </p>
            <p className="mt-2 font-mono text-2xl font-black tabular-nums text-stone-900">
              {formatInr(data.wallet.reservedRupees)}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Held during active payment
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Total Earned
            </p>
            <p className="mt-2 font-mono text-2xl font-black tabular-nums text-emerald-900">
              {formatInr(data.wallet.totalEarnedRupees)}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              {data.stats.totalReferrals} invited · {data.stats.qualifiedFirstOrders} ordered
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Total Redeemed
            </p>
            <p className="mt-2 font-mono text-2xl font-black tabular-nums text-sky-900">
              {formatInr(data.wallet.totalRedeemedRupees)}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Applied on past orders
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Reversed / Expired
            </p>
            <p className="mt-2 font-mono text-2xl font-black tabular-nums text-stone-700">
              {formatInr(reversedAndExpired)}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Refunds, cancels &amp; expired
            </p>
          </div>
        </div>

        {/* Expiring Soon Notice */}
        {data.wallet.expiringSoonRupees > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-semibold">
              <Clock className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                <strong>{formatInr(data.wallet.expiringSoonRupees)}</strong> in store credit
                is expiring within the next 7 days. Use it on your next SWAMY FOODS order!
              </span>
            </div>
            <Link
              href="/shop"
              className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white hover:bg-amber-900"
            >
              Shop Now
            </Link>
          </div>
        )}

        {/* Programme Rules Summary Strip */}
        <div className="grid gap-3 rounded-2xl border border-stone-200 bg-[#f8f7f2] p-4 text-xs sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <p className="font-semibold text-stone-500">Your Referrer Bonus</p>
            <p className="mt-0.5 text-sm font-black text-emerald-950">
              {formatInr(data.rules.referrerBonusRupees)} / referral
            </p>
          </div>
          <div>
            <p className="font-semibold text-stone-500">Friend Welcome Credit</p>
            <p className="mt-0.5 text-sm font-black text-emerald-950">
              {data.rules.welcomeDiscountRupees > 0
                ? formatInr(data.rules.welcomeDiscountRupees)
                : "None configured"}
            </p>
          </div>
          <div>
            <p className="font-semibold text-stone-500">Min First Order</p>
            <p className="mt-0.5 text-sm font-black text-stone-900">
              {formatInr(data.rules.minFirstOrderRupees)}
            </p>
          </div>
          <div>
            <p className="font-semibold text-stone-500">Unlock &amp; Validity</p>
            <p className="mt-0.5 text-sm font-black text-stone-900">
              {data.rules.waitingDays}d after delivery · {data.rules.expiryDays}d valid
            </p>
          </div>
          <div>
            <p className="font-semibold text-stone-500">Checkout Redemption Cap</p>
            <p className="mt-0.5 text-sm font-black text-stone-900">
              Up to {formatInr(data.rules.maxRedemptionPerOrderRupees)} ({data.rules.maxRedemptionPctOfOrder}% max)
            </p>
          </div>
        </div>

        {/* Tabs: Referrals / Ledger / Notifications */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("referrals")}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === "referrals"
                    ? "bg-emerald-950 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                My Referrals ({data.referrals.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("ledger")}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === "ledger"
                    ? "bg-emerald-950 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                Rewards Ledger ({data.ledger.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("notifications")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === "notifications"
                    ? "bg-emerald-950 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                Notifications
                {data.unreadNotificationsCount > 0 && (
                  <span className="rounded-md bg-[#f4bd45] px-1.5 py-0.5 text-[10px] font-black text-[#141006]">
                    {data.unreadNotificationsCount}
                  </span>
                )}
              </button>
            </div>

            {activeTab === "notifications" && data.unreadNotificationsCount > 0 && (
              <button
                type="button"
                disabled={markingRead}
                onClick={() => void handleMarkNotificationsRead()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                Mark all read
              </button>
            )}
          </div>

          {/* Tab 1: My Referrals */}
          {activeTab === "referrals" && (
            <div className="mt-4">
              {data.referrals.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-8 text-center">
                  <Sparkles
                    className="mx-auto h-7 w-7 text-emerald-700"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-sm font-bold text-stone-900">
                    No referrals recorded yet
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-xs text-stone-600">
                    Share your referral code or link above. When a new customer registers
                    and completes their first eligible order of at least{" "}
                    {formatInr(data.rules.minFirstOrderRupees)}, you will see it tracked
                    here in real time.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-stone-200">
                  <table className="min-w-full divide-y divide-stone-200 text-left text-xs">
                    <thead className="bg-stone-50 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                      <tr>
                        <th className="px-4 py-3">Referred Customer</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">First Order</th>
                        <th className="px-4 py-3">Delivered / Unlock</th>
                        <th className="px-4 py-3 text-right">Reward</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 bg-white">
                      {data.referrals.map((ref) => (
                        <tr key={ref.id} className="hover:bg-stone-50/60">
                          <td className="px-4 py-3">
                            <p className="font-bold text-stone-900">
                              {ref.referredDisplayName}
                            </p>
                            <p className="text-[11px] text-stone-500">
                              Joined {formatShortDate(ref.created_at)}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${statusBadgeStyle(
                                ref.status
                              )}`}
                            >
                              {ref.status}
                            </span>
                            {ref.reversal_reason && (
                              <p className="mt-1 max-w-xs text-[11px] text-rose-700">
                                {ref.reversal_reason}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-stone-700">
                            {ref.first_order_id ? (
                              <>
                                <p className="font-semibold">
                                  #{ref.first_order_id.slice(0, 8)}
                                </p>
                                {ref.first_order_amount_rupees !== null && (
                                  <p className="text-[11px] text-stone-500">
                                    {formatInr(ref.first_order_amount_rupees)}
                                  </p>
                                )}
                              </>
                            ) : (
                              <span className="text-stone-400">Awaiting first order</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-stone-600">
                            {ref.delivered_at ? (
                              <>
                                <p>Delivered: {formatShortDate(ref.delivered_at)}</p>
                                {ref.eligibility_ends_at && (
                                  <p className="text-[11px] text-emerald-800">
                                    Unlocks: {formatShortDate(ref.eligibility_ends_at)}
                                  </p>
                                )}
                              </>
                            ) : (
                              <span className="text-stone-400">Pending delivery</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-emerald-950">
                            {formatInr(ref.reward_amount_rupees)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Immutable Rewards Ledger */}
          {activeTab === "ledger" && (
            <div className="mt-4">
              {data.ledger.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-8 text-center">
                  <Wallet className="mx-auto h-7 w-7 text-stone-400" aria-hidden="true" />
                  <p className="mt-2 text-sm font-bold text-stone-900">
                    No reward ledger transactions yet
                  </p>
                  <p className="mt-1 text-xs text-stone-600">
                    Every earned bonus, unlock, checkout redemption, refund reversal, or
                    expiry appears here as an immutable audit record.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-stone-200">
                  <table className="min-w-full divide-y divide-stone-200 text-left text-xs">
                    <thead className="bg-stone-50 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                      <tr>
                        <th className="px-4 py-3">Transaction</th>
                        <th className="px-4 py-3">Type &amp; Details</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Dates</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 bg-white">
                      {data.ledger.map((row) => {
                        const isCredit = row.direction === "CREDIT";
                        return (
                          <tr key={row.id} className="hover:bg-stone-50/60">
                            <td className="px-4 py-3 font-mono text-[11px] font-semibold text-stone-700">
                              {row.transaction_code}
                              {row.order_id && (
                                <p className="text-stone-400">
                                  Order #{row.order_id.slice(0, 8)}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-bold text-stone-900">
                                {formatEntryType(row.entry_type)}
                              </p>
                              {row.notes && (
                                <p className="mt-0.5 max-w-sm text-[11px] text-stone-500">
                                  {row.notes}
                                </p>
                              )}
                              {row.reversal_reason && (
                                <p className="mt-0.5 max-w-sm text-[11px] text-rose-700">
                                  {row.reversal_reason}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${statusBadgeStyle(
                                  row.status
                                )}`}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[11px] text-stone-600">
                              <p>Created: {formatShortDate(row.created_at)}</p>
                              {row.available_at && (
                                <p className="text-emerald-800">
                                  Available: {formatShortDate(row.available_at)}
                                </p>
                              )}
                              {row.expires_at && (
                                <p className="text-amber-800">
                                  Expires: {formatShortDate(row.expires_at)}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                              <span
                                className={`inline-flex items-center gap-0.5 ${
                                  isCredit ? "text-emerald-800" : "text-rose-700"
                                }`}
                              >
                                {isCredit ? (
                                  <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                {isCredit ? "+" : "−"} {formatInr(row.amount_rupees)}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 3: In-App Notifications */}
          {activeTab === "notifications" && (
            <div className="mt-4 space-y-2.5">
              {data.notifications.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-8 text-center">
                  <Bell className="mx-auto h-7 w-7 text-stone-400" aria-hidden="true" />
                  <p className="mt-2 text-sm font-bold text-stone-900">
                    No reward notifications yet
                  </p>
                  <p className="mt-1 text-xs text-stone-600">
                    You will be notified here when a referral joins, earns pending credit,
                    unlocks after delivery, is redeemed, or is approaching expiry.
                  </p>
                </div>
              ) : (
                data.notifications.map((notif) => (
                  <div
                    key={notif.id}
                    className={`rounded-2xl border p-4 text-xs ${
                      notif.is_read
                        ? "border-stone-200 bg-white text-stone-700"
                        : "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-bold">{notif.title}</p>
                      <span className="shrink-0 text-[11px] text-stone-500">
                        {formatShortDate(notif.created_at)}
                      </span>
                    </div>
                    <p className="mt-1 leading-5">{notif.message}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
