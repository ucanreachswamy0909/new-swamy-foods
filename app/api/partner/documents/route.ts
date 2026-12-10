import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import {
  buildSafeKycStoragePath,
  createAdminNotification,
  createPrivateKycSignedUrl,
  ensurePrivateKycBucket,
  extractRequestIp,
  isMandatoryPartnerDocument,
  isValidPartnerDocumentType,
  logPartnerActivity,
  MANDATORY_PARTNER_DOCUMENT_TYPES,
  maskSensitiveId,
  PARTNER_DOCUMENT_DEFINITIONS,
  PARTNER_KYC_BUCKET,
  sanitizeFilename,
  validateKycFileBuffer,
  type PartnerDocumentType,
} from "@/lib/partner-kyc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find")
  );
}

type PartnerDocumentStatusRow = {
  id: string;
  business_name?: string | null;
  status?: string | null;
  allow_login?: boolean | null;
  allow_document_submission?: boolean | null;
};

async function loadPartnerDocumentStatus(
  partnerUserId: string
): Promise<PartnerDocumentStatusRow | null> {
  const { data, error } = await supabaseAdmin
    .from("sf_partners")
    .select("id, business_name, status, allow_login, allow_document_submission")
    .eq("user_id", partnerUserId)
    .maybeSingle();

  if (!error) {
    return (data as PartnerDocumentStatusRow | null) || null;
  }

  if (isMissingRelationError(error)) {
    const fallback = await supabaseAdmin
      .from("sf_partners")
      .select("id, business_name, status, allow_login")
      .eq("user_id", partnerUserId)
      .maybeSingle();
    if (!fallback.error && fallback.data) {
      return fallback.data as PartnerDocumentStatusRow;
    }
  }

  return null;
}

function isPartnerSuspendedOrTerminated(partnerRow: PartnerDocumentStatusRow | null): boolean {
  if (!partnerRow) return false;
  const status = String(partnerRow.status || "").trim().toLowerCase();
  if (status === "suspended" || status === "terminated") return true;
  if (status === "approved" && partnerRow.allow_login === false) return true;
  return false;
}

