"use client";

import { useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Lock,
  MessageSquareWarning,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";

export type PartnerDocumentChecklistItem = {
  document_type: string;
  label: string;
  mandatory: boolean;
  id: string | null;
  original_filename: string | null;
  mime_type: string | null;
  file_size_bytes: number;
  masked_reference: string | null;
  verification_status: string;
  admin_notes: string | null;
  rejection_reason: string | null;
  updated_at: string | null;
};

export type AdminPartnerDetail = {
  id: string;
  user_id: string | null;
  business_name: string;
  owner_name: string;
  mobile: string;
  email: string;
  address: string;
  state: string;
  district: string;
  pincode: string;
  food_type: string;
  description: string;
  fssai_number?: string | null;
  gst_number?: string | null;
  status: string;
  approval_method?: string;
  allow_login: boolean;
  allow_document_submission?: boolean;
  allow_product_submission: boolean;
  allow_product_sales: boolean;
  allow_settlements: boolean;
  commission_rate_pct: number | null;
  admin_notes: string | null;
  correction_notes?: string | null;
  rejection_reason?: string | null;
  created_at: string | null;
  is_unfinalized_signup?: boolean;
  email_confirmed?: boolean;
  documentChecklist?: PartnerDocumentChecklistItem[];
  kycSummary?: {
    mandatoryTotal: number;
    mandatoryUploaded: number;
    mandatoryVerified: number;
    totalUploaded: number;
    allMandatoryUploaded: boolean;
    allMandatoryVerified: boolean;
  };
};

export default function AdminPartnerApplicationModal({
  partner,
  getToken,
  onClose,
  onActionComplete,
}: {
  partner: AdminPartnerDetail;
  getToken: () => Promise<string>;
  onClose: () => void;
  onActionComplete: (message: string) => Promise<void>;
}) {
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    signedUrl: string;
    mimeType: string;
    filename: string;
    documentType: string;
    expiresInSeconds: number;
  } | null>(null);
  const [adminNotes, setAdminNotes] = useState(partner.admin_notes || "");
  const [correctionNotes, setCorrectionNotes] = useState(partner.correction_notes || "");
  const [rejectionReason, setRejectionReason] = useState(partner.rejection_reason || "");
  const [docNotes, setDocNotes] = useState<Record<string, string>>({});

  async function openSignedDocument(docId: string, mode: "view" | "download") {
    setBusyDocId(docId);
    setError("");
    try {
      const token = await getToken();
      const res = await fetch(
        `/api/admin/partners/documents?document_id=${encodeURIComponent(docId)}&mode=${mode}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.signedUrl) {
        throw new Error(json?.error || "Unable to generate secure document link.");
      }

      if (mode === "download") {
        const a = document.createElement("a");
        a.href = json.signedUrl;
        a.download = json.filename || "kyc-document";
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else {
        setPreview({
          signedUrl: json.signedUrl,
          mimeType: String(json.mimeType || ""),
          filename: String(json.filename || "Document"),
          documentType: String(json.documentType || ""),
          expiresInSeconds: Number(json.expiresInSeconds || 60),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document.");
    } finally {
      setBusyDocId(null);
    }
  }

  async function updateDocumentStatus(
    doc: PartnerDocumentChecklistItem,
    status: "under_review" | "verified" | "rejected"
  ) {
    if (!doc.id) return;
    setBusyDocId(doc.id);
    setError("");
    try {
      const token = await getToken();
      const note = docNotes[doc.id] ?? doc.admin_notes ?? "";
      const res = await fetch("/api/admin/partners/documents", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          document_id: doc.id,
          verification_status: status,
          admin_notes: note,
          rejection_reason: status === "rejected" ? note || "Please upload a clearer copy." : null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Failed to update document verification status.");
      }
      await onActionComplete(`${doc.label} marked as ${status.replace("_", " ")}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update document.");
    } finally {
      setBusyDocId(null);
    }
  }

  async function submitPartnerDecision(
    status: "approved" | "correction_required" | "rejected" | "suspended",
    extra?: Record<string, unknown>
  ) {
    if (status === "correction_required" && !correctionNotes.trim()) {
      setError("Enter specific correction instructions so the partner knows what to re-upload.");
      return;
    }
    if (status === "rejected" && !rejectionReason.trim()) {
      setError("Enter a clear rejection reason for compliance records.");
      return;
    }
    setBusyAction(true);
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/partners", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          target: "partner",
          partner_id: partner.id,
          user_id: partner.user_id,
          status,
          admin_notes: adminNotes,
          correction_notes: status === "correction_required" ? correctionNotes : undefined,
          rejection_reason: status === "rejected" ? rejectionReason : undefined,
          ...extra,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Partner decision failed.");
      }
      await onActionComplete(
        `${partner.business_name} updated to ${status.replace(/_/g, " ")}.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Partner update failed.");
    } finally {
      setBusyAction(false);
    }
  }

  const checklist = partner.documentChecklist || [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Application Review — ${partner.business_name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-xs sm:p-6"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white text-stone-900 shadow-2xl dark:border-emerald-900 dark:bg-[#0b1b15] dark:text-stone-100">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 px-5 py-4 dark:border-emerald-900/70">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="swamy-serif truncate text-xl font-black text-[#064531] dark:text-[#fff3dc]">
                {partner.business_name}
              </h2>
              <span className="rounded border border-stone-300 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-stone-700 dark:border-emerald-700 dark:text-amber-300">
                {partner.status.replace(/_/g, " ")}
              </span>
              {partner.approval_method === "auto" && (
                <span className="rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300">
                  Auto-Approved Onboarding
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
              Applicant: <strong>{partner.owner_name}</strong> · {partner.email || "No email"} ·{" "}
              {partner.mobile || "No mobile"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close application modal"
            className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {error && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
              {error}
            </div>
          )}

          {partner.is_unfinalized_signup && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <div>
                <p className="font-bold">Recovered Pre-Confirmation Partner Signup</p>
                <p className="mt-0.5">
                  This applicant registered via <code>/partner-register</code>{" "}
                  {partner.email_confirmed
                    ? "and confirmed their email, but has not yet finalized their KYC document upload."
                    : "and email confirmation is still pending."}
                  You can request KYC documents or approve/reject directly from here.
                </p>
              </div>
            </div>
          )}

          {/* Business Details Grid */}
          <div className="grid gap-3 rounded-xl border border-stone-200 bg-stone-50/70 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3 dark:border-emerald-900/70 dark:bg-[#0f241c]">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                Address &amp; Location
              </span>
              <p className="mt-1 font-medium text-stone-900 dark:text-stone-100">
                {[partner.address, partner.district, partner.state, partner.pincode]
                  .filter(Boolean)
                  .join(", ") || "Not provided"}
              </p>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                Food Heritage Category
              </span>
              <p className="mt-1 font-medium text-stone-900 dark:text-stone-100">
                {partner.food_type || "Not specified"}
              </p>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                Optional Registrations
              </span>
              <p className="mt-1 font-mono text-[11px] text-stone-900 dark:text-stone-100">
                FSSAI: {partner.fssai_number || "Not provided"}
                <br />
                GST: {partner.gst_number || "Not provided"}
              </p>
            </div>
            {partner.description && (
              <div className="sm:col-span-2 lg:col-span-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  Business Description
                </span>
                <p className="mt-1 leading-5 text-stone-700 dark:text-stone-300">
                  {partner.description}
                </p>
              </div>
            )}
          </div>

          {/* Private KYC Documents Section */}
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900 dark:text-white">
                  <Lock className="h-4 w-4 text-emerald-700 dark:text-[#f4bd45]" />
                  Private KYC Documents (60s Signed Access Only)
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  Every document preview or download is authenticated server-side and recorded in the immutable Partner Activity Log.
                </p>
              </div>
              {partner.kycSummary && (
                <span className="tabular-nums text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  Mandatory: {partner.kycSummary.mandatoryUploaded}/{partner.kycSummary.mandatoryTotal} uploaded ·{" "}
                  {partner.kycSummary.mandatoryVerified}/{partner.kycSummary.mandatoryTotal} verified
                </span>
              )}
            </div>

            <div className="space-y-2.5">
              {checklist.map((doc) => {
                const isDocBusy = busyDocId === doc.id;
                const statusColor =
                  doc.verification_status === "verified"
                    ? "text-emerald-700 dark:text-emerald-300"
                    : doc.verification_status === "rejected"
                      ? "text-rose-700 dark:text-rose-300"
                      : doc.verification_status === "not_uploaded"
                        ? "text-stone-500 dark:text-stone-400"
                        : "text-amber-700 dark:text-amber-300";

                return (
                  <div
                    key={doc.document_type}
                    className="rounded-xl border border-stone-200 p-3.5 dark:border-emerald-900/70 dark:bg-[#0e2019]"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-stone-500" />
                          <span className="text-xs font-bold text-stone-900 dark:text-white">
                            {doc.label}
                          </span>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                            {doc.mandatory ? "Mandatory" : "Optional"}
                          </span>
                          <span className={`text-[11px] font-bold uppercase ${statusColor}`}>
                            · {doc.verification_status.replace(/_/g, " ")}
                          </span>
                        </div>
                        {doc.id ? (
                          <p className="mt-1 truncate text-[11px] text-stone-500 dark:text-stone-400">
                            File: {doc.original_filename} ·{" "}
                            {(doc.file_size_bytes / 1024).toFixed(0)} KB
                            {doc.masked_reference ? ` · Ref: ${doc.masked_reference}` : ""}
                          </p>
                        ) : (
                          <p className="mt-1 text-[11px] text-stone-500">
                            Not uploaded yet.
                          </p>
                        )}
                      </div>

                      {doc.id && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isDocBusy}
                            onClick={() => void openSignedDocument(doc.id!, "view")}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-[11px] font-semibold text-stone-800 hover:bg-stone-100 disabled:opacity-50 dark:border-emerald-800 dark:text-stone-200 dark:hover:bg-white/10"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </button>
                          <button
                            type="button"
                            disabled={isDocBusy}
                            onClick={() => void openSignedDocument(doc.id!, "download")}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-[11px] font-semibold text-stone-800 hover:bg-stone-100 disabled:opacity-50 dark:border-emerald-800 dark:text-stone-200 dark:hover:bg-white/10"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </button>
                          <button
                            type="button"
                            disabled={isDocBusy}
                            onClick={() => void updateDocumentStatus(doc, "verified")}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <FileCheck2 className="h-3.5 w-3.5" />
                            Verify
                          </button>
                          <button
                            type="button"
                            disabled={isDocBusy}
                            onClick={() => void updateDocumentStatus(doc, "rejected")}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject Doc
                          </button>
                        </div>
                      )}
                    </div>

                    {doc.id && (
                      <div className="mt-2.5">
                        <input
                          type="text"
                          value={docNotes[doc.id] ?? doc.admin_notes ?? doc.rejection_reason ?? ""}
                          onChange={(e) =>
                            setDocNotes((prev) => ({ ...prev, [doc.id!]: e.target.value }))
                          }
                          placeholder="Private review note or document rejection reason..."
                          className="w-full rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510]"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Secure Inline Signed Preview Pane */}
          {preview && (
            <div className="rounded-xl border border-emerald-600/40 bg-stone-950 p-3 text-white">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <ShieldCheck className="h-4 w-4" />
                  Secure Signed Preview: {preview.filename} (expires in {preview.expiresInSeconds}s)
                </span>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="rounded px-2 py-1 text-[11px] font-semibold text-stone-300 hover:bg-white/10"
                >
                  Close Preview
                </button>
              </div>
              {preview.mimeType === "application/pdf" ? (
                <iframe
                  src={preview.signedUrl}
                  title={preview.filename}
                  className="h-[420px] w-full rounded-lg bg-white"
                />
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={preview.signedUrl}
                  alt={preview.filename}
                  referrerPolicy="no-referrer"
                  className="mx-auto max-h-[420px] rounded-lg object-contain"
                />
              )}
            </div>
          )}

          {/* Admin Notes, Correction Instructions & Rejection Reason */}
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-xs font-bold">
              Internal Admin Notes
              <textarea
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Private internal verification notes..."
                className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white p-2.5 text-xs font-normal outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510]"
              />
            </label>
            <label className="text-xs font-bold">
              Correction Request Message (Shown to Partner)
              <textarea
                rows={2}
                value={correctionNotes}
                onChange={(e) => setCorrectionNotes(e.target.value)}
                placeholder="e.g. PAN image is blurry; please upload a clear PDF or JPG."
                className="mt-1.5 w-full rounded-lg border border-amber-300 bg-white p-2.5 text-xs font-normal outline-none focus:border-amber-600 dark:border-amber-800/60 dark:bg-[#081510]"
              />
            </label>
            <label className="text-xs font-bold">
              Rejection Reason (Shown if Rejected)
              <textarea
                rows={2}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="State compliance reason if rejecting application..."
                className="mt-1.5 w-full rounded-lg border border-rose-300 bg-white p-2.5 text-xs font-normal outline-none focus:border-rose-600 dark:border-rose-900/60 dark:bg-[#081510]"
              />
            </label>
          </div>
        </div>

        {/* Footer Decision Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 bg-stone-50 px-5 py-3.5 dark:border-emerald-900/70 dark:bg-[#081510]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-stone-300 px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 dark:border-emerald-800 dark:text-stone-300 dark:hover:bg-white/5"
          >
            Close
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void submitPartnerDecision("correction_required")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <MessageSquareWarning className="h-3.5 w-3.5" />
              Request Correction
            </button>

            {partner.status !== "rejected" && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void submitPartnerDecision("rejected")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </button>
            )}

            {partner.status === "approved" && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void submitPartnerDecision("suspended")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-400 bg-stone-100 px-3.5 py-2 text-xs font-bold text-stone-800 hover:bg-stone-200 disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
              >
                <Ban className="h-3.5 w-3.5" />
                Suspend Partner
              </button>
            )}

            {partner.status !== "approved" && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() =>
                  void submitPartnerDecision("approved", {
                    allow_login: true,
                    allow_document_submission: true,
                    allow_product_submission: true,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#064531] px-4 py-2 text-xs font-bold text-white hover:bg-[#085c42] disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#141006]"
              >
                <BadgeCheck className="h-4 w-4" />
                Approve Partner
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
