"use client";

import { useEffect, useState } from "react";
import { Clock, History, X } from "lucide-react";

type HistoryRow = {
  id: string;
  action: string;
  actor_role: string;
  actor_email: string | null;
  notes: string | null;
  before_snapshot: Record<string, unknown> | null;
  after_snapshot: Record<string, unknown> | null;
  created_at: string;
};

export default function AdminProductHistoryModal({
  productId,
  productName,
  getToken,
  onClose,
}: {
  productId: string;
  productName: string;
  getToken: () => Promise<string>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const token = await getToken();
        const res = await fetch(
          `/api/admin/products/bulk-import?history_product_id=${encodeURIComponent(productId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }
        );
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "Could not load product history.");
        }
        setRows(Array.isArray(json.history) ? json.history : []);
        setMigrationPending(Boolean(json.migrationPending));
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Failed to load history.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [productId, getToken]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Product History"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-emerald-900/40 bg-[#fdfbf6] shadow-2xl dark:border-emerald-800 dark:bg-[#0b1b14]">
        <div className="flex items-center justify-between gap-3 bg-[#064531] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <History className="h-5 w-5 text-[#f4bd45]" />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#f4bd45]">
                Immutable Product Audit Trail
              </p>
              <h2 className="swamy-serif text-base font-black">{productName}</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/80 hover:bg-white/10"
            aria-label="Close product history"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-900">
              {error}
            </div>
          )}

          {migrationPending && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              Apply <code className="font-mono">20261204_phase1_admin_sellers_products_bulk_import.sql</code> in Supabase SQL Editor to persist product history records.
            </div>
          )}

          {loading ? (
            <p className="py-8 text-center text-xs text-stone-500">Loading product history...</p>
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-stone-200 bg-white py-8 text-center text-xs text-stone-500 dark:border-emerald-900/60 dark:bg-[#081510]">
              No history entries recorded for this product yet.
            </p>
          ) : (
            rows.map((entry) => (
              <div
                key={entry.id}
                className="rounded-xl border border-stone-200 bg-white p-3.5 text-xs dark:border-emerald-900/60 dark:bg-[#081510]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200">
                    {entry.action.replace(/_/g, " ")}
                  </span>
                  <span className="flex items-center gap-1 text-[11px] text-stone-500">
                    <Clock className="h-3 w-3" />
                    {new Date(entry.created_at).toLocaleString("en-IN")}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-stone-600 dark:text-stone-300">
                  Actor: <strong>{entry.actor_email || entry.actor_role}</strong> ({entry.actor_role})
                </p>
                {entry.notes && (
                  <p className="mt-1 text-[11px] text-stone-700 dark:text-stone-200">
                    {entry.notes}
                  </p>
                )}
                {entry.after_snapshot && (
                  <div className="mt-2 rounded-lg bg-stone-50 p-2 font-mono text-[10px] text-stone-700 dark:bg-black/30 dark:text-stone-300">
                    {Object.entries(entry.after_snapshot)
                      .filter(([, v]) => v !== null && v !== undefined)
                      .map(([k, v]) => `${k}: ${String(v)}`)
                      .join(" · ")}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
