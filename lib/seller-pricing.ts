/**
 * SWAMY FOODS — Seller Price Submission, Admin Final Price List & Mandatory Seller Approval Engine
 *
 * Implements Modules A1–A6 strictly server-side with integer paise precision:
 * - A1: Seller submits product details, manufacturing/procurement cost, minimum acceptable
 *       payout per unit, seller suggested selling price, stock, and prep/dispatch time.
 * - A2: Admin reviews submission, enters proposed customer selling price + shipping/other
 *       cost assumptions, previews platform gross margin & contribution, and sends a revised
 *       proposal (or approves/rejects).
 * - A3: Mandatory Seller Approval before publishing any Admin-proposed final price or changing
 *       an existing approved price. Rejecting keeps product unpublished or retains previous price.
 * - A4/A5/A6: Integrates cleanly with Hybrid Commission Model ("commission") and Admin Final
 *       Price / Agreed Payout Model ("admin_final_price") — preventing double deduction,
 *       selling below Seller-approved payout, negative platform margins without explicit Admin
 *       authorization, and shipping being counted as product revenue.
 */

import {
  computeCommissionPaise,
  fromPaise,
  toPaise,
  type PricingModelType,
} from "./marketplace-commission";

export type PriceSubmissionStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "proposal_sent"
  | "seller_approved"
  | "seller_rejected"
  | "admin_rejected"
  | "published";

export type SellerPriceSubmissionInput = {
  product_name: string;
  category: string;
  description?: string | null;
  variant_label?: string | null;
  weight_grams: number;
  packaging_type: string;
  packaging_cost?: number | null;
  image_url?: string | null;
  manufacturing_cost: number;
  min_acceptable_payout: number;
  seller_suggested_price: number;
  available_stock: number;
  prep_dispatch_hours: number;
  product_id?: string | null;
};

export type ValidatedPriceSubmission = {
  product_name: string;
  category: string;
  description: string;
  variant_label: string;
  weight_grams: number;
  packaging_type: string;
  packaging_cost: number;
  image_url: string | null;
  manufacturing_cost: number;
  min_acceptable_payout: number;
  seller_suggested_price: number;
  available_stock: number;
  prep_dispatch_hours: number;
  product_id: string | null;
};

function sanitizeSafeImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 800);
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function validateSellerPriceSubmission(
  raw: Record<string, unknown>
):
  | { ok: true; value: ValidatedPriceSubmission }
  | { ok: false; error: string } {
  const productName = String(raw.product_name || "").trim();
  const category = String(raw.category || "").trim();
  const description = String(raw.description || "").trim().slice(0, 2000);
  const variantLabel = String(raw.variant_label || "").trim().slice(0, 120);
  const packagingType = String(raw.packaging_type || "regular").trim().slice(0, 80);
  const packagingCostRaw =
    raw.packaging_cost === undefined || raw.packaging_cost === null || raw.packaging_cost === ""
      ? 0
      : Number(raw.packaging_cost);
  const weightGrams = Math.round(Number(raw.weight_grams));
  const manufacturingCost = Number(raw.manufacturing_cost);
  const minAcceptablePayout = Number(raw.min_acceptable_payout);
  const sellerSuggestedPrice = Number(raw.seller_suggested_price);
  const availableStock = Math.floor(Number(raw.available_stock));
  const prepDispatchHours = Math.round(Number(raw.prep_dispatch_hours ?? 24));
  const productId =
    typeof raw.product_id === "string" && raw.product_id.trim()
      ? raw.product_id.trim()
      : null;

  if (productName.length < 2 || productName.length > 160) {
    return { ok: false, error: "Product name must be between 2 and 160 characters." };
  }
  if (category.length < 2 || category.length > 100) {
    return { ok: false, error: "Please select a valid product category." };
  }
  if (!Number.isInteger(weightGrams) || weightGrams < 1 || weightGrams > 100000) {
    return { ok: false, error: "Weight must be between 1g and 100,000g." };
  }
  if (!packagingType) {
    return { ok: false, error: "Packaging type is required." };
  }
  if (!Number.isFinite(packagingCostRaw) || packagingCostRaw < 0) {
    return {
      ok: false,
      error: "Packaging cost must be ₹0 or greater.",
    };
  }
  if (!Number.isFinite(manufacturingCost) || manufacturingCost < 0) {
    return {
      ok: false,
      error: "Manufacturing / procurement cost must be 0 or greater.",
    };
  }
  if (!Number.isFinite(minAcceptablePayout) || minAcceptablePayout <= 0) {
    return {
      ok: false,
      error: "Minimum acceptable Seller payout per unit must be greater than ₹0.",
    };
  }
  if (!Number.isFinite(sellerSuggestedPrice) || sellerSuggestedPrice <= 0) {
    return {
      ok: false,
      error: "Seller suggested selling price must be greater than ₹0.",
    };
  }
  if (toPaise(sellerSuggestedPrice) < toPaise(minAcceptablePayout)) {
    return {
      ok: false,
      error:
        "Seller suggested selling price cannot be lower than your minimum acceptable payout per unit.",
    };
  }
  if (!Number.isInteger(availableStock) || availableStock < 0 || availableStock > 1_000_000) {
    return { ok: false, error: "Available stock must be a whole number (0 or more)." };
  }
  if (!Number.isInteger(prepDispatchHours) || prepDispatchHours < 1 || prepDispatchHours > 720) {
    return {
      ok: false,
      error: "Preparation / dispatch time must be between 1 and 720 hours.",
    };
  }

  return {
    ok: true,
    value: {
      product_name: productName,
      category,
      description,
      variant_label: variantLabel || `${weightGrams}g`,
      weight_grams: weightGrams,
      packaging_type: packagingType,
      packaging_cost: fromPaise(toPaise(packagingCostRaw)),
      image_url: sanitizeSafeImageUrl(raw.image_url),
      manufacturing_cost: fromPaise(toPaise(manufacturingCost)),
      min_acceptable_payout: fromPaise(toPaise(minAcceptablePayout)),
      seller_suggested_price: fromPaise(toPaise(sellerSuggestedPrice)),
      available_stock: availableStock,
      prep_dispatch_hours: prepDispatchHours,
      product_id: productId,
    },
  };
}

