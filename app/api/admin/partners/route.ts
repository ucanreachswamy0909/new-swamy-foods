import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { getFeatureControls } from "@/lib/feature-controls";
import { dispatchNotification } from "@/lib/notifications";
import {
  notifySellerApprovalStatusWhatsapp,
  notifySellerRegistrationWhatsapp,
} from "@/lib/notifications/whatsapp-service";
import {
  createPartnerNotification,
  extractRequestIp,
  logPartnerActivity,
  MANDATORY_PARTNER_DOCUMENT_TYPES,
  PARTNER_DOCUMENT_DEFINITIONS,
  sanitizeAuditDetails,
  VALID_PARTNER_LIFECYCLE_STATUSES,
  type PartnerLifecycleStatus,
} from "@/lib/partner-kyc";
import {
  evaluateExistingAccountUpgrade,
  generateUniqueSellerCode,
  validateAdminSellerInput,
} from "@/lib/admin-seller-onboarding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationOrColumnError(error: { code?: string; message?: string } | null) {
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

const VALID_PRODUCT_APPROVAL_STATUSES = new Set([
  "approved",
  "pending_approval",
  "rejected",
  "suspended",
]);

/**
 * GET /api/admin/partners
 * Lists ALL Business Partner applications/accounts (merging `sf_partners`, legacy `sf_profiles`,
 * AND unfinalized `auth.users` who signed up with `account_type = 'business_partner'` before
 * email confirmation so no newly registered partner ever disappears), enriched with private KYC
 * document checklists, partner products, real `sf_audit_events` logs, and Approval Mode config.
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

  try {
    const [
      partnersRes,
      profilesRes,
      productsRes,
      auditRes,
      docsRes,
      bankRes,
      authUsersRes,
      featureBundle,
    ] = await Promise.all([
      supabaseAdmin
        .from("sf_partners")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("sf_profiles")
        .select("user_id, full_name, business_name, role, is_active, created_at")
        .eq("role", "business_partner")
        .order("created_at", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("products")
        .select(
          "id, name, price, stock, category, image_url, owner_id, is_active, approval_status, approval_notes, commission_rate_pct, created_at, deleted_at"
        )
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(500),
      // FIXED: Aligned strictly with actual public.sf_audit_events columns!
      supabaseAdmin
        .from("sf_audit_events")
        .select("id, user_id, event_type, route, details, ip_address, created_at")
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseAdmin
        .from("sf_partner_documents")
        .select(
          "id, partner_id, partner_user_id, document_type, is_mandatory, original_filename, mime_type, file_size_bytes, masked_reference, verification_status, admin_notes, rejection_reason, reviewed_at, created_at, updated_at"
        )
        .order("updated_at", { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from("sf_partner_bank_accounts")
        .select(
          "partner_id, partner_user_id, account_holder_name, bank_name, ifsc_code, masked_account_number, account_last4, account_type, upi_id, verification_status, updated_at"
        )
        .limit(500),
      supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }).catch(() => ({
        data: { users: [] },
        error: null,
      })),
      getFeatureControls({ bypassCache: true }),
    ]);

    const migrationPending = isMissingRelationOrColumnError(partnersRes.error);
    const docsMigrationPending = isMissingRelationOrColumnError(docsRes.error);
    const bankByUser = new Map<string, Record<string, unknown>>();
    if (!bankRes.error && Array.isArray(bankRes.data)) {
      for (const b of bankRes.data as Array<Record<string, unknown>>) {
        const uid = String(b.partner_user_id || "");
        if (uid) bankByUser.set(uid, b);
      }
    }

    const partnerRows =
      !partnersRes.error && Array.isArray(partnersRes.data)
        ? (partnersRes.data as Array<Record<string, unknown>>)
        : [];

    // Index private KYC documents by partner_user_id
    const docsByUser = new Map<string, Array<Record<string, unknown>>>();
    if (!docsRes.error && Array.isArray(docsRes.data)) {
      for (const doc of docsRes.data as Array<Record<string, unknown>>) {
        const uid = String(doc.partner_user_id || "");
        if (!uid) continue;
        const list = docsByUser.get(uid) || [];
        list.push(doc);
        docsByUser.set(uid, list);
      }
    }

    const existingUserIds = new Set(
      partnerRows.map((p) => String(p.user_id || "")).filter(Boolean)
    );
    const legacyProfiles =
      !profilesRes.error && Array.isArray(profilesRes.data)
        ? (profilesRes.data as Array<Record<string, unknown>>)
        : [];

    const mergedPartners: Array<Record<string, unknown>> = [...partnerRows];

    // 1. Merge legacy sf_profiles business partners who lack an sf_partners record
    for (const prof of legacyProfiles) {
      const uid = String(prof.user_id || "");
      if (!uid || existingUserIds.has(uid)) continue;
      existingUserIds.add(uid);
      mergedPartners.push({
        id: `profile:${uid}`,
        user_id: uid,
        business_name: String(prof.business_name || prof.full_name || "Business Partner"),
        owner_name: String(prof.full_name || "Partner Owner"),
        mobile: "",
        email: "",
        address: "",
        state: "Andhra Pradesh",
        district: "",
        pincode: "",
        food_type: "",
        description: "",
        verification_details: {},
        status: prof.is_active === true ? "approved" : "pending_approval",
        approval_method: "manual",
        allow_login: prof.is_active === true,
        allow_document_submission: true,
        allow_product_submission: prof.is_active === true,
        allow_product_sales: false,
        allow_settlements: false,
        commission_rate_pct: null,
        permitted_category_slugs: [],
        admin_notes: null,
        correction_notes: null,
        rejection_reason: null,
        created_at: prof.created_at ?? null,
        is_legacy_profile_only: true,
      });
    }

    // 2. Recover unfinalized email-confirmation signups (`account_type = 'business_partner'`)
    //    so newly registered Business Partners NEVER vanish before completing email confirmation!
    const authUsers = authUsersRes?.data?.users || [];
    for (const u of authUsers) {
      const meta = (u.user_metadata || {}) as Record<string, unknown>;
      if (String(meta.account_type || "").toLowerCase() !== "business_partner") continue;
      if (!u.id || existingUserIds.has(u.id)) continue;
      existingUserIds.add(u.id);
      mergedPartners.push({
        id: `unfinalized:${u.id}`,
        user_id: u.id,
        business_name: String(meta.business_name || meta.full_name || "New Partner Applicant"),
        owner_name: String(meta.full_name || "Applicant"),
        mobile: String(meta.phone || ""),
        email: String(u.email || ""),
        address: String(meta.address || ""),
        state: String(meta.state || "Andhra Pradesh"),
        district: String(meta.district || meta.city || ""),
        pincode: String(meta.pincode || ""),
        food_type: String(meta.partner_food_type || ""),
        description: String(meta.product_description || ""),
        fssai_number: String(meta.fssai_status_or_number || "") || null,
        gst_number: String(meta.gst_number || "") || null,
        verification_details: {
          email_confirmed: Boolean(u.email_confirmed_at),
          recovered_from_signup_metadata: true,
        },
        status: "pending_approval",
        approval_method: "manual",
        allow_login: false,
        allow_document_submission: true,
        allow_product_submission: false,
        allow_product_sales: false,
        allow_settlements: false,
        commission_rate_pct: null,
        permitted_category_slugs: [],
        admin_notes: u.email_confirmed_at
          ? "Email confirmed; awaiting partner application finalization or Admin approval."
          : "Applicant signed up and email verification is still pending.",
        correction_notes: null,
        rejection_reason: null,
        created_at: u.created_at ?? null,
        is_unfinalized_signup: true,
        email_confirmed: Boolean(u.email_confirmed_at),
      });
    }

    // Enrich each partner with structured 5-document KYC summary
    const enrichedPartners = mergedPartners.map((partner) => {
      const uid = String(partner.user_id || "");
      const docs = docsByUser.get(uid) || [];
      const docMap = new Map(docs.map((d) => [String(d.document_type), d]));

      const documentChecklist = PARTNER_DOCUMENT_DEFINITIONS.map((def) => {
        const uploaded = docMap.get(def.type);
        return {
          document_type: def.type,
          label: def.shortLabel,
          mandatory: def.mandatory,
          id: uploaded ? String(uploaded.id) : null,
          original_filename: uploaded ? String(uploaded.original_filename || "") : null,
          mime_type: uploaded ? String(uploaded.mime_type || "") : null,
          file_size_bytes: uploaded ? Number(uploaded.file_size_bytes || 0) : 0,
          masked_reference: uploaded?.masked_reference ? String(uploaded.masked_reference) : null,
          verification_status: uploaded
            ? String(uploaded.verification_status || "uploaded")
            : "not_uploaded",
          admin_notes: uploaded?.admin_notes ? String(uploaded.admin_notes) : null,
          rejection_reason: uploaded?.rejection_reason ? String(uploaded.rejection_reason) : null,
          updated_at: uploaded?.updated_at ? String(uploaded.updated_at) : null,
        };
      });

      const mandatoryUploadedCount = MANDATORY_PARTNER_DOCUMENT_TYPES.filter((reqType) => {
        const item = docMap.get(reqType);
        return item && String(item.verification_status) !== "rejected";
      }).length;

      const mandatoryVerifiedCount = MANDATORY_PARTNER_DOCUMENT_TYPES.filter((reqType) => {
        const item = docMap.get(reqType);
        return item && String(item.verification_status) === "verified";
      }).length;

      const bankRow = bankByUser.get(uid) || null;
      return {
        ...partner,
        user_id: uid,
        seller_code:
          typeof partner.seller_code === "string" && partner.seller_code.trim()
            ? partner.seller_code.trim()
            : `SF-SLR-${String(partner.id || uid).replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}`,
        pricing_model:
          partner.pricing_model === "admin_final_price" ? "admin_final_price" : "commission",
        onboarding_source:
          partner.onboarding_source === "admin_created" ? "admin_created" : "self_registered",
        bankSummary: bankRow
          ? {
              account_holder_name: String(bankRow.account_holder_name || ""),
              bank_name: String(bankRow.bank_name || ""),
              ifsc_code: String(bankRow.ifsc_code || ""),
              masked_account_number: String(bankRow.masked_account_number || ""),
              account_last4: String(bankRow.account_last4 || ""),
              account_type: String(bankRow.account_type || "current"),
              upi_id: bankRow.upi_id ? String(bankRow.upi_id) : null,
              verification_status: String(bankRow.verification_status || "pending"),
            }
          : null,
        allow_document_submission: partner.allow_document_submission !== false,
        approval_method: String(partner.approval_method || "manual"),
        documentChecklist,
        kycSummary: {
          mandatoryTotal: MANDATORY_PARTNER_DOCUMENT_TYPES.length,
          mandatoryUploaded: mandatoryUploadedCount,
          mandatoryVerified: mandatoryVerifiedCount,
          totalUploaded: docs.length,
          allMandatoryUploaded: mandatoryUploadedCount === MANDATORY_PARTNER_DOCUMENT_TYPES.length,
          allMandatoryVerified: mandatoryVerifiedCount === MANDATORY_PARTNER_DOCUMENT_TYPES.length,
        },
      };
    });

    // Fetch partner products (graceful fallback if approval_status column not yet migrated)
    let allProducts: Array<Record<string, unknown>> = [];
    if (!productsRes.error && Array.isArray(productsRes.data)) {
      allProducts = productsRes.data as Array<Record<string, unknown>>;
    } else if (isMissingRelationOrColumnError(productsRes.error)) {
      const fallbackProd = await supabaseAdmin
        .from("products")
        .select(
          "id, name, price, stock, category, image_url, owner_id, is_active, created_at, deleted_at"
        )
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(500);
      if (!fallbackProd.error && Array.isArray(fallbackProd.data)) {
        allProducts = (fallbackProd.data as Array<Record<string, unknown>>).map((row) => ({
          ...row,
          approval_status: row.is_active === true ? "approved" : "pending_approval",
          approval_notes: null,
          commission_rate_pct: null,
        }));
      }
    }

    const partnerUserIds = new Set(
      enrichedPartners.map((p) => String(p.user_id || "")).filter(Boolean)
    );
    const partnerProducts = allProducts.filter(
      (prod) =>
        (prod.owner_id && partnerUserIds.has(String(prod.owner_id))) ||
        String(prod.approval_status || "") === "pending_approval" ||
        String(prod.approval_status || "") === "rejected"
    );

    // Filter real sf_audit_events for partner/product/document activity
    const auditLogs =
      !auditRes.error && Array.isArray(auditRes.data)
        ? auditRes.data
            .filter((row) => {
              const evType = String(row.event_type || "").toLowerCase();
              const route = String(row.route || "").toLowerCase();
              const d =
                row.details && typeof row.details === "object"
                  ? (row.details as Record<string, unknown>)
                  : {};
              const entityType = String(d.entity_type || "").toLowerCase();
              return (
                evType.includes("partner") ||
                evType.includes("document") ||
                route.includes("partner") ||
                entityType === "sf_partners" ||
                entityType === "sf_partner_documents" ||
                entityType === "partner_product_approval"
              );
            })
            .slice(0, 60)
            .map((row) => {
              const d = sanitizeAuditDetails(row.details || {});
              return {
                id: String(row.id),
                actor_email: typeof d.actor_email === "string" ? d.actor_email : null,
                action: String(row.event_type || "partner_event"),
                entity_type: typeof d.entity_type === "string" ? d.entity_type : "sf_partners",
                entity_id:
                  typeof d.entity_id === "string"
                    ? d.entity_id
                    : row.user_id
                      ? String(row.user_id)
                      : null,
                summary: typeof d.summary === "string" ? d.summary : null,
                details: d,
                created_at: String(row.created_at),
              };
            })
        : [];

    return NextResponse.json(
      {
        success: true,
        partners: enrichedPartners,
        partnerProducts,
        auditLogs,
        partnerAutoApprovalEnabled: featureBundle.map.partner_auto_approval_enabled === true,
        migrationPending,
        docsMigrationPending,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("ADMIN PARTNERS GET ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to load business partners." },
      { status: 500, headers: NO_STORE }
    );
  }
}

/**
 * POST /api/admin/partners
 * Admin-Created Seller Account Workflow (Phase 1 — Part 4).
 *
 * Security Guarantees:
 * - Admin-only (`requireAdmin`), never trusts client-supplied `user_id` or `role`.
 * - Generates a unique `seller_code` (SF-SLR-*).
 * - Prevents duplicate mobile/email Seller identities.
 * - Safely upgrades an existing Customer (`retail`) to `business_partner` without
 *   creating a duplicate Auth identity, while strictly blocking accidental Admin overwrites.
 * - NEVER generates or exposes a permanent password to Admin; sends a secure
 *   account invitation / password-setup link so the Seller sets their own password.
 * - Starts with `allow_product_sales = false` and `allow_settlements = false`
 *   until KYC & Admin approval are completed.
 */