/**
 * GET /api/partner/documents
 * - Lists the authenticated user's own KYC documents ONLY (strictly derived from JWT).
 * - With `?document_id=<uuid>`: generates a 60s signed URL strictly for the owner's document.
 * - Never returns another partner's documents or public storage URLs.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Sign in required." },
      { status: 401, headers: NO_STORE }
    );
  }

  const partnerUserId = verified.user.id;
  const url = new URL(request.url);
  const requestedDocId = url.searchParams.get("document_id")?.trim() || "";

  // Signed preview/download strictly for owner's document (blocked for suspended/terminated accounts)
  if (requestedDocId) {
    const partnerStatusRow = await loadPartnerDocumentStatus(partnerUserId);
    if (isPartnerSuspendedOrTerminated(partnerStatusRow)) {
      return NextResponse.json(
        {
          success: false,
          error: "Document downloads are disabled for suspended or terminated partner accounts.",
        },
        { status: 403, headers: NO_STORE }
      );
    }

    const { data: doc, error } = await supabaseAdmin
      .from("sf_partner_documents")
      .select("id, partner_user_id, document_type, storage_path, original_filename, mime_type")
      .eq("id", requestedDocId)
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) {
        return NextResponse.json(
          { success: false, error: "KYC document storage migration is pending." },
          { status: 503, headers: NO_STORE }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to locate document." },
        { status: 500, headers: NO_STORE }
      );
    }

    if (!doc || String(doc.partner_user_id) !== partnerUserId) {
      return NextResponse.json(
        { success: false, error: "Forbidden: you can only access your own KYC documents." },
        { status: 403, headers: NO_STORE }
      );
    }

    const signed = await createPrivateKycSignedUrl({
      storagePath: String(doc.storage_path),
      downloadFilename:
        url.searchParams.get("mode") === "download" ? String(doc.original_filename) : null,
    });

    if (!signed.ok) {
      return NextResponse.json(
        { success: false, error: signed.error },
        { status: 500, headers: NO_STORE }
      );
    }

    return NextResponse.json(
      {
        success: true,
        signedUrl: signed.signedUrl,
        expiresInSeconds: signed.expiresInSeconds,
        mimeType: doc.mime_type,
        filename: doc.original_filename,
      },
      { headers: NO_STORE }
    );
  }

  const [partnerRes, docsRes] = await Promise.all([
    supabaseAdmin
      .from("sf_partners")
      .select(
        "id, user_id, business_name, owner_name, status, approval_method, allow_login, allow_document_submission, allow_product_submission, allow_product_sales, allow_settlements, admin_notes, correction_notes, rejection_reason, fssai_number, gst_number, kyc_consent_accepted, created_at, updated_at"
      )
      .eq("user_id", partnerUserId)
      .maybeSingle(),
    supabaseAdmin
      .from("sf_partner_documents")
      .select(
        "id, partner_id, partner_user_id, document_type, is_mandatory, original_filename, mime_type, file_size_bytes, masked_reference, verification_status, admin_notes, rejection_reason, reviewed_at, created_at, updated_at"
      )
      .eq("partner_user_id", partnerUserId)
      .order("updated_at", { ascending: false }),
  ]);

  const migrationPending = isMissingRelationError(docsRes.error);
  const documents =
    !docsRes.error && Array.isArray(docsRes.data)
      ? (docsRes.data as Array<Record<string, unknown>>)
      : [];

  // Fallback query for sf_partners if new columns haven't been migrated yet
  let partnerData: Record<string, unknown> | null =
    !partnerRes.error && partnerRes.data
      ? (partnerRes.data as Record<string, unknown>)
      : null;

  if (partnerRes.error && isMissingRelationError(partnerRes.error)) {
    const fallback = await supabaseAdmin
      .from("sf_partners")
      .select(
        "id, user_id, business_name, owner_name, status, allow_login, allow_product_submission, allow_product_sales, allow_settlements, admin_notes, created_at, updated_at"
      )
      .eq("user_id", partnerUserId)
      .maybeSingle();
    if (!fallback.error && fallback.data) {
      partnerData = fallback.data as Record<string, unknown>;
    }
  }

  return NextResponse.json(
    {
      success: true,
      partner: partnerData,
      documents,
      definitions: PARTNER_DOCUMENT_DEFINITIONS,
      migrationPending,
    },
    { headers: NO_STORE }
  );
}

/**
 * POST /api/partner/documents
 * Uploads or replaces one private KYC document for the authenticated user.
 * Enforces MIME + magic-byte signature validation, 5 MB limit, private bucket storage,
 * and `allow_document_submission` control.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Sign in required." },
      { status: 401, headers: NO_STORE }
    );
  }

  const partnerUserId = verified.user.id;
  const rate = checkRateLimit({
    key: `partner_kyc_upload:${partnerUserId}:${getRequestClientKey(request)}`,
    limit: 25,
    windowMs: 10 * 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: `Too many document uploads. Please wait ${rate.retryAfterSeconds}s and try again.`,
      },
      { status: 429, headers: NO_STORE }
    );
  }

  // Block Admins from uploading partner KYC docs under admin account
  const profile = await getRole(partnerUserId);
  if (profile?.role === "admin") {
    return NextResponse.json(
      { success: false, error: "Administrator accounts cannot upload partner KYC documents." },
      { status: 403, headers: NO_STORE }
    );
  }

  // Check partner suspension status and per-partner document submission permission.
  // Preserves KYC upload access for legitimate pending_approval and correction_required applicants.
  const partnerRow = await loadPartnerDocumentStatus(partnerUserId);

  if (
    isPartnerSuspendedOrTerminated(partnerRow) ||
    partnerRow?.allow_document_submission === false
  ) {
    return NextResponse.json(
      {
        success: false,
        error: "Document submission is currently disabled for your account by Admin.",
      },
      { status: 403, headers: NO_STORE }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, error: "Expected multipart form data with file and document_type." },
      { status: 400, headers: NO_STORE }
    );
  }

  const rawDocType = String(formData.get("document_type") || "").trim().toLowerCase();
  if (!isValidPartnerDocumentType(rawDocType)) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Invalid document type. Allowed: aadhaar_card, pan_card, shop_licence, fssai_licence, gst_certificate.",
      },
      { status: 400, headers: NO_STORE }
    );
  }
  const docType: PartnerDocumentType = rawDocType;

  const uploadedFile = formData.get("file");
  if (!uploadedFile || typeof uploadedFile === "string") {
    return NextResponse.json(
      { success: false, error: "Please select a PDF, JPG, or PNG file to upload." },
      { status: 400, headers: NO_STORE }
    );
  }

  const arrayBuffer = await uploadedFile.arrayBuffer();
  const buffer = new Uint8Array(arrayBuffer);
  const validation = validateKycFileBuffer({
    buffer,
    declaredMimeType: uploadedFile.type || "",
    fileName: uploadedFile.name || "",
  });

  if (!validation.ok) {
    return NextResponse.json(
      { success: false, error: validation.error },
      { status: 400, headers: NO_STORE }
    );
  }

  const bucketReady = await ensurePrivateKycBucket();
  if (!bucketReady.ok) {
    return NextResponse.json(
      { success: false, error: bucketReady.error || "Private KYC storage unavailable." },
      { status: 503, headers: NO_STORE }
    );
  }

  // Look up existing doc so we can remove old object after successful upload
  const { data: prevDoc } = await supabaseAdmin
    .from("sf_partner_documents")
    .select("id, storage_path")
    .eq("partner_user_id", partnerUserId)
    .eq("document_type", docType)
    .maybeSingle();

  const storagePath = buildSafeKycStoragePath({
    partnerUserId,
    documentType: docType,
    extension: validation.extension,
  });

  const { error: uploadError } = await supabaseAdmin.storage
    .from(PARTNER_KYC_BUCKET)
    .upload(storagePath, buffer, {
      contentType: validation.mimeType,
      upsert: false,
      cacheControl: "0",
    });

  if (uploadError) {
    console.error("PARTNER KYC UPLOAD ERROR:", uploadError.message);
    return NextResponse.json(
      { success: false, error: "Unable to upload document to private storage right now." },
      { status: 503, headers: NO_STORE }
    );
  }

  const rawRef = String(formData.get("masked_reference") || "").trim();
  const maskedReference =
    docType === "aadhaar_card"
      ? maskSensitiveId(rawRef, "aadhaar")
      : docType === "pan_card"
        ? maskSensitiveId(rawRef, "pan")
        : maskSensitiveId(rawRef, "generic");

  const nowIso = new Date().toISOString();
  const safeFilename = sanitizeFilename(uploadedFile.name, validation.extension);

  const { data: savedDoc, error: dbError } = await supabaseAdmin
    .from("sf_partner_documents")
    .upsert(
      {
        partner_id: partnerRow?.id || null,
        partner_user_id: partnerUserId,
        document_type: docType,
        is_mandatory: isMandatoryPartnerDocument(docType),
        storage_bucket: PARTNER_KYC_BUCKET,
        storage_path: storagePath,
        original_filename: safeFilename,
        mime_type: validation.mimeType,
        file_size_bytes: validation.sizeBytes,
        masked_reference: maskedReference,
        verification_status: "uploaded",
        rejection_reason: null,
        updated_at: nowIso,
      },
      { onConflict: "partner_user_id,document_type" }
    )
    .select(
      "id, document_type, is_mandatory, original_filename, mime_type, file_size_bytes, masked_reference, verification_status, updated_at"
    )
    .single();

  if (dbError) {
    // Cleanup newly uploaded object to avoid orphaned storage files
    await supabaseAdmin.storage.from(PARTNER_KYC_BUCKET).remove([storagePath]).catch(() => {});
    if (isMissingRelationError(dbError)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "KYC documents table (sf_partner_documents) is not installed yet. Apply migration 20261129_ultimate_admin_kyc_audit_notifications.sql.",
        },
        { status: 503, headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to save document metadata." },
      { status: 500, headers: NO_STORE }
    );
  }

  // Delete superseded object cleanly
  if (prevDoc?.storage_path && String(prevDoc.storage_path) !== storagePath) {
    await supabaseAdmin.storage
      .from(PARTNER_KYC_BUCKET)
      .remove([String(prevDoc.storage_path)])
      .catch(() => {});
  }

  // Handle explicit resubmission when Partner is in `correction_required`
  const isResubmit = String(formData.get("resubmit") || "").toLowerCase() === "true";
  let resubmitted = false;
  if (partnerRow && (isResubmit || partnerRow.status === "correction_required")) {
    const { data: allDocs } = await supabaseAdmin
      .from("sf_partner_documents")
      .select("document_type, verification_status")
      .eq("partner_user_id", partnerUserId);

    const uploadedTypes = new Set(
      (allDocs || [])
        .filter((d) => String(d.verification_status) !== "rejected")
        .map((d) => String(d.document_type))
    );
    const hasAllMandatory = MANDATORY_PARTNER_DOCUMENT_TYPES.every((reqDoc) =>
      uploadedTypes.has(reqDoc)
    );

    if (hasAllMandatory && partnerRow.status === "correction_required") {
      await supabaseAdmin
        .from("sf_partners")
        .update({
          status: "documents_under_review",
          updated_at: nowIso,
        })
        .eq("id", partnerRow.id);
      resubmitted = true;

      await createAdminNotification({
        category: "document_verification",
        severity: "warning",
        title: "Partner KYC Documents Resubmitted",
        message: `${String(partnerRow.business_name || "A Business Partner")} replaced requested KYC document (${docType}) and resubmitted for review.`,
        actionUrl: "/admin/partners",
        entityType: "sf_partners",
        entityId: String(partnerRow.id),
      });
    }
  }

  await logPartnerActivity({
    partnerUserId,
    partnerId: partnerRow?.id ? String(partnerRow.id) : null,
    actorUserId: partnerUserId,
    actorRole: "business_partner",
    actorEmail: verified.user.email || null,
    eventType: prevDoc ? "partner_document_replaced" : "partner_document_uploaded",
    entityType: "sf_partner_documents",
    entityId: String(savedDoc.id),
    summary: `${prevDoc ? "Replaced" : "Uploaded"} KYC document (${docType})`,
    details: {
      document_type: docType,
      mime_type: validation.mimeType,
      file_size_bytes: validation.sizeBytes,
      masked_reference: maskedReference,
      resubmitted,
    },
    route: "/api/partner/documents",
    ipAddress: extractRequestIp(request),
    userAgent: request.headers.get("user-agent"),
  });

  return NextResponse.json(
    {
      success: true,
      document: savedDoc,
      resubmitted,
    },
    { status: 201, headers: NO_STORE }
  );
}

/**
 * DELETE /api/partner/documents?document_id=<uuid>
 * Allows partner to remove an unverified/rejected uploaded file before re-uploading.
 */
