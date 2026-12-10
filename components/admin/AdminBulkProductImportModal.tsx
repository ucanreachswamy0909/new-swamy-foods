"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  RotateCcw,
  Upload,
  X,
  XCircle,
} from "lucide-react";

export type BulkSellerOption = {
  user_id: string;
  seller_code: string;
  business_name: string;
  status: string;
};

type PreviewRow = {
  rowNumber: number;
  status: "valid" | "duplicate" | "error";
  errors: string[];
  duplicateReason: string | null;
  rawPreview: {
    name: string;
    sku: string;
    category: string;
    price: string;
    mrp: string;
    stock: string;
  };
};

type PreviewSummary = {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  rows: PreviewRow[];
};

type ImportBatch = {
  id: string;
  seller_user_id: string | null;
  seller_code: string | null;
  seller_business_name: string;
  file_name: string;
  file_format: string;
  total_rows: number;
  valid_rows: number;
  imported_rows: number;
  duplicate_rows: number;
  error_rows: number;
  status: "completed" | "partial" | "rolled_back" | "failed";
  imported_by_email: string | null;
  rolled_back_at: string | null;
  rollback_reason: string | null;
  created_at: string;
};

export default function AdminBulkProductImportModal({
  sellers,
  defaultSellerId,
  getToken,
  onClose,
  onImported,
}: {
  sellers: BulkSellerOption[];
  defaultSellerId?: string;
  getToken: () => Promise<string>;
  onClose: () => void;
  onImported: (message: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<"import" | "history">("import");
  const [selectedSellerId, setSelectedSellerId] = useState(defaultSellerId || "");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewSummary, setPreviewSummary] = useState<PreviewSummary | null>(null);
  const [previewSellerName, setPreviewSellerName] = useState("");
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/products/bulk-import", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setBatches(Array.isArray(json.batches) ? json.batches : []);
      }
    } catch {
      // ignore background fetch error
    } finally {
      setLoadingHistory(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (tab !== "history") return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadHistory();
    });
    return () => {
      active = false;
    };
  }, [tab, loadHistory]);

  async function runPreview() {
    if (!selectedSellerId) {
      setError("Please select the target Seller first (or SWAMY FOODS Official).");
      return;
    }
    if (!selectedFile) {
      setError("Please select a .csv, .tsv, or .xlsx Excel file first.");
      return;
    }
    setLoadingPreview(true);
    setError("");
    setNotice("");
    try {
      const token = await getToken();
      const fd = new FormData();
      fd.append("mode", "preview");
      fd.append("seller_user_id", selectedSellerId);
      fd.append("file", selectedFile);

      const res = await fetch("/api/admin/products/bulk-import", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not validate uploaded file.");
      }

      setPreviewSummary(json.summary as PreviewSummary);
      setPreviewSellerName(json.targetSeller?.sellerBusinessName || "");
    } catch (err) {
      setPreviewSummary(null);
      setError(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setLoadingPreview(false);
    }
  }

  async function commitImport() {
    if (!selectedSellerId || !selectedFile) return;
    setCommitting(true);
    setError("");
    setNotice("");
    try {
      const token = await getToken();
      const fd = new FormData();
      fd.append("mode", "commit");
      fd.append("seller_user_id", selectedSellerId);
      fd.append("file", selectedFile);

      const res = await fetch("/api/admin/products/bulk-import", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Bulk import failed.");
      }

      const msg =
        json.message ||
        `Imported ${json.importedCount} product(s) successfully.`;
      setNotice(msg);
      setPreviewSummary(null);
      setSelectedFile(null);
      await onImported(msg);
      setTab("history");
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk import failed.");
    } finally {
      setCommitting(false);
    }
  }

  async function handleRollback(batch: ImportBatch) {
    setRollingBackId(batch.id);
    setError("");
    setNotice("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/products/bulk-import", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "rollback",
          batch_id: batch.id,
          reason: `Safe Admin rollback of batch ${batch.file_name}`,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Rollback failed.");
      }
      const msg = json.message || "Batch rolled back cleanly.";
      setNotice(msg);
      await onImported(msg);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed.");
    } finally {
      setRollingBackId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Bulk CSV and Excel Product Import"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-emerald-900/40 bg-[#fdfbf6] shadow-2xl dark:border-emerald-800 dark:bg-[#0b1b14]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 bg-[#064531] px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f4bd45]/20 text-[#f4bd45]">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#f4bd45]">
                SWAMY FOODS · Catalog Operations
              </p>
              <h2 className="swamy-serif text-lg font-black">
                Bulk CSV / Excel Product Import &amp; Safe Rollback
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
            aria-label="Close bulk import modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="flex items-center justify-between gap-2 border-b border-stone-200 bg-white px-5 py-2.5 dark:border-emerald-900/60 dark:bg-[#081510]">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab("import")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
                tab === "import"
                  ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#151006]"
                  : "text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-white/5"
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              Import &amp; Preview
            </button>
            <button
              type="button"
              onClick={() => setTab("history")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
                tab === "history"
                  ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#151006]"
                  : "text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-white/5"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Import History &amp; Rollback
            </button>
          </div>

          <a
            href="/api/admin/products/bulk-import?template=1"
            download="swamy-foods-bulk-products-template.csv"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700/30 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-[#f4bd45]"
          >
            <Download className="h-3.5 w-3.5" />
            Download CSV Template
          </a>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {notice}
            </div>
          )}

          {tab === "import" ? (
            <>
              <div className="grid gap-4 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-2 dark:border-emerald-900/60 dark:bg-[#081510]">
                <label className="text-xs font-bold text-stone-800 dark:text-stone-100">
                  1. Select Product Owner (Seller) *
                  <select
                    value={selectedSellerId}
                    onChange={(e) => {
                      setSelectedSellerId(e.target.value);
                      setPreviewSummary(null);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                  >
                    <option value="">-- Choose Seller (Required) --</option>
                    <option value="first_party">
                      SWAMY FOODS (Official First-Party Catalog)
                    </option>
                    {sellers.map((s) => (
                      <option key={s.user_id} value={s.user_id}>
                        {s.business_name} ({s.seller_code}) — {s.status}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-[11px] font-normal text-stone-500 dark:text-stone-400">
                    Every imported product is strictly locked to this Seller ID.
                  </span>
                </label>

                <label className="text-xs font-bold text-stone-800 dark:text-stone-100">
                  2. Upload CSV or Excel (.xlsx) File *
                  <input
                    type="file"
                    accept=".csv,.tsv,.xlsx"
                    onChange={(e) => {
                      setSelectedFile(e.target.files?.[0] || null);
                      setPreviewSummary(null);
                      setError("");
                    }}
                    className="mt-1.5 block w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-[#064531] file:px-3 file:py-1 file:text-xs file:font-bold file:text-white dark:border-emerald-900 dark:bg-[#0d2018]"
                  />
                  <span className="mt-1 block text-[11px] font-normal text-stone-500 dark:text-stone-400">
                    Max 500 rows, 5 MB. Supports UTF-8 CSV, TSV, and Excel .xlsx workbooks.
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void runPreview()}
                  disabled={loadingPreview || !selectedSellerId || !selectedFile}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#064531] px-4 py-2.5 text-xs font-black text-white hover:bg-[#085c42] disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#151006]"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  {loadingPreview ? "Validating Rows..." : "Step 1: Preview & Validate"}
                </button>

                {previewSummary && previewSummary.validCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void commitImport()}
                    disabled={committing}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-xs font-black text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" />
                    {committing
                      ? "Importing..."
                      : `Step 2: Confirm Import (${previewSummary.validCount} Valid Row${
                          previewSummary.validCount === 1 ? "" : "s"
                        })`}
                  </button>
                )}
              </div>

              {/* Preview Summary & Row Table */}
              {previewSummary && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-stone-200 bg-white p-3 dark:border-emerald-900/60 dark:bg-[#081510]">
                      <p className="text-[11px] text-stone-500">Total Rows</p>
                      <p className="text-xl font-black text-stone-900 dark:text-white">
                        {previewSummary.totalRows}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800/60 dark:bg-emerald-950/40">
                      <p className="text-[11px] text-emerald-800 dark:text-emerald-200">
                        Ready to Import
                      </p>
                      <p className="text-xl font-black text-emerald-900 dark:text-emerald-300">
                        {previewSummary.validCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-800/60 dark:bg-amber-950/40">
                      <p className="text-[11px] text-amber-800 dark:text-amber-200">
                        Duplicates Skipped
                      </p>
                      <p className="text-xl font-black text-amber-900 dark:text-amber-300">
                        {previewSummary.duplicateCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-800/60 dark:bg-rose-950/40">
                      <p className="text-[11px] text-rose-800 dark:text-rose-200">Row Errors</p>
                      <p className="text-xl font-black text-rose-900 dark:text-rose-300">
                        {previewSummary.errorCount}
                      </p>
                    </div>
                  </div>

                  <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                    Target Owner:{" "}
                    <span className="font-black text-[#064531] dark:text-[#f4bd45]">
                      {previewSellerName}
                    </span>{" "}
                    (Duplicates and Error rows will be safely skipped.)
                  </p>

                  <div className="max-h-72 overflow-auto rounded-xl border border-stone-200 bg-white dark:border-emerald-900/60 dark:bg-[#081510]">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-stone-100 text-[11px] uppercase text-stone-600 dark:bg-[#0d2018] dark:text-stone-300">
                        <tr>
                          <th className="px-3 py-2">Row</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Product Name</th>
                          <th className="px-3 py-2">SKU</th>
                          <th className="px-3 py-2">Price / MRP</th>
                          <th className="px-3 py-2">Stock</th>
                          <th className="px-3 py-2">Validation Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200 dark:divide-emerald-950">
                        {previewSummary.rows.map((r) => (
                          <tr key={r.rowNumber}>
                            <td className="px-3 py-2 font-mono text-[11px]">#{r.rowNumber}</td>
                            <td className="px-3 py-2">
                              {r.status === "valid" ? (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200">
                                  <CheckCircle2 className="h-3 w-3" /> Valid
                                </span>
                              ) : r.status === "duplicate" ? (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                                  <AlertTriangle className="h-3 w-3" /> Duplicate
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-900 dark:bg-rose-900/60 dark:text-rose-200">
                                  <XCircle className="h-3 w-3" /> Error
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-semibold">{r.rawPreview.name || "—"}</td>
                            <td className="px-3 py-2 font-mono text-[11px]">
                              {r.rawPreview.sku || "—"}
                            </td>
                            <td className="px-3 py-2">
                              ₹{r.rawPreview.price || "—"}
                              {r.rawPreview.mrp ? ` / ₹${r.rawPreview.mrp}` : ""}
                            </td>
                            <td className="px-3 py-2">{r.rawPreview.stock}</td>
                            <td className="px-3 py-2 text-[11px] text-stone-600 dark:text-stone-300">
                              {r.status === "valid"
                                ? "Passed all checks"
                                : r.duplicateReason || r.errors.join(" ")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Import History & Rollback Tab */
            <div className="space-y-3">
              {loadingHistory ? (
                <p className="py-8 text-center text-xs text-stone-500">
                  Loading import batch history...
                </p>
              ) : batches.length === 0 ? (
                <p className="rounded-xl border border-stone-200 bg-white py-8 text-center text-xs text-stone-500 dark:border-emerald-900/60 dark:bg-[#081510]">
                  No bulk import batches recorded yet.
                </p>
              ) : (
                batches.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-[#081510]"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-black text-stone-900 dark:text-white">
                          {b.file_name}
                        </span>
                        <span className="rounded bg-stone-100 px-2 py-0.5 font-mono text-[10px] uppercase dark:bg-white/10">
                          {b.file_format}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                            b.status === "completed"
                              ? "bg-emerald-100 text-emerald-900"
                              : b.status === "rolled_back"
                                ? "bg-stone-200 text-stone-800"
                                : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {b.status.replace("_", " ")}
                        </span>
                      </div>
                      <p className="text-[11px] text-stone-600 dark:text-stone-400">
                        Seller: <strong>{b.seller_business_name}</strong> · Imported{" "}
                        <strong>{b.imported_rows}</strong> / {b.total_rows} rows · Duplicates:{" "}
                        {b.duplicate_rows} · Errors: {b.error_rows}
                      </p>
                      <p className="text-[10px] text-stone-500">
                        {new Date(b.created_at).toLocaleString("en-IN")} · By{" "}
                        {b.imported_by_email || "Admin"}
                        {b.rolled_back_at
                          ? ` · Rolled back ${new Date(b.rolled_back_at).toLocaleString("en-IN")}`
                          : ""}
                      </p>
                    </div>

                    {b.status !== "rolled_back" && b.imported_rows > 0 && (
                      <button
                        type="button"
                        disabled={rollingBackId === b.id}
                        onClick={() => void handleRollback(b)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {rollingBackId === b.id ? "Rolling Back..." : "Safe Rollback Batch"}
                      </button>
                    )}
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
