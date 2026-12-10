"use client";

import { useCallback, useEffect, useState } from "react";
import { Filter, RefreshCw, Search, Shield } from "lucide-react";

type ActivityRow = {
  id: string;
  partner_user_id: string;
  actor_role: string;
  actor_email: string | null;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string;
  ip_address: string | null;
  created_at: string;
};

type PartnerOption = {
  user_id: string | null;
  business_name: string;
};

export default function AdminPartnerActivityPanel({
  partners,
  getToken,
}: {
  partners: PartnerOption[];
  getToken: () => Promise<string>;
}) {
  const [activities, setActivities] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [partnerFilter, setPartnerFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const loadActivities = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const params = new URLSearchParams({ limit: "100" });
      if (partnerFilter) params.set("partner_user_id", partnerFilter);
      if (roleFilter) params.set("actor_role", roleFilter);
      if (eventFilter) params.set("event_type", eventFilter);
      if (searchTerm.trim()) params.set("q", searchTerm.trim());
      if (dateFrom) params.set("from", new Date(dateFrom).toISOString());
      if (dateTo) params.set("to", new Date(`${dateTo}T23:59:59.999Z`).toISOString());

      const res = await fetch(`/api/admin/partners/activity?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to load partner activity timeline.");
      }
      setActivities(Array.isArray(json.activities) ? json.activities : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity timeline.");
    } finally {
      setLoading(false);
    }
  }, [getToken, partnerFilter, roleFilter, eventFilter, searchTerm, dateFrom, dateTo]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadActivities();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadActivities]);

  const partnerNameMap = new Map<string, string>();
  for (const p of partners) {
    if (p.user_id) partnerNameMap.set(p.user_id, p.business_name);
  }

  return (
    <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-5 dark:border-emerald-900/70 dark:bg-[#0c1d16]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-[#064531] dark:text-[#fff3dc]">
            <Shield className="h-4 w-4 text-emerald-700 dark:text-[#f4bd45]" />
            Immutable Partner Activity &amp; Compliance Timeline
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            Append-only log of KYC document uploads, Admin document views/downloads, approvals, rejections, product changes, and controls. Secrets and Aadhaar numbers are redacted.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadActivities()}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-emerald-800 dark:text-stone-200 dark:hover:bg-white/5"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-stone-400" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search summary, actor email, event..."
            className="w-full rounded-lg border border-stone-300 bg-white py-2 pl-8 pr-3 text-xs text-stone-900 placeholder:text-stone-400 outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510] dark:text-stone-100 dark:placeholder:text-stone-400"
          />
        </div>

        <select
          value={partnerFilter}
          onChange={(e) => setPartnerFilter(e.target.value)}
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900 outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510] dark:text-stone-100"
        >
          <option value="">All Partners</option>
          {partners
            .filter((p) => p.user_id)
            .map((p) => (
              <option key={p.user_id} value={p.user_id!}>
                {p.business_name}
              </option>
            ))}
        </select>

        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900 outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510] dark:text-stone-100"
        >
          <option value="">All Actor Roles</option>
          <option value="business_partner">Business Partner</option>
          <option value="admin">Admin</option>
          <option value="system">System</option>
        </select>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="Filter from date"
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900 outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510] dark:text-stone-100"
        />

        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="Filter to date"
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900 outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510] dark:text-stone-100"
        />
      </div>

      {eventFilter && (
        <div className="mt-2 flex items-center gap-2 text-xs">
          <Filter className="h-3.5 w-3.5 text-stone-500" />
          <span>Event filter: {eventFilter}</span>
          <button
            type="button"
            onClick={() => setEventFilter("")}
            className="font-semibold text-emerald-700 underline dark:text-amber-300"
          >
            Clear
          </button>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      <div className="mt-4 overflow-x-auto">
        {loading ? (
          <p className="py-8 text-center text-xs text-stone-500">Loading activity timeline...</p>
        ) : activities.length === 0 ? (
          <p className="py-8 text-center text-xs text-stone-500">
            No partner activity events match the selected filters.
          </p>
        ) : (
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-[10px] uppercase tracking-wider text-stone-500 dark:border-emerald-900/70">
                <th className="py-2.5 pr-3">Timestamp</th>
                <th className="py-2.5 pr-3">Partner</th>
                <th className="py-2.5 pr-3">Actor</th>
                <th className="py-2.5 pr-3">Event</th>
                <th className="py-2.5 pr-3">Summary</th>
                <th className="py-2.5">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/50">
              {activities.map((row) => (
                <tr
                  key={row.id}
                  className="hover:bg-stone-50/80 dark:hover:bg-white/[0.02]"
                >
                  <td className="tabular-nums whitespace-nowrap py-2.5 pr-3 text-stone-500">
                    {new Date(row.created_at).toLocaleString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="py-2.5 pr-3 font-semibold text-stone-900 dark:text-white">
                    {partnerNameMap.get(row.partner_user_id) ||
                      row.partner_user_id.slice(0, 10)}
                  </td>
                  <td className="py-2.5 pr-3 text-stone-600 dark:text-stone-300">
                    <span className="font-medium">{row.actor_email || row.actor_role}</span>
                    <span className="ml-1.5 text-[10px] uppercase text-stone-400">
                      ({row.actor_role})
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      onClick={() => setEventFilter(row.event_type)}
                      className="font-mono text-[11px] font-semibold text-emerald-800 hover:underline dark:text-[#f4bd45]"
                    >
                      {row.event_type}
                    </button>
                  </td>
                  <td className="max-w-sm py-2.5 pr-3 text-stone-700 dark:text-stone-200">
                    {row.summary}
                  </td>
                  <td className="font-mono py-2.5 text-[11px] text-stone-400">
                    {row.ip_address || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