export async function POST(request: Request) {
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

  try {
    const rawBody = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!rawBody) {
      return NextResponse.json(
        { success: false, error: "Invalid seller creation payload." },
        { status: 400, headers: NO_STORE }
      );
    }

    const validation = validateAdminSellerInput(rawBody);
    if (!validation.ok) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: 400, headers: NO_STORE }
      );
    }

    const input = validation.data;
    const nowIso = new Date().toISOString();

    // 1. Check duplicate Seller email or mobile in sf_partners
    const [dupEmailRes, dupMobileRes] = await Promise.all([
      supabaseAdmin
        .from("sf_partners")
        .select("id, user_id, email, business_name, status")
        .ilike("email", input.email)
        .maybeSingle(),
      supabaseAdmin
        .from("sf_partners")
        .select("id, user_id, mobile, business_name, status")
        .eq("mobile", input.mobile)
        .maybeSingle(),
    ]);

    if (!dupEmailRes.error && dupEmailRes.data) {
      return NextResponse.json(
        {
          success: false,
          error: `A Seller account (${dupEmailRes.data.business_name}) already exists with email ${input.email}.`,
        },
        { status: 409, headers: NO_STORE }
      );
    }

    if (!dupMobileRes.error && dupMobileRes.data) {
      return NextResponse.json(
        {
          success: false,
          error: `A Seller account (${dupMobileRes.data.business_name}) already exists with mobile number ${input.mobile}.`,
        },
        { status: 409, headers: NO_STORE }
      );
    }

    // 2. Check existing Supabase Auth user by email (safe Customer upgrade vs Admin protection)
    const usersListRes = await supabaseAdmin.auth.admin
      .listUsers({ page: 1, perPage: 1000 })
      .catch(() => ({ data: { users: [] }, error: null }));

    const matchedAuthUser = (usersListRes?.data?.users || []).find(
      (u) => String(u.email || "").trim().toLowerCase() === input.email
    );

    let sellerUserId: string;
    let upgradedFromCustomer = false;
    let invitationDelivered = false;
    let invitationMethod: "supabase_invite" | "email_reset_link" | "existing_account_notified" | "pending_email_config" =
      "pending_email_config";

    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.swamyfoods.co.in").replace(
      /\/+$/,
      ""
    );

    if (matchedAuthUser) {
      const { data: existingProfile } = await supabaseAdmin
        .from("sf_profiles")
        .select("user_id, role, is_active")
        .eq("user_id", matchedAuthUser.id)
        .maybeSingle();

      const upgradeCheck = evaluateExistingAccountUpgrade(existingProfile?.role ?? null);
      if (!upgradeCheck.allowed) {
        return NextResponse.json(
          { success: false, error: upgradeCheck.error || "Cannot convert this account." },
          { status: 409, headers: NO_STORE }
        );
      }

      sellerUserId = matchedAuthUser.id;
      upgradedFromCustomer = upgradeCheck.mode === "upgrade_customer";

      // Upgrade existing retail Customer cleanly to business_partner without duplicating auth identity
      const { error: profErr } = await supabaseAdmin
        .from("sf_profiles")
        .upsert(
          {
            user_id: sellerUserId,
            full_name: input.owner_name,
            business_name: input.business_name,
            role: "business_partner",
            is_active: false, // Activated once Admin approves after KYC review
            updated_at: nowIso,
          },
          { onConflict: "user_id" }
        );

      if (profErr) {
        return NextResponse.json(
          { success: false, error: "Could not update user profile to Business Partner role." },
          { status: 503, headers: NO_STORE }
        );
      }

      if (input.send_invitation) {
        const mailRes = await dispatchNotification({
          eventType: "partner_application_submitted",
          userId: sellerUserId,
          recipientEmail: input.email,
          subject: "SWAMY FOODS — Your Seller Account Has Been Created",
          bodyText: `Namaste ${input.owner_name},\n\nSWAMY FOODS Admin has upgraded your account (${input.business_name}) to a Business Partner Seller profile.\n\nSign in using your existing credentials at ${siteUrl}/partner-login once your KYC documents and approval are finalized.`,
          metadata: { onboarding_source: "admin_created", upgraded_from_customer: true },
        }).catch(() => null);
        invitationDelivered = mailRes?.status === "sent";
        invitationMethod = invitationDelivered ? "existing_account_notified" : "pending_email_config";
      }
    } else {
      // Create brand new Auth user via secure Invite flow (NEVER creates or exposes a permanent password)
      const inviteRes = await supabaseAdmin.auth.admin.inviteUserByEmail(input.email, {
        redirectTo: `${siteUrl}/reset-password`,
        data: {
          full_name: input.owner_name,
          business_name: input.business_name,
          phone: input.mobile,
          account_type: "business_partner",
          onboarding_source: "admin_created",
        },
      });

      if (!inviteRes.error && inviteRes.data?.user?.id) {
        sellerUserId = inviteRes.data.user.id;
        invitationDelivered = true;
        invitationMethod = "supabase_invite";
      } else {
        // Safe fallback if Supabase SMTP invite rate-limited/disabled: create passwordless unconfirmed user + generate recovery/invite link sent via Resend
        const createdRes = await supabaseAdmin.auth.admin.createUser({
          email: input.email,
          email_confirm: false,
          user_metadata: {
            full_name: input.owner_name,
            business_name: input.business_name,
            phone: input.mobile,
            account_type: "business_partner",
            onboarding_source: "admin_created",
          },
        });

        if (createdRes.error || !createdRes.data?.user?.id) {
          return NextResponse.json(
            {
              success: false,
              error:
                createdRes.error?.message ||
                inviteRes.error?.message ||
                "Could not provision Seller login identity in Supabase Auth.",
            },
            { status: 400, headers: NO_STORE }
          );
        }

        sellerUserId = createdRes.data.user.id;

        if (input.send_invitation) {
          const linkRes = await supabaseAdmin.auth.admin
            .generateLink({
              type: "recovery",
              email: input.email,
              options: { redirectTo: `${siteUrl}/reset-password` },
            })
            .catch(() => null);

          const actionLink = linkRes?.data?.properties?.action_link || `${siteUrl}/forgot-password`;
          const mailRes = await dispatchNotification({
            eventType: "partner_application_submitted",
            userId: sellerUserId,
            recipientEmail: input.email,
            subject: "SWAMY FOODS — Set Up Your Seller Account Password",
            bodyText: `Namaste ${input.owner_name},\n\nSWAMY FOODS Admin has created your Seller account for "${input.business_name}".\n\nPlease use this secure link to set your own password:\n${actionLink}\n\nNote: For your security, Admin never sees or stores your password.`,
            metadata: { onboarding_source: "admin_created" },
          }).catch(() => null);
          invitationDelivered = mailRes?.status === "sent";
          invitationMethod = invitationDelivered ? "email_reset_link" : "pending_email_config";
        }
      }

      // Provision sf_profiles strictly server-side as business_partner (inactive until KYC/approval)
      await supabaseAdmin.from("sf_profiles").upsert(
        {
          user_id: sellerUserId,
          full_name: input.owner_name,
          business_name: input.business_name,
          role: "business_partner",
          is_active: false,
          updated_at: nowIso,
        },
        { onConflict: "user_id" }
      );
    }

    // 3. Insert Seller record into public.sf_partners with unique Seller ID
    const sellerCode = generateUniqueSellerCode();
    const verificationDetails: Record<string, unknown> = {
      onboarding_source: "admin_created",
      upgraded_from_customer: upgradedFromCustomer,
      invitation_method: invitationMethod,
      aadhaar_masked_ref: input.aadhaar_masked_ref,
      aadhaar_status: input.aadhaar_status,
      pan_masked_ref: input.pan_masked_ref,
      pan_status: input.pan_status,
      shop_licence_number: input.shop_licence_number,
    };

    const fullPartnerRow: Record<string, unknown> = {
      user_id: sellerUserId,
      seller_code: sellerCode,
      business_name: input.business_name,
      owner_name: input.owner_name,
      mobile: input.mobile,
      email: input.email,
      address: input.address,
      state: input.state,
      district: input.district,
      pincode: input.pincode,
      business_category: input.business_category,
      food_type: input.food_type,
      description: input.description,
      shop_licence_number: input.shop_licence_number,
      gst_number: input.gst_number,
      fssai_number: input.fssai_number,
      pricing_model: input.pricing_model,
      commission_rate_pct: input.commission_rate_pct,
      commission_agreement_notes: input.commission_agreement_notes,
      payout_agreement_notes: input.payout_agreement_notes,
      admin_notes: input.admin_notes,
      verification_details: verificationDetails,
      onboarding_source: "admin_created",
      created_by_admin_id: auth.user.id,
      invite_sent_at: input.send_invitation ? nowIso : null,
      invite_count: input.send_invitation ? 1 : 0,
      status: "pending_approval",
      approval_method: "manual",
      allow_login: false,
      allow_document_submission: true,
      allow_product_submission: false,
      allow_product_sales: false,
      allow_settlements: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    let insertRes = await supabaseAdmin
      .from("sf_partners")
      .insert(fullPartnerRow)
      .select("*")
      .single();

    let schemaWarning: string | undefined;
    if (insertRes.error && isMissingRelationOrColumnError(insertRes.error)) {
      // Fallback when Phase 1 additive columns are pending migration
      const basePartnerRow = {
        user_id: sellerUserId,
        business_name: input.business_name,
        owner_name: input.owner_name,
        mobile: input.mobile,
        email: input.email,
        address: input.address,
        state: input.state,
        district: input.district,
        pincode: input.pincode,
        food_type: input.food_type,
        description: input.description,
        commission_rate_pct: input.commission_rate_pct,
        admin_notes: input.admin_notes,
        verification_details: {
          ...verificationDetails,
          seller_code: sellerCode,
          pricing_model: input.pricing_model,
          business_category: input.business_category,
          commission_agreement_notes: input.commission_agreement_notes,
          payout_agreement_notes: input.payout_agreement_notes,
        },
        status: "pending_approval",
        allow_login: false,
        allow_product_submission: false,
        allow_product_sales: false,
        allow_settlements: false,
      };
      insertRes = await supabaseAdmin
        .from("sf_partners")
        .insert(basePartnerRow)
        .select("*")
        .single();
      schemaWarning =
        "Seller created, but Phase 1 SQL migration (20261204_phase1_admin_sellers_products_bulk_import.sql) should be applied for dedicated seller_code and restricted bank columns.";
    }

    if (insertRes.error || !insertRes.data) {
      return NextResponse.json(
        {
          success: false,
          error: insertRes.error?.message || "Failed to save Seller profile.",
        },
        { status: 503, headers: NO_STORE }
      );
    }

    const createdPartner = insertRes.data as Record<string, unknown>;

    // 4. Store restricted masked bank details in sf_partner_bank_accounts if provided
    if (input.bank_details && createdPartner.id) {
      const bankErr = await supabaseAdmin.from("sf_partner_bank_accounts").upsert(
        {
          partner_id: String(createdPartner.id),
          partner_user_id: sellerUserId,
          account_holder_name: input.bank_details.account_holder_name,
          bank_name: input.bank_details.bank_name,
          ifsc_code: input.bank_details.ifsc_code,
          masked_account_number: input.bank_details.masked_account_number,
          account_last4: input.bank_details.account_last4,
          account_type: input.bank_details.account_type,
          upi_id: input.bank_details.upi_id,
          verification_status: "pending",
          updated_by: auth.user.id,
          updated_at: nowIso,
        },
        { onConflict: "partner_id" }
      );
      if (bankErr.error && isMissingRelationOrColumnError(bankErr.error)) {
        schemaWarning =
          schemaWarning ||
          "Bank details table (sf_partner_bank_accounts) is pending Phase 1 SQL migration.";
      }
    }

    // 5. Immutable activity & audit log (strictly redacted, never logs passwords/full bank numbers)
    await logPartnerActivity({
      partnerUserId: sellerUserId,
      partnerId: String(createdPartner.id),
      actorUserId: auth.user.id,
      actorRole: "admin",
      actorEmail: auth.user.email ?? null,
      eventType: "partner_admin_created",
      entityType: "sf_partners",
      entityId: String(createdPartner.id),
      summary: `Admin created Seller account ${sellerCode} (${input.business_name})${
        upgradedFromCustomer ? " by upgrading existing Customer identity" : ""
      }`,
      details: {
        seller_code: sellerCode,
        business_name: input.business_name,
        pricing_model: input.pricing_model,
        commission_rate_pct: input.commission_rate_pct,
        upgraded_from_customer: upgradedFromCustomer,
        invitation_delivered: invitationDelivered,
        invitation_method: invitationMethod,
        bank_last4: input.bank_details?.account_last4 ?? null,
        created_at: nowIso,
      },
      route: "/api/admin/partners",
      ipAddress: extractRequestIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    void notifySellerRegistrationWhatsapp({
      partnerUserId: sellerUserId,
      sellerPhone: input.mobile,
      ownerName: input.owner_name,
      businessName: input.business_name,
      sellerCode,
      status: "admin_created",
    }).catch(() => {});

    return NextResponse.json(
      {
        success: true,
        partner: {
          ...createdPartner,
          seller_code: sellerCode,
        },
        sellerCode,
        upgradedFromCustomer,
        invitationDelivered,
        invitationMethod,
        warning: schemaWarning,
        message: `Seller ${sellerCode} (${input.business_name}) created successfully. KYC & Admin approval are required before live selling.`,
      },
      { status: 201, headers: NO_STORE }
    );
  } catch (err) {
    console.error("ADMIN PARTNERS POST ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to create Seller account." },
      { status: 500, headers: NO_STORE }
    );
  }
}

