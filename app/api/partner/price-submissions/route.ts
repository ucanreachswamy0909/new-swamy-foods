import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getRole,
  getVerifiedUser,
  verifyApprovedPartnerRecord,
} from "@/lib/sf-admin-auth";
import { checkFeatureGate } from "@/lib/feature-controls";
import { canSellerUseCategory } from "@/lib/category-permissions";
import { getMarketplacePolicies } from "@/lib/marketplace-policy-controls";
import {
  evaluateSellerApprovalDecision,
  validateSellerPriceSubmission,
  type PriceSubmissionStatus,
} from "@/lib/seller-pricing";
import { resolveCommercialPricingModel } from "@/lib/marketplace-commission";
import {
  createAdminNotification,
  extractRequestIp,
  logPartnerActivity,
} from "@/lib/partner-kyc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    String(error.message || "").toLowerCase().includes("does not exist")
  );
}

async function authenticatePartner(
  request: Request,
  options?: { requireProductSubmission?: boolean }
) {
  const gate = await checkFeatureGate(
    ["marketplace_enabled", "partner_login_enabled"],
    "The Business Partner Portal is currently paused by the administrator."
  );
  if (!gate.allowed) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: gate.error },
        { status: 403 }
      ),
    };
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: verified.error || "Sign in required." },
        { status: 401 }
      ),
    };
  }

  const profile = await getRole(verified.user.id);
  if (!profile || profile.role !== "business_partner") {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: "Active Business Partner account required." },
        { status: 403 }
      ),
    };
  }

  const partnerCheck = await verifyApprovedPartnerRecord(verified.user.id, {
    requireProductSubmission: options?.requireProductSubmission,
  });

  if (!partnerCheck.ok) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: partnerCheck.error },
        { status: partnerCheck.status }
      ),
    };
  }

  return {
    ok: true as const,
    user: verified.user,
    profile,
    partner: partnerCheck.partner,
  };
}

