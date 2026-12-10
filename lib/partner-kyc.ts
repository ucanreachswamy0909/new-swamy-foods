/**
 * SWAMY FOODS — Business Partner KYC Document Security, Approval Policy,
 * Immutable Activity Logging, PII Redaction & Notification Helpers
 *
 * Security Guarantees:
 * - Private bucket only (`sf-partner-kyc-private`, public = false).
 * - Server-side MIME + file magic-byte verification (PDF, JPEG, PNG) and 5 MB limit.
 * - Mandatory KYC docs: Aadhaar Card, PAN Card, Shop / Business Registration Licence.
 * - Optional KYC docs: FSSAI Food Licence, GST Registration Certificate (never block signup).
 * - Manual vs Auto Approval: Auto-approval NEVER fakes legal document verification and
 *   NEVER auto-enables `allow_product_sales` or `allow_settlements`.
 * - PII/Secret Redaction: Never log tokens, passwords, secrets, or raw 12-digit Aadhaar numbers.
 */

import crypto from "crypto";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { extractTrustedClientIp } from "@/lib/security-ip";

export const PARTNER_KYC_BUCKET = "sf-partner-kyc-private";
export const PARTNER_KYC_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const PARTNER_KYC_SIGNED_URL_TTL_SECONDS = 60; // Short-lived 60s signed URL

export type PartnerDocumentType =
  | "aadhaar_card"
  | "pan_card"
  | "shop_licence"
  | "fssai_licence"
  | "gst_certificate";

export type DocumentVerificationStatus =
  | "not_uploaded"
  | "uploaded"
  | "under_review"
  | "verified"
  | "rejected";

export type PartnerLifecycleStatus =
  | "application_submitted"
  | "documents_under_review"
  | "correction_required"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "suspended";

export type PartnerDocumentDefinition = {
  type: PartnerDocumentType;
  label: string;
  shortLabel: string;
  mandatory: boolean;
  helperText: string;
  acceptedFormats: string;
};

export const PARTNER_DOCUMENT_DEFINITIONS: readonly PartnerDocumentDefinition[] = [
  {
    type: "aadhaar_card",
    label: "Aadhaar Card (Masked Aadhaar Recommended)",
    shortLabel: "Aadhaar Card",
    mandatory: true,
    helperText:
      "Mandatory identity proof. Upload a clear PDF, JPG, or PNG. Masked Aadhaar (showing only last 4 digits) is recommended for your privacy.",
    acceptedFormats: "PDF, JPG, PNG (max 5 MB)",
  },
  {
    type: "pan_card",
    label: "PAN Card",
    shortLabel: "PAN Card",
    mandatory: true,
    helperText:
      "Mandatory tax identity proof of the business owner or registered entity.",
    acceptedFormats: "PDF, JPG, PNG (max 5 MB)",
  },
  {
    type: "shop_licence",
    label: "Shop / Business Registration Licence",
    shortLabel: "Shop / Business Licence",
    mandatory: true,
    helperText:
      "Mandatory business proof (Shop & Establishment Certificate, Udyam MSME, Trade Licence, or Municipal Registration).",
    acceptedFormats: "PDF, JPG, PNG (max 5 MB)",
  },
  {
    type: "fssai_licence",
    label: "FSSAI Food Licence",
    shortLabel: "FSSAI Licence",
    mandatory: false,
    helperText:
      "Optional during initial registration. Upload if available to speed up food-safety compliance review.",
    acceptedFormats: "PDF, JPG, PNG (max 5 MB)",
  },
  {
    type: "gst_certificate",
    label: "GST Registration Certificate",
    shortLabel: "GST Certificate",
    mandatory: false,
    helperText:
      "Optional during initial registration. Required only if your business is GST-registered.",
    acceptedFormats: "PDF, JPG, PNG (max 5 MB)",
  },
] as const;

