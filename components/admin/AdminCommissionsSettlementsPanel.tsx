"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Coins,
  History,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import type {
  CommissionSettings,
  MarketplaceFinancialReport,
  PricingModelType,
} from "@/lib/marketplace-commission";

export type CategoryCommissionRow = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  commission_rate_pct: number | null;
  commission_rule_active: boolean;
  pricing_model: PricingModelType | null;
};

export type EnhancedPartnerSummary = {
  partner_id: string;
  partner_user_id: string | null;
  business_name: string;
  owner_name: string;
  status: string;
  allow_settlements: boolean;
  commission_rate_pct: number | null;
  commission_override_active?: boolean;
  active_pricing_model?: PricingModelType;
  active_commission_rule?: {
    source: string;
    ratePct: number;
    label: string;
  };
  eligible_suborder_ids?: string[];
  calculation: {
    grossSales: number;
    eligibleDeliveredSales: number;
    refundDeductions: number;
    cancellationAdjustments: number;
    effectiveCommissionPct: number;
    commissionAmount: number;
    netPartnerPayable: number;
    eligibleOrderCount: number;
    blockedByPendingRefundCount: number;
    meetsMinimumSettlement: boolean;
  };
};

export type SettlementRecordRow = {
  id: string;
  partner_user_id: string;
  status: string;
  gross_sales: number;
  refund_deductions: number;
  commission_amount: number;
  net_payable: number;
  payout_provider: string | null;
  payout_reference: string | null;
  failure_reason: string | null;
  created_at: string;
};

export type CommissionHistoryRow = {
  id: string;
  scope_type: string;
  scope_label: string;
  actor_email: string | null;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
};

type ConfirmCommissionChange = {
  scope: "category" | "seller";
  id: string;
  label: string;
  currentRate: number | null;
  nextRate: number | null;
  active: boolean;
};

