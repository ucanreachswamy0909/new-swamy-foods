import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  createPartnerNotification,
  createPrivateKycSignedUrl,
  extractRequestIp,
  logPartnerActivity,
  PARTNER_DOCUMENT_DEFINITIONS,
  VALID_DOCUMENT_VERIFICATION_STATUSES,
  type DocumentVerificationStatus,
} from "@/lib/partner-kyc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205" || String(error.message || "").toLowerCase().includes("does not exist");
}

/**
 * GET /api/admin/partners/documents
 * - `?document_id=<uuid>&mode=view|download`: Mints short-lived 60s signed URL from
 *   private bucket `sf-partner-kyc-private` and logs Admin document access in audit logs.
 * - `?partner_user_id=<uuid>`: Lists all KYC documents for a specific partner.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  const url = new URL(request.url);
  const documentId = url.searchParams.get("document_id")?.trim() || "";
  const mode = url.searchParams.get("mode") === "download" ? "download" : "view";
  const partnerUserId = url.searchParams.get("partner_user_id")?.trim() || "";

  if (documentId) {
    const { data: doc, error } = await supabaseAdmin
      .from("sf_partner_documents")
      .select("*")
      .eq("id", documentId)
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) {
        return NextResponse.json(
          { success: false, error: "KYC documents table is pending migration." },
          { status: 503, headers: NO_STORE }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to locate KYC document." },
        { status: 500, headers: NO_STORE }
      );
    }

    if (!doc) {
      return NextResponse.json(
        { success: false, error: "KYC document not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    const signed = await createPrivateKycSignedUrl({
      storagePath: String(doc.storage_path),
      downloadFilename: mode === "download" ? String(doc.original_filename) : null,
      expiresInSeconds: 60,
    });

    if (!signed.ok) {
      return NextResponse.json(
        { success: false, error: signed.error },
        { status: 500, headers: NO_STORE }
      );
    }

    await logPartnerActivity({
      partnerUserId: String(doc.partner_user_id),
      partnerId: doc.partner_id ? String(doc.partner_id) : null,
      actorUserId: auth.user.id,
      actorRole: "admin",
      actorEmail: auth.user.email || null,
      eventType: mode === "download" ? "admin_document_downloaded" : "admin_document_viewed",
      entityType: "sf_partner_documents",
      entityId: String(doc.id),
      summary: `Admin ${mode === "download" ? "downloaded" : "viewed"} ${doc.document_type} KYC document`,
      details: {
        document_type: doc.document_type,
        mode,
        ttl_seconds: signed.expiresInSeconds,
      },
      route: "/api/admin/partners/documents",
      ipAddress: extractRequestIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json(
      {
        success: true,
        signedUrl: signed.signedUrl,
        expiresInSeconds: signed.expiresInSeconds,
        mimeType: doc.mime_type,
        filename: doc.original_filename,
        documentType: doc.document_type,
      },
      { headers: NO_STORE }
    );
  }

  let query = supabaseAdmin
    .from("sf_partner_documents")
    .select(
      "id, partner_id, partner_user_id, document_type, is_mandatory, original_filename, mime_type, file_size_bytes, masked_reference, verification_status, admin_notes, rejection_reason, reviewed_by, reviewed_at, created_at, updated_at"
    )
    .order("updated_at", { ascending: false })
    .limit(200);

  if (partnerUserId) {
    query = query.eq("partner_user_id", partnerUserId);
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingRelationError(error)) {
      return NextResponse.json(
        {
          success: true,
          documents: [],
          definitions: PARTNER_DOCUMENT_DEFINITIONS,
          migrationPending: true,
        },
        { headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to load partner KYC documents." },
      { status: 503, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    {
      success: true,
      documents: data || [],
      definitions: PARTNER_DOCUMENT_DEFINITIONS,
      migrationPending: false,
    },
    { headers: NO_STORE }
  );
}

/**
 * PATCH /api/admin/partners/documents
 * Updates per-document verification status (`uploaded | under_review | verified | rejected`),
 * private Admin review notes, and rejection reason. Logs audit activity and notifies partner.
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400, headers: NO_STORE }
    );
  }

  const documentId = String(body.document_id || "").trim();
  const nextStatus = String(body.verification_status || "").trim().toLowerCase();
  const adminNotes =
    typeof body.admin_notes === "string" ? body.admin_notes.trim().slice(0, 600) : undefined;
  const rejectionReason =
    typeof body.rejection_reason === "string"
      ? body.rejection_reason.trim().slice(0, 400)
      : undefined;

  if (!documentId) {
    return NextResponse.json(
      { success: false, error: "document_id is required." },
      { status: 400, headers: NO_STORE }
    );
  }
  if (!VALID_DOCUMENT_VERIFICATION_STATUSES.has(nextStatus as DocumentVerificationStatus)) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid verification_status. Allowed: not_uploaded, uploaded, under_review, verified, rejected.",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const nowIso = new Date().toISOString();
  const updateFields: Record<string, unknown> = {
    verification_status: nextStatus,
    reviewed_by: auth.user.id,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };
  if (adminNotes !== undefined) updateFields.admin_notes = adminNotes || null;
  if (rejectionReason !== undefined) {
    updateFields.rejection_reason = nextStatus === "rejected" ? rejectionReason || "Document requires re-upload." : null;
  } else if (nextStatus === "verified") {
    updateFields.rejection_reason = null;
  }

  const { data: updated, error } = await supabaseAdmin
    .from("sf_partner_documents")
    .update(updateFields)
    .eq("id", documentId)
    .select("*")
    .maybeSingle();

  if (error) {
    if (isMissingRelationError(error)) {
      return NextResponse.json(
        { success: false, error: "KYC documents migration is pending." },
        { status: 503, headers: NO_STORE }
      );
    }
    console.error("[ADMIN PARTNER DOCUMENTS PATCH] Update failed:", error.message);
    return NextResponse.json(
      { success: false, error: "Unable to update document status." },
      { status: 400, headers: NO_STORE }
    );
  }

  if (!updated) {
    return NextResponse.json(
      { success: false, error: "KYC document not found." },
      { status: 404, headers: NO_STORE }
    );
  }

  await logPartnerActivity({
    partnerUserId: String(updated.partner_user_id),
    partnerId: updated.partner_id ? String(updated.partner_id) : null,
    actorUserId: auth.user.id,
    actorRole: "admin",
    actorEmail: auth.user.email || null,
    eventType: `admin_document_${nextStatus}`,
    entityType: "sf_partner_documents",
    entityId: String(updated.id),
    summary: `Marked ${updated.document_type} document as ${nextStatus}`,
    details: {
      document_type: updated.document_type,
      verification_status: nextStatus,
      rejection_reason: updated.rejection_reason || null,
    },
    route: "/api/admin/partners/documents",
    ipAddress: extractRequestIp(request),
    userAgent: request.headers.get("user-agent"),
  });

  if (nextStatus === "rejected" || nextStatus === "verified") {
    await createPartnerNotification({
      partnerUserId: String(updated.partner_user_id),
      category: "kyc_document",
      title:
        nextStatus === "verified"
          ? `KYC Document Verified (${String(updated.document_type).replace(/_/g, " ")})`
          : `Action Required: Re-upload ${String(updated.document_type).replace(/_/g, " ")}`,
      message:
        nextStatus === "verified"
          ? "Your uploaded compliance document has been verified by the SWAMY FOODS Admin team."
          : `Reason: ${updated.rejection_reason || "Please upload a clear, valid document copy."}`,
      actionUrl: "/partner",
    });
  }

  return NextResponse.json({ success: true, document: updated }, { headers: NO_STORE });
}