export const MANDATORY_PARTNER_DOCUMENT_TYPES: readonly PartnerDocumentType[] = [
  "aadhaar_card",
  "pan_card",
  "shop_licence",
];

export const OPTIONAL_PARTNER_DOCUMENT_TYPES: readonly PartnerDocumentType[] = [
  "fssai_licence",
  "gst_certificate",
];

export const VALID_PARTNER_DOCUMENT_TYPES = new Set<PartnerDocumentType>(
  PARTNER_DOCUMENT_DEFINITIONS.map((d) => d.type)
);

export const VALID_DOCUMENT_VERIFICATION_STATUSES = new Set<DocumentVerificationStatus>([
  "not_uploaded",
  "uploaded",
  "under_review",
  "verified",
  "rejected",
]);

export const VALID_PARTNER_LIFECYCLE_STATUSES = new Set<PartnerLifecycleStatus>([
  "application_submitted",
  "documents_under_review",
  "correction_required",
  "pending_approval",
  "approved",
  "rejected",
  "suspended",
]);

export function isValidPartnerDocumentType(value: string): value is PartnerDocumentType {
  return VALID_PARTNER_DOCUMENT_TYPES.has(value as PartnerDocumentType);
}

export function isMandatoryPartnerDocument(docType: PartnerDocumentType): boolean {
  return MANDATORY_PARTNER_DOCUMENT_TYPES.includes(docType);
}

export function getDocumentDefinition(docType: PartnerDocumentType): PartnerDocumentDefinition {
  return (
    PARTNER_DOCUMENT_DEFINITIONS.find((d) => d.type === docType) ||
    PARTNER_DOCUMENT_DEFINITIONS[0]
  );
}

/**
 * Validates file type using BOTH declared MIME type AND actual file magic bytes,
 * plus strict 5 MB file-size limit. Prevents spoofed executables/HTML/SVG uploads.
 */
export function validateKycFileBuffer(params: {
  buffer: Uint8Array;
  declaredMimeType: string;
  fileName: string;
}):
  | { ok: true; mimeType: "application/pdf" | "image/jpeg" | "image/png"; extension: "pdf" | "jpg" | "png"; sizeBytes: number }
  | { ok: false; error: string } {
  const { buffer, declaredMimeType, fileName } = params;
  const sizeBytes = buffer.byteLength;

  if (sizeBytes <= 0) {
    return { ok: false, error: "Uploaded file is empty." };
  }
  if (sizeBytes > PARTNER_KYC_MAX_BYTES) {
    return {
      ok: false,
      error: `File exceeds the maximum allowed size of ${Math.round(
        PARTNER_KYC_MAX_BYTES / (1024 * 1024)
      )} MB.`,
    };
  }

  // Magic-byte signature detection
  const isPdf =
    sizeBytes >= 5 &&
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d; // -

  const isJpeg =
    sizeBytes >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;

  const isPng =
    sizeBytes >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  const normalizedMime = String(declaredMimeType || "").trim().toLowerCase();
  const normalizedExt = String(fileName || "").trim().toLowerCase().split(".").pop() || "";

  if (isPdf && (normalizedMime === "application/pdf" || normalizedExt === "pdf")) {
    return { ok: true, mimeType: "application/pdf", extension: "pdf", sizeBytes };
  }
  if (
    isJpeg &&
    (normalizedMime === "image/jpeg" ||
      normalizedMime === "image/jpg" ||
      normalizedExt === "jpg" ||
      normalizedExt === "jpeg")
  ) {
    return { ok: true, mimeType: "image/jpeg", extension: "jpg", sizeBytes };
  }
  if (isPng && (normalizedMime === "image/png" || normalizedExt === "png")) {
    return { ok: true, mimeType: "image/png", extension: "png", sizeBytes };
  }

  return {
    ok: false,
    error: "Unsupported or invalid file format. Only genuine PDF, JPG, and PNG files are allowed.",
  };
}

