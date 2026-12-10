"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { supabase } from "@/lib/supabase";

type RefundRecord = {
  id: string;
  order_id: string | null;
  razorpay_payment_id: string;
  razorpay_order_id: string | null;
  razorpay_refund_id: string | null;
  idempotency_key: string;
  scenario: string;
  amount_rupees: number;
  amount_paise: number;
  is_partial: boolean;
  status: string;
  reason: string | null;
  error_message: string | null;
  retry_count: number;
  created_at: string;
  processed_at: string | null;
};

type PaymentIncident = {
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  customer_name: string | null;
  customer_mobile: string | null;
  total_amount: number | null;
  status: string;
  last_error: string | null;
  updated_at: string;
};

export default function AdminRefundsPage() {
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [incidents, setIncidents] = useState<PaymentIncident[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Manual full / partial refund form
  const [orderIdInput, setOrderIdInput] = useState("");
  const [paymentIdInput, setPaymentIdInput] = useState("");
  const [partialAmountInput, setPartialAmountInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: err } = await supabase.auth.getSession();
    if (err || !data.session?.access_token) {
      throw new Error("Please sign in with your Admin account.");
    }
    return data.session.access_token;
  }, []);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const token = await getToken();
      const res = await fetch("/api/admin/refunds", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load refunds.");
      }
      setRefunds(Array.isArray(json.refunds) ? json.refunds : []);
      setIncidents(Array.isArray(json.incidents) ? json.incidents : []);
      setNotice(json.notice ? String(json.notice) : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load refunds.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  async function handleIssueRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/refunds", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "create",
          order_id: orderIdInput.trim() || undefined,
          razorpay_payment_id: paymentIdInput.trim() || undefined,
          amount_rupees: partialAmountInput.trim()
            ? Number(partialAmountInput.trim())
            : undefined,
          reason: reasonInput.trim() || "Admin-initiated Razorpay refund",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Refund initiation failed.");
      }
      setMessage(
        `Refund ${json.refundId || ""} (${json.status}) initiated for ₹${Number(json.amountRupees || 0).toLocaleString("en-IN")}. ${json.timelineMessage || ""}`
      );
      setOrderIdInput("");
      setPaymentIdInput("");
      setPartialAmountInput("");
      setReasonInput("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refund failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetryFailedRefund(recordId: string) {
    setBusyId(recordId);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/refunds", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "retry", id: recordId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Retry failed.");
      }
      setMessage(
        `Retry succeeded — Razorpay Refund ID: ${json.refundId || "Recorded"} (${json.status}).`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReconcileRefund(recordId: string) {
    setBusyId(recordId);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/refunds", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: recordId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Reconciliation failed.");
      }
      setMessage(
        `Reconciled with Razorpay — live status: ${json.gatewayStatus || json.refund?.status}.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reconciliation failed.");
    } finally {
      setBusyId(null);
    }
  }

  const processedTotal = refunds
    .filter((r) => ["initiated", "processed"].includes(r.status))
    .reduce((sum, r) => sum + Number(r.amount_rupees || 0), 0);
  const failedCount = refunds.filter((r) => r.status === "failed").length;
  const pendingCount = refunds.filter((r) => r.status === "initiated").length;

  return (
    <main className="min-h-screen bg-stone-100 p-4 text-stone-900 md:p-8 dark:bg-[#071711] dark:text-[#fff3dc]">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-300">
              SWAMY FOODS · Razorpay Refunds
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-black text-emerald-950 dark:text-[#fff3dc]">
              <RotateCcw className="h-7 w-7 text-emerald-700 dark:text-emerald-300" />
              Refunds &amp; Payment Recovery
            </h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-emerald-200/80">
              Audit automatic refunds, pre-dispatch cancellations, failed refund
              retries, partial refunds, and live Razorpay reconciliation.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin"
              className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-[#fff3dc] dark:hover:bg-white/[0.06]"
            >
              ← Admin Dashboard
            </Link>
            <Link
              href="/admin/orders"
              className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200"
            >
              Admin Orders
            </Link>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* KPI SUMMARY */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
            <p className="text-xs font-bold text-stone-500 dark:text-emerald-200/65">Total Refunds</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-stone-900 dark:text-[#fff3dc]">
              {refunds.length}
            </p>
          </div>
          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
            <p className="text-xs font-bold text-stone-500 dark:text-emerald-200/65">Refunded Value</p>
            <p className="mt-2 text-3xl font-black tabular-nums text-emerald-800 dark:text-emerald-300">
              ₹{processedTotal.toLocaleString("en-IN")}
            </p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm dark:border-amber-700/60 dark:bg-amber-950/45">
            <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
              Pending Settlement
            </p>
            <p className="mt-2 text-3xl font-black tabular-nums text-amber-950 dark:text-amber-200">
              {pendingCount}
            </p>
          </div>
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 shadow-sm dark:bg-rose-950/50">
            <p className="text-xs font-bold text-rose-800 dark:text-rose-300">
              Failed / Needs Retry
            </p>
            <p className="mt-2 text-3xl font-black tabular-nums text-rose-900">
              {failedCount}
            </p>
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200">
            {notice}
          </div>
        )}
        {message && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* SCENARIO A INCIDENTS */}
        {incidents.length > 0 && (
          <section className="rounded-2xl border border-amber-300 bg-amber-50/70 p-5 shadow-sm dark:border-amber-700/70">
            <h2 className="flex items-center gap-2 text-lg font-black text-amber-950 dark:text-amber-200">
              <ShieldAlert className="h-5 w-5 text-amber-700 dark:text-amber-300" />
              Payment Recovery Incidents ({incidents.length})
            </h2>
            <p className="mt-1 text-xs text-amber-900 dark:text-amber-200">
              Payments where order confirmation encountered an issue. Click
              &ldquo;Load into Refund Form&rdquo; if manual recovery is needed.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[750px] text-left text-xs">
                <thead>
                  <tr className="border-b border-amber-200 text-[11px] uppercase text-amber-900 dark:border-amber-700/60 dark:text-amber-200">
                    <th className="p-2.5">Razorpay Payment / Order</th>
                    <th className="p-2.5">Customer</th>
                    <th className="p-2.5">Amount</th>
                    <th className="p-2.5">Status / Error</th>
                    <th className="p-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-200/70">
                  {incidents.map((inc) => (
                    <tr key={inc.razorpay_order_id}>
                      <td className="p-2.5 font-mono">
                        <p className="font-bold">
                          {inc.razorpay_payment_id || "No Payment ID"}
                        </p>
                        <p className="text-[11px] text-amber-900/75">
                          {inc.razorpay_order_id}
                        </p>
                      </td>
                      <td className="p-2.5">
                        <p className="font-bold">{inc.customer_name || "—"}</p>
                        <p className="text-[11px]">{inc.customer_mobile || ""}</p>
                      </td>
                      <td className="p-2.5 font-bold tabular-nums">
                        ₹{Number(inc.total_amount || 0).toLocaleString("en-IN")}
                      </td>
                      <td className="p-2.5">
                        <span className="rounded bg-amber-200 px-2 py-0.5 font-bold uppercase text-amber-950 dark:text-amber-200">
                          {inc.status}
                        </span>
                        {inc.last_error && (
                          <p className="mt-1 max-w-xs text-[11px] text-rose-800 dark:text-rose-300">
                            {inc.last_error}
                          </p>
                        )}
                      </td>
                      <td className="p-2.5">
                        {inc.razorpay_payment_id && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentIdInput(inc.razorpay_payment_id || "");
                              setReasonInput(
                                "Manual recovery refund for failed order confirmation"
                              );
                            }}
                            className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white hover:bg-amber-900"
                          >
                            Load into Refund Form
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* MANUAL FULL OR PARTIAL REFUND FORM */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <h2 className="text-xl font-black text-stone-900 dark:text-[#fff3dc]">
            Issue Full or Partial Razorpay Refund
          </h2>
          <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
            Enter either an Order ID or a Razorpay Payment ID. Leave Partial
            Amount blank for a full refund. Server strictly caps cumulative
            refunds to the captured Razorpay amount.
          </p>

          <form
            onSubmit={handleIssueRefund}
            className="mt-4 grid gap-4 md:grid-cols-4"
          >
            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Order ID (Optional if Payment ID given)
              </label>
              <input
                value={orderIdInput}
                onChange={(e) => setOrderIdInput(e.target.value)}
                placeholder="Order UUID"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 font-mono text-xs outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Razorpay Payment ID
              </label>
              <input
                value={paymentIdInput}
                onChange={(e) => setPaymentIdInput(e.target.value)}
                placeholder="pay_..."
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 font-mono text-xs outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Partial Amount (₹) — Blank for Full
              </label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={partialAmountInput}
                onChange={(e) => setPartialAmountInput(e.target.value)}
                placeholder="Full captured amount"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Reason
              </label>
              <input
                required
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="e.g. Damaged pack / pre-dispatch cancel"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-4 flex items-center gap-3">
              <button
                type="submit"
                disabled={submitting || (!orderIdInput.trim() && !paymentIdInput.trim())}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-700 px-5 py-2.5 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-50"
              >
                <AlertTriangle className="h-4 w-4" />
                {submitting ? "Calling Razorpay Refunds API..." : "Initiate Refund via Razorpay"}
              </button>
            </div>
          </form>
        </section>

        {/* REFUNDS TABLE */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <h2 className="mb-4 text-xl font-black text-stone-900 dark:text-[#fff3dc]">
            Refund Ledger ({refunds.length})
          </h2>

          {loading ? (
            <p className="py-8 text-center text-sm text-stone-500 dark:text-emerald-200/65">Loading...</p>
          ) : refunds.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-500 dark:text-emerald-200/65">
              No refund records found.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-600 dark:border-emerald-900/60 dark:bg-[#0f291f] dark:text-emerald-200/80">
                    <th className="p-3">Refund / Payment ID</th>
                    <th className="p-3">Order &amp; Scenario</th>
                    <th className="p-3">Amount</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Reason / Error</th>
                    <th className="p-3">Created</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/45">
                  {refunds.map((ref) => (
                    <tr key={ref.id} className="hover:bg-stone-50/70">
                      <td className="p-3 font-mono">
                        <p className="font-bold text-stone-900 dark:text-[#fff3dc]">
                          {ref.razorpay_refund_id || "Pending Gateway ID"}
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-emerald-200/65">
                          {ref.razorpay_payment_id}
                        </p>
                      </td>
                      <td className="p-3">
                        <p className="font-mono text-[11px] font-bold">
                          {ref.order_id || "No Order Created (Scenario A)"}
                        </p>
                        <p className="mt-0.5 text-[11px] capitalize text-stone-500 dark:text-emerald-200/65">
                          {ref.scenario.replaceAll("_", " ")}
                        </p>
                      </td>
                      <td className="p-3 font-black tabular-nums text-stone-900 dark:text-[#fff3dc]">
                        ₹{Number(ref.amount_rupees || 0).toLocaleString("en-IN")}
                        <span className="ml-1.5 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold text-stone-600 dark:bg-[#071711] dark:text-emerald-200/80">
                          {ref.is_partial ? "Partial" : "Full"}
                        </span>
                      </td>
                      <td className="p-3">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${
                            ref.status === "processed"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"
                              : ref.status === "failed"
                                ? "bg-rose-100 text-rose-800 dark:bg-rose-900/45 dark:text-rose-300"
                                : "bg-amber-100 text-amber-900 dark:bg-amber-900/45 dark:text-amber-200"
                          }`}
                        >
                          {ref.status}
                        </span>
                        <p className="mt-1 text-[10px] text-stone-400 dark:text-emerald-200/55">
                          Retries: {ref.retry_count || 0}
                        </p>
                      </td>
                      <td className="p-3 max-w-xs">
                        <p className="text-stone-700 dark:text-emerald-100">{ref.reason || "—"}</p>
                        {ref.error_message && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                            {ref.error_message}
                          </p>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap text-stone-500 dark:text-emerald-200/65">
                        {new Date(ref.created_at).toLocaleString("en-IN", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1.5">
                          {ref.status === "failed" && (
                            <button
                              type="button"
                              disabled={busyId === ref.id}
                              onClick={() => void handleRetryFailedRefund(ref.id)}
                              className="rounded-lg bg-rose-700 px-3 py-1.5 font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                            >
                              Retry Refund
                            </button>
                          )}
                          {ref.razorpay_refund_id &&
                            ref.status !== "processed" && (
                              <button
                                type="button"
                                disabled={busyId === ref.id}
                                onClick={() => void handleReconcileRefund(ref.id)}
                                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200"
                              >
                                Sync Razorpay
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
