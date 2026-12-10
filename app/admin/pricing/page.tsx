"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
  Tag,
  XCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { calculateAdminPriceProposal } from "@/lib/seller-pricing";
import type { PricingModelType } from "@/lib/marketplace-commission";

type PriceSubmissionRow = {
  id: string;
  seller_user_id: string;
  seller_business_name: string | null;
  product_id: string | null;
  product_name: string;
  category: string;
  description: string | null;
  variant_label: string;
  weight_grams: number;
  packaging_type: string;
  image_url: string | null;
  manufacturing_cost: number;
  min_acceptable_payout: number;
  seller_suggested_price: number;
  available_stock: number;
  prep_dispatch_hours: number;
  pricing_model: PricingModelType;
  admin_proposed_price: number | null;
  admin_proposed_seller_payout: number | null;
  applied_commission_pct: number | null;
  estimated_shipping_cost: number;
  other_cost_assumptions: number;
  estimated_platform_margin: number | null;
  estimated_platform_contribution: number | null;
  negative_margin_authorized: boolean;
  negative_margin_reason: string | null;
  admin_notes: string | null;
  seller_decision_notes: string | null;
  status:
    | "draft"
    | "submitted"
    | "under_review"
    | "proposal_sent"
    | "seller_approved"
    | "seller_rejected"
    | "admin_rejected"
    | "published";
  created_at: string;
  updated_at: string;
};

type RevisionRow = {
  id: string;
  submission_id: string;
  actor_role: string;
  action: string;
  previous_status: string | null;
  new_status: string | null;
  snapshot: Record<string, unknown> | null;
  notes: string | null;
  created_at: string;
};

type CategoryModelRow = {
  id: string;
  name: string;
  slug: string;
  pricing_model: PricingModelType | null;
  commission_rate_pct: number | null;
};

type PartnerModelRow = {
  id: string;
  user_id: string | null;
  business_name: string;
  pricing_model: PricingModelType | null;
  commission_rate_pct: number | null;
};

type ProposalDraft = {
  proposedPrice: string;
  agreedPayout: string;
  shippingAssumption: string;
  otherAssumption: string;
  pricingModel: PricingModelType;
  commissionRatePct: string;
  adminNotes: string;
  authorizeNegativeMargin: boolean;
  negativeMarginReason: string;
};