export type AdminPriceProposalCalculationInput = {
  pricingModel: PricingModelType;
  proposedCustomerPrice: number;
  minAcceptableSellerPayout: number;
  proposedSellerPayout?: number | null;
  commissionRatePct?: number;
  estimatedShippingCost?: number;
  otherCostAssumptions?: number;
  estimatedGatewayFeePct?: number;
  enforceMinPayoutProtection?: boolean;
  enforcePlatformMarginValidation?: boolean;
  explicitNegativeMarginAuthorized?: boolean;
  negativeMarginAuthReason?: string | null;
};

export type AdminPriceProposalCalculationResult =
  | {
      ok: true;
      pricingModel: PricingModelType;
      proposedCustomerPrice: number;
      expectedSellerNetPayout: number;
      minAcceptableSellerPayout: number;
      appliedCommissionPct: number;
      platformGrossMargin: number;
      platformGrossMarginPct: number;
      estimatedShippingCost: number;
      otherCostAssumptions: number;
      estimatedGatewayFee: number;
      estimatedPlatformContribution: number;
      deductionsSummary: Array<{ label: string; amount: number }>;
      doubleDeductionPrevented: true;
      negativeMarginOverrideUsed: boolean;
    }
  | {
      ok: false;
      code:
        | "INVALID_PRICE"
        | "BELOW_MIN_SELLER_PAYOUT"
        | "NEGATIVE_PLATFORM_MARGIN";
      error: string;
    };

/**
 * Calculates Admin price proposal economics & enforces all Module A3/A5/A6 financial protections:
 * - Prevents selling below Seller's minimum acceptable payout (always protected).
 * - Prevents negative platform margins unless Admin explicitly authorizes with a reason.
 * - Prevents accidental double deduction (Model 1 uses commission ONLY; Model 2 uses agreed payout margin ONLY).
 * - Keeps shipping cost strictly separate from product revenue.
 */