export function buildSafeKycStoragePath(params: {
  partnerUserId: string;
  documentType: PartnerDocumentType;
  extension: "pdf" | "jpg" | "png";
}): string {
  const safeUid = params.partnerUserId.replace(/[^a-zA-Z0-9_-]/g, "");
  const uniqueToken = crypto.randomUUID();
  return `partner-kyc/${safeUid}/${params.documentType}/${uniqueToken}.${params.extension}`;
}

export function sanitizeFilename(rawName: string, fallbackExt: string): string {
  const cleaned = String(rawName || "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 120);
  return cleaned || `document.${fallbackExt}`;
}

/**
 * Masks any raw 12-digit Aadhaar or 10-char PAN string so sensitive identifiers
 * are never stored in plaintext inside logs or metadata.
 */
export function maskSensitiveId(raw: string | null | undefined, type: "aadhaar" | "pan" | "generic"): string | null {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return null;
  if (type === "aadhaar") {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 4) {
      return `XXXX-XXXX-${digits.slice(-4)}`;
    }
    return "XXXX-XXXX-XXXX";
  }
  if (type === "pan") {
    const upper = cleaned.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (upper.length >= 4) {
      return `${upper.slice(0, 2)}XXXXXX${upper.slice(-2)}`;
    }
    return "XXXXXXXXXX";
  }
  return cleaned.slice(0, 40);
}

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|cookie|service_role|api_key|aadhaar_number|aadhaar_raw|pan_raw|private_key/i;

/**
 * Deeply redacts secrets, tokens, passwords, and raw 12-digit Aadhaar patterns
 * from any object prior to writing into `sf_audit_events` or `sf_partner_activity_logs`.
 */
export function sanitizeAuditDetails(input: unknown, depth = 0): Record<string, unknown> {
  if (depth > 5 || !input || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (typeof value === "string") {
      // Mask any raw 12-digit Aadhaar sequences (with optional spaces or hyphens)
      const masked = value
        .replace(/\b(\d{4})[\s-]?(\d{4})[\s-]?(\d{4})\b/g, "XXXX-XXXX-$3")
        .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
        .slice(0, 1000);
      out[key] = masked;
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 50).map((item) =>
        typeof item === "string"
          ? item.replace(/\b(\d{4})[\s-]?(\d{4})[\s-]?(\d{4})\b/g, "XXXX-XXXX-$3").slice(0, 200)
          : typeof item === "object" && item !== null
            ? sanitizeAuditDetails(item, depth + 1)
            : item
      );
    } else if (typeof value === "object") {
      out[key] = sanitizeAuditDetails(value, depth + 1);
    }
  }
  return out;
}

/**
 * Evaluates Manual vs Auto Approval for a newly submitted Business Partner application.
 *
 * Strict Governance Rules:
 * - Manual mode (default): ALWAYS holds in `pending_approval` with all permissions OFF
 *   except `allow_document_submission = true`.
 * - Auto mode (only when `autoApprovalEnabled === true`):
 *   - Requires all 3 mandatory KYC documents (`aadhaar_card`, `pan_card`, `shop_licence`)
 *     uploaded & valid AND `kycConsentAccepted === true`.
 *   - If any mandatory doc is missing, holds in `pending_approval` (never auto-approves incomplete apps).
 *   - When auto-approved, sets `approval_method = 'auto'`, enables `allow_login = true`,
 *     `allow_product_submission = true`, `allow_document_submission = true`,
 *     and STRICTLY keeps `allow_product_sales = false` and `allow_settlements = false`
 *     until Admin completes manual compliance verification.
 *   - Never marks documents as `verified` automatically (honest compliance).
 */
