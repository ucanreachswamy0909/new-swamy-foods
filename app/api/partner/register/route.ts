import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { parseDbRole } from "@/lib/auth-helpers";
import { checkFeatureGate, getFeatureControls } from "@/lib/feature-controls";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { isValidIndianPincode } from "@/lib/shipping";
import { dispatchNotification } from "@/lib/notifications";
import {
  notifyAdminAlertWhatsapp,
  notifySellerRegistrationWhatsapp,
} from "@/lib/notifications/whatsapp-service";
import {
  createAdminNotification,
  createPartnerNotification,
  evaluatePartnerApprovalDecision,
  extractRequestIp,
  logPartnerActivity,
  MANDATORY_PARTNER_DOCUMENT_TYPES,
  type PartnerDocumentType,
} from "@/lib/partner-kyc";
import { SELLER_DATA_PROTECTION_POLICY_VERSION } from "@/lib/customer-privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+]?[0-9\s-]{10,16}$/;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function isMissingTableOrColumnError(error: { code?: string; message?: string } | null) {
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

/**
 * POST /api/partner/register
 * Persists a verified Business Partner onboarding application with KYC document checks
 * and Manual vs Auto Approval Mode enforcement.
 *
 * Security guarantees:
 * - Strictly requires a verified Supabase Bearer token via `getVerifiedUser(request)`.
 * - Derives `user_id` exclusively from the verified authenticated user.
 * - Rejects any forged/mismatched `body.user_id` with HTTP 403 and never trusts client-supplied `user_id`.
 * - Verifies account eligibility against `sf_profiles` (blocks Admins and inactive accounts with 403;
 *   blocks existing Business Partners and duplicate applications with 409).
 * - Enforces `marketplace_enabled` and `partner_registration_enabled` server-side.
 * - Enforces Manual vs Auto Approval mode (`partner_auto_approval_enabled`):
 *   - Manual (default): ALWAYS holds in `pending_approval` with all selling flags OFF.
 *   - Auto: Requires all 3 mandatory KYC documents + consent; NEVER auto-enables `allow_product_sales`
 *     or `allow_settlements` and NEVER fakes legal verification.
 */