export function calculateAdminPriceProposal(
  input: AdminPriceProposalCalculationInput
): AdminPriceProposalCalculationResult {
  const customerPricePaise = toPaise(input.proposedCustomerPrice);
  const minPayoutPaise = toPaise(input.minAcceptableSellerPayout);

  if (customerPricePaise <= 0) {
    return {
      ok: false,
      code: "INVALID_PRICE",
      error: "Proposed customer selling price must be greater than ₹0.",
    };
  }

  const shippingCostPaise = Math.max(0, toPaise(input.estimatedShippingCost || 0));
  const otherCostsPaise = Math.max(0, toPaise(input.otherCostAssumptions || 0));
  const gatewayFeePct = Math.max(0, Math.min(10, Number(input.estimatedGatewayFeePct ?? 2)));
  const gatewayFeePaise = computeCommissionPaise({
    eligiblePaise: customerPricePaise,
    ratePct: gatewayFeePct,
  });

  let expectedSellerPayoutPaise = 0;
  let platformGrossMarginPaise = 0;
  let appliedCommissionPct = 0;
  const deductionsSummary: Array<{ label: string; amount: number }> = [];

  if (input.pricingModel === "admin_final_price") {
    // MODEL 2 — ADMIN FINAL PRICE / AGREED SELLER PAYOUT (ZERO COMMISSION DOUBLE DEDUCTION)
    const targetPayoutPaise =
      input.proposedSellerPayout !== null &&
      input.proposedSellerPayout !== undefined &&
      Number.isFinite(Number(input.proposedSellerPayout))
        ? toPaise(Number(input.proposedSellerPayout))
        : minPayoutPaise;

    expectedSellerPayoutPaise = targetPayoutPaise;
    platformGrossMarginPaise = customerPricePaise - expectedSellerPayoutPaise;
    appliedCommissionPct = 0;
    deductionsSummary.push({
      label: "Agreed Seller Payout Model (0% extra commission — no double deduction)",
      amount: 0,
    });
  } else {
    // MODEL 1 — HYBRID COMMISSION MODEL
    const commPct = Math.max(0, Math.min(100, Number(input.commissionRatePct ?? 10)));
    appliedCommissionPct = Math.round(commPct * 100) / 100;
    const commissionPaise = computeCommissionPaise({
      eligiblePaise: customerPricePaise,
      ratePct: appliedCommissionPct,
    });
    expectedSellerPayoutPaise = customerPricePaise - commissionPaise;
    platformGrossMarginPaise = commissionPaise;
    deductionsSummary.push({
      label: `SWAMY FOODS Platform Commission (${appliedCommissionPct}%)`,
      amount: fromPaise(commissionPaise),
    });
  }

  // SAFETY RULE 1: Minimum Seller Payout Protection (cannot be bypassed silently)
  const enforceMinPayout = input.enforceMinPayoutProtection !== false;
  if (enforceMinPayout && expectedSellerPayoutPaise < minPayoutPaise) {
    return {
      ok: false,
      code: "BELOW_MIN_SELLER_PAYOUT",
      error: `Blocked by Minimum Seller Payout Protection: expected Seller net payout (₹${fromPaise(
        expectedSellerPayoutPaise
      ).toFixed(2)}) is below the Seller's minimum acceptable payout (₹${fromPaise(
        minPayoutPaise
      ).toFixed(2)}). Increase customer price or negotiate a new explicit Seller payout agreement.`,
    };
  }

  // SAFETY RULE 2: Prevent selling below Seller-approved payout & negative platform margin
  const enforceMargin = input.enforcePlatformMarginValidation !== false;
  const estimatedContributionPaise =
    platformGrossMarginPaise - otherCostsPaise - gatewayFeePaise;
  const isNegativeGrossMargin = platformGrossMarginPaise < 0;
  const isNegativeContribution = estimatedContributionPaise < 0;

  let negativeMarginOverrideUsed = false;
  if (enforceMargin && (isNegativeGrossMargin || isNegativeContribution)) {
    const authReason = String(input.negativeMarginAuthReason || "").trim();
    if (input.explicitNegativeMarginAuthorized === true && authReason.length >= 5) {
      negativeMarginOverrideUsed = true;
    } else {
      return {
        ok: false,
        code: "NEGATIVE_PLATFORM_MARGIN",
        error: `Blocked by Platform Margin Validation: proposed price ₹${fromPaise(
          customerPricePaise
        ).toFixed(2)} yields platform gross margin ₹${fromPaise(
          platformGrossMarginPaise
        ).toFixed(2)} and estimated contribution ₹${fromPaise(
          estimatedContributionPaise
        ).toFixed(2)} (after payment gateway/other cost assumptions). Explicit Admin authorization with a reason is required for negative margins.`,
      };
    }
  }

  const platformGrossMarginPct =
    customerPricePaise > 0
      ? Math.round((platformGrossMarginPaise / customerPricePaise) * 10000) / 100
      : 0;

  return {
    ok: true,
    pricingModel: input.pricingModel,
    proposedCustomerPrice: fromPaise(customerPricePaise),
    expectedSellerNetPayout: fromPaise(expectedSellerPayoutPaise),
    minAcceptableSellerPayout: fromPaise(minPayoutPaise),
    appliedCommissionPct,
    platformGrossMargin: fromPaise(platformGrossMarginPaise),
    platformGrossMarginPct,
    estimatedShippingCost: fromPaise(shippingCostPaise),
    otherCostAssumptions: fromPaise(otherCostsPaise),
    estimatedGatewayFee: fromPaise(gatewayFeePaise),
    estimatedPlatformContribution: fromPaise(estimatedContributionPaise),
    deductionsSummary,
    doubleDeductionPrevented: true,
    negativeMarginOverrideUsed,
  };
}