export function evaluatePartnerApprovalDecision(params: {
  autoApprovalEnabled: boolean;
  uploadedDocumentTypes: PartnerDocumentType[];
  kycConsentAccepted: boolean;
}): {
  status: PartnerLifecycleStatus;
  approvalMethod: "manual" | "auto";
  allowLogin: boolean;
  allowDocumentSubmission: boolean;
  allowProductSubmission: boolean;
  allowProductSales: boolean;
  allowSettlements: boolean;
  profileIsActive: boolean;
  missingMandatoryDocs: PartnerDocumentType[];
  message: string;
} {
  const uploadedSet = new Set(params.uploadedDocumentTypes);
  const missingMandatoryDocs = MANDATORY_PARTNER_DOCUMENT_TYPES.filter(
    (doc) => !uploadedSet.has(doc)
  );

  if (
    params.autoApprovalEnabled &&
    params.kycConsentAccepted &&
    missingMandatoryDocs.length === 0
  ) {
    return {
      status: "approved",
      approvalMethod: "auto",
      allowLogin: true,
      allowDocumentSubmission: true,
      allowProductSubmission: true,
      allowProductSales: false, // NEVER auto-enable live customer sales without Admin approval
      allowSettlements: false, // NEVER auto-enable settlements without Admin verification
      profileIsActive: true,
      missingMandatoryDocs: [],
      message:
        "Your Business Partner account has been auto-approved for onboarding! You can now sign in and submit products for Admin review. Live customer sales and settlements will activate after Admin completes final document verification.",
    };
  }

  return {
    status: "pending_approval",
    approvalMethod: "manual",
    allowLogin: false,
    allowDocumentSubmission: true,
    allowProductSubmission: false,
    allowProductSales: false,
    allowSettlements: false,
    profileIsActive: false,
    missingMandatoryDocs,
    message:
      "Your Business Partner application and KYC documents have been submitted securely and are pending Admin review.",
  };
}

/**
 * Ensures the private Supabase Storage bucket exists before upload/signing.
 * Gracefully tolerates already-existing buckets.
 */
export async function ensurePrivateKycBucket(): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseAdminConfigured) {
    return { ok: false, error: "Database storage is not configured." };
  }
  try {
    const { data: existing } = await supabaseAdmin.storage.getBucket(PARTNER_KYC_BUCKET);
    if (existing) {
      return { ok: true };
    }
    const { error } = await supabaseAdmin.storage.createBucket(PARTNER_KYC_BUCKET, {
      public: false,
      fileSizeLimit: PARTNER_KYC_MAX_BYTES,
      allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png"],
    });
    if (error && !String(error.message || "").toLowerCase().includes("already exists")) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Unable to initialize private KYC bucket.",
    };
  }
}

/**
 * Generates a short-lived signed URL (default 60 seconds) for an authorized viewer.
 * Never returns a public URL.
 */
export async function createPrivateKycSignedUrl(params: {
  storagePath: string;
  downloadFilename?: string | null;
  expiresInSeconds?: number;
}): Promise<{ ok: true; signedUrl: string; expiresInSeconds: number } | { ok: false; error: string }> {
  if (!isSupabaseAdminConfigured) {
    return { ok: false, error: "Storage service is not configured." };
  }
  const ttl = Math.min(
    120,
    Math.max(30, Number(params.expiresInSeconds || PARTNER_KYC_SIGNED_URL_TTL_SECONDS))
  );
  const { data, error } = await supabaseAdmin.storage
    .from(PARTNER_KYC_BUCKET)
    .createSignedUrl(params.storagePath, ttl, {
      download: params.downloadFilename || undefined,
    });

  if (error || !data?.signedUrl) {
    return {
      ok: false,
      error: error?.message || "Unable to generate secure document preview link.",
    };
  }
  return { ok: true, signedUrl: data.signedUrl, expiresInSeconds: ttl };
}

/**
 * Non-blocking append-only activity logger for Partner & Admin actions.
 * Writes to `sf_partner_activity_logs` and mirrors high-signal events to `sf_audit_events`.
 */