export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    // 1. Require a verified authenticated user via Bearer token
    const auth = await getVerifiedUser(request);
    if (!auth.user) {
      return NextResponse.json(
        {
          success: false,
          error:
            auth.error ||
            "Authentication required to submit a Business Partner application.",
        },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    // Derive user_id exclusively from the verified auth session
    const verifiedUserId = auth.user.id;

    // 2. Enforce centralized Admin feature gates
    const gate = await checkFeatureGate(
      ["marketplace_enabled", "partner_registration_enabled"],
      "Business Partner registration is currently paused by the administrator."
    );
    if (!gate.allowed) {
      return NextResponse.json(
        { success: false, error: gate.error, blockedBy: gate.blockedBy },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    // 3. Rate limit per verified user + client address
    const rate = checkRateLimit({
      key: `partner_register:${verifiedUserId}:${getRequestClientKey(request)}`,
      limit: 8,
      windowMs: 10 * 60_000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many applications submitted. Please wait ${rate.retryAfterSeconds}s and try again.`,
        },
        { status: 429, headers: NO_STORE_HEADERS }
      );
    }

    // 4. Parse request payload
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: "Invalid application payload." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 5. Never trust body.user_id — explicitly reject any forged/mismatched user_id
    if (body.user_id !== undefined && body.user_id !== null) {
      const suppliedUserId =
        typeof body.user_id === "string" ? body.user_id.trim() : String(body.user_id).trim();
      if (suppliedUserId !== "" && suppliedUserId !== verifiedUserId) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Forbidden: you cannot submit a Business Partner application for another account.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }

    // 6. Validate Business Partner application fields
    const businessName = String(body.business_name || "").trim().slice(0, 140);
    const ownerName = String(body.owner_name || "").trim().slice(0, 120);
    const mobile = String(body.mobile || "").trim().slice(0, 20);
    const rawEmail = String(body.email || auth.user.email || "")
      .trim()
      .toLowerCase()
      .slice(0, 254);
    const address = String(body.address || "").trim().slice(0, 400);
    const state = String(body.state || "").trim().slice(0, 80);
    const district = String(body.district || "").trim().slice(0, 80);
    const pincode = String(body.pincode || "").trim();
    const foodType = String(body.food_type || "").trim().slice(0, 120);
    const description = String(body.description || "").trim().slice(0, 1200);
    // Optional compliance numbers — NEVER block registration if blank
    const fssai = String(body.fssai || body.fssai_number || "").trim().slice(0, 60);
    const gstNumber = String(body.gst_number || body.gst || "").trim().toUpperCase().slice(0, 30);
    const kycConsentAccepted = body.kyc_consent_accepted === true;
    const dataProtectionAccepted = body.data_protection_accepted === true;
    const dataProtectionPolicyVersion =
      typeof body.data_protection_policy_version === "string" &&
      body.data_protection_policy_version.trim()
        ? body.data_protection_policy_version.trim().slice(0, 40)
        : SELLER_DATA_PROTECTION_POLICY_VERSION;
    const requireKycDocsCheck = body.require_kyc_documents === true;

    if (businessName.length < 2) {
      return NextResponse.json(
        { success: false, error: "Business name must be at least 2 characters." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (ownerName.length < 2) {
      return NextResponse.json(
        { success: false, error: "Owner full name is required." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (!PHONE_RE.test(mobile)) {
      return NextResponse.json(
        { success: false, error: "Enter a valid 10-digit Indian mobile number." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (!EMAIL_RE.test(rawEmail)) {
      return NextResponse.json(
        { success: false, error: "Enter a valid email address." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (!state || !district) {
      return NextResponse.json(
        { success: false, error: "State and district are required." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (!isValidIndianPincode(pincode)) {
      return NextResponse.json(
        { success: false, error: "Enter a valid 6-digit Indian PIN code." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 7. Validate authenticated user's eligibility in sf_profiles
    const { data: existingProfile, error: profileReadError } = await supabaseAdmin
      .from("sf_profiles")
      .select("user_id, role, is_active, full_name, business_name")
      .eq("user_id", verifiedUserId)
      .maybeSingle();

    if (profileReadError) {
      console.error("PARTNER REGISTER PROFILE CHECK ERROR:", profileReadError.message);
      return NextResponse.json(
        { success: false, error: "Unable to verify account eligibility right now." },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    if (existingProfile) {
      const parsedRole = parseDbRole(existingProfile.role);

      if (parsedRole === "admin") {
        return NextResponse.json(
          {
            success: false,
            error: "Administrator accounts cannot register as a Business Partner.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      if (parsedRole === "business_partner") {
        return NextResponse.json(
          {
            success: false,
            error:
              existingProfile.is_active === true
                ? "This account is already registered as an active Business Partner."
                : "A Business Partner registration for this account is already pending Admin approval.",
          },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }

      if (!parsedRole) {
        return NextResponse.json(
          {
            success: false,
            error: "This account is not eligible to register as a Business Partner.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      if (existingProfile.is_active !== true) {
        return NextResponse.json(
          {
            success: false,
            error: "Inactive accounts are not eligible to register as a Business Partner.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }

    // 8. Prevent duplicate Business Partner applications in sf_partners
    const { data: existingPartner, error: partnerReadError } = await supabaseAdmin
      .from("sf_partners")
      .select("id, status, business_name")
      .eq("user_id", verifiedUserId)
      .maybeSingle();

    if (partnerReadError && !isMissingTableOrColumnError(partnerReadError)) {
      console.error("PARTNER REGISTER DUPLICATE CHECK ERROR:", partnerReadError.message);
      return NextResponse.json(
        { success: false, error: "Unable to verify existing partner applications right now." },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    if (existingPartner) {
      return NextResponse.json(
        {
          success: false,
          error:
            existingPartner.status === "approved"
              ? "This account is already registered as an approved Business Partner."
              : "A Business Partner application already exists for this account.",
          status: existingPartner.status,
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    // 9. Inspect uploaded private KYC documents (mandatory: Aadhaar, PAN, Shop Licence)
    const { data: uploadedDocs, error: docsReadError } = await supabaseAdmin
      .from("sf_partner_documents")
      .select("id, document_type, verification_status")
      .eq("partner_user_id", verifiedUserId);

    const docsTableInstalled = !docsReadError;
    const uploadedDocTypes: PartnerDocumentType[] =
      docsTableInstalled && Array.isArray(uploadedDocs)
        ? (uploadedDocs
            .filter((d) => String(d.verification_status) !== "rejected")
            .map((d) => String(d.document_type)) as PartnerDocumentType[])
        : [];

    if (requireKycDocsCheck) {
      if (!kycConsentAccepted) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Please accept the KYC verification consent before submitting your Business Partner application.",
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      if (!dataProtectionAccepted) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Please accept the SWAMY FOODS Seller Customer Data Protection & Anti-Solicitation Agreement before submitting.",
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      if (docsTableInstalled) {
        const missingMandatory = MANDATORY_PARTNER_DOCUMENT_TYPES.filter(
          (reqType) => !uploadedDocTypes.includes(reqType)
        );
        if (missingMandatory.length > 0) {
          return NextResponse.json(
            {
              success: false,
              error: `Please upload all mandatory KYC documents before submitting: ${missingMandatory
                .map((m) => m.replace(/_/g, " "))
                .join(", ")}. (FSSAI and GST are optional.)`,
              missingMandatoryDocs: missingMandatory,
            },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
      }
    }

    // 10. Evaluate Manual vs Auto Approval policy
    const { map: featureMap } = await getFeatureControls({ bypassCache: true });
    const approvalDecision = evaluatePartnerApprovalDecision({
      autoApprovalEnabled: featureMap.partner_auto_approval_enabled === true,
      uploadedDocumentTypes: uploadedDocTypes,
      kycConsentAccepted,
    });

    // 11. Persist partner application in `sf_partners` strictly for verifiedUserId
    const nowIso = new Date().toISOString();
    const baseRecord = {
      user_id: verifiedUserId,
      business_name: businessName,
      owner_name: ownerName,
      mobile,
      email: rawEmail,
      address,
      state,
      district,
      pincode,
      food_type: foodType,
      description,
      verification_details: {
        fssai_number: fssai || null,
        gst_number: gstNumber || null,
        kyc_consent_accepted: kycConsentAccepted,
        data_protection_accepted: dataProtectionAccepted,
        data_protection_policy_version: dataProtectionAccepted
          ? dataProtectionPolicyVersion
          : null,
        data_protection_accepted_at: dataProtectionAccepted ? nowIso : null,
        uploaded_documents: uploadedDocTypes,
        submitted_at: nowIso,
      },
      status: approvalDecision.status,
      allow_login: approvalDecision.allowLogin,
      allow_product_submission: approvalDecision.allowProductSubmission,
      allow_product_sales: approvalDecision.allowProductSales,
      allow_settlements: approvalDecision.allowSettlements,
      updated_at: nowIso,
    };

    const extendedRecord = {
      ...baseRecord,
      allow_document_submission: approvalDecision.allowDocumentSubmission,
      approval_method: approvalDecision.approvalMethod,
      kyc_consent_accepted: kycConsentAccepted,
      kyc_consent_at: kycConsentAccepted ? nowIso : null,
      fssai_number: fssai || null,
      gst_number: gstNumber || null,
    };

    const privacyExtendedRecord = {
      ...extendedRecord,
      data_protection_policy_version: dataProtectionAccepted
        ? dataProtectionPolicyVersion
        : null,
      data_protection_accepted_at: dataProtectionAccepted ? nowIso : null,
    };

    let { data: createdPartner, error: insertError } = await supabaseAdmin
      .from("sf_partners")
      .insert(privacyExtendedRecord)
      .select("id, business_name, status, created_at")
      .maybeSingle();

    // Graceful fallback if 20261207 privacy columns are pending migration
    if (insertError && isMissingTableOrColumnError(insertError)) {
      const retryExtended = await supabaseAdmin
        .from("sf_partners")
        .insert(extendedRecord)
        .select("id, business_name, status, created_at")
        .maybeSingle();
      createdPartner = retryExtended.data;
      insertError = retryExtended.error;
    }

    // Graceful fallback if extended 20261129 columns are pending migration
    if (insertError && isMissingTableOrColumnError(insertError)) {
      const retry = await supabaseAdmin
        .from("sf_partners")
        .insert(baseRecord)
        .select("id, business_name, status, created_at")
        .maybeSingle();
      createdPartner = retry.data;
      insertError = retry.error;
    }

    let migrationPending = false;
    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          {
            success: false,
            error: "A Business Partner application already exists for this account.",
          },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
      if (isMissingTableOrColumnError(insertError)) {
        migrationPending = true;
      } else {
        console.error("PARTNER REGISTER INSERT ERROR:", insertError.message);
        return NextResponse.json(
          { success: false, error: "Unable to save partner application right now." },
          { status: 503, headers: NO_STORE_HEADERS }
        );
      }
    }

    // Backfill partner_id on uploaded KYC docs
    if (createdPartner?.id && docsTableInstalled) {
      await supabaseAdmin
        .from("sf_partner_documents")
        .update({ partner_id: createdPartner.id })
        .eq("partner_user_id", verifiedUserId)
        .is("partner_id", null)
        .then(() => {});
    }

    // 12. Sync `sf_profiles` strictly for verifiedUserId
    if (existingProfile) {
      const { error: profileUpdateError } = await supabaseAdmin
        .from("sf_profiles")
        .update({
          full_name: ownerName,
          business_name: businessName,
          role: "business_partner",
          is_active: approvalDecision.profileIsActive,
          updated_at: nowIso,
        })
        .eq("user_id", verifiedUserId)
        .in("role", ["retail", "customer"]);

      if (profileUpdateError) {
        console.error("PARTNER REGISTER PROFILE UPDATE ERROR:", profileUpdateError.message);
      }
    } else {
      const { error: profileInsertError } = await supabaseAdmin
        .from("sf_profiles")
        .insert({
          user_id: verifiedUserId,
          full_name: ownerName,
          business_name: businessName,
          role: "business_partner",
          is_active: approvalDecision.profileIsActive,
        });

      if (profileInsertError && profileInsertError.code !== "23505") {
        console.error("PARTNER REGISTER PROFILE INSERT ERROR:", profileInsertError.message);
      }
    }

    // 13. Immutable activity log + unified notifications + honest transactional email log
    await Promise.all([
      logPartnerActivity({
        partnerUserId: verifiedUserId,
        partnerId: createdPartner?.id ? String(createdPartner.id) : null,
        actorUserId: verifiedUserId,
        actorRole: "business_partner",
        actorEmail: auth.user.email || rawEmail,
        eventType:
          approvalDecision.approvalMethod === "auto"
            ? "partner_application_auto_approved"
            : "partner_application_submitted",
        entityType: "sf_partners",
        entityId: createdPartner?.id ? String(createdPartner.id) : verifiedUserId,
        summary: `Submitted Business Partner application for ${businessName} (${approvalDecision.approvalMethod} mode)`,
        details: {
          business_name: businessName,
          state,
          district,
          pincode,
          status: approvalDecision.status,
          approval_method: approvalDecision.approvalMethod,
          uploaded_documents: uploadedDocTypes,
          has_fssai: Boolean(fssai),
          has_gst: Boolean(gstNumber),
          data_protection_accepted: dataProtectionAccepted,
          data_protection_policy_version: dataProtectionAccepted
            ? dataProtectionPolicyVersion
            : null,
        },
        route: "/api/partner/register",
        ipAddress: extractRequestIp(request),
        userAgent: request.headers.get("user-agent"),
      }),
      ...(dataProtectionAccepted
        ? [
            logPartnerActivity({
              partnerUserId: verifiedUserId,
              partnerId: createdPartner?.id ? String(createdPartner.id) : null,
              actorUserId: verifiedUserId,
              actorRole: "business_partner",
              actorEmail: auth.user.email || rawEmail,
              eventType: "partner_data_policy_accepted",
              entityType: "sf_partners",
              entityId: createdPartner?.id ? String(createdPartner.id) : verifiedUserId,
              summary: `Accepted SWAMY FOODS Customer Data Protection & Anti-Solicitation Agreement (${dataProtectionPolicyVersion}).`,
              details: {
                policy_version: dataProtectionPolicyVersion,
                accepted_at: nowIso,
                business_name: businessName,
              },
              route: "/api/partner/register",
              ipAddress: extractRequestIp(request),
              userAgent: request.headers.get("user-agent"),
            }),
          ]
        : []),
      createAdminNotification({
        category: "partner_application",
        severity: "warning",
        title: `New Business Partner Application: ${businessName}`,
        message: `${ownerName} (${district}, ${state}) applied with ${uploadedDocTypes.length} KYC document(s). Mode: ${approvalDecision.approvalMethod.toUpperCase()}.`,
        actionUrl: "/admin/partners",
        entityType: "sf_partners",
        entityId: createdPartner?.id ? String(createdPartner.id) : verifiedUserId,
      }),
      createPartnerNotification({
        partnerUserId: verifiedUserId,
        category: "kyc_status",
        title:
          approvalDecision.status === "approved"
            ? "Partner Account Auto-Approved for Onboarding"
            : "Partner Application Received",
        message: approvalDecision.message,
        actionUrl: "/partner",
      }),
      dispatchNotification({
        eventType: "partner_application_submitted",
        userId: verifiedUserId,
        recipientEmail: rawEmail,
        subject: `SWAMY FOODS Partner Application Received — ${businessName}`,
        bodyText: approvalDecision.message,
        metadata: {
          business_name: businessName,
          status: approvalDecision.status,
          approval_method: approvalDecision.approvalMethod,
        },
      }).catch(() => {}),
      notifySellerRegistrationWhatsapp({
        partnerUserId: verifiedUserId,
        sellerPhone: mobile,
        ownerName,
        businessName,
        status: approvalDecision.status === "approved" ? "approved" : "pending",
      }).catch(() => {}),
      notifyAdminAlertWhatsapp({
        alertType: "new_seller_registration",
        summary: `New Seller/Partner registration: ${businessName} (${ownerName}) — status: ${approvalDecision.status}.`,
        details: `${district}, ${state} · ${uploadedDocTypes.length} KYC doc(s)`,
        idempotencyKey: `admin_seller_reg:${verifiedUserId}`,
      }).catch(() => {}),
    ]);

    return NextResponse.json(
      {
        success: true,
        partner: createdPartner || {
          business_name: businessName,
          status: approvalDecision.status,
        },
        approvalMethod: approvalDecision.approvalMethod,
        migrationPending,
        message: approvalDecision.message,
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error(
      "PARTNER REGISTER ERROR:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Unable to submit partner registration." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
