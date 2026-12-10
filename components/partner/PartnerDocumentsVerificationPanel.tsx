"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Eye,
  FileText,
  Lock,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";

type DocDefinition = {
  type: string;
  label: string;
  shortLabel: string;
  mandatory: boolean;
  helperText: string;
  acceptedFormats: string;
};

type UploadedDoc = {
  id: string;
  document_type: string;
  original_filename: string;
  mime_type: string;
  file_size_bytes: number;
  masked_reference: string | null;
  verification_status: string;
  rejection_reason: string | null;
  updated_at: string;
};

type PartnerNotif = {
  id: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

export default function PartnerDocumentsVerificationPanel({
  accessToken,
  onStatusRefresh,
}: {
  accessToken: string;
  onStatusRefresh?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [definitions, setDefinitions] = useState<DocDefinition[]>([]);
  const [documents, setDocuments] = useState<UploadedDoc[]>([]);
  const [partnerInfo, setPartnerInfo] = useState<Record<string, unknown> | null>(null);
  const [notifications, setNotifications] = useState<PartnerNotif[]>([]);
  const [uploadingType, setUploadingType] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    signedUrl: string;
    mimeType: string;
    filename: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadAll = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError("");
    try {
      const [docsRes, notifRes] = await Promise.all([
        fetch("/api/partner/documents", {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        }),
        fetch("/api/partner/notifications", {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        }),
      ]);
      const docsJson = await docsRes.json().catch(() => null);
      const notifJson = await notifRes.json().catch(() => null);

      if (!docsRes.ok || !docsJson?.success) {
        throw new Error(docsJson?.error || "Unable to load verification documents.");
      }

      setDefinitions(Array.isArray(docsJson.definitions) ? docsJson.definitions : []);
      setDocuments(Array.isArray(docsJson.documents) ? docsJson.documents : []);
      setPartnerInfo(docsJson.partner || null);
      if (notifJson?.success && Array.isArray(notifJson.notifications)) {
        setNotifications(notifJson.notifications);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents.");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  async function handleFileUpload(docType: string, file: File | null) {
    if (!file || !accessToken) return;
    setUploadingType(docType);
    setError("");
    setNotice("");
    try {
      const fd = new FormData();
      fd.append("document_type", docType);
      fd.append("file", file);
      if (partnerInfo?.status === "correction_required") {
        fd.append("resubmit", "true");
      }

      const res = await fetch("/api/partner/documents", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Document upload failed.");
      }

      setNotice(
        json.resubmitted
          ? "Document updated and resubmitted for Admin review."
          : "Document uploaded securely to private KYC storage."
      );
      await loadAll();
      if (onStatusRefresh) onStatusRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingType(null);
    }
  }

  async function handlePreview(docId: string) {
    setError("");
    try {
      const res = await fetch(
        `/api/partner/documents?document_id=${encodeURIComponent(docId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.signedUrl) {
        throw new Error(json?.error || "Unable to open document preview.");
      }
      setPreview({
        signedUrl: json.signedUrl,
        mimeType: String(json.mimeType || ""),
        filename: String(json.filename || "Document"),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview unavailable.");
    }
  }

  async function handleDelete(docId: string) {
    setError("");
    setNotice("");
    try {
      const res = await fetch(
        `/api/partner/documents?document_id=${encodeURIComponent(docId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to remove document.");
      }
      setNotice("Document removed. Upload a replacement file when ready.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove document.");
    }
  }

  const docByType = new Map(documents.map((d) => [d.document_type, d]));
  const statusStr = String(partnerInfo?.status || "pending_approval");
  const correctionNotes =
    typeof partnerInfo?.correction_notes === "string" ? partnerInfo.correction_notes : "";
  const rejectionReason =
    typeof partnerInfo?.rejection_reason === "string" ? partnerInfo.rejection_reason : "";

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs dark:border-emerald-900/70 dark:bg-[#0d221a]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4 dark:border-emerald-900/60">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-[#f4bd45]">
            <Lock className="h-3.5 w-3.5" />
            Private Encrypted KYC Storage
          </p>
          <h2 className="swamy-serif mt-1 text-xl font-black text-[#064531] dark:text-[#fff3dc]">
            Documents &amp; Verification Status
          </h2>
          <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
            Status:{" "}
            <strong className="uppercase text-emerald-900 dark:text-[#f4bd45]">
              {statusStr.replace(/_/g, " ")}
            </strong>
            . Masked Aadhaar is recommended. FSSAI &amp; GST are optional during initial onboarding.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-emerald-800 dark:text-stone-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {correctionNotes && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <p className="font-bold">Admin Requested Document Correction</p>
            <p className="mt-1 leading-5">{correctionNotes}</p>
          </div>
        </div>
      )}

      {rejectionReason && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-bold">Application Rejection Notice</p>
            <p className="mt-1 leading-5">{rejectionReason}</p>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
          {error}
        </div>
      )}

      {notice && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </div>
      )}

      {/* Document Checklist */}
      <div className="mt-4 space-y-3">
        {loading ? (
          <p className="py-6 text-center text-xs text-stone-500">Loading KYC checklist...</p>
        ) : (
          definitions.map((def) => {
            const uploaded = docByType.get(def.type);
            const isUploading = uploadingType === def.type;
            const statusText = uploaded ? uploaded.verification_status : "not_uploaded";

            return (
              <div
                key={def.type}
                className="flex flex-col gap-3 rounded-xl border border-stone-200 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/70 dark:bg-[#091a14]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-emerald-800 dark:text-[#f4bd45]" />
                    <span className="text-xs font-bold text-stone-900 dark:text-white">
                      {def.label}
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        def.mandatory
                          ? "text-amber-700 dark:text-amber-300"
                          : "text-stone-500 dark:text-stone-400"
                      }`}
                    >
                      {def.mandatory ? "Mandatory" : "Optional"}
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase ${
                        statusText === "verified"
                          ? "text-emerald-700 dark:text-emerald-300"
                          : statusText === "rejected"
                            ? "text-rose-700 dark:text-rose-300"
                            : statusText === "not_uploaded"
                              ? "text-stone-400"
                              : "text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      · {statusText.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-stone-600 dark:text-stone-400">
                    {def.helperText}
                  </p>
                  {uploaded && (
                    <p className="mt-1 text-[11px] font-medium text-stone-700 dark:text-stone-300">
                      Uploaded: {uploaded.original_filename} (
                      {(uploaded.file_size_bytes / 1024).toFixed(0)} KB)
                    </p>
                  )}
                  {uploaded?.rejection_reason && (
                    <p className="mt-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                      Admin Note: {uploaded.rejection_reason}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {uploaded && (
                    <button
                      type="button"
                      onClick={() => void handlePreview(uploaded.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-emerald-800 dark:text-stone-200"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>
                  )}

                  {uploaded && uploaded.verification_status !== "verified" && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(uploaded.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}

                  {statusText !== "verified" && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#064531] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#085c42] dark:bg-[#f4bd45] dark:text-[#151006]">
                      <Upload className="h-3.5 w-3.5" />
                      {isUploading ? "Uploading..." : uploaded ? "Replace File" : "Upload File"}
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        disabled={isUploading}
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          e.target.value = "";
                          void handleFileUpload(def.type, f);
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Secure Preview Modal */}
      {preview && (
        <div className="mt-4 rounded-xl border border-emerald-600/40 bg-stone-950 p-3 text-white">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-emerald-300">
              Private Preview: {preview.filename}
            </span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="rounded px-2 py-1 text-stone-300 hover:bg-white/10"
            >
              Close
            </button>
          </div>
          {preview.mimeType === "application/pdf" ? (
            <iframe
              src={preview.signedUrl}
              title={preview.filename}
              className="h-[360px] w-full rounded-lg bg-white"
            />
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={preview.signedUrl}
              alt={preview.filename}
              referrerPolicy="no-referrer"
              className="mx-auto max-h-[360px] rounded-lg object-contain"
            />
          )}
        </div>
      )}

      {/* Partner Notifications Feed */}
      {notifications.length > 0 && (
        <div className="mt-5 border-t border-stone-200 pt-4 dark:border-emerald-900/60">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-stone-300">
            <Bell className="h-3.5 w-3.5 text-amber-600 dark:text-[#f4bd45]" />
            Verification Updates ({notifications.length})
          </h3>
          <div className="mt-2.5 space-y-2">
            {notifications.slice(0, 6).map((n) => (
              <div
                key={n.id}
                className="rounded-lg border border-stone-200 bg-stone-50/70 p-3 text-xs dark:border-emerald-900/60 dark:bg-[#091a14]"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-stone-900 dark:text-white">{n.title}</strong>
                  <span className="tabular-nums text-[10px] text-stone-400">
                    {new Date(n.created_at).toLocaleString("en-IN")}
                  </span>
                </div>
                <p className="mt-1 text-stone-600 dark:text-stone-300">{n.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