export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Sign in required." },
      { status: 401, headers: NO_STORE }
    );
  }

  const partnerStatusRow = await loadPartnerDocumentStatus(verified.user.id);
  if (
    isPartnerSuspendedOrTerminated(partnerStatusRow) ||
    partnerStatusRow?.allow_document_submission === false
  ) {
    return NextResponse.json(
      {
        success: false,
        error: "Document modification is disabled for suspended or restricted partner accounts.",
      },
      { status: 403, headers: NO_STORE }
    );
  }

  const url = new URL(request.url);
  const docId = url.searchParams.get("document_id")?.trim() || "";
  if (!docId) {
    return NextResponse.json(
      { success: false, error: "document_id is required." },
      { status: 400, headers: NO_STORE }
    );
  }

  const { data: doc, error } = await supabaseAdmin
    .from("sf_partner_documents")
    .select("id, partner_id, partner_user_id, document_type, storage_path, verification_status")
    .eq("id", docId)
    .maybeSingle();

  if (error || !doc) {
    return NextResponse.json(
      { success: false, error: "Document not found." },
      { status: 404, headers: NO_STORE }
    );
  }

  if (String(doc.partner_user_id) !== verified.user.id) {
    return NextResponse.json(
      { success: false, error: "Forbidden: cannot delete another partner's document." },
      { status: 403, headers: NO_STORE }
    );
  }

  if (String(doc.verification_status) === "verified") {
    return NextResponse.json(
      {
        success: false,
        error: "Verified compliance documents cannot be deleted directly. Contact Admin if replacement is required.",
      },
      { status: 403, headers: NO_STORE }
    );
  }

  await supabaseAdmin.storage
    .from(PARTNER_KYC_BUCKET)
    .remove([String(doc.storage_path)])
    .catch(() => {});

  await supabaseAdmin.from("sf_partner_documents").delete().eq("id", docId);

  await logPartnerActivity({
    partnerUserId: verified.user.id,
    partnerId: doc.partner_id ? String(doc.partner_id) : null,
    actorUserId: verified.user.id,
    actorRole: "business_partner",
    actorEmail: verified.user.email || null,
    eventType: "partner_document_deleted",
    entityType: "sf_partner_documents",
    entityId: docId,
    summary: `Removed unverified KYC document (${doc.document_type})`,
    details: { document_type: doc.document_type },
    route: "/api/partner/documents",
    ipAddress: extractRequestIp(request),
    userAgent: request.headers.get("user-agent"),
  });

  return NextResponse.json({ success: true, deleted: true }, { headers: NO_STORE });
}