/**
 * Evaluates a Seller's explicit Approve or Reject decision on an Admin-proposed final price (Module A3).
 */
export function evaluateSellerApprovalDecision(params: {
  currentStatus: PriceSubmissionStatus;
  decision: "approve" | "reject";
  proposedCustomerPrice: number | null;
  proposedSellerPayout: number | null;
  minAcceptablePayout: number;
  existingPublishedPrice?: number | null;
  rejectionReason?: string | null;
}):
  | {
      ok: true;
      nextStatus: "published" | "seller_rejected";
      shouldPublishProduct: boolean;
      resultingCustomerPrice: number | null;
      resultingAgreedPayout: number | null;
      preservedPreviousPrice: boolean;
    }
  | { ok: false; error: string } {
  if (params.currentStatus !== "proposal_sent") {
    return {
      ok: false,
      error: `Only submissions with an active Admin price proposal ("proposal_sent") can be approved or rejected by the Seller (current status: "${params.currentStatus}").`,
    };
  }

  if (params.decision === "reject") {
    const hasPrevious =
      params.existingPublishedPrice !== null &&
      params.existingPublishedPrice !== undefined &&
      Number(params.existingPublishedPrice) > 0;
    return {
      ok: true,
      nextStatus: "seller_rejected",
      shouldPublishProduct: false,
      resultingCustomerPrice: hasPrevious ? Number(params.existingPublishedPrice) : null,
      resultingAgreedPayout: null,
      preservedPreviousPrice: hasPrevious,
    };
  }

  const customerPrice = Number(params.proposedCustomerPrice || 0);
  const sellerPayout = Number(params.proposedSellerPayout || 0);
  const minPayout = Number(params.minAcceptablePayout || 0);

  if (!Number.isFinite(customerPrice) || customerPrice <= 0) {
    return { ok: false, error: "Proposed customer selling price is missing or invalid." };
  }
  if (!Number.isFinite(sellerPayout) || toPaise(sellerPayout) < toPaise(minPayout)) {
    return {
      ok: false,
      error:
        "Proposed Seller net payout is below the minimum acceptable payout and cannot be approved without a revised agreement.",
    };
  }

  return {
    ok: true,
    nextStatus: "published",
    shouldPublishProduct: true,
    resultingCustomerPrice: fromPaise(toPaise(customerPrice)),
    resultingAgreedPayout: fromPaise(toPaise(sellerPayout)),
    preservedPreviousPrice: false,
  };
}

/**
 * Safety guard for Automatic Price Updates (Module A4):
 * Never allows automatic price updates to violate Seller-approved payout terms or bypass approval.
 */
export function validateAutomaticPriceUpdate(params: {
  automaticPriceUpdatesEnabled: boolean;
  sellerApprovalRequired: boolean;
  currentApprovedPrice: number;
  proposedNewPrice: number;
  agreedSellerPayout: number;
  pricingModel: PricingModelType;
  commissionRatePct?: number;
}): { allowed: true } | { allowed: false; error: string } {
  if (!params.automaticPriceUpdatesEnabled) {
    return {
      allowed: false,
      error: "Automatic price updates are turned OFF in Admin Policy Controls.",
    };
  }
  if (
    params.sellerApprovalRequired &&
    toPaise(params.proposedNewPrice) !== toPaise(params.currentApprovedPrice)
  ) {
    return {
      allowed: false,
      error:
        "Seller Approval Required is ON. Existing approved prices cannot change automatically without an authorized Seller approval workflow.",
    };
  }

  const newPricePaise = toPaise(params.proposedNewPrice);
  const agreedPayoutPaise = toPaise(params.agreedSellerPayout);

  if (params.pricingModel === "admin_final_price") {
    if (newPricePaise < agreedPayoutPaise) {
      return {
        allowed: false,
        error:
          "Automatic price update blocked: new customer price cannot fall below Seller-approved payout.",
      };
    }
  } else {
    const commPaise = computeCommissionPaise({
      eligiblePaise: newPricePaise,
      ratePct: params.commissionRatePct ?? 10,
    });
    if (newPricePaise - commPaise < agreedPayoutPaise) {
      return {
        allowed: false,
        error:
          "Automatic price update blocked: net Seller payout after commission would fall below Seller-approved payout terms.",
      };
    }
  }

  return { allowed: true };
}
