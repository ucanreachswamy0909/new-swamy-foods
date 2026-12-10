"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";

type PriceSubmissionRow = {
  id: string;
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
  pricing_model: string;
  admin_proposed_price: number | null;
  admin_proposed_seller_payout: number | null;
  applied_commission_pct: number | null;
  estimated_platform_margin: number | null;
  deductions_summary: Array<{ label: string; amount: number }> | null;
  admin_notes: string | null;
  seller_decision_notes: string | null;
  status: string;
  updated_at: string;
};

const BLANK_SUBMISSION = {
  product_name: "",
  category: "",
  description: "",
  variant_label: "500g Box",
  weight_grams: "500",
  packaging_type: "regular",
  packaging_cost: "0",
  image_url: "",
  manufacturing_cost: "",
  min_acceptable_payout: "",
  seller_suggested_price: "",
  available_stock: "25",
  prep_dispatch_hours: "24",
};

const inr = (n: number | null | undefined) =>
  `₹${Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function PartnerPriceSubmissionsPanel({
  accessToken,
  categories,
  onPublished,
}: {
  accessToken: string;
  categories: Array<{ id: string; name: string; slug: string }>;
  onPublished?: () => Promise<void> | void;
}) {
  const [submissions, setSubmissions] = useState<PriceSubmissionRow[]>([]);
  const [form, setForm] = useState(BLANK_SUBMISSION);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [rejectTarget, setRejectTarget] = useState<PriceSubmissionRow | null>(
    null
  );
  const [rejectNotes, setRejectNotes] = useState("");

  const loadSubmissions = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    try {
      const res = await fetch("/api/partner/price-submissions", {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setSubmissions(Array.isArray(json.submissions) ? json.submissions : []);
        setMigrationPending(Boolean(json.migrationPending));
      }
    } catch {
      // Non-blocking
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSubmissions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSubmissions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    setStatusMessage("");
    try {
      const res = await fetch("/api/partner/price-submissions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          product_name: form.product_name.trim(),
          category: form.category,
          description: form.description.trim(),
          variant_label: form.variant_label.trim(),
          weight_grams: Number(form.weight_grams),
          packaging_type: form.packaging_type,
          packaging_cost: Number(form.packaging_cost || 0),
          image_url: form.image_url.trim() || null,
          manufacturing_cost: Number(form.manufacturing_cost),
          min_acceptable_payout: Number(form.min_acceptable_payout),
          seller_suggested_price: Number(form.seller_suggested_price),
          available_stock: Number(form.available_stock),
          prep_dispatch_hours: Number(form.prep_dispatch_hours),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to submit price list item.");
      }
      setForm(BLANK_SUBMISSION);
      setStatusMessage(
        "Price list submitted to SWAMY FOODS Admin for review. You will be asked to approve the final customer price before publishing."
      );
      await loadSubmissions();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit price list."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (
    sub: PriceSubmissionRow,
    action: "approve_proposal" | "reject_proposal",
    notes?: string
  ) => {
    setBusyId(sub.id);
    setError("");
    setStatusMessage("");
    try {
      const res = await fetch("/api/partner/price-submissions", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          submission_id: sub.id,
          action,
          seller_notes: notes || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to submit your decision.");
      }
      setRejectTarget(null);
      setRejectNotes("");
      setStatusMessage(
        action === "approve_proposal"
          ? `Approved final price (${inr(sub.admin_proposed_price)}) & payout (${inr(sub.admin_proposed_seller_payout)}) for "${sub.product_name}". Product is now published.`
          : `Proposal rejected for "${sub.product_name}". Product remains unpublished / previous approved price unchanged.`
      );
      await loadSubmissions();
      if (action === "approve_proposal" && onPublished) {
        await onPublished();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Decision failed.");
    } finally {
      setBusyId(null);
    }
  };

  const pendingProposals = submissions.filter(
    (s) => s.status === "proposal_sent"
  );

  return (
    <section
      id="seller-price-submissions"
      className="mb-8 rounded-2xl border border-emerald-200 bg-white p-5 md:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-800">
            <FileSpreadsheet className="h-4 w-4" />
            Seller Price List &amp; Mandatory Final Price Approval
          </p>
          <h2 className="mt-1 text-xl font-bold text-emerald-950">
            Submit Product Price List &amp; Approve Admin Final Prices
          </h2>
          <p className="mt-1 text-xs text-stone-600">
            Submit your manufacturing cost, minimum acceptable payout per unit, and suggested price. SWAMY FOODS Admin prepares the final customer price, and nothing goes live without your explicit approval.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSubmissions()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {migrationPending && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>
            Seller price list approvals will activate once migration{" "}
            <code className="font-mono">
              20261128_hybrid_commission_pricing_order_alerts.sql
            </code>{" "}
            is approved and applied.
          </span>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-900">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {statusMessage}
        </div>
      )}

      {/* A3: Action Required — Admin Final Price Proposals Awaiting Seller Approval */}
      {pendingProposals.length > 0 && (
        <div className="mt-5 space-y-3 rounded-2xl border-2 border-amber-400 bg-amber-50/70 p-4">
          <h3 className="flex items-center gap-2 text-sm font-black text-amber-950">
            <Clock className="h-4 w-4 text-amber-700" />
            Admin Final Price Proposals Awaiting Your Mandatory Approval (
            {pendingProposals.length})
          </h3>
          {pendingProposals.map((sub) => {
            const busy = busyId === sub.id;
            return (
              <div
                key={sub.id}
                className="rounded-xl border border-amber-300 bg-white p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-black text-emerald-950">
                      {sub.product_name} ({sub.variant_label} · {sub.weight_grams}g)
                    </p>
                    <p className="mt-0.5 text-stone-600">
                      Model:{" "}
                      <strong>
                        {sub.pricing_model === "admin_final_price"
                          ? "Admin Final Price / Agreed Seller Payout (0% extra commission)"
                          : `Hybrid Commission (${sub.applied_commission_pct ?? 10}%)`}
                      </strong>
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-900">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Min Payout Protected ({inr(sub.min_acceptable_payout)})
                  </span>
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-4">
                  <div className="rounded-lg bg-stone-50 p-2.5">
                    <p className="text-[10px] font-bold uppercase text-stone-500">
                      Proposed Customer Price
                    </p>
                    <p className="text-sm font-black text-stone-900">
                      {inr(sub.admin_proposed_price)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-emerald-50 p-2.5">
                    <p className="text-[10px] font-bold uppercase text-emerald-800">
                      Your Expected Net Payout
                    </p>
                    <p className="text-sm font-black text-emerald-900">
                      {inr(sub.admin_proposed_seller_payout)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-stone-50 p-2.5">
                    <p className="text-[10px] font-bold uppercase text-stone-500">
                      Platform Gross Margin
                    </p>
                    <p className="text-sm font-black text-stone-800">
                      {inr(sub.estimated_platform_margin)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-stone-50 p-2.5">
                    <p className="text-[10px] font-bold uppercase text-stone-500">
                      Your Suggested Price
                    </p>
                    <p className="text-sm font-bold text-stone-700">
                      {inr(sub.seller_suggested_price)}
                    </p>
                  </div>
                </div>

                {Array.isArray(sub.deductions_summary) &&
                  sub.deductions_summary.length > 0 && (
                    <div className="mt-2.5 rounded-lg border border-stone-100 bg-stone-50 px-3 py-2 text-[11px] text-stone-600">
                      <strong>Terms &amp; Deductions:</strong>{" "}
                      {sub.deductions_summary
                        .map((d) => `${d.label}: ${inr(d.amount)}`)
                        .join(" · ")}
                    </div>
                  )}

                {sub.admin_notes && (
                  <p className="mt-2 text-xs text-stone-700">
                    <strong>Admin Note:</strong> {sub.admin_notes}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleDecision(sub, "approve_proposal")
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-900 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve Final Price &amp; Publish
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectTarget(sub);
                      setRejectNotes("");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-extrabold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject Proposal
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* A1: Seller Price List Submission Form */}
      <form
        onSubmit={handleSubmit}
        className="mt-5 grid gap-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 md:grid-cols-3"
      >
        <label className="text-xs font-bold text-stone-800">
          Product Name *
          <input
            required
            minLength={2}
            maxLength={160}
            value={form.product_name}
            onChange={(e) =>
              setForm({ ...form, product_name: e.target.value })
            }
            placeholder="e.g. Madugula Kaju Halwa"
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Category *
          <select
            required
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          >
            <option value="">Select authorized category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-bold text-stone-800">
          Variant Label *
          <input
            required
            value={form.variant_label}
            onChange={(e) =>
              setForm({ ...form, variant_label: e.target.value })
            }
            placeholder="e.g. 500g Gift Tin"
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Weight (grams) *
          <input
            required
            type="number"
            min={1}
            max={100000}
            value={form.weight_grams}
            onChange={(e) =>
              setForm({ ...form, weight_grams: e.target.value })
            }
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Packaging Type *
          <select
            value={form.packaging_type}
            onChange={(e) =>
              setForm({ ...form, packaging_type: e.target.value })
            }
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          >
            <option value="regular">Standard Food-Grade Box</option>
            <option value="tin">Airtight Heritage Tin</option>
            <option value="gift">Premium Gift Box</option>
            <option value="pouch">Vacuum-Sealed Pouch</option>
          </select>
        </label>

        <label className="text-xs font-bold text-stone-800">
          Product Image URL (optional)
          <input
            type="url"
            value={form.image_url}
            onChange={(e) => setForm({ ...form, image_url: e.target.value })}
            placeholder="https://..."
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Manufacturing / Procurement Cost (₹) *
          <input
            required
            type="number"
            min={0}
            step={0.5}
            value={form.manufacturing_cost}
            onChange={(e) =>
              setForm({ ...form, manufacturing_cost: e.target.value })
            }
            placeholder="e.g. 260"
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Packaging Cost (₹, optional)
          <input
            type="number"
            min={0}
            step={0.5}
            value={form.packaging_cost}
            onChange={(e) =>
              setForm({ ...form, packaging_cost: e.target.value })
            }
            placeholder="e.g. 25"
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-amber-900">
          Min Acceptable Seller Payout / Unit (₹) *
          <input
            required
            type="number"
            min={1}
            step={0.5}
            value={form.min_acceptable_payout}
            onChange={(e) =>
              setForm({ ...form, min_acceptable_payout: e.target.value })
            }
            placeholder="e.g. 340"
            className="mt-1 w-full rounded-xl border border-amber-300 bg-white p-2.5 text-xs font-bold"
          />
        </label>

        <label className="text-xs font-bold text-emerald-900">
          Seller Suggested Selling Price (₹) *
          <input
            required
            type="number"
            min={1}
            step={0.5}
            value={form.seller_suggested_price}
            onChange={(e) =>
              setForm({ ...form, seller_suggested_price: e.target.value })
            }
            placeholder="e.g. 420"
            className="mt-1 w-full rounded-xl border border-emerald-300 bg-white p-2.5 text-xs font-bold"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Available Stock *
          <input
            required
            type="number"
            min={0}
            step={1}
            value={form.available_stock}
            onChange={(e) =>
              setForm({ ...form, available_stock: e.target.value })
            }
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800">
          Prep &amp; Dispatch Time (Hours) *
          <input
            required
            type="number"
            min={1}
            max={720}
            step={1}
            value={form.prep_dispatch_hours}
            onChange={(e) =>
              setForm({ ...form, prep_dispatch_hours: e.target.value })
            }
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <label className="text-xs font-bold text-stone-800 md:col-span-3">
          Product Description
          <textarea
            rows={2}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Ingredients, shelf life, preparation highlights..."
            className="mt-1 w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs font-normal"
          />
        </label>

        <div className="md:col-span-3">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-5 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-900 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting
              ? "Submitting..."
              : "Submit Price List to SWAMY FOODS Admin"}
          </button>
        </div>
      </form>

      {/* Submission History List */}
      {submissions.length > 0 && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-[11px] uppercase text-stone-500">
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">Min Payout</th>
                <th className="py-2 pr-3">Suggested</th>
                <th className="py-2 pr-3">Admin Final Price</th>
                <th className="py-2 pr-3">Agreed Payout</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {submissions.map((sub) => (
                <tr key={sub.id}>
                  <td className="py-2.5 pr-3 font-bold text-stone-900">
                    {sub.product_name}
                    <span className="block text-[11px] font-normal text-stone-500">
                      {sub.variant_label} · {sub.weight_grams}g · {sub.category}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">{inr(sub.min_acceptable_payout)}</td>
                  <td className="py-2.5 pr-3">{inr(sub.seller_suggested_price)}</td>
                  <td className="py-2.5 pr-3 font-bold">
                    {sub.admin_proposed_price != null
                      ? inr(sub.admin_proposed_price)
                      : "Pending"}
                  </td>
                  <td className="py-2.5 pr-3 font-bold text-emerald-800">
                    {sub.admin_proposed_seller_payout != null
                      ? inr(sub.admin_proposed_seller_payout)
                      : "—"}
                  </td>
                  <td className="py-2.5">
                    <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[10px] font-black uppercase text-stone-700">
                      {sub.status.replaceAll("_", " ")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline Rejection Reason Modal */}
      {rejectTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-black text-rose-900">
              Reject Admin Price Proposal — {rejectTarget.product_name}
            </h3>
            <p className="mt-1 text-xs text-stone-600">
              Rejecting keeps the product unpublished (or retains your previously approved price untouched). Tell Admin what terms you need.
            </p>
            <textarea
              rows={3}
              value={rejectNotes}
              onChange={(e) => setRejectNotes(e.target.value)}
              placeholder="e.g. Raw cashew cost increased; minimum payout needs to be ₹380"
              className="mt-3 w-full rounded-xl border border-stone-300 p-3 text-xs outline-none focus:border-rose-500"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTarget(null);
                  setRejectNotes("");
                }}
                className="rounded-xl border border-stone-300 px-3.5 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === rejectTarget.id || rejectNotes.trim().length < 3}
                onClick={() =>
                  void handleDecision(
                    rejectTarget,
                    "reject_proposal",
                    rejectNotes.trim()
                  )
                }
                className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