const inr = (n: number | null | undefined) =>
  `₹${Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function AdminCommissionsSettlementsPanel({
  commissionSettings,
  setCommissionSettings,
  categories,
  summaries,
  settlements,
  commissionHistory,
  financialReport,
  getToken,
  onReload,
  onSuccess,
  onError,
}: {
  commissionSettings: CommissionSettings;
  setCommissionSettings: React.Dispatch<React.SetStateAction<CommissionSettings>>;
  categories: CategoryCommissionRow[];
  summaries: EnhancedPartnerSummary[];
  settlements: SettlementRecordRow[];
  commissionHistory: CommissionHistoryRow[];
  financialReport: MarketplaceFinancialReport | null;
  getToken: () => Promise<string>;
  onReload: () => Promise<void>;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [catRateDrafts, setCatRateDrafts] = useState<Record<string, string>>({});
  const [sellerRateDrafts, setSellerRateDrafts] = useState<Record<string, string>>({});
  const [confirmModal, setConfirmModal] = useState<ConfirmCommissionChange | null>(null);
  const [confirmReason, setConfirmReason] = useState("");

  // Paid / Failed evidence modals (NO window.prompt / window.confirm)
  const [paidModal, setPaidModal] = useState<SettlementRecordRow | null>(null);
  const [payoutProvider, setPayoutProvider] = useState("RazorpayX / Bank NEFT");
  const [payoutReference, setPayoutReference] = useState("");
  const [evidenceNote, setEvidenceNote] = useState("");
  const [failedModal, setFailedModal] = useState<SettlementRecordRow | null>(null);
  const [failureReason, setFailureReason] = useState("");

  const callSettlementsPatch = async (payload: Record<string, unknown>) => {
    const token = await getToken();
    const res = await fetch("/api/admin/settlements", {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || "Operation failed.");
    }
    return json;
  };

  const saveGlobalPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey("global_policy");
    onError("");
    try {
      await callSettlementsPatch({
        action: "update_settings",
        ...commissionSettings,
      });
      onSuccess("Global hybrid commission & settlement policy saved.");
      await onReload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const applyConfirmedCommissionChange = async () => {
    if (!confirmModal) return;
    setBusyKey(`confirm_${confirmModal.id}`);
    onError("");
    try {
      if (confirmModal.scope === "category") {
        await callSettlementsPatch({
          action: "update_category_commission",
          category_id: confirmModal.id,
          commission_rate_pct: confirmModal.nextRate,
          commission_rule_active: confirmModal.active,
          confirmed: true,
          reason: confirmReason.trim() || null,
        });
      } else {
        await callSettlementsPatch({
          action: "update_seller_commission",
          partner_id: confirmModal.id,
          commission_rate_pct: confirmModal.nextRate,
          commission_override_active: confirmModal.active,
          confirmed: true,
          reason: confirmReason.trim() || null,
        });
      }
      onSuccess(
        `Updated ${confirmModal.scope} commission rule for "${confirmModal.label}". Historical orders remain immutable.`
      );
      setConfirmModal(null);
      setConfirmReason("");
      await onReload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Commission update failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const createSettlement = async (row: EnhancedPartnerSummary) => {
    if (!row.partner_user_id) return;
    setBusyKey(`create_stl_${row.partner_id}`);
    onError("");
    try {
      await callSettlementsPatch({
        action: "create_settlement",
        partner_user_id: row.partner_user_id,
        suborder_ids: row.eligible_suborder_ids || [],
        notes: `Manual Admin settlement batch for ${row.business_name}`,
      });
      onSuccess(
        `Created eligible settlement batch for ${row.business_name}. Suborders locked against duplicate payout.`
      );
      await onReload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create settlement.");
    } finally {
      setBusyKey(null);
    }
  };

  const transitionSettlement = async (
    settlement: SettlementRecordRow,
    nextStatus: string,
    extra: Record<string, unknown> = {}
  ) => {
    setBusyKey(`stl_${settlement.id}`);
    onError("");
    try {
      await callSettlementsPatch({
        action: "transition_settlement",
        settlement_id: settlement.id,
        status: nextStatus,
        ...extra,
      });
      onSuccess(`Settlement #${settlement.id.slice(0, 8)} moved to "${nextStatus}".`);
      setPaidModal(null);
      setFailedModal(null);
      setPayoutReference("");
      setEvidenceNote("");
      setFailureReason("");
      await onReload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Settlement transition failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const partnerNameByUserId = new Map<string, string>();
  for (const s of summaries) {
    if (s.partner_user_id) {
      partnerNameByUserId.set(s.partner_user_id, s.business_name);
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-100">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
        <p>
          <strong>Hybrid Priority &amp; Immutable Accounting:</strong> Commission resolves strictly in order{" "}
          <strong>1. Seller Override → 2. Category Rule → 3. Global Default</strong>. Every order locks an immutable commission snapshot so future rate updates NEVER change past earnings. Settlements require verified payout evidence before marking as <strong>Paid</strong>.
        </p>
      </div>

      {/* Financial Summary Cards */}
      {financialReport && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#e3cca0] bg-white p-4 dark:border-emerald-800/70 dark:bg-[#0c2119]">
            <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
              Commission &amp; Margin Revenue
            </p>
            <p className="mt-1 text-xl font-black text-[#064531] dark:text-[#f4bd45]">
              {inr(financialReport.grossCommissionAndMarginRevenue)}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500 dark:text-emerald-200/65">
              Comm: {inr(financialReport.commissionRevenue)} · Price Margin:{" "}
              {inr(financialReport.adminPriceMarginRevenue)}
            </p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-950/45">
            <p className="text-[11px] font-bold uppercase text-amber-800 dark:text-amber-300">
              Platform Contribution (Not Net Profit)
            </p>
            <p className="mt-1 text-xl font-black text-amber-950 dark:text-amber-200">
              {inr(financialReport.platformContribution)}
            </p>
            <p className="mt-0.5 text-[11px] text-amber-900 dark:text-amber-200">
              Platform Coupons: -{inr(financialReport.platformFundedDiscounts)} · Fees: -
              {inr(financialReport.gatewayFees)}
            </p>
          </div>
          <div className="rounded-2xl border border-[#e3cca0] bg-white p-4 dark:border-emerald-800/70 dark:bg-[#0c2119]">
            <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
              Unsettled Seller Payable
            </p>
            <p className="mt-1 text-xl font-black text-emerald-800 dark:text-emerald-300">
              {inr(financialReport.sellerPayableBalance)}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500 dark:text-emerald-200/65">
              Refund Adjustments: -{inr(financialReport.refundAdjustments)}
            </p>
          </div>
          <div className="rounded-2xl border border-[#e3cca0] bg-white p-4 dark:border-emerald-800/70 dark:bg-[#0c2119]">
            <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
              Settlements Paid / Processing
            </p>
            <p className="mt-1 text-xl font-black text-stone-900 dark:text-[#fff3dc]">
              {inr(financialReport.settlementTotals.paid)}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500 dark:text-emerald-200/65">
              Eligible: {inr(financialReport.settlementTotals.eligible)} · Processing:{" "}
              {inr(financialReport.settlementTotals.processing)}
            </p>
          </div>
        </div>
      )}

      {/* Global Hybrid Commission Policy Form */}
      <form
        onSubmit={saveGlobalPolicy}
        className="grid gap-4 rounded-3xl border border-[#e3cca0] bg-white p-6 shadow-sm sm:grid-cols-2 lg:grid-cols-4 dark:border-[#1f4234] dark:bg-[#0d221a]"
      >
        <div className="sm:col-span-2 lg:col-span-4">
          <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#fff3dc]">
            Global Default Commission &amp; Settlement Policy
          </h2>
        </div>

        <label className="text-xs font-bold">
          Global Default Commission (%)
          <input
            type="number"
            min={0}
            max={100}
            step={0.5}
            value={commissionSettings.default_commission_pct}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                default_commission_pct: Number(e.target.value),
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          />
        </label>

        <label className="text-xs font-bold">
          Min Commission Cap (₹ optional)
          <input
            type="number"
            min={0}
            step={1}
            placeholder="None"
            value={commissionSettings.min_commission_amount ?? ""}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                min_commission_amount:
                  e.target.value === "" ? null : Number(e.target.value),
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          />
        </label>

        <label className="text-xs font-bold">
          Max Commission Cap (₹ optional)
          <input
            type="number"
            min={0}
            step={1}
            placeholder="None"
            value={commissionSettings.max_commission_amount ?? ""}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                max_commission_amount:
                  e.target.value === "" ? null : Number(e.target.value),
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          />
        </label>

        <label className="text-xs font-bold">
          Default Commercial Model
          <select
            value={commissionSettings.default_pricing_model || "commission"}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                default_pricing_model: e.target.value as PricingModelType,
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          >
            <option value="commission">Model 1: Hybrid Commission</option>
            <option value="admin_final_price">
              Model 2: Admin Final Price Margin
            </option>
          </select>
        </label>

        <label className="text-xs font-bold">
          Settlement Schedule
          <select
            value={commissionSettings.settlement_schedule}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                settlement_schedule: e.target
                  .value as CommissionSettings["settlement_schedule"],
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          >
            <option value="weekly">Weekly</option>
            <option value="biweekly">Bi-Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="manual">Manual Only</option>
          </select>
        </label>

        <label className="text-xs font-bold">
          Min Settlement Amount (₹)
          <input
            type="number"
            min={0}
            step={50}
            value={commissionSettings.min_settlement_amount}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                min_settlement_amount: Number(e.target.value),
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          />
        </label>

        <label className="text-xs font-bold">
          Post-Delivery Hold Window (Days)
          <input
            type="number"
            min={0}
            max={60}
            step={1}
            value={commissionSettings.settlement_hold_days ?? 0}
            onChange={(e) =>
              setCommissionSettings((prev) => ({
                ...prev,
                settlement_hold_days: Number(e.target.value),
              }))
            }
            className="mt-1.5 w-full rounded-xl border border-[#e3cca0] bg-white px-3 py-2 text-sm font-bold dark:border-emerald-800/70 dark:bg-[#0c2119]"
          />
        </label>

        <div className="flex flex-col justify-center gap-1.5 text-xs font-bold">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(commissionSettings.commission_on_shipping)}
              onChange={(e) =>
                setCommissionSettings((prev) => ({
                  ...prev,
                  commission_on_shipping: e.target.checked,
                }))
              }
            />
            Commission on Shipping (Default OFF)
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={commissionSettings.deduct_refunds}
              onChange={(e) =>
                setCommissionSettings((prev) => ({
                  ...prev,
                  deduct_refunds: e.target.checked,
                }))
              }
            />
            Deduct Refunds
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={commissionSettings.adjust_cancellations}
              onChange={(e) =>
                setCommissionSettings((prev) => ({
                  ...prev,
                  adjust_cancellations: e.target.checked,
                }))
              }
            />
            Adjust Cancellations
          </label>
        </div>

        <div className="sm:col-span-2 lg:col-span-4">
          <button
            type="submit"
            disabled={busyKey === "global_policy"}
            className="rounded-xl bg-[#064531] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#0a5c41] disabled:opacity-50"
          >
            {busyKey === "global_policy"
              ? "Saving..."
              : "Save Global Commission Policy"}
          </button>
        </div>
      </form>

      {/* Category Commission Rules Table */}
      <div className="overflow-x-auto rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
        <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#f4bd45]">
          Category-Specific Commission Rules (Priority 2)
        </h2>
        <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
          Applies to all sellers in that category unless a Seller Override (Priority 1) is active. Leave blank to inherit Global Default ({commissionSettings.default_commission_pct}%).
        </p>
        <table className="mt-4 w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#e3cca0] text-[11px] uppercase text-stone-500 dark:border-emerald-800/70 dark:text-emerald-200/65">
              <th className="py-2 pr-3">Category</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">Commission Rate (%)</th>
              <th className="py-2">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f2e8d2] dark:divide-emerald-900/50">
            {categories.map((cat) => {
              const draftVal =
                catRateDrafts[cat.id] !== undefined
                  ? catRateDrafts[cat.id]
                  : cat.commission_rate_pct != null
                    ? String(cat.commission_rate_pct)
                    : "";
              return (
                <tr key={cat.id}>
                  <td className="py-2.5 pr-3 font-bold">{cat.name}</td>
                  <td className="py-2.5 pr-3">
                    {cat.is_active ? "Active" : "Inactive"}
                  </td>
                  <td className="py-2.5 pr-3">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      placeholder={`Global (${commissionSettings.default_commission_pct}%)`}
                      value={draftVal}
                      onChange={(e) =>
                        setCatRateDrafts((prev) => ({
                          ...prev,
                          [cat.id]: e.target.value,
                        }))
                      }
                      className="w-32 rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-bold dark:border-emerald-800/70"
                    />
                  </td>
                  <td className="py-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextRate =
                          draftVal.trim() === "" ? null : Number(draftVal);
                        setConfirmReason("");
                        setConfirmModal({
                          scope: "category",
                          id: cat.id,
                          label: cat.name,
                          currentRate: cat.commission_rate_pct,
                          nextRate,
                          active: true,
                        });
                      }}
                      className="rounded-lg bg-[#064531] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0a5c41]"
                    >
                      Save Rule
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Partner Earnings & Seller Override Table */}
      <div className="overflow-x-auto rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
        <h2 className="swamy-serif flex items-center gap-2 text-lg font-black text-[#064531] dark:text-[#f4bd45]">
          <Coins className="h-5 w-5" />
          Seller Commission Overrides &amp; Server-Calculated Earnings
        </h2>
        {summaries.length === 0 ? (
          <p className="mt-3 text-xs text-stone-500 dark:text-emerald-200/65">
            No partners recorded yet.
          </p>
        ) : (
          <table className="mt-4 w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e3cca0] text-[11px] uppercase text-stone-500 dark:border-emerald-800/70 dark:text-emerald-200/65">
                <th className="py-2 pr-3">Partner &amp; Active Rule</th>
                <th className="py-2 pr-3">Seller Override (%)</th>
                <th className="py-2 pr-3">Delivered Eligible</th>
                <th className="py-2 pr-3">Commission</th>
                <th className="py-2 pr-3">Net Payable</th>
                <th className="py-2">Settlement Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2e8d2] dark:divide-emerald-900/50">
              {summaries.map((row) => {
                const draftVal =
                  sellerRateDrafts[row.partner_id] !== undefined
                    ? sellerRateDrafts[row.partner_id]
                    : row.commission_rate_pct != null
                      ? String(row.commission_rate_pct)
                      : "";
                const canCreateSettlement =
                  row.allow_settlements &&
                  (row.eligible_suborder_ids?.length || 0) > 0 &&
                  row.calculation.blockedByPendingRefundCount === 0;
                return (
                  <tr key={row.partner_id}>
                    <td className="py-3 pr-3">
                      <p className="font-bold text-stone-900 dark:text-[#fff3dc]">
                        {row.business_name}
                      </p>
                      <span className="inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                        {row.active_commission_rule?.label ||
                          `Effective ${row.calculation.effectiveCommissionPct}%`}
                      </span>
                      <span className="ml-1 inline-block rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-700 dark:bg-[#071711] dark:text-emerald-100">
                        {row.active_pricing_model === "admin_final_price"
                          ? "Model 2: Admin Price"
                          : "Model 1: Commission"}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          placeholder="Inherit"
                          value={draftVal}
                          onChange={(e) =>
                            setSellerRateDrafts((prev) => ({
                              ...prev,
                              [row.partner_id]: e.target.value,
                            }))
                          }
                          className="w-20 rounded-lg border border-stone-300 px-2 py-1 text-xs font-bold dark:border-emerald-800/70"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const nextRate =
                              draftVal.trim() === "" ? null : Number(draftVal);
                            setConfirmReason("");
                            setConfirmModal({
                              scope: "seller",
                              id: row.partner_id,
                              label: row.business_name,
                              currentRate: row.commission_rate_pct,
                              nextRate,
                              active: nextRate !== null,
                            });
                          }}
                          className="rounded-lg border border-[#064531] px-2 py-1 text-[11px] font-bold text-[#064531] hover:bg-[#064531] hover:text-white dark:text-[#f4bd45]"
                        >
                          Apply
                        </button>
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-semibold">
                      {inr(row.calculation.eligibleDeliveredSales)}
                      <span className="block text-[10px] text-stone-500 dark:text-emerald-200/65">
                        {row.calculation.eligibleOrderCount} order(s) · Refund -
                        {inr(row.calculation.refundDeductions)}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      {inr(row.calculation.commissionAmount)}
                    </td>
                    <td className="py-3 pr-3 font-black text-emerald-800 dark:text-emerald-300">
                      {inr(row.calculation.netPartnerPayable)}
                    </td>
                    <td className="py-3">
                      {canCreateSettlement ? (
                        <button
                          type="button"
                          disabled={busyKey === `create_stl_${row.partner_id}`}
                          onClick={() => void createSettlement(row)}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-900 disabled:opacity-50"
                        >
                          <Wallet className="h-3.5 w-3.5" />
                          Create Settlement ({row.eligible_suborder_ids?.length})
                        </button>
                      ) : row.calculation.blockedByPendingRefundCount > 0 ? (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-900/45 dark:text-amber-200">
                          Held (Pending Refund)
                        </span>
                      ) : (
                        <span className="rounded bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600 dark:bg-[#071711] dark:text-emerald-200/80">
                          No Eligible Unsettled Orders
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Settlement Lifecycle Ledger */}
      <div className="overflow-x-auto rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
        <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#f4bd45]">
          Settlement Lifecycle Ledger
        </h2>
        <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
          Lifecycle: <strong>Pending → Eligible → Processing → Paid / Failed / Reversed</strong>. Verified payout provider reference &amp; evidence are mandatory before marking Paid.
        </p>
        {settlements.length === 0 ? (
          <p className="mt-3 text-xs text-stone-500 dark:text-emerald-200/65">
            No settlement batches created yet.
          </p>
        ) : (
          <table className="mt-4 w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e3cca0] text-[11px] uppercase text-stone-500 dark:border-emerald-800/70 dark:text-emerald-200/65">
                <th className="py-2 pr-3">Settlement / Partner</th>
                <th className="py-2 pr-3">Net Payable</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Payout Evidence</th>
                <th className="py-2">Lifecycle Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2e8d2] dark:divide-emerald-900/50">
              {settlements.map((stl) => {
                const busy = busyKey === `stl_${stl.id}`;
                const st = String(stl.status || "pending").toLowerCase();
                return (
                  <tr key={stl.id}>
                    <td className="py-3 pr-3">
                      <p className="font-bold">
                        {partnerNameByUserId.get(stl.partner_user_id) ||
                          stl.partner_user_id.slice(0, 8)}
                      </p>
                      <span className="font-mono text-[10px] text-stone-500 dark:text-emerald-200/65">
                        #{stl.id.slice(0, 8)} ·{" "}
                        {new Date(stl.created_at).toLocaleDateString("en-IN")}
                      </span>
                    </td>
                    <td className="py-3 pr-3 font-black text-emerald-800 dark:text-emerald-300">
                      {inr(stl.net_payable)}
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-black uppercase ${
                          st === "paid"
                            ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200"
                            : st === "processing" || st === "eligible"
                              ? "bg-sky-100 text-sky-900"
                              : st === "failed" || st === "reversed"
                                ? "bg-rose-100 text-rose-900 dark:bg-rose-900/45"
                                : "bg-amber-100 text-amber-900 dark:bg-amber-900/45 dark:text-amber-200"
                        }`}
                      >
                        {st}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-[11px] text-stone-600 dark:text-emerald-200/80">
                      {stl.payout_reference ? (
                        <span>
                          {stl.payout_provider}: <strong>{stl.payout_reference}</strong>
                        </span>
                      ) : stl.failure_reason ? (
                        <span className="text-rose-700 dark:text-rose-300">
                          Failed: {stl.failure_reason}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {["pending", "eligible", "failed"].includes(st) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void transitionSettlement(stl, "processing")
                            }
                            className="rounded-lg border border-sky-700 px-2.5 py-1 text-[11px] font-bold text-sky-900 hover:bg-sky-50 disabled:opacity-50"
                          >
                            Start Processing
                          </button>
                        )}
                        {st === "processing" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPaidModal(stl)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-800 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Mark Paid (Evidence)
                          </button>
                        )}
                        {["pending", "eligible", "processing"].includes(st) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setFailedModal(stl)}
                            className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/50 dark:text-rose-300"
                          >
                            Mark Failed
                          </button>
                        )}
                        {st === "paid" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void transitionSettlement(stl, "reversed", {
                                notes: "Admin reversal after post-payout refund",
                              })
                            }
                            className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:bg-amber-950/45 dark:text-amber-200"
                          >
                            Reverse
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Commission Change History */}
      <div className="overflow-x-auto rounded-3xl border border-[#e3cca0] bg-white p-5 shadow-sm dark:border-emerald-800/70 dark:bg-[#0c2119]">
        <h2 className="swamy-serif flex items-center gap-2 text-lg font-black text-[#064531] dark:text-[#f4bd45]">
          <History className="h-5 w-5" />
          Commission Change Audit History
        </h2>
        {commissionHistory.length === 0 ? (
          <p className="mt-3 text-xs text-stone-500 dark:text-emerald-200/65">
            No commission rate changes logged yet.
          </p>
        ) : (
          <table className="mt-4 w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e3cca0] text-[11px] uppercase text-stone-500 dark:border-emerald-800/70 dark:text-emerald-200/65">
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Scope</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3">Admin</th>
                <th className="py-2">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2e8d2] dark:divide-emerald-900/50">
              {commissionHistory.slice(0, 30).map((h) => (
                <tr key={h.id}>
                  <td className="py-2 pr-3 whitespace-nowrap text-stone-500 dark:text-emerald-200/65">
                    {new Date(h.created_at).toLocaleString("en-IN")}
                  </td>
                  <td className="py-2 pr-3 font-bold uppercase">{h.scope_type}</td>
                  <td className="py-2 pr-3 font-semibold">{h.scope_label}</td>
                  <td className="py-2 pr-3">{h.actor_email || "Admin"}</td>
                  <td className="py-2 text-stone-600 dark:text-emerald-200/80">{h.reason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Inline Confirmation Modal for Commission Changes (NO window.confirm) */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#e3cca0] bg-white p-5 shadow-xl dark:border-emerald-800/70 dark:bg-[#0c2119]">
            <h3 className="text-base font-black text-[#064531] dark:text-[#f4bd45]">
              Confirm Commission Agreement Update
            </h3>
            <p className="mt-1.5 text-xs text-stone-600 dark:text-emerald-200/80">
              You are updating the {confirmModal.scope} commission rate for{" "}
              <strong>{confirmModal.label}</strong> from{" "}
              <strong>
                {confirmModal.currentRate != null
                  ? `${confirmModal.currentRate}%`
                  : "Inherited"}
              </strong>{" "}
              to{" "}
              <strong>
                {confirmModal.nextRate != null
                  ? `${confirmModal.nextRate}%`
                  : "Inherited"}
              </strong>
              . Existing orders keep their original immutable commission snapshot.
            </p>
            <input
              type="text"
              placeholder="Reason for audit log (optional)"
              value={confirmReason}
              onChange={(e) => setConfirmReason(e.target.value)}
              className="mt-3 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-emerald-800/70"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="rounded-xl border border-stone-300 px-3.5 py-2 text-xs font-bold text-stone-700 dark:border-emerald-800/70 dark:text-emerald-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === `confirm_${confirmModal.id}`}
                onClick={() => void applyConfirmedCommissionChange()}
                className="rounded-xl bg-[#064531] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#0a5c41] disabled:opacity-50"
              >
                Confirm &amp; Log Update
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Mark Paid Evidence Modal */}
      {paidModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-emerald-300 bg-white p-5 shadow-xl dark:border-emerald-700/70 dark:bg-[#0c2119]">
            <h3 className="text-base font-black text-emerald-950 dark:text-[#fff3dc]">
              Record Verified Payout Evidence ({inr(paidModal.net_payable)})
            </h3>
            <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
              Settlements can only be marked Paid after recording verified provider payout details (UTR / RazorpayX Payout ID).
            </p>
            <div className="mt-3 space-y-2.5 text-xs">
              <label className="block font-bold">
                Payout Provider *
                <input
                  value={payoutProvider}
                  onChange={(e) => setPayoutProvider(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 dark:border-emerald-800/70"
                />
              </label>
              <label className="block font-bold">
                UTR / Provider Reference ID *
                <input
                  value={payoutReference}
                  onChange={(e) => setPayoutReference(e.target.value)}
                  placeholder="e.g. UTR20261128009182"
                  className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 dark:border-emerald-800/70"
                />
              </label>
              <label className="block font-bold">
                Verification Note / Receipt Ref *
                <input
                  value={evidenceNote}
                  onChange={(e) => setEvidenceNote(e.target.value)}
                  placeholder="e.g. Verified settled in bank statement"
                  className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 dark:border-emerald-800/70"
                />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPaidModal(null)}
                className="rounded-xl border border-stone-300 px-3.5 py-2 text-xs font-bold text-stone-700 dark:border-emerald-800/70 dark:text-emerald-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyKey === `stl_${paidModal.id}` ||
                  !payoutProvider.trim() ||
                  !payoutReference.trim() ||
                  !evidenceNote.trim()
                }
                onClick={() =>
                  void transitionSettlement(paidModal, "paid", {
                    payout_provider: payoutProvider.trim(),
                    payout_reference: payoutReference.trim(),
                    provider_evidence: {
                      provider: payoutProvider.trim(),
                      reference: payoutReference.trim(),
                      verification_note: evidenceNote.trim(),
                      recorded_at: new Date().toISOString(),
                    },
                  })
                }
                className="rounded-xl bg-emerald-800 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                Confirm Paid
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Mark Failed Reason Modal */}
      {failedModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-rose-300 bg-white p-5 shadow-xl dark:bg-[#0c2119]">
            <h3 className="text-base font-black text-rose-900">
              Mark Settlement Failed
            </h3>
            <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
              Marking failed releases the locked suborders so they can be safely retried in a new settlement batch.
            </p>
            <textarea
              rows={3}
              value={failureReason}
              onChange={(e) => setFailureReason(e.target.value)}
              placeholder="e.g. Beneficiary IFSC validation failed"
              className="mt-3 w-full rounded-xl border border-stone-300 p-3 text-xs dark:border-emerald-800/70"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFailedModal(null)}
                className="rounded-xl border border-stone-300 px-3.5 py-2 text-xs font-bold text-stone-700 dark:border-emerald-800/70 dark:text-emerald-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyKey === `stl_${failedModal.id}` ||
                  failureReason.trim().length < 3
                }
                onClick={() =>
                  void transitionSettlement(failedModal, "failed", {
                    failure_reason: failureReason.trim(),
                  })
                }
                className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                Confirm Failed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