/**
 * GET /api/partner/price-submissions
 * Strictly returns the signed-in Seller's own price submissions and revision history.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await authenticatePartner(request);
  if (!auth.ok) return auth.response;

  const { data: submissions, error } = await supabaseAdmin
    .from("sf_seller_price_submissions")
    .select("*")
    .eq("seller_user_id", auth.user.id)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({
        success: true,
        submissions: [],
        revisions: [],
        migrationPending: true,
      });
    }
    return NextResponse.json(
      { success: false, error: "Unable to load price submissions." },
      { status: 503 }
    );
  }

  const ids = (submissions || []).map((s) => String(s.id));
  let revisions: Array<Record<string, unknown>> = [];
  if (ids.length > 0) {
    const { data: revData } = await supabaseAdmin
      .from("sf_price_revision_history")
      .select("*")
      .in("submission_id", ids)
      .order("created_at", { ascending: false })
      .limit(200);
    if (Array.isArray(revData)) {
      revisions = revData as Array<Record<string, unknown>>;
    }
  }

  return NextResponse.json(
    {
      success: true,
      submissions: submissions || [],
      revisions,
      migrationPending: false,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * POST /api/partner/price-submissions
 * Module A1: Seller submits a new product price list item for SWAMY FOODS Admin review.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await authenticatePartner(request, {
    requireProductSubmission: true,
  });
  if (!auth.ok) return auth.response;

  const { summary: policies } = await getMarketplacePolicies();
  if (!policies.flags.seller_price_submission_enabled) {
    return NextResponse.json(
      {
        success: false,
        error: "Seller price list submission is currently turned OFF by Admin.",
      },
      { status: 403 }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json(
      { success: false, error: "Invalid submission payload." },
      { status: 400 }
    );
  }

  const validated = validateSellerPriceSubmission(body);
  if (!validated.ok) {
    return NextResponse.json(
      { success: false, error: validated.error },
      { status: 400 }
    );
  }

  const catPerm = await canSellerUseCategory(validated.value.category, auth.user.id);
  if (!catPerm.allowed) {
    return NextResponse.json(
      { success: false, error: catPerm.error },
      { status: 403 }
    );
  }

  // Resolve configured pricing model for this seller / category using parameterized queries
  const categorySlug = validated.value.category
    .normalize("NFKD")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const [catBySlugRes, catByNameRes, commSettingsRes] = await Promise.all([
    supabaseAdmin
      .from("categories")
      .select("pricing_model")
      .eq("slug", categorySlug)
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("categories")
      .select("pricing_model")
      .eq("name", validated.value.category)
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("sf_commission_settings")
      .select("default_pricing_model")
      .eq("id", "default")
      .maybeSingle(),
  ]);
  const catRes = catBySlugRes.data ? catBySlugRes : catByNameRes;

  const resolvedModel = resolveCommercialPricingModel({
    sellerPricingModel: auth.partner?.pricing_model as string | null,
    categoryPricingModel: catRes.data?.pricing_model as string | null,
    globalPricingModel: commSettingsRes.data?.default_pricing_model as string | null,
  });

  const nowIso = new Date().toISOString();
  const businessName =
    String(
      auth.partner?.business_name ||
        auth.profile.business_name ||
        auth.profile.full_name ||
        "Business Partner"
    ).trim();

  const insertPayload: Record<string, unknown> = {
    seller_user_id: auth.user.id,
    seller_business_name: businessName,
    product_id: validated.value.product_id,
    product_name: validated.value.product_name,
    category: validated.value.category,
    description: validated.value.description,
    variant_label: validated.value.variant_label,
    weight_grams: validated.value.weight_grams,
    packaging_type: validated.value.packaging_type,
    packaging_cost: validated.value.packaging_cost,
    image_url: validated.value.image_url,
    manufacturing_cost: validated.value.manufacturing_cost,
    min_acceptable_payout: validated.value.min_acceptable_payout,
    seller_suggested_price: validated.value.seller_suggested_price,
    available_stock: validated.value.available_stock,
    prep_dispatch_hours: validated.value.prep_dispatch_hours,
    pricing_model: resolvedModel,
    status: "submitted",
    created_at: nowIso,
    updated_at: nowIso,
  };

  let { data: created, error } = await supabaseAdmin
    .from("sf_seller_price_submissions")
    .insert(insertPayload)
    .select("*")
    .single();

  // Graceful fallback if additive `packaging_cost` column is pending migration
  if (error && (error.code === "42703" || error.code === "PGRST204")) {
    const legacyPayload = { ...insertPayload };
    delete legacyPayload.packaging_cost;
    const fb = await supabaseAdmin
      .from("sf_seller_price_submissions")
      .insert(legacyPayload)
      .select("*")
      .single();
    created = fb.data;
    error = fb.error;
  }

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          success: false,
          migrationPending: true,
          error:
            "Seller price submissions table is pending migration 20261128_hybrid_commission_pricing_order_alerts.sql.",
        },
        { status: 503 }
      );
    }
    console.error("[PARTNER PRICE SUBMISSIONS POST] Insert failed:", error.message);
    return NextResponse.json(
      { success: false, error: "Unable to save price submission." },
      { status: 503 }
    );
  }

  await supabaseAdmin
    .from("sf_price_revision_history")
    .insert({
      submission_id: created.id,
      actor_id: auth.user.id,
      actor_role: "business_partner",
      action: "seller_submitted_price_list",
      previous_status: null,
      new_status: "submitted",
      snapshot: validated.value,
      notes: "Initial Seller price list submitted for Admin review.",
      created_at: nowIso,
    })
    .then(() => {});

  await logPartnerActivity({
    partnerUserId: auth.user.id,
    partnerId: auth.partner?.id ? String(auth.partner.id) : null,
    actorUserId: auth.user.id,
    actorRole: "business_partner",
    actorEmail: auth.user.email || null,
    eventType: "seller_price_submission_created",
    entityType: "sf_seller_price_submissions",
    entityId: String(created.id),
    summary: `${businessName} submitted price list for "${validated.value.product_name}" (suggested ₹${validated.value.seller_suggested_price}, min payout ₹${validated.value.min_acceptable_payout}).`,
    details: {
      submission_id: created.id,
      product_name: validated.value.product_name,
      category: validated.value.category,
      packaging_cost: validated.value.packaging_cost,
      min_acceptable_payout: validated.value.min_acceptable_payout,
      seller_suggested_price: validated.value.seller_suggested_price,
    },
    route: "/api/partner/price-submissions",
    ipAddress: extractRequestIp(request),
  });

  await createAdminNotification({
    category: "product_approval",
    severity: "info",
    title: `New Seller Price List — ${validated.value.product_name}`,
    message: `${businessName} submitted "${validated.value.product_name}" (${validated.value.variant_label}) for Admin final price review.`,
    actionUrl: "/admin/pricing",
    entityType: "sf_seller_price_submissions",
    entityId: String(created.id),
  });

  return NextResponse.json(
    { success: true, submission: created },
    { status: 201 }
  );
}

/**
 * PATCH /api/partner/price-submissions
 * - `action: "update_submission"`: Seller updates an editable submission (draft/submitted/rejected).
 * - `action: "approve_proposal"`: Module A3 mandatory Seller approval of Admin-proposed final price.
 *   Publishes or updates the live product with the Seller-approved price & agreed payout.
 * - `action: "reject_proposal"`: Module A3 Seller rejection. Keeps product unpublished or retains
 *   its previously approved price untouched.
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await authenticatePartner(request, {
    requireProductSubmission: true,
  });
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const submissionId = String(body.submission_id || body.id || "").trim();
  const action = String(body.action || "update_submission").trim().toLowerCase();

  if (!submissionId) {
    return NextResponse.json(
      { success: false, error: "Submission ID is required." },
      { status: 400 }
    );
  }

  const { data: existing, error: loadErr } = await supabaseAdmin
    .from("sf_seller_price_submissions")
    .select("*")
    .eq("id", submissionId)
    .maybeSingle();

  if (loadErr) {
    return NextResponse.json(
      {
        success: false,
        migrationPending: isMissingTableError(loadErr),
        error: "Unable to load price submission.",
      },
      { status: 503 }
    );
  }
  if (!existing) {
    return NextResponse.json(
      { success: false, error: "Price submission not found." },
      { status: 404 }
    );
  }
  if (String(existing.seller_user_id) !== auth.user.id) {
    return NextResponse.json(
      { success: false, error: "You can only manage your own price submissions." },
      { status: 403 }
    );
  }

  const nowIso = new Date().toISOString();

  if (action === "approve_proposal" || action === "reject_proposal") {
    const { summary: policies } = await getMarketplacePolicies();
    if (!policies.flags.seller_price_approval_enabled) {
      return NextResponse.json(
        { success: false, error: "Seller price approval is currently paused by Admin." },
        { status: 403 }
      );
    }

    let existingProductPrice: number | null = null;
    if (existing.product_id) {
      const { data: prod } = await supabaseAdmin
        .from("products")
        .select("price")
        .eq("id", existing.product_id)
        .maybeSingle();
      if (prod?.price !== undefined && prod?.price !== null) {
        existingProductPrice = Number(prod.price);
      }
    }

    const decisionResult = evaluateSellerApprovalDecision({
      currentStatus: String(existing.status) as PriceSubmissionStatus,
      decision: action === "approve_proposal" ? "approve" : "reject",
      proposedCustomerPrice:
        existing.admin_proposed_price !== null ? Number(existing.admin_proposed_price) : null,
      proposedSellerPayout:
        existing.admin_proposed_seller_payout !== null
          ? Number(existing.admin_proposed_seller_payout)
          : null,
      minAcceptablePayout: Number(existing.min_acceptable_payout),
      existingPublishedPrice: existingProductPrice,
      rejectionReason: typeof body.seller_notes === "string" ? body.seller_notes : null,
    });

    if (!decisionResult.ok) {
      return NextResponse.json(
        { success: false, error: decisionResult.error },
        { status: 400 }
      );
    }

    const sellerNotes =
      typeof body.seller_notes === "string" ? body.seller_notes.trim().slice(0, 500) : null;

    let linkedProductId: string | null = existing.product_id ? String(existing.product_id) : null;

    // Publish or update the live product ONLY upon explicit Seller approval
    if (decisionResult.shouldPublishProduct && decisionResult.resultingCustomerPrice !== null) {
      const productFields: Record<string, unknown> = {
        name: existing.product_name,
        description: existing.description || "",
        category: existing.category,
        price: decisionResult.resultingCustomerPrice,
        stock: Number(existing.available_stock || 0),
        image_url: existing.image_url || null,
        sf_weight_grams: Number(existing.weight_grams || 250),
        owner_id: auth.user.id,
        seller_id: auth.user.id,
        is_active: true,
        approval_status: "approved",
        pricing_model: existing.pricing_model || "admin_final_price",
        agreed_seller_payout: decisionResult.resultingAgreedPayout,
        min_acceptable_payout: Number(existing.min_acceptable_payout),
        manufacturing_cost: Number(existing.manufacturing_cost),
        seller_suggested_price: Number(existing.seller_suggested_price),
        packaging_type: existing.packaging_type || "regular",
        prep_dispatch_hours: Number(existing.prep_dispatch_hours || 24),
        active_price_submission_id: existing.id,
        price_approved_by_seller_at: nowIso,
        price_approved_by_admin_at: existing.reviewed_at || nowIso,
      };

      if (linkedProductId) {
        await supabaseAdmin
          .from("products")
          .update(productFields)
          .eq("id", linkedProductId)
          .eq("owner_id", auth.user.id);
      } else {
        const { data: insertedProd } = await supabaseAdmin
          .from("products")
          .insert(productFields)
          .select("id")
          .single();
        if (insertedProd?.id) {
          linkedProductId = String(insertedProd.id);
        }
      }
    }

    const approvedTermsSnapshot = decisionResult.shouldPublishProduct
      ? {
          pricing_model: existing.pricing_model,
          customer_price: decisionResult.resultingCustomerPrice,
          agreed_seller_payout: decisionResult.resultingAgreedPayout,
          applied_commission_pct: existing.applied_commission_pct,
          estimated_platform_margin: existing.estimated_platform_margin,
          approved_at: nowIso,
          approved_by_seller_id: auth.user.id,
        }
      : existing.approved_terms_snapshot;

    const { data: updated, error: updErr } = await supabaseAdmin
      .from("sf_seller_price_submissions")
      .update({
        status: decisionResult.nextStatus,
        product_id: linkedProductId,
        seller_notes: sellerNotes,
        seller_responded_at: nowIso,
        approved_terms_snapshot: approvedTermsSnapshot,
        updated_at: nowIso,
      })
      .eq("id", submissionId)
      .eq("seller_user_id", auth.user.id)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json(
        { success: false, error: "Could not save your pricing decision." },
        { status: 500 }
      );
    }

    await supabaseAdmin
      .from("sf_price_revision_history")
      .insert({
        submission_id: submissionId,
        actor_id: auth.user.id,
        actor_role: "business_partner",
        action:
          action === "approve_proposal"
            ? "seller_approved_final_price"
            : "seller_rejected_final_price",
        previous_status: existing.status,
        new_status: decisionResult.nextStatus,
        snapshot: {
          proposed_customer_price: existing.admin_proposed_price,
          proposed_seller_payout: existing.admin_proposed_seller_payout,
          published: decisionResult.shouldPublishProduct,
          preserved_previous_price: decisionResult.preservedPreviousPrice,
        },
        notes: sellerNotes,
        created_at: nowIso,
      })
      .then(() => {});

    await logPartnerActivity({
      partnerUserId: auth.user.id,
      partnerId: auth.partner?.id ? String(auth.partner.id) : null,
      actorUserId: auth.user.id,
      actorRole: "business_partner",
      actorEmail: auth.user.email || null,
      eventType:
        action === "approve_proposal"
          ? "seller_approved_final_price"
          : "seller_rejected_final_price",
      entityType: "sf_seller_price_submissions",
      entityId: submissionId,
      summary:
        action === "approve_proposal"
          ? `Seller approved final price ₹${decisionResult.resultingCustomerPrice} (payout ₹${decisionResult.resultingAgreedPayout}) for "${existing.product_name}".`
          : `Seller rejected Admin price proposal for "${existing.product_name}".`,
      details: {
        submission_id: submissionId,
        product_id: linkedProductId,
        status: decisionResult.nextStatus,
        customer_price: decisionResult.resultingCustomerPrice,
        agreed_seller_payout: decisionResult.resultingAgreedPayout,
        seller_notes: sellerNotes,
      },
      route: "/api/partner/price-submissions",
      ipAddress: extractRequestIp(request),
    });

    await createAdminNotification({
      category: "product_approval",
      severity: action === "approve_proposal" ? "success" : "warning",
      title:
        action === "approve_proposal"
          ? `Final Price Approved — ${existing.product_name}`
          : `Price Proposal Rejected — ${existing.product_name}`,
      message:
        action === "approve_proposal"
          ? `Seller approved final price ₹${decisionResult.resultingCustomerPrice}. Product is now published.`
          : `Seller rejected proposed final price for "${existing.product_name}". Previous price / unpublished state preserved.`,
      actionUrl: "/admin/pricing",
      entityType: "sf_seller_price_submissions",
      entityId: submissionId,
    });

    return NextResponse.json({
      success: true,
      submission: updated,
      published: decisionResult.shouldPublishProduct,
      preservedPreviousPrice: decisionResult.preservedPreviousPrice,
    });
  }

  // Standard Seller update/resubmission of an editable price list entry
  if (!["draft", "submitted", "seller_rejected", "admin_rejected"].includes(String(existing.status))) {
    return NextResponse.json(
      {
        success: false,
        error:
          "This price submission is currently under Admin review or already published. Wait for a proposal or create a revision.",
      },
      { status: 400 }
    );
  }

  const validated = validateSellerPriceSubmission({
    ...existing,
    ...body,
  });
  if (!validated.ok) {
    return NextResponse.json(
      { success: false, error: validated.error },
      { status: 400 }
    );
  }

  const updatePayload: Record<string, unknown> = {
    product_name: validated.value.product_name,
    category: validated.value.category,
    description: validated.value.description,
    variant_label: validated.value.variant_label,
    weight_grams: validated.value.weight_grams,
    packaging_type: validated.value.packaging_type,
    packaging_cost: validated.value.packaging_cost,
    image_url: validated.value.image_url,
    manufacturing_cost: validated.value.manufacturing_cost,
    min_acceptable_payout: validated.value.min_acceptable_payout,
    seller_suggested_price: validated.value.seller_suggested_price,
    available_stock: validated.value.available_stock,
    prep_dispatch_hours: validated.value.prep_dispatch_hours,
    status: "submitted",
    updated_at: nowIso,
  };

  let { data: updated, error: updErr } = await supabaseAdmin
    .from("sf_seller_price_submissions")
    .update(updatePayload)
    .eq("id", submissionId)
    .eq("seller_user_id", auth.user.id)
    .select("*")
    .single();

  if (updErr && (updErr.code === "42703" || updErr.code === "PGRST204")) {
    const legacyPatch = { ...updatePayload };
    delete legacyPatch.packaging_cost;
    const fb = await supabaseAdmin
      .from("sf_seller_price_submissions")
      .update(legacyPatch)
      .eq("id", submissionId)
      .eq("seller_user_id", auth.user.id)
      .select("*")
      .single();
    updated = fb.data;
    updErr = fb.error;
  }

  if (updErr) {
    return NextResponse.json(
      { success: false, error: "Could not update price submission." },
      { status: 500 }
    );
  }

  await supabaseAdmin
    .from("sf_price_revision_history")
    .insert({
      submission_id: submissionId,
      actor_id: auth.user.id,
      actor_role: "business_partner",
      action: "seller_updated_price_list",
      previous_status: existing.status,
      new_status: "submitted",
      snapshot: validated.value,
      notes: "Seller updated and resubmitted price list for Admin review.",
      created_at: nowIso,
    })
    .then(() => {});

  return NextResponse.json({ success: true, submission: updated });
}
