"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";

type SecuritySummary = {
  orderAccessEventsCount: number;
  unauthorizedAccessCount: number;
  repeated403Count: number;
  suspiciousBulkEventsCount: number;
  privacyIncidentsCount: number;
  totalPartners: number;
  agreementAcceptedCount: number;
  agreementPendingCount: number;
};

type Repeated403Seller = {
  partner_user_id: string;
  actor_email: string | null;
  attempts: number;
};

type PartnerAgreementRow = {
  partner_id: string;
  partner_user_id: string;
  business_name: string;
  owner_name: string;
  status: string;
  allow_login: boolean;
  allow_product_sales: boolean;
  agreement_accepted: boolean;
  policy_version: string | null;
  accepted_at: string | null;
};

type PrivacyIncidentRow = {
  id: string;
  partner_user_id: string;
  action_taken: string;
  severity: string;
  reason: string;
  evidence_summary: string | null;
  related_order_id: string | null;
  actor_admin_email: string | null;
  status: string;
  created_at: string;
};

type SecurityPayload = {
  currentPolicyVersion: string;
  summary: SecuritySummary;
  repeated403Sellers: Repeated403Seller[];
  partnerAgreements: PartnerAgreementRow[];
  incidents: PrivacyIncidentRow[];
  incidentsTablePending?: boolean;
};