/**
 * PATCH /api/admin/partners
 * Supports:
 * 1) `target: "product"` — Approve, reject, suspend, or set commission % on a partner product.
 * 2) `target: "resend_invite"` — Securely resend password setup / invite email to a Seller (never exposes passwords).
 * 3) `target: "edit_seller"` — Edit Seller details, agreements, and restricted masked bank info with audit history.
 * 4) `target: "partner"` (default) — Approve, reject, request correction, suspend, reactivate,
 *    toggle independent per-partner flags (`allow_login`, `allow_document_submission`,
 *    `allow_product_submission`, `allow_product_sales`, `allow_settlements`), commission override,
 *    and permitted categories.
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

  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json(
        { success: false, error: "Invalid request payload." },
        { status: 400, headers: NO_STORE }
      );
    }

    const target = String(body.target || "partner").trim().toLowerCase();
    const nowIso = new Date().toISOString();

    // -------------------------------------------------------------------------
    // MODE A0: Resend Seller Invitation (passwordless secure setup link)
    // -------------------------------------------------------------------------
    if (target === "resend_invite") {
      const partnerId = String(body.partner_id || "").trim();
      const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";

      if (!partnerId && !userId) {
        return NextResponse.json(
          { success: false, error: "Partner ID is required to resend invitation." },
          { status: 400, headers: NO_STORE }
        );
      }

      const lookup = partnerId && !partnerId.includes(":")
        ? await supabaseAdmin.from("sf_partners").select("*").eq("id", partnerId).maybeSingle()
        : await supabaseAdmin.from("sf_partners").select("*").eq("user_id", userId).maybeSingle();

      const partnerRec = lookup.data as Record<string, unknown> | null;
      if (!partnerRec || !partnerRec.email) {
        return NextResponse.json(
          { success: false, error: "Seller record with valid email not found." },
          { status: 404, headers: NO_STORE }
        );
      }

      const targetEmail = String(partnerRec.email).trim().toLowerCase();
      const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.swamyfoods.co.in").replace(
        /\/+$/,
        ""
      );

      let sent = false;
      let method = "pending_email_config";

      const inviteTry = await supabaseAdmin.auth.admin
        .inviteUserByEmail(targetEmail, {
          redirectTo: `${siteUrl}/reset-password`,
        })
        .catch(() => ({ data: null, error: { message: "invite failed" } }));

      if (!inviteTry.error) {
        sent = true;
        method = "supabase_invite";
      } else {
        const linkRes = await supabaseAdmin.auth.admin
          .generateLink({
            type: "recovery",
            email: targetEmail,
            options: { redirectTo: `${siteUrl}/reset-password` },
          })
          .catch(() => null);
        const actionLink = linkRes?.data?.properties?.action_link || `${siteUrl}/forgot-password`;
        const mailRes = await dispatchNotification({
          eventType: "partner_application_submitted",
          userId: partnerRec.user_id ? String(partnerRec.user_id) : null,
          recipientEmail: targetEmail,
          subject: "SWAMY FOODS — Seller Account Invitation & Password Setup",
          bodyText: `Namaste ${String(partnerRec.owner_name || "Seller")},\n\nSWAMY FOODS Admin has resent your Seller account invitation for "${String(partnerRec.business_name || "")}".\n\nUse this secure link to set your own password:\n${actionLink}`,
          metadata: { partner_id: String(partnerRec.id), action: "resend_invite" },
        }).catch(() => null);
        sent = mailRes?.status === "sent";
        method = sent ? "email_reset_link" : "pending_email_config";
      }

      const nextCount = Number(partnerRec.invite_count || 0) + 1;
      await supabaseAdmin
        .from("sf_partners")
        .update({ invite_sent_at: nowIso, invite_count: nextCount, updated_at: nowIso })
        .eq("id", String(partnerRec.id))
        .then(() => {});

      if (partnerRec.user_id) {
        await logPartnerActivity({
          partnerUserId: String(partnerRec.user_id),
          partnerId: String(partnerRec.id),
          actorUserId: auth.user.id,
          actorRole: "admin",
          actorEmail: auth.user.email ?? null,
          eventType: "partner_invite_resent",
          entityType: "sf_partners",
          entityId: String(partnerRec.id),
          summary: `Admin resent account invitation to ${String(partnerRec.business_name || targetEmail)}`,
          details: { invitation_delivered: sent, method, invite_count: nextCount, updated_at: nowIso },
          route: "/api/admin/partners",
          ipAddress: extractRequestIp(request),
          userAgent: request.headers.get("user-agent"),
        });
      }

      return NextResponse.json(
        {
          success: true,
          invitationDelivered: sent,
          method,
          message: sent
            ? `Secure invitation link sent to ${targetEmail}.`
            : `Invitation recorded. Configure RESEND_API_KEY or Supabase SMTP to deliver emails automatically.`,
        },
        { headers: NO_STORE }
      );
    }

    // -------------------------------------------------------------------------
    // MODE A1: Edit Seller Profile, Agreements & Restricted Bank Details
    // -------------------------------------------------------------------------
    if (target === "edit_seller") {
      const partnerId = String(body.partner_id || "").trim();
      if (!partnerId || partnerId.includes(":")) {
        return NextResponse.json(
          { success: false, error: "Valid Seller ID is required to edit Seller details." },
          { status: 400, headers: NO_STORE }
        );
      }

      const validation = validateAdminSellerInput(body, { isEdit: true });
      if (!validation.ok) {
        return NextResponse.json(
          { success: false, error: validation.error },
          { status: 400, headers: NO_STORE }
        );
      }
      const input = validation.data;

      const { data: beforeRow } = await supabaseAdmin
        .from("sf_partners")
        .select("*")
        .eq("id", partnerId)
        .maybeSingle();

      if (!beforeRow) {
        return NextResponse.json(
          { success: false, error: "Seller record not found." },
          { status: 404, headers: NO_STORE }
        );
      }

      const updateFields: Record<string, unknown> = {
        owner_name: input.owner_name,
        business_name: input.business_name,
        mobile: input.mobile,
        address: input.address,
        state: input.state,
        district: input.district,
        pincode: input.pincode,
        business_category: input.business_category,
        food_type: input.food_type,
        description: input.description,
        shop_licence_number: input.shop_licence_number,
        gst_number: input.gst_number,
        fssai_number: input.fssai_number,
        pricing_model: input.pricing_model,
        commission_rate_pct: input.commission_rate_pct,
        commission_agreement_notes: input.commission_agreement_notes,
        payout_agreement_notes: input.payout_agreement_notes,
        admin_notes: input.admin_notes,
        updated_at: nowIso,
      };

      let editRes = await supabaseAdmin
        .from("sf_partners")
        .update(updateFields)
        .eq("id", partnerId)
        .select("*")
        .single();

      if (editRes.error && isMissingRelationOrColumnError(editRes.error)) {
        editRes = await supabaseAdmin
          .from("sf_partners")
          .update({
            owner_name: input.owner_name,
            business_name: input.business_name,
            mobile: input.mobile,
            address: input.address,
            state: input.state,
            district: input.district,
            pincode: input.pincode,
            food_type: input.food_type,
            description: input.description,
            commission_rate_pct: input.commission_rate_pct,
            admin_notes: input.admin_notes,
            updated_at: nowIso,
          })
          .eq("id", partnerId)
          .select("*")
          .single();
      }

      if (editRes.error) {
        console.error("[ADMIN PARTNERS PATCH] Seller update failed:", editRes.error.message);
        return NextResponse.json(
          { success: false, error: "Failed to update Seller details." },
          { status: 503, headers: NO_STORE }
        );
      }

      if (input.bank_details && beforeRow.user_id) {
        await supabaseAdmin
          .from("sf_partner_bank_accounts")
          .upsert(
            {
              partner_id: partnerId,
              partner_user_id: String(beforeRow.user_id),
              account_holder_name: input.bank_details.account_holder_name,
              bank_name: input.bank_details.bank_name,
              ifsc_code: input.bank_details.ifsc_code,
              masked_account_number: input.bank_details.masked_account_number,
              account_last4: input.bank_details.account_last4,
              account_type: input.bank_details.account_type,
              upi_id: input.bank_details.upi_id,
              updated_by: auth.user.id,
              updated_at: nowIso,
            },
            { onConflict: "partner_id" }
          )
          .then(() => {});
      }

      if (beforeRow.user_id) {
        await logPartnerActivity({
          partnerUserId: String(beforeRow.user_id),
          partnerId,
          actorUserId: auth.user.id,
          actorRole: "admin",
          actorEmail: auth.user.email ?? null,
          eventType: "partner_details_edited",
          entityType: "sf_partners",
          entityId: partnerId,
          summary: `Admin updated Seller details for ${input.business_name}`,
          details: {
            before: {
              business_name: beforeRow.business_name,
              pricing_model: beforeRow.pricing_model ?? "commission",
              commission_rate_pct: beforeRow.commission_rate_pct,
            },
            after: {
              business_name: input.business_name,
              pricing_model: input.pricing_model,
              commission_rate_pct: input.commission_rate_pct,
              bank_updated: Boolean(input.bank_details),
            },
            updated_at: nowIso,
          },
          route: "/api/admin/partners",
          ipAddress: extractRequestIp(request),
          userAgent: request.headers.get("user-agent"),
        });
      }

      return NextResponse.json(
        { success: true, partner: editRes.data, message: `Updated ${input.business_name}.` },
        { headers: NO_STORE }
      );
    }

    // -------------------------------------------------------------------------
    // MODE A: Partner Product Approval / Rejection / Suspension
    // -------------------------------------------------------------------------
    if (target === "product") {
      const productId = String(body.product_id || "").trim();
      const approvalStatus = String(body.approval_status || "").trim().toLowerCase();
      const approvalNotes =
        typeof body.approval_notes === "string"
          ? body.approval_notes.trim().slice(0, 500)
          : null;

      if (!productId) {
        return NextResponse.json(
          { success: false, error: "Product ID is required." },
          { status: 400, headers: NO_STORE }
        );
      }
      if (!VALID_PRODUCT_APPROVAL_STATUSES.has(approvalStatus)) {
        return NextResponse.json(
          {
            success: false,
            error: "Approval status must be approved, pending_approval, rejected, or suspended.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      const updateFields: Record<string, unknown> = {
        approval_status: approvalStatus,
        approval_notes: approvalNotes,
        approved_by: auth.user.id,
        approved_at: approvalStatus === "approved" ? nowIso : null,
        is_active: approvalStatus === "approved",
      };

      if (body.commission_rate_pct !== undefined) {
        if (body.commission_rate_pct === null || body.commission_rate_pct === "") {
          updateFields.commission_rate_pct = null;
        } else {
          const pct = Number(body.commission_rate_pct);
          if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
            return NextResponse.json(
              { success: false, error: "Commission rate must be between 0% and 100%." },
              { status: 400, headers: NO_STORE }
            );
          }
          updateFields.commission_rate_pct = Math.round(pct * 100) / 100;
        }
      }

      let updateRes = await supabaseAdmin
        .from("products")
        .update(updateFields)
        .eq("id", productId)
        .select("id, name, owner_id, is_active, approval_status, approval_notes, commission_rate_pct")
        .maybeSingle();

      if (updateRes.error && isMissingRelationOrColumnError(updateRes.error)) {
        updateRes = await supabaseAdmin
          .from("products")
          .update({ is_active: approvalStatus === "approved" })
          .eq("id", productId)
          .select("id, name, owner_id, is_active")
          .maybeSingle();
      }

      if (updateRes.error) {
        console.error("[ADMIN PARTNERS PATCH] Product approval failed:", updateRes.error.message);
        return NextResponse.json(
          { success: false, error: "Failed to update product approval." },
          { status: 400, headers: NO_STORE }
        );
      }

      const ownerUserId = updateRes.data?.owner_id ? String(updateRes.data.owner_id) : auth.user.id;
      await logPartnerActivity({
        partnerUserId: ownerUserId,
        actorUserId: auth.user.id,
        actorRole: "admin",
        actorEmail: auth.user.email ?? null,
        eventType: `partner_product_${approvalStatus}`,
        entityType: "partner_product_approval",
        entityId: productId,
        summary: `Product "${updateRes.data?.name || productId}" marked as ${approvalStatus}`,
        details: {
          product_id: productId,
          approval_status: approvalStatus,
          approval_notes: approvalNotes,
          updated_at: nowIso,
        },
        route: "/api/admin/partners",
        ipAddress: extractRequestIp(request),
        userAgent: request.headers.get("user-agent"),
      });

      if (updateRes.data?.owner_id) {
        await createPartnerNotification({
          partnerUserId: String(updateRes.data.owner_id),
          category: "product_approval",
          title: `Product ${approvalStatus.replace(/_/g, " ")}: ${String(updateRes.data.name || "Product")}`,
          message:
            approvalNotes ||
            `Your product "${String(updateRes.data.name || "")}" status was updated to ${approvalStatus.replace(/_/g, " ")}.`,
          actionUrl: "/partner",
        });
      }

      return NextResponse.json(
        { success: true, product: updateRes.data },
        { headers: NO_STORE }
      );
    }

    // -------------------------------------------------------------------------
    // MODE B: Business Partner Account Approval, Request Correction & Controls
    // -------------------------------------------------------------------------
    const partnerId = String(body.partner_id || "").trim();
    const userId =
      typeof body.user_id === "string" && body.user_id.trim() ? body.user_id.trim() : null;

    if (!partnerId && !userId) {
      return NextResponse.json(
        { success: false, error: "Partner ID or user ID is required." },
        { status: 400, headers: NO_STORE }
      );
    }

    const patch: Record<string, unknown> = { updated_at: nowIso };
    let nextStatus: PartnerLifecycleStatus | null = null;

    if (typeof body.status === "string" && body.status.trim()) {
      const candidate = body.status.trim().toLowerCase();
      if (!VALID_PARTNER_LIFECYCLE_STATUSES.has(candidate as PartnerLifecycleStatus)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Invalid partner status. Allowed: pending_approval, application_submitted, documents_under_review, correction_required, approved, rejected, suspended.",
          },
          { status: 400, headers: NO_STORE }
        );
      }
      nextStatus = candidate as PartnerLifecycleStatus;
      patch.status = nextStatus;
      patch.reviewed_by = auth.user.id;
      patch.reviewed_at = nowIso;

      if (nextStatus === "approved") {
        patch.approved_by = auth.user.id;
        patch.approved_at = nowIso;
        patch.rejection_reason = null;
        patch.correction_notes = null;
        if (body.allow_login === undefined) patch.allow_login = true;
        if (body.allow_document_submission === undefined) patch.allow_document_submission = true;
        if (body.allow_product_submission === undefined) patch.allow_product_submission = true;
      } else if (nextStatus === "correction_required") {
        // Partner can log in ONLY to view KYC status and re-upload corrected documents;
        // commerce permissions remain strictly disabled.
        if (body.allow_document_submission === undefined) patch.allow_document_submission = true;
        if (body.allow_product_submission === undefined) patch.allow_product_submission = false;
        if (body.allow_product_sales === undefined) patch.allow_product_sales = false;
        if (body.allow_settlements === undefined) patch.allow_settlements = false;
      } else if (nextStatus === "rejected" || nextStatus === "suspended") {
        if (body.allow_login === undefined) patch.allow_login = false;
        if (body.allow_product_submission === undefined) patch.allow_product_submission = false;
        if (body.allow_product_sales === undefined) patch.allow_product_sales = false;
        if (body.allow_settlements === undefined) patch.allow_settlements = false;
      }
    }

    for (const boolKey of [
      "allow_login",
      "allow_document_submission",
      "allow_product_submission",
      "allow_product_sales",
      "allow_settlements",
    ] as const) {
      if (typeof body[boolKey] === "boolean") {
        patch[boolKey] = body[boolKey];
      }
    }

    if (body.commission_rate_pct !== undefined) {
      if (body.commission_rate_pct === null || body.commission_rate_pct === "") {
        patch.commission_rate_pct = null;
      } else {
        const pct = Number(body.commission_rate_pct);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          return NextResponse.json(
            { success: false, error: "Partner commission rate must be between 0% and 100%." },
            { status: 400, headers: NO_STORE }
          );
        }
        patch.commission_rate_pct = Math.round(pct * 100) / 100;
      }
    }

    if (Array.isArray(body.permitted_category_slugs)) {
      patch.permitted_category_slugs = Array.from(
        new Set(
          body.permitted_category_slugs
            .map((s) => String(s || "").trim().toLowerCase())
            .filter(Boolean)
        )
      );
    }

    if (typeof body.admin_notes === "string") {
      patch.admin_notes = body.admin_notes.trim().slice(0, 1000) || null;
    }
    if (typeof body.correction_notes === "string") {
      patch.correction_notes = body.correction_notes.trim().slice(0, 1000) || null;
    }
    if (typeof body.rejection_reason === "string") {
      patch.rejection_reason = body.rejection_reason.trim().slice(0, 600) || null;
    }

    let updatedPartner: Record<string, unknown> | null = null;
    let resolvedUserId = userId;

    const isSyntheticId =
      partnerId.startsWith("profile:") || partnerId.startsWith("unfinalized:");

    if (partnerId && !isSyntheticId) {
      let updateRes = await supabaseAdmin
        .from("sf_partners")
        .update(patch)
        .eq("id", partnerId)
        .select("*")
        .maybeSingle();

      // Graceful fallback if new 20261129 columns are pending migration
      if (updateRes.error && isMissingRelationOrColumnError(updateRes.error)) {
        const legacyPatch: Record<string, unknown> = { ...patch };
        delete legacyPatch.allow_document_submission;
        delete legacyPatch.correction_notes;
        delete legacyPatch.rejection_reason;
        delete legacyPatch.reviewed_by;
        delete legacyPatch.reviewed_at;
        if (
          legacyPatch.status === "correction_required" ||
          legacyPatch.status === "documents_under_review" ||
          legacyPatch.status === "application_submitted"
        ) {
          legacyPatch.status = "pending_approval";
        }
        updateRes = await supabaseAdmin
          .from("sf_partners")
          .update(legacyPatch)
          .eq("id", partnerId)
          .select("*")
          .maybeSingle();
      }

      if (updateRes.error) {
        console.error("[ADMIN PARTNERS PATCH] Status update failed:", updateRes.error.message);
        return NextResponse.json(
          {
            success: false,
            error: isMissingRelationOrColumnError(updateRes.error)
              ? "The sf_partners table is not yet installed. Apply the marketplace migrations in Supabase."
              : "Unable to update partner status.",
          },
          { status: isMissingRelationOrColumnError(updateRes.error) ? 503 : 400, headers: NO_STORE }
        );
      }

      updatedPartner = (updateRes.data as Record<string, unknown>) || null;
      if (updatedPartner?.user_id) {
        resolvedUserId = String(updatedPartner.user_id);
      }
    } else if (isSyntheticId) {
      resolvedUserId = partnerId.replace(/^(profile|unfinalized):/, "");
      // Materialize synthetic/recovered partner into `sf_partners` so Admin actions persist cleanly
      if (resolvedUserId) {
        const { data: authUserWrap } = await supabaseAdmin.auth.admin
          .getUserById(resolvedUserId)
          .catch(() => ({ data: { user: null } }));
        const meta = ((authUserWrap?.user?.user_metadata || {}) as Record<string, unknown>);
        const materializePayload: Record<string, unknown> = {
          user_id: resolvedUserId,
          business_name: String(meta.business_name || meta.full_name || "Business Partner"),
          owner_name: String(meta.full_name || "Partner Owner"),
          mobile: String(meta.phone || ""),
          email: String(authUserWrap?.user?.email || ""),
          address: String(meta.address || ""),
          state: String(meta.state || "Andhra Pradesh"),
          district: String(meta.district || meta.city || ""),
          pincode: String(meta.pincode || ""),
          food_type: String(meta.partner_food_type || ""),
          description: String(meta.product_description || ""),
          status: nextStatus || "pending_approval",
          allow_login: Boolean(patch.allow_login ?? (nextStatus === "approved")),
          allow_product_submission: Boolean(
            patch.allow_product_submission ?? (nextStatus === "approved")
          ),
          allow_product_sales: Boolean(patch.allow_product_sales ?? false),
          allow_settlements: Boolean(patch.allow_settlements ?? false),
          admin_notes: typeof patch.admin_notes === "string" ? patch.admin_notes : null,
          updated_at: nowIso,
        };
        const { data: materialized } = await supabaseAdmin
          .from("sf_partners")
          .upsert(materializePayload, { onConflict: "user_id" })
          .select("*")
          .maybeSingle();
        if (materialized) {
          updatedPartner = materialized as Record<string, unknown>;
        }
      }
    }

    // Keep sf_profiles active status synchronized for login/RLS consistency
    if (resolvedUserId && (patch.status !== undefined || patch.allow_login !== undefined)) {
      const shouldBeActive =
        patch.status === "approved"
          ? patch.allow_login !== false
          : patch.status === "rejected" || patch.status === "suspended"
            ? false
            : typeof patch.allow_login === "boolean"
              ? patch.allow_login
              : undefined;

      if (typeof shouldBeActive === "boolean") {
        await supabaseAdmin
          .from("sf_profiles")
          .upsert(
            {
              user_id: resolvedUserId,
              role: "business_partner",
              is_active: shouldBeActive,
              business_name: updatedPartner?.business_name
                ? String(updatedPartner.business_name)
                : undefined,
              full_name: updatedPartner?.owner_name
                ? String(updatedPartner.owner_name)
                : undefined,
            },
            { onConflict: "user_id" }
          );
      }
    }

    // Keep sf_category_seller_access synchronized if permitted_category_slugs was updated
    if (resolvedUserId && Array.isArray(patch.permitted_category_slugs)) {
      const slugs = patch.permitted_category_slugs as string[];
      await supabaseAdmin
        .from("sf_category_seller_access")
        .delete()
        .eq("seller_user_id", resolvedUserId);

      if (slugs.length > 0) {
        await supabaseAdmin.from("sf_category_seller_access").insert(
          slugs.map((slug) => ({
            category_slug: slug,
            seller_user_id: resolvedUserId,
          }))
        );
      }
    }

    const businessLabel = String(
      updatedPartner?.business_name || partnerId || resolvedUserId || "Partner"
    );

    // Log strictly using real sf_partner_activity_logs + sf_audit_events columns
    if (resolvedUserId) {
      const eventName = nextStatus ? `partner_${nextStatus}` : "partner_controls_updated";
      await logPartnerActivity({
        partnerUserId: resolvedUserId,
        partnerId: updatedPartner?.id ? String(updatedPartner.id) : null,
        actorUserId: auth.user.id,
        actorRole: "admin",
        actorEmail: auth.user.email ?? null,
        eventType: eventName,
        entityType: "sf_partners",
        entityId: updatedPartner?.id ? String(updatedPartner.id) : partnerId || resolvedUserId,
        summary: nextStatus
          ? `Admin updated ${businessLabel} status to ${nextStatus.replace(/_/g, " ")}`
          : `Admin updated permissions/controls for ${businessLabel}`,
        details: {
          partner_id: updatedPartner?.id || partnerId || null,
          changes: patch,
          updated_at: nowIso,
        },
        route: "/api/admin/partners",
        ipAddress: extractRequestIp(request),
        userAgent: request.headers.get("user-agent"),
      });

      // Notify partner on key lifecycle transitions
      if (nextStatus && ["approved", "rejected", "correction_required", "suspended"].includes(nextStatus)) {
        const partnerEmail = updatedPartner?.email ? String(updatedPartner.email) : null;
        const notifTitleMap: Record<string, string> = {
          approved: "Business Partner Application Approved",
          rejected: "Business Partner Application Rejected",
          correction_required: "Action Required: KYC Document Correction Needed",
          suspended: "Business Partner Account Suspended",
        };
        const notifMessageMap: Record<string, string> = {
          approved:
            "Congratulations! Your Business Partner account has been approved by SWAMY FOODS Admin. You can now access the Partner Portal.",
          rejected: `Your Business Partner application was not approved. Reason: ${
            String(patch.rejection_reason || patch.admin_notes || "Does not meet onboarding requirements.")
          }`,
          correction_required: `Please review Admin feedback and re-upload the requested KYC document(s): ${
            String(patch.correction_notes || patch.admin_notes || "Upload clear, valid KYC documents.")
          }`,
          suspended: `Your Business Partner portal access has been temporarily suspended. Note: ${
            String(patch.admin_notes || "Contact SWAMY FOODS Admin support for assistance.")
          }`,
        };

        await Promise.all([
          createPartnerNotification({
            partnerUserId: resolvedUserId,
            category: "kyc_status",
            title: notifTitleMap[nextStatus],
            message: notifMessageMap[nextStatus],
            actionUrl: "/partner",
          }),
          dispatchNotification({
            eventType:
              nextStatus === "approved"
                ? "partner_approved"
                : nextStatus === "rejected"
                  ? "partner_rejected"
                  : nextStatus === "correction_required"
                    ? "partner_correction_requested"
                    : "partner_suspended",
            userId: resolvedUserId,
            recipientEmail: partnerEmail,
            subject: `SWAMY FOODS — ${notifTitleMap[nextStatus]}`,
            bodyText: notifMessageMap[nextStatus],
            metadata: { partner_id: updatedPartner?.id || partnerId, status: nextStatus },
          }).catch(() => {}),
          notifySellerApprovalStatusWhatsapp({
            partnerUserId: resolvedUserId,
            sellerPhone: updatedPartner?.mobile
              ? String(updatedPartner.mobile)
              : null,
            ownerName: updatedPartner?.owner_name
              ? String(updatedPartner.owner_name)
              : null,
            businessName: businessLabel,
            sellerCode: updatedPartner?.seller_code
              ? String(updatedPartner.seller_code)
              : null,
            status: nextStatus as
              | "approved"
              | "rejected"
              | "correction_required"
              | "suspended",
            note: String(
              patch.rejection_reason ||
                patch.correction_notes ||
                patch.admin_notes ||
                ""
            ),
            transitionKey: nowIso.slice(0, 16),
          }).catch(() => {}),
        ]);
      }
    }

    return NextResponse.json(
      {
        success: true,
        partner: updatedPartner,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("ADMIN PARTNERS PATCH ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to update partner settings." },
      { status: 500, headers: NO_STORE }
    );
  }
}
