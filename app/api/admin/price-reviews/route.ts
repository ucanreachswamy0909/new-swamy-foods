import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { getMarketplacePolicies } from "@/lib/marketplace-policy-controls";
import {
  DEFAULT_COMMISSION_SETTINGS,
  resolveCommercialPricingModel,
  resolveHybridCommissionRate,
  type PricingModelType,
} from "@/lib/marketplace-commission";
import { calculateAdminPriceProposal } from "@/lib/seller-pricing";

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

/**
 * GET /api/admin/price-reviews
 * Module A2 & A5: Admin reviews all Seller price submissions, revision history,
 * pricing models per category/seller, and active pricing mode controls.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403 }
    );
  }

  const [
    submissionsRes,
    revisionsRes,
    categoriesRes,
    partnersRes,
    commSettingsRes,
    policiesBundle,
  ] = await Promise.all([
    supabaseAdmin
      .from("sf_seller_price_submissions")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(300),
    supabaseAdmin
      .from("sf_price_revision_history")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(300),
    supabaseAdmin
      .from("categories")
      .select("id, name, slug, is_active, commission_rate_pct, commission_rule_active, pricing_model")
      .order("name", { ascending: true }),
    supabaseAdmin
      .from("sf_partners")
      .select("id, user_id, business_name, status, commission_rate_pct, commission_override_active, pricing_model")
      .order("business_name", { ascending: true }),
    supabaseAdmin
      .from("sf_commission_settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle(),
    getMarketplacePolicies({ bypassCache: true }),
  ]);

  const migrationPending = isMissingTableError(submissionsRes.error);

  return NextResponse.json(
    {
      success: true,
      submissions:
        !submissionsRes.error && Array.isArray(submissionsRes.data)
          ? submissionsRes.data
          : [],
      revisions:
        !revisionsRes.error && Array.isArray(revisionsRes.data) ? revisionsRes.data : [],
      categories:
        !categoriesRes.error && Array.isArray(categoriesRes.data) ? categoriesRes.data : [],
      partners:
        !partnersRes.error && Array.isArray(partnersRes.data) ? partnersRes.data : [],
      defaultCommissionPct: Number(
        commSettingsRes.data?.default_commission_pct ??
          DEFAULT_COMMISSION_SETTINGS.default_commission_pct
      ),
      defaultPricingModel: String(
        commSettingsRes.data?.default_pricing_model || "commission"
      ) as PricingModelType,
      policies: policiesBundle.summary,
      migrationPending,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * PATCH /api/admin/price-reviews
 * - `action: "propose_price"`: Admin enters proposed customer selling price + cost assumptions,
 *   enforces Minimum Seller Payout Protection & Platform Margin Validation, and sends proposal
 *   to Seller for MANDATORY Seller Approval (`status = "proposal_sent"`). NEVER auto-publishes.
 * - `action: "reject_submission"`: Admin rejects submission with notes.
 * - `action: "set_pricing_model"`: Admin configures pricing model (`commission` or `admin_final_price`)
 *   for a Category or Seller (Module A5).
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403 }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const action = String(body.action || "propose_price").trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const { summary: policies } = await getMarketplacePolicies({ bypassCache: true });

  // Module A5: Configure Commercial Pricing Model for Category or Seller
  if (action === "set_pricing_model") {
    const scope = String(body.scope || "").trim().toLowerCase();
    const targetId = String(body.target_id || "").trim();
    const rawModel = String(body.pricing_model || "").trim().toLowerCase();
    const pricingModel: PricingModelType | null =
      rawModel === "commission" || rawModel === "admin_final_price"
        ? (rawModel as PricingModelType)
        : rawModel === "" || rawModel === "inherit"
          ? null
          : null;

    if (!targetId || (scope !== "category" && scope !== "seller")) {
      return NextResponse.json(
        { success: false, error: "Valid scope ('category' or 'seller') and target_id required." },
        { status: 400 }
      );
    }
    if (pricingModel === "commission" && !policies.flags.commission_model_enabled) {
      return NextResponse.json(
        { success: false, error: "Commission Model is currently turned OFF in Admin Controls." },
        { status: 403 }
      );
    }
    if (pricingModel === "admin_final_price" && !policies.flags.admin_final_price_model_enabled) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin Final Price Model is currently turned OFF in Admin Controls.",
        },
        { status: 403 }
      );
    }

    const table = scope === "category" ? "categories" : "sf_partners";
    const { data, error } = await supabaseAdmin
      .from(table)
      .update({ pricing_model: pricingModel })
      .eq("id", targetId)
      .select("*")
      .single();

    if (error) {
      console.error("[ADMIN PRICE REVIEWS PATCH] Pricing model update failed:", error.message);
      return NextResponse.json(
        { success: false, error: "Unable to update pricing model." },
        { status: 400 }
      );
    }

    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: auth.user.id,
        event_type: "pricing_model_updated",
        route: "/api/admin/price-reviews",
        details: {
          actor_email: auth.user.email || null,
          scope,
          target_id: targetId,
          pricing_model: pricingModel || "inherit",
          updated_at: nowIso,
        },
      })
      .then(() => {});

    return NextResponse.json({ success: true, record: data });
  }

  if (!policies.flags.admin_price_review_enabled) {
    return NextResponse.json(
      { success: false, error: "Admin price review workflow is currently turned OFF." },
      { status: 403 }
    );
  }

  const submissionId = String(body.submission_id || "").trim();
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

  if (loadErr || !existing) {
    return NextResponse.json(
      { success: false, error: "Price submission not found." },
      { status: loadErr ? 503 : 404 }
    );
  }

  if (action === "reject_submission") {
    const adminNotes =
      typeof body.admin_notes === "string" && body.admin_notes.trim()
        ? body.admin_notes.trim().slice(0, 500)
        : "Rejected during Admin price review.";

    const { data: updated, error: updErr } = await supabaseAdmin
      .from("sf_seller_price_submissions")
      .update({
        status: "admin_rejected",
        admin_notes: adminNotes,
        reviewed_by: auth.user.id,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", submissionId)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json(
        { success: false, error: "Unable to reject price submission." },
        { status: 500 }
      );
    }

    await supabaseAdmin
      .from("sf_price_revision_history")
      .insert({
        submission_id: submissionId,
        actor_id: auth.user.id,
        actor_role: "admin",
        action: "admin_rejected_submission",
        previous_status: existing.status,
        new_status: "admin_rejected",
        snapshot: { admin_notes: adminNotes },
        notes: adminNotes,
        created_at: nowIso,
      })
      .then(() => {});

    return NextResponse.json({ success: true, submission: updated });
  }

  // action === "propose_price"
  const rawCategory = String(existing.category || "").trim();
  const categorySlug = rawCategory
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const [partnerRes, categoryBySlugRes, categoryByNameRes, commSettingsRes] = await Promise.all([
    supabaseAdmin
      .from("sf_partners")
      .select("commission_rate_pct, commission_override_active, pricing_model")
      .eq("user_id", existing.seller_user_id)
      .maybeSingle(),
    supabaseAdmin
      .from("categories")
      .select("name, commission_rate_pct, commission_rule_active, pricing_model")
      .eq("slug", categorySlug)
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("categories")
      .select("name, commission_rate_pct, commission_rule_active, pricing_model")
      .eq("name", rawCategory)
      .limit(1)
      .maybeSingle(),
    supabaseAdmin
      .from("sf_commission_settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle(),
  ]);
  const categoryRes = categoryBySlugRes.data ? categoryBySlugRes : categoryByNameRes;

  const requestedModel = resolveCommercialPricingModel({
    productPricingModel: typeof body.pricing_model === "string" ? body.pricing_model : null,
    sellerPricingModel: partnerRes.data?.pricing_model as string | null,
    categoryPricingModel: categoryRes.data?.pricing_model as string | null,
    globalPricingModel: commSettingsRes.data?.default_pricing_model as string | null,
  });

  if (requestedModel === "commission" && !policies.flags.commission_model_enabled) {
    return NextResponse.json(
      { success: false, error: "Commission Model is currently disabled in Admin Controls." },
      { status: 403 }
    );
  }
  if (
    requestedModel === "admin_final_price" &&
    !policies.flags.admin_final_price_model_enabled
  ) {
    return NextResponse.json(
      {
        success: false,
        error: "Admin Final Price Model is currently disabled in Admin Controls.",
      },
      { status: 403 }
    );
  }

  const hybridRule = resolveHybridCommissionRate({
    sellerCommissionPct:
      partnerRes.data?.commission_rate_pct !== null &&
      partnerRes.data?.commission_rate_pct !== undefined
        ? Number(partnerRes.data.commission_rate_pct)
        : null,
    sellerOverrideActive: partnerRes.data?.commission_override_active !== false,
    categoryCommissionPct:
      categoryRes.data?.commission_rate_pct !== null &&
      categoryRes.data?.commission_rate_pct !== undefined
        ? Number(categoryRes.data.commission_rate_pct)
        : null,
    categoryRuleActive: categoryRes.data?.commission_rule_active !== false,
    categoryName: categoryRes.data?.name || existing.category,
    defaultCommissionPct: Number(
      commSettingsRes.data?.default_commission_pct ??
        DEFAULT_COMMISSION_SETTINGS.default_commission_pct
    ),
  });

  const calc = calculateAdminPriceProposal({
    pricingModel: requestedModel,
    proposedCustomerPrice: Number(body.proposed_customer_price),
    minAcceptableSellerPayout: Number(existing.min_acceptable_payout),
    proposedSellerPayout:
      body.proposed_seller_payout !== undefined &&
      body.proposed_seller_payout !== null &&
      body.proposed_seller_payout !== ""
        ? Number(body.proposed_seller_payout)
        : Number(existing.min_acceptable_payout),
    commissionRatePct: hybridRule.ratePct,
    estimatedShippingCost: Number(body.estimated_shipping_cost || 0),
    otherCostAssumptions: Number(body.other_cost_assumptions || 0),
    enforceMinPayoutProtection: true, // Always enforced — never bypassed silently
    enforcePlatformMarginValidation: policies.flags.platform_margin_validation,
    explicitNegativeMarginAuthorized: body.explicit_negative_margin_authorized === true,
    negativeMarginAuthReason:
      typeof body.negative_margin_reason === "string" ? body.negative_margin_reason : null,
  });

  if (!calc.ok) {
    return NextResponse.json(
      { success: false, code: calc.code, error: calc.error },
      { status: 400 }
    );
  }

  const adminNotes =
    typeof body.admin_notes === "string" ? body.admin_notes.trim().slice(0, 500) : null;

  // MANDATORY SELLER APPROVAL: Always send proposal (`proposal_sent`); NEVER publish without Seller approval!
  const { data: updated, error: updErr } = await supabaseAdmin
    .from("sf_seller_price_submissions")
    .update({
      pricing_model: calc.pricingModel,
      admin_proposed_price: calc.proposedCustomerPrice,
      admin_proposed_seller_payout: calc.expectedSellerNetPayout,
      applied_commission_pct: calc.appliedCommissionPct,
      estimated_platform_margin: calc.platformGrossMargin,
      estimated_shipping_cost: calc.estimatedShippingCost,
      other_cost_assumptions: calc.otherCostAssumptions,
      estimated_gateway_fee: calc.estimatedGatewayFee,
      estimated_platform_contribution: calc.estimatedPlatformContribution,
      deductions_summary: calc.deductionsSummary,
      negative_margin_authorized: calc.negativeMarginOverrideUsed,
      negative_margin_reason: calc.negativeMarginOverrideUsed
        ? String(body.negative_margin_reason || "").trim().slice(0, 300)
        : null,
      status: "proposal_sent",
      admin_notes: adminNotes,
      reviewed_by: auth.user.id,
      reviewed_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", submissionId)
    .select("*")
    .single();

  if (updErr) {
    return NextResponse.json(
      { success: false, error: "Could not send final price proposal to Seller." },
      { status: 500 }
    );
  }

  await supabaseAdmin
    .from("sf_price_revision_history")
    .insert({
      submission_id: submissionId,
      actor_id: auth.user.id,
      actor_role: "admin",
      action: "admin_sent_price_proposal",
      previous_status: existing.status,
      new_status: "proposal_sent",
      snapshot: calc,
      notes: adminNotes || "Admin sent revised price proposal for mandatory Seller approval.",
      created_at: nowIso,
    })
    .then(() => {});

  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: auth.user.id,
      event_type: "admin_price_proposal_sent",
      route: "/api/admin/price-reviews",
      details: {
        actor_email: auth.user.email || null,
        submission_id: submissionId,
        pricing_model: calc.pricingModel,
        proposed_customer_price: calc.proposedCustomerPrice,
        expected_seller_payout: calc.expectedSellerNetPayout,
        platform_gross_margin: calc.platformGrossMargin,
        negative_margin_override: calc.negativeMarginOverrideUsed,
      },
    })
    .then(() => {});

  return NextResponse.json({
    success: true,
    submission: updated,
    proposalCalculation: calc,
    message:
      "Final price proposal sent to the Seller. Product will remain unpublished until the Seller explicitly approves.",
  });
}