export async function logPartnerActivity(params: {
  partnerUserId: string;
  partnerId?: string | null;
  actorUserId?: string | null;
  actorRole: "business_partner" | "admin" | "system";
  actorEmail?: string | null;
  eventType: string;
  entityType?: string | null;
  entityId?: string | null;
  summary: string;
  details?: Record<string, unknown>;
  route?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  mirrorToAuditEvents?: boolean;
}): Promise<void> {
  if (!isSupabaseAdminConfigured) return;

  const safeDetails = sanitizeAuditDetails(params.details || {});

  try {
    await supabaseAdmin.from("sf_partner_activity_logs").insert({
      partner_user_id: params.partnerUserId,
      partner_id: params.partnerId || null,
      actor_user_id: params.actorUserId || params.partnerUserId,
      actor_role: params.actorRole,
      actor_email: params.actorEmail || null,
      event_type: params.eventType,
      entity_type: params.entityType || null,
      entity_id: params.entityId || null,
      summary: params.summary.slice(0, 400),
      details: safeDetails,
      ip_address: params.ipAddress || null,
      user_agent: params.userAgent ? params.userAgent.slice(0, 240) : null,
    });
  } catch {
    // Non-blocking if migration is pending
  }

  if (params.mirrorToAuditEvents !== false) {
    try {
      await supabaseAdmin.from("sf_audit_events").insert({
        user_id: params.actorUserId || params.partnerUserId,
        event_type: params.eventType,
        route: params.route || "/api/admin/partners",
        ip_address: params.ipAddress || null,
        user_agent: params.userAgent ? params.userAgent.slice(0, 240) : null,
        details: {
          ...safeDetails,
          actor_role: params.actorRole,
          actor_email: params.actorEmail || null,
          partner_user_id: params.partnerUserId,
          entity_type: params.entityType || "sf_partners",
          entity_id: params.entityId || params.partnerId || params.partnerUserId,
          summary: params.summary.slice(0, 240),
        },
      });
    } catch {
      // Non-blocking audit log
    }
  }
}

export type AdminNotificationCategory =
  | "partner_application"
  | "document_verification"
  | "product_approval"
  | "new_order"
  | "seller_acceptance"
  | "payment_failure"
  | "refund_update"
  | "shipping_exception"
  | "settlement_request"
  | "security_event"
  | "system";

/**
 * Non-blocking helper to persist a notification for the Unified Admin Notification Center.
 */
export async function createAdminNotification(params: {
  category: AdminNotificationCategory;
  severity?: "info" | "warning" | "critical" | "success";
  title: string;
  message: string;
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!isSupabaseAdminConfigured) return;
  try {
    await supabaseAdmin.from("sf_admin_notifications").insert({
      category: params.category,
      severity: params.severity || "info",
      title: params.title.slice(0, 160),
      message: params.message.slice(0, 500),
      action_url: params.actionUrl || "/admin",
      entity_type: params.entityType || null,
      entity_id: params.entityId || null,
      metadata: sanitizeAuditDetails(params.metadata || {}),
    });
  } catch {
    // Non-blocking if migration is pending
  }
}

/**
 * Non-blocking helper to persist a notification for a specific Business Partner.
 */
export async function createPartnerNotification(params: {
  partnerUserId: string;
  category?: string;
  title: string;
  message: string;
  actionUrl?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!isSupabaseAdminConfigured) return;
  try {
    await supabaseAdmin.from("sf_partner_notifications").insert({
      partner_user_id: params.partnerUserId,
      category: params.category || "kyc_status",
      title: params.title.slice(0, 160),
      message: params.message.slice(0, 500),
      action_url: params.actionUrl || "/partner",
      metadata: sanitizeAuditDetails(params.metadata || {}),
    });
  } catch {
    // Non-blocking if migration is pending
  }
}

export function extractRequestIp(request: Request): string | null {
  return extractTrustedClientIp(request).ip;
}