const inr = (n: number | null | undefined) =>
  `₹${Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function AdminPricingReviewPage() {
  const [submissions, setSubmissions] = useState<PriceSubmissionRow[]>([]);
  const [revisions, setRevisions] = useState<RevisionRow[]>([]);
  const [categories, setCategories] = useState<CategoryModelRow[]>([]);
  const [partners, setPartners] = useState<PartnerModelRow[]>([]);
  const [policyFlags, setPolicyFlags] = useState<Record<string, boolean>>({});
  const [defaultCommissionPct, setDefaultCommissionPct] = useState(10);
  const [filter, setFilter] = useState<string>("all");
  const [drafts, setDrafts] = useState<Record<string, ProposalDraft>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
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

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/price-reviews", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to load price submissions.");
      }

      const rows = (json.submissions || []) as PriceSubmissionRow[];
      const defComm = Number(json.defaultCommissionPct ?? 10);
      setSubmissions(rows);
      setRevisions((json.revisions || []) as RevisionRow[]);
      setCategories((json.categories || []) as CategoryModelRow[]);
      setPartners((json.partners || []) as PartnerModelRow[]);
      setDefaultCommissionPct(defComm);
      setPolicyFlags(
        (json.policies?.flags || {}) as Record<string, boolean>
      );
      setMigrationPending(Boolean(json.migrationPending));

      setDrafts((prev) => {
        const next = { ...prev };
        for (const sub of rows) {
          if (!next[sub.id]) {
            next[sub.id] = {
              proposedPrice: String(
                sub.admin_proposed_price ?? sub.seller_suggested_price
              ),
              agreedPayout: String(
                sub.admin_proposed_seller_payout ?? sub.min_acceptable_payout
              ),
              shippingAssumption: String(sub.estimated_shipping_cost ?? 0),
              otherAssumption: String(sub.other_cost_assumptions ?? 0),
              pricingModel: sub.pricing_model || "admin_final_price",
              commissionRatePct: String(sub.applied_commission_pct ?? defComm),
              adminNotes: sub.admin_notes || "",
              authorizeNegativeMargin: Boolean(sub.negative_margin_authorized),
              negativeMarginReason: sub.negative_margin_reason || "",
            };
          }
        }
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load price reviews."
      );
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const sendProposal = async (sub: PriceSubmissionRow) => {
    const draft = drafts[sub.id];
    if (!draft) return;
    setBusyId(sub.id);
    setError("");
    setMessage("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/price-reviews", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "propose_price",
          submission_id: sub.id,
          proposed_customer_price: Number(draft.proposedPrice),
          proposed_seller_payout: Number(draft.agreedPayout),
          estimated_shipping_cost: Number(draft.shippingAssumption || 0),
          other_cost_assumptions: Number(draft.otherAssumption || 0),
          pricing_model: draft.pricingModel,
          admin_notes: draft.adminNotes.trim() || null,
          explicit_negative_margin_authorized: draft.authorizeNegativeMargin,
          negative_margin_reason: draft.negativeMarginReason.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not send final price proposal.");
      }
      setMessage(
        json.message ||
          `Final price proposal sent to seller for "${sub.product_name}". Product remains unpublished until Seller explicitly approves.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Proposal failed.");
    } finally {
      setBusyId(null);
    }
  };

  const rejectSubmission = async (sub: PriceSubmissionRow) => {
    const draft = drafts[sub.id];
    const reason = (draft?.adminNotes || "").trim();
    if (reason.length < 3) {
      setError(
        "Enter a brief rejection reason in Admin Notes (at least 3 characters) before rejecting."
      );
      return;
    }
    setBusyId(sub.id);
    setError("");
    setMessage("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/price-reviews", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "reject_submission",
          submission_id: sub.id,
          admin_notes: reason,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not reject submission.");
      }
      setMessage(`Submission "${sub.product_name}" rejected.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reject failed.");
    } finally {
      setBusyId(null);
    }
  };

  const updatePricingModel = async (
    scope: "category" | "seller",
    targetId: string,
    pricingModel: PricingModelType
  ) => {
    setBusyId(`model_${scope}_${targetId}`);
    setError("");
    setMessage("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/price-reviews", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "set_pricing_model",
          scope,
          target_id: targetId,
          pricing_model: pricingModel,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(
          json?.error || "Unable to update commercial pricing model."
        );
      }
      setMessage(
        `Updated ${scope} pricing model to ${
          pricingModel === "admin_final_price"
            ? "Model 2: Admin Final Price Margin (0% double commission)"
            : "Model 1: Hybrid Commission"
        }.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Model update failed.");
    } finally {
      setBusyId(null);
    }
  };

  const filteredSubmissions = useMemo(() => {
    if (filter === "all") return submissions;
    if (filter === "pending_review") {
      return submissions.filter((s) =>
        ["submitted", "under_review"].includes(s.status)
      );
    }
    if (filter === "seller_approved") {
      return submissions.filter((s) =>
        ["seller_approved", "published"].includes(s.status)
      );
    }
    return submissions.filter((s) => s.status === filter);
  }, [submissions, filter]);

  const pendingCount = submissions.filter((s) =>
    ["submitted", "under_review"].includes(s.status)
  ).length;
  const awaitingSellerCount = submissions.filter(
    (s) => s.status === "proposal_sent"
  ).length;

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-4 rounded-3xl border border-[#e3cca0] bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-[#1f4234] dark:bg-[#0d221a]">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-[#b45309] dark:text-[#f4bd45]">
            <Tag className="h-3.5 w-3.5" />
            Admin Final Price List &amp; Margin Review
          </p>
          <h1 className="swamy-serif mt-1 text-2xl font-black text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
            Seller Price Submissions &amp; Commercial Models
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm text-[#5c4632] dark:text-[#bfd3c8]">
            Compare Seller costs &amp; minimum acceptable payouts, prepare customer-facing final prices with margin protection, and send proposals for mandatory Seller approval before publishing.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#064531] px-4 py-2.5 text-xs font-extrabold text-[#064531] transition hover:bg-[#064531] hover:text-white dark:border-[#f4bd45] dark:text-[#f4bd45]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Active Policy Banner */}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-[#fff3dc]">
          <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
          <div>
            <p className="font-black">Minimum Seller Payout Protected</p>
            <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
              System blocks any proposal below Seller&apos;s agreed minimum payout.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/45 dark:text-amber-200">
          <Clock className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
          <div>
            <p className="font-black">
              Mandatory Seller Approval:{" "}
              {policyFlags.seller_approval_required !== false ? "ON" : "OFF"}
            </p>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              {pendingCount} pending Admin review · {awaitingSellerCount} awaiting Seller sign-off.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs text-stone-800 dark:border-emerald-900/60 dark:bg-[#0c2119] dark:text-[#fff3dc]">
          <Scale className="h-5 w-5 shrink-0 text-[#064531] dark:text-[#f4bd45]" />
          <div>
            <p className="font-black">Zero Double Deduction</p>
            <p className="text-[11px] text-stone-600 dark:text-emerald-200/80">
              Model 1 applies Commission ({defaultCommissionPct}% default) OR Model 2 applies Final Price Margin — never both.
            </p>
          </div>
        </div>
      </div>

      {migrationPending && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
          <span>
            Database migration{" "}
            <code className="font-mono">
              database/migrations/20261128_hybrid_commission_pricing_order_alerts.sql
            </code>{" "}
            is ready for review and has not been applied to Supabase yet.
          </span>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-200">
          {error}
        </div>
      )}

      {message && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {message}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="mt-6 flex flex-wrap gap-2">
        {(
          [
            ["all", `All (${submissions.length})`],
            ["pending_review", `Pending Review (${pendingCount})`],
            ["proposal_sent", `Awaiting Seller (${awaitingSellerCount})`],
            ["seller_approved", "Seller Approved / Live"],
            ["seller_rejected", "Seller Rejected"],
            ["admin_rejected", "Admin Rejected"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              filter === key
                ? "bg-[#064531] text-white"
                : "border border-[#e3cca0] bg-white text-[#064531] hover:bg-[#fff5e1] dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-[#f4bd45]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Submissions Review List */}
      <div className="mt-5 space-y-5">
        {loading ? (
          <div className="rounded-2xl border border-[#e3cca0] bg-white p-10 text-center text-sm text-stone-500 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-200/65">
            Loading Seller price submissions...
          </div>
        ) : filteredSubmissions.length === 0 ? (
          <div className="rounded-2xl border border-[#e3cca0] bg-white p-10 text-center text-sm text-stone-500 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-200/65">
            No Seller price submissions in this status yet. Partners submit price lists from their Partner Dashboard.
          </div>
        ) : (
          filteredSubmissions.map((sub) => {
            const draft = drafts[sub.id];
            const preview = draft
              ? calculateAdminPriceProposal({
                  pricingModel: draft.pricingModel,
                  proposedCustomerPrice: Number(draft.proposedPrice || 0),
                  minAcceptableSellerPayout: Number(sub.min_acceptable_payout),
                  proposedSellerPayout: Number(draft.agreedPayout || 0),
                  commissionRatePct: Number(
                    draft.commissionRatePct || defaultCommissionPct
                  ),
                  estimatedShippingCost: Number(draft.shippingAssumption || 0),
                  otherCostAssumptions: Number(draft.otherAssumption || 0),
                  enforceMinPayoutProtection: true,
                  enforcePlatformMarginValidation:
                    policyFlags.platform_margin_validation !== false,
                  explicitNegativeMarginAuthorized: draft.authorizeNegativeMargin,
                  negativeMarginAuthReason: draft.negativeMarginReason,
                })
              : null;

            const isBusy = busyId === sub.id;
            const needsNegMarginAuth =
              Boolean(preview && !preview.ok && preview.code === "NEGATIVE_PLATFORM_MARGIN") ||
              Boolean(draft?.authorizeNegativeMargin);

            return (
              <article
                key={sub.id}
                className="rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#f0e2c3] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#f4bd45]">
                        {sub.product_name}
                      </h2>
                      <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700 dark:bg-[#071711] dark:text-emerald-100">
                        {sub.variant_label} · {sub.weight_grams}g · {sub.packaging_type}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                          sub.status === "seller_approved" || sub.status === "published"
                            ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200"
                            : sub.status === "proposal_sent"
                              ? "bg-sky-100 text-sky-900"
                              : ["submitted", "under_review"].includes(sub.status)
                                ? "bg-amber-100 text-amber-900 dark:bg-amber-900/45 dark:text-amber-200"
                                : "bg-rose-100 text-rose-900 dark:bg-rose-900/45"
                        }`}
                      >
                        {sub.status.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
                      Seller:{" "}
                      <strong>
                        {sub.seller_business_name || sub.seller_user_id.slice(0, 8)}
                      </strong>{" "}
                      · Category: <strong>{sub.category}</strong> · Stock:{" "}
                      <strong>{sub.available_stock}</strong> · Prep/Dispatch:{" "}
                      <strong>{sub.prep_dispatch_hours}h</strong>
                    </p>
                    {sub.description && (
                      <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">{sub.description}</p>
                    )}
                  </div>

                  {/* Seller Cost & Price Reference Box */}
                  <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[#e3cca0] bg-[#fffaf0] p-3 text-center text-xs dark:border-emerald-800/70 dark:bg-[#071711]">
                    <div>
                      <p className="text-[10px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
                        Mfg Cost
                      </p>
                      <p className="font-black text-stone-800 dark:text-[#fff3dc]">
                        {inr(sub.manufacturing_cost)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                        Min Payout
                      </p>
                      <p className="font-black text-amber-900 dark:text-amber-200">
                        {inr(sub.min_acceptable_payout)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
                        Suggested
                      </p>
                      <p className="font-black text-emerald-900 dark:text-emerald-200">
                        {inr(sub.seller_suggested_price)}
                      </p>
                    </div>
                  </div>
                </div>

                {draft && (
                  <div className="mt-4 grid gap-4 lg:grid-cols-3">
                    <div className="space-y-3 lg:col-span-2">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                          Commercial Pricing Model
                          <select
                            value={draft.pricingModel}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [sub.id]: {
                                  ...draft,
                                  pricingModel: e.target.value as PricingModelType,
                                },
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
                          >
                            <option value="admin_final_price">
                              Model 2: Admin Final Price Margin
                            </option>
                            <option value="commission">
                              Model 1: Hybrid Commission
                            </option>
                          </select>
                        </label>

                        <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                          Proposed Customer Price (₹)
                          <input
                            type="number"
                            min={1}
                            step={0.5}
                            value={draft.proposedPrice}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [sub.id]: { ...draft, proposedPrice: e.target.value },
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs font-bold dark:border-emerald-800/70"
                          />
                        </label>

                        {draft.pricingModel === "admin_final_price" ? (
                          <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                            Agreed Seller Payout (₹)
                            <input
                              type="number"
                              min={sub.min_acceptable_payout}
                              step={0.5}
                              value={draft.agreedPayout}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [sub.id]: { ...draft, agreedPayout: e.target.value },
                                }))
                              }
                              className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs font-bold dark:border-emerald-800/70"
                            />
                          </label>
                        ) : (
                          <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                            Preview Commission (%)
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={draft.commissionRatePct}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [sub.id]: {
                                    ...draft,
                                    commissionRatePct: e.target.value,
                                  },
                                }))
                              }
                              className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs font-bold dark:border-emerald-800/70"
                            />
                          </label>
                        )}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                          Shipping Cost Assumption (₹)
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={draft.shippingAssumption}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [sub.id]: {
                                  ...draft,
                                  shippingAssumption: e.target.value,
                                },
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-emerald-800/70"
                          />
                        </label>
                        <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                          Other Cost Assumption (₹)
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={draft.otherAssumption}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [sub.id]: {
                                  ...draft,
                                  otherAssumption: e.target.value,
                                },
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-emerald-800/70"
                          />
                        </label>
                        <label className="text-xs font-bold text-stone-700 dark:text-emerald-100">
                          Admin Notes / Rejection Reason
                          <input
                            type="text"
                            placeholder="Explain pricing terms or rejection reason"
                            value={draft.adminNotes}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [sub.id]: {
                                  ...draft,
                                  adminNotes: e.target.value,
                                },
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-emerald-800/70"
                          />
                        </label>
                      </div>

                      {needsNegMarginAuth && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200">
                          <label className="flex items-center gap-2 font-bold">
                            <input
                              type="checkbox"
                              checked={draft.authorizeNegativeMargin}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [sub.id]: {
                                    ...draft,
                                    authorizeNegativeMargin: e.target.checked,
                                  },
                                }))
                              }
                            />
                            Explicitly authorize negative/promotional platform margin
                          </label>
                          {draft.authorizeNegativeMargin && (
                            <input
                              type="text"
                              placeholder="Required authorization reason (e.g. Launch promo campaign)"
                              value={draft.negativeMarginReason}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [sub.id]: {
                                    ...draft,
                                    negativeMarginReason: e.target.value,
                                  },
                                }))
                              }
                              className="mt-2 w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs dark:border-amber-700/70 dark:bg-[#0c2119]"
                            />
                          )}
                        </div>
                      )}
                    </div>

                    {/* Live Margin Preview Card */}
                    <div className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-stone-50 p-4 text-xs dark:border-emerald-900/60 dark:bg-[#0f291f]">
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-black uppercase tracking-wider text-stone-500 dark:text-emerald-200/65">
                          Live Margin &amp; Payout Preview
                        </p>
                        {preview && preview.ok ? (
                          <>
                            <div className="flex justify-between">
                              <span>Customer Price:</span>
                              <strong>{inr(preview.proposedCustomerPrice)}</strong>
                            </div>
                            <div className="flex justify-between">
                              <span>Seller Net Payout:</span>
                              <strong className="text-emerald-800 dark:text-emerald-300">
                                {inr(preview.expectedSellerNetPayout)}
                              </strong>
                            </div>
                            <div className="flex justify-between">
                              <span>Platform Gross Margin:</span>
                              <strong
                                className={
                                  preview.platformGrossMargin < 0
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-emerald-900 dark:text-emerald-200"
                                }
                              >
                                {inr(preview.platformGrossMargin)} (
                                {preview.platformGrossMarginPct.toFixed(1)}%)
                              </strong>
                            </div>
                            <div className="flex justify-between">
                              <span>Est. Gateway Fee (~2%):</span>
                              <span>-{inr(preview.estimatedGatewayFee)}</span>
                            </div>
                            <div className="flex justify-between border-t border-stone-200 pt-1.5 dark:border-emerald-900/60">
                              <span>Est. Platform Contribution:</span>
                              <strong
                                className={
                                  preview.estimatedPlatformContribution < 0
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-emerald-900 dark:text-emerald-200"
                                }
                              >
                                {inr(preview.estimatedPlatformContribution)}
                              </strong>
                            </div>
                          </>
                        ) : preview && !preview.ok ? (
                          <p className="mt-2 rounded-lg bg-rose-100 p-2 text-[11px] font-semibold text-rose-900 dark:bg-rose-900/45">
                            {preview.error}
                          </p>
                        ) : null}
                      </div>

                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={isBusy || (preview ? !preview.ok : false)}
                          onClick={() => void sendProposal(sub)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#064531] px-3 py-2 text-xs font-extrabold text-white hover:bg-[#0a5c41] disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Send Proposal
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void rejectSubmission(sub)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-extrabold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/50 dark:text-rose-300"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {sub.seller_decision_notes && (
                  <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/45 dark:text-amber-200">
                    <strong>Seller Response:</strong> {sub.seller_decision_notes}
                  </p>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Category & Seller Commercial Pricing Model Controls (Module A5) */}
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
          <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#f4bd45]">
            Category Commercial Pricing Models
          </h2>
          <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
            Choose Model 1 (Hybrid Commission) OR Model 2 (Admin Final Price Margin) per category.
          </p>
          <div className="mt-4 space-y-2.5">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-2.5 text-xs dark:border-emerald-900/60"
              >
                <span className="font-bold text-stone-900 dark:text-[#fff3dc]">{cat.name}</span>
                <select
                  disabled={busyId === `model_category_${cat.id}`}
                  value={cat.pricing_model || "commission"}
                  onChange={(e) =>
                    void updatePricingModel(
                      "category",
                      cat.id,
                      e.target.value as PricingModelType
                    )
                  }
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
                >
                  <option value="commission">Model 1: Hybrid Commission</option>
                  <option value="admin_final_price">
                    Model 2: Admin Final Price Margin
                  </option>
                </select>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
          <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#f4bd45]">
            Seller Commercial Pricing Models
          </h2>
          <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
            Seller-level setting overrides the Category default (strictly zero double deduction).
          </p>
          <div className="mt-4 space-y-2.5">
            {partners.length === 0 ? (
              <p className="text-xs text-stone-500 dark:text-emerald-200/65">No partners registered yet.</p>
            ) : (
              partners.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-2.5 text-xs dark:border-emerald-900/60"
                >
                  <span className="font-bold text-stone-900 dark:text-[#fff3dc]">{p.business_name}</span>
                  <select
                    disabled={busyId === `model_seller_${p.id}`}
                    value={p.pricing_model || "commission"}
                    onChange={(e) =>
                      void updatePricingModel(
                        "seller",
                        p.id,
                        e.target.value as PricingModelType
                      )
                    }
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
                  >
                    <option value="commission">Model 1: Hybrid Commission</option>
                    <option value="admin_final_price">
                      Model 2: Admin Final Price Margin
                    </option>
                  </select>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Price Revision History */}
      <section className="mt-8 rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-[#064531] dark:text-[#f4bd45]" />
          <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#f4bd45]">
            Price Proposal &amp; Approval History
          </h2>
        </div>
        {revisions.length === 0 ? (
          <p className="mt-3 text-xs text-stone-500 dark:text-emerald-200/65">
            No price revisions recorded yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#e3cca0] text-[11px] uppercase text-stone-500 dark:border-emerald-800/70 dark:text-emerald-200/65">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Status Change</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2e8d2] dark:divide-emerald-900/50">
                {revisions.slice(0, 40).map((rev) => (
                  <tr key={rev.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-stone-500 dark:text-emerald-200/65">
                      {new Date(rev.created_at).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2 pr-3 font-bold uppercase">
                      {rev.actor_role}
                    </td>
                    <td className="py-2 pr-3 font-semibold">
                      {rev.action.replaceAll("_", " ")}
                    </td>
                    <td className="py-2 pr-3 text-stone-600 dark:text-emerald-200/80">
                      {(rev.previous_status || "—").replaceAll("_", " ")} →{" "}
                      <strong>{(rev.new_status || "—").replaceAll("_", " ")}</strong>
                    </td>
                    <td className="py-2 text-stone-600 dark:text-emerald-200/80">{rev.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