function formatShortDate(iso: string | null | undefined): string {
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

export default function AdminSecurityCentrePanel({
  getToken,
}: {
  getToken: () => Promise<string>;
}) {
  const [data, setData] = useState<SecurityPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Proportionate Enforcement Form State
  const [selectedPartnerUid, setSelectedPartnerUid] = useState("");
  const [actionTaken, setActionTaken] = useState<
    "warning" | "investigation" | "suspension" | "termination"
  >("warning");
  const [relatedOrderId, setRelatedOrderId] = useState("");
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");

  const fetchSecurityPayload = useCallback(async (): Promise<SecurityPayload> => {
    const token = await getToken();
    const res = await fetch("/api/admin/security", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || "Unable to load Privacy & Security Centre.");
    }
    return json as SecurityPayload;
  }, [getToken]);

  const loadSecurityData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const payload = await fetchSecurityPayload();
      setData(payload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load security telemetry."
      );
    } finally {
      setLoading(false);
    }
  }, [fetchSecurityPayload]);

  useEffect(() => {
    let active = true;
    fetchSecurityPayload()
      .then((payload) => {
        if (!active) return;
        setData(payload);
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load security telemetry."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSecurityPayload]);

  async function submitEnforcement(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/security", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          partner_user_id: selectedPartnerUid,
          action: actionTaken,
          reason,
          evidence_summary: evidenceSummary || undefined,
          related_order_id: relatedOrderId || undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to record enforcement action.");
      }
      setFeedback(json.message || "Enforcement action recorded.");
      setReason("");
      setEvidenceSummary("");
      setRelatedOrderId("");
      await loadSecurityData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not submit enforcement action."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const summary = data?.summary;

  return (
    <section className="mt-6 space-y-5 rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-[#064531] dark:text-[#fff3dc]">
            <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-[#f4bd45]" />
            Marketplace Customer Data Protection &amp; Security Centre
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
            Monitors seller order-data access, blocked cross-seller 403 attempts, bulk extraction limits, seller policy acceptance ({data?.currentPolicyVersion || "SF-CDP-2026-v1.0"}), and proportionate enforcement.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSecurityData()}
          disabled={loading}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-[#064531] hover:bg-stone-50 dark:border-emerald-800 dark:text-[#f4bd45]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Security Centre
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-950 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Privacy & Security KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-[#081711]">
          <p className="text-[11px] font-semibold text-stone-500">Order Views Logged</p>
          <p className="mt-1 text-xl font-black text-[#064531] dark:text-[#fff3dc]">
            {summary?.orderAccessEventsCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-[#081711]">
          <p className="text-[11px] font-semibold text-stone-500">Cross-Seller 403s</p>
          <p
            className={`mt-1 text-xl font-black ${
              (summary?.unauthorizedAccessCount ?? 0) > 0
                ? "text-rose-700 dark:text-rose-400"
                : "text-[#064531] dark:text-[#fff3dc]"
            }`}
          >
            {summary?.unauthorizedAccessCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-[#081711]">
          <p className="text-[11px] font-semibold text-stone-500">Repeated 403 Flags</p>
          <p
            className={`mt-1 text-xl font-black ${
              (summary?.repeated403Count ?? 0) > 0
                ? "text-rose-700 dark:text-rose-400"
                : "text-[#064531] dark:text-[#fff3dc]"
            }`}
          >
            {summary?.repeated403Count ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-[#081711]">
          <p className="text-[11px] font-semibold text-stone-500">Bulk / Rate-Limits</p>
          <p
            className={`mt-1 text-xl font-black ${
              (summary?.suspiciousBulkEventsCount ?? 0) > 0
                ? "text-amber-700 dark:text-amber-400"
                : "text-[#064531] dark:text-[#fff3dc]"
            }`}
          >
            {summary?.suspiciousBulkEventsCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-[#081711]">
          <p className="text-[11px] font-semibold text-stone-500">Policy Accepted</p>
          <p className="mt-1 text-xl font-black text-emerald-800 dark:text-emerald-300">
            {summary?.agreementAcceptedCount ?? 0}/{summary?.totalPartners ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-[#081711]">
          <p className="text-[11px] font-semibold text-stone-500">Privacy Incidents</p>
          <p className="mt-1 text-xl font-black text-[#064531] dark:text-[#fff3dc]">
            {summary?.privacyIncidentsCount ?? 0}
          </p>
        </div>
      </div>

      {/* Repeated 403 Alert Banner */}
      {data && data.repeated403Sellers.length > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-950 dark:border-rose-800 dark:bg-rose-950/35 dark:text-rose-100">
          <p className="flex items-center gap-1.5 font-bold">
            <ShieldAlert className="h-4 w-4 text-rose-700 dark:text-rose-400" />
            Repeated Cross-Seller 403 Attempts Detected (3+ blocked attempts)
          </p>
          <ul className="mt-2 space-y-1">
            {data.repeated403Sellers.map((s) => (
              <li key={s.partner_user_id} className="font-mono">
                {s.actor_email || s.partner_user_id} — {s.attempts} blocked cross-seller attempts
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Two-Column Grid: Seller Agreement Status & Proportionate Enforcement */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Seller Agreement Status Table */}
        <div className="rounded-xl border border-stone-200 p-4 dark:border-emerald-900/50">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-emerald-200/75">
            Seller Data Protection Agreement Acceptance
          </h3>
          <div className="mt-3 max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] text-stone-500 dark:border-emerald-900/50">
                  <th className="py-2 pr-3">Seller</th>
                  <th className="py-2 pr-3">Agreement</th>
                  <th className="py-2">Accepted At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                {(data?.partnerAgreements || []).map((p) => (
                  <tr key={p.partner_id || p.partner_user_id}>
                    <td className="py-2 pr-3">
                      <p className="font-semibold text-stone-900 dark:text-[#fff3dc]">
                        {p.business_name}
                      </p>
                      <p className="text-[11px] text-stone-500">
                        {p.status} · {p.allow_login ? "Login ON" : "Login OFF"}
                      </p>
                    </td>
                    <td className="py-2 pr-3">
                      {p.agreement_accepted ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {p.policy_version || "Accepted"}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Pending
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-stone-500">
                      {formatShortDate(p.accepted_at)}
                    </td>
                  </tr>
                ))}
                {!loading && (data?.partnerAgreements || []).length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-stone-500">
                      No Business Partner accounts registered yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Proportionate Enforcement Action Form */}
        <div className="rounded-xl border border-stone-200 p-4 dark:border-emerald-900/50">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-emerald-200/75">
            Record Evidence-Based Privacy Enforcement
          </h3>
          <p className="mt-1 text-[11px] text-stone-500">
            Proportionate tiers: Warning / Investigation keep seller access active while documenting compliance. Suspension / Termination disable login and live sales immediately.
          </p>
          <form onSubmit={submitEnforcement} className="mt-3 space-y-2.5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <select
                required
                value={selectedPartnerUid}
                onChange={(e) => setSelectedPartnerUid(e.target.value)}
                aria-label="Select Business Partner"
                className="h-9 rounded-lg border border-stone-200 bg-white px-2.5 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
              >
                <option value="">Select Seller...</option>
                {(data?.partnerAgreements || []).map((p) => (
                  <option key={p.partner_user_id} value={p.partner_user_id}>
                    {p.business_name} ({p.status})
                  </option>
                ))}
              </select>
              <select
                value={actionTaken}
                onChange={(e) =>
                  setActionTaken(
                    e.target.value as
                      | "warning"
                      | "investigation"
                      | "suspension"
                      | "termination"
                  )
                }
                aria-label="Enforcement Tier"
                className="h-9 rounded-lg border border-stone-200 bg-white px-2.5 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
              >
                <option value="warning">1. Formal Warning</option>
                <option value="investigation">2. Open Compliance Investigation</option>
                <option value="suspension">3. Suspend Seller Account</option>
                <option value="termination">4. Terminate Seller Account</option>
              </select>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                value={relatedOrderId}
                onChange={(e) => setRelatedOrderId(e.target.value)}
                placeholder="Related Order ID (optional)"
                className="h-9 rounded-lg border border-stone-200 bg-white px-2.5 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
              />
              <input
                type="text"
                value={evidenceSummary}
                onChange={(e) => setEvidenceSummary(e.target.value)}
                placeholder="Evidence reference (ticket ID, audit log, report)"
                className="h-9 rounded-lg border border-stone-200 bg-white px-2.5 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
              />
            </div>
            <textarea
              required
              minLength={10}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Documented reason & policy violation summary (min 10 characters, do not paste customer phone numbers)..."
              className="w-full rounded-lg border border-stone-200 bg-white p-2.5 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
            />
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#064531] px-4 py-2 text-xs font-bold text-white hover:bg-[#085c42] disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#141006]"
            >
              {submitting ? "Recording..." : "Record Enforcement Action"}
            </button>
          </form>
        </div>
      </div>

      {/* Enforcement & Privacy Incident History */}
      {(data?.incidents || []).length > 0 && (
        <div className="rounded-xl border border-stone-200 p-4 dark:border-emerald-900/50">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-emerald-200/75">
            Privacy Incidents &amp; Enforcement History
          </h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] text-stone-500 dark:border-emerald-900/50">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Reason &amp; Evidence</th>
                  <th className="py-2">Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                {(data?.incidents || []).map((inc) => (
                  <tr key={inc.id}>
                    <td className="whitespace-nowrap py-2 pr-3 text-stone-500">
                      {formatShortDate(inc.created_at)}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] font-bold uppercase text-rose-800 dark:text-rose-300">
                      {inc.action_taken}
                    </td>
                    <td className="py-2 pr-3 text-stone-700 dark:text-emerald-100/80">
                      <p>{inc.reason}</p>
                      {inc.evidence_summary && (
                        <p className="text-[11px] text-stone-500">
                          Evidence: {inc.evidence_summary}
                        </p>
                      )}
                    </td>
                    <td className="py-2 text-stone-500">
                      {inc.actor_admin_email || "Admin"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
