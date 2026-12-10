/**
 * SWAMY FOODS — Hybrid Marketplace Commission, Pricing Model & Profit Contribution Engine
 *
 * All financial math executes strictly server-side using exact integer paise arithmetic
 * to eliminate IEEE-754 floating-point drift across decimal rates and multi-seller splits.
 *
 * HYBRID COMMISSION PRIORITY:
 *   1. Seller-specific commission override (when active)
 *   2. Category-specific commission rule (when active)
 *   3. Global default commission (configurable by Admin, initial default 10%)
 *   (Legacy product-level override remains supported for backward compatibility when passed
 *    to `resolveEffectiveCommissionPct` without explicit seller/category hybrid rules.)
 *
 * DUAL COMMERCIAL PRICING MODELS (NO DOUBLE DEDUCTION):
 *   - MODEL 1 ("commission"): Seller sets customer selling price; SWAMY FOODS deducts agreed commission
 *     on `eligible_product_value = product_subtotal - seller_funded_discount`.
 *   - MODEL 2 ("admin_final_price"): Seller submits minimum acceptable payout, Admin proposes final
 *     customer price, Seller explicitly approves price & payout. Platform gross margin equals
 *     `product_subtotal - agreed_seller_payout_total` (before platform costs). Commission is NOT
 *     deducted a second time.
 *
 * SHIPPING RULE:
 *   - Shipping is excluded from commission by default (`commission_on_shipping = false`) and tracked
 *     separately from product revenue.
 *
 * FINANCIAL HONESTY:
 *   - Gross commission revenue is NEVER labeled as Net Profit. Reports expose Platform Contribution
 *     separately from Gross Sales, Commission Revenue, Discounts, Gateway Fees, and Refunds.
 */

export type PricingModelType = "commission" | "admin_final_price";

export type CommissionRuleSource =
  | "seller_override"
  | "category_rule"
  | "global_default"
  | "product_override"
  | "admin_final_price_margin"
  | "first_party_direct"
  | "commission_disabled";

export type SettlementStatus =
  | "pending"
  | "eligible"
  | "processing"
  | "paid"
  | "failed"
  | "reversed";

export type LegacySettlementStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "on_hold"
  | "cancelled";

export type AnySettlementStatus = SettlementStatus | LegacySettlementStatus;

export type CommissionSettings = {
  id: string;
  default_commission_pct: number;
  min_commission_amount?: number | null;
  max_commission_amount?: number | null;
  commission_on_shipping?: boolean;
  default_pricing_model?: PricingModelType;
  settlement_schedule: "weekly" | "biweekly" | "monthly" | "manual";
  min_settlement_amount: number;
  settlement_hold_days?: number;
  require_delivery_for_settlement?: boolean;
  allow_settlement_with_pending_refund?: boolean;
  deduct_refunds: boolean;
  adjust_cancellations: boolean;
  updated_at?: string | null;
};

export const DEFAULT_COMMISSION_SETTINGS: CommissionSettings = {
  id: "default",
  default_commission_pct: 10,
  min_commission_amount: null,
  max_commission_amount: null,
  commission_on_shipping: false,
  default_pricing_model: "commission",
  settlement_schedule: "weekly",
  min_settlement_amount: 500,
  settlement_hold_days: 0,
  require_delivery_for_settlement: true,
  allow_settlement_with_pending_refund: false,
  deduct_refunds: true,
  adjust_cancellations: true,
};

/**
 * Converts rupees to exact integer paise using half-up rounding.
 */
export function toPaise(rupees: number): number {
  const n = Number(rupees || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Math.sign(n) * Number.EPSILON) * 100);
}

/**
 * Converts integer paise back to exact 2-decimal rupees.
 */
export function fromPaise(paise: number): number {
  const p = Math.round(Number(paise || 0));
  if (!Number.isFinite(p)) return 0;
  return p / 100;
}

/**
 * Converts percentage (e.g. 10.25%) to integer basis points (1025).
 */
export function pctToBps(pct: number): number {
  const n = Number(pct || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const clamped = Math.min(100, Math.max(0, n));
  return Math.round((clamped + Number.EPSILON) * 100);
}

/**
 * Computes integer paise commission from integer paise eligible base and percentage rate.
 * Uses exact integer basis points with half-up rounding:
 *   commission_paise = floor((eligiblePaise * rateBps + 5000) / 10000)
 * Applies optional min/max commission limits (also clamped so commission never exceeds eligiblePaise).
 */
export function computeCommissionPaise(params: {
  eligiblePaise: number;
  ratePct: number;
  minCommissionRupees?: number | null;
  maxCommissionRupees?: number | null;
}): number {
  const eligible = Math.max(0, Math.round(Number(params.eligiblePaise || 0)));
  if (eligible <= 0) return 0;

  const rateBps = pctToBps(params.ratePct);
  let commissionPaise = Math.floor((eligible * rateBps + 5000) / 10000);

  if (
    params.minCommissionRupees !== null &&
    params.minCommissionRupees !== undefined &&
    Number.isFinite(Number(params.minCommissionRupees)) &&
    Number(params.minCommissionRupees) > 0
  ) {
    const minPaise = toPaise(Number(params.minCommissionRupees));
    commissionPaise = Math.max(commissionPaise, minPaise);
  }

  if (
    params.maxCommissionRupees !== null &&
    params.maxCommissionRupees !== undefined &&
    Number.isFinite(Number(params.maxCommissionRupees)) &&
    Number(params.maxCommissionRupees) >= 0
  ) {
    const maxPaise = toPaise(Number(params.maxCommissionRupees));
    commissionPaise = Math.min(commissionPaise, maxPaise);
  }

  return Math.max(0, Math.min(eligible, commissionPaise));
}

export type HybridCommissionResolution = {
  ratePct: number;
  source: CommissionRuleSource;
  ruleLabel: string;
  minCommissionAmount: number | null;
  maxCommissionAmount: number | null;
};

/**
 * Authoritative Hybrid Commission Resolver:
 *   1. Seller-specific commission override (if active)
 *   2. Category-specific commission rule (if active)
 *   3. Global default commission (configurable, initial default 10%)
 */
export function resolveHybridCommissionRate(params: {
  sellerCommissionPct?: number | null;
  sellerOverrideActive?: boolean;
  sellerMinCommission?: number | null;
  sellerMaxCommission?: number | null;
  categoryCommissionPct?: number | null;
  categoryRuleActive?: boolean;
  categoryName?: string | null;
  categoryMinCommission?: number | null;
  categoryMaxCommission?: number | null;
  defaultCommissionPct?: number | null;
  globalMinCommission?: number | null;
  globalMaxCommission?: number | null;
  productCommissionPct?: number | null;
}): HybridCommissionResolution {
  const isValidPct = (v: unknown): v is number => {
    if (v === null || v === undefined || v === "") return false;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100;
  };
  const roundPct = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  if (params.sellerOverrideActive !== false && isValidPct(params.sellerCommissionPct)) {
    const ratePct = roundPct(Number(params.sellerCommissionPct));
    return {
      ratePct,
      source: "seller_override",
      ruleLabel: `Seller Override (${ratePct}%)`,
      minCommissionAmount:
        params.sellerMinCommission ?? params.globalMinCommission ?? null,
      maxCommissionAmount:
        params.sellerMaxCommission ?? params.globalMaxCommission ?? null,
    };
  }

  if (params.categoryRuleActive !== false && isValidPct(params.categoryCommissionPct)) {
    const ratePct = roundPct(Number(params.categoryCommissionPct));
    const catSuffix = params.categoryName ? ` · ${params.categoryName}` : "";
    return {
      ratePct,
      source: "category_rule",
      ruleLabel: `Category Rule (${ratePct}%${catSuffix})`,
      minCommissionAmount:
        params.categoryMinCommission ?? params.globalMinCommission ?? null,
      maxCommissionAmount:
        params.categoryMaxCommission ?? params.globalMaxCommission ?? null,
    };
  }

  if (isValidPct(params.productCommissionPct)) {
    const ratePct = roundPct(Number(params.productCommissionPct));
    return {
      ratePct,
      source: "product_override",
      ruleLabel: `Product Rule (${ratePct}%)`,
      minCommissionAmount: params.globalMinCommission ?? null,
      maxCommissionAmount: params.globalMaxCommission ?? null,
    };
  }

  const globalPct = isValidPct(params.defaultCommissionPct)
    ? roundPct(Number(params.defaultCommissionPct))
    : DEFAULT_COMMISSION_SETTINGS.default_commission_pct;

  return {
    ratePct: globalPct,
    source: "global_default",
    ruleLabel: `Global Default (${globalPct}%)`,
    minCommissionAmount: params.globalMinCommission ?? null,
    maxCommissionAmount: params.globalMaxCommission ?? null,
  };
}

/**
 * Resolves which commercial pricing model applies to a Seller / Category / Product:
 *   1. Explicit product pricing model (when configured via approved price list)
 *   2. Seller pricing model override
 *   3. Category pricing model
 *   4. Global default pricing model ("commission")
 */
export function resolveCommercialPricingModel(params: {
  productPricingModel?: string | null;
  sellerPricingModel?: string | null;
  categoryPricingModel?: string | null;
  globalPricingModel?: string | null;
}): PricingModelType {
  const candidates = [
    params.productPricingModel,
    params.sellerPricingModel,
    params.categoryPricingModel,
    params.globalPricingModel,
  ];
  for (const c of candidates) {
    const normalized = String(c || "").trim().toLowerCase();
    if (normalized === "commission" || normalized === "admin_final_price") {
      return normalized;
    }
  }
  return "commission";
}

/**
 * Backward-compatible commission percentage helper preserved for existing tests and legacy callers.
 */
export function resolveEffectiveCommissionPct(params: {
  productCommissionPct?: number | null;
  partnerCommissionPct?: number | null;
  categoryCommissionPct?: number | null;
  defaultCommissionPct?: number | null;
}): number {
  const candidates = [
    params.partnerCommissionPct,
    params.productCommissionPct,
    params.categoryCommissionPct,
    params.defaultCommissionPct,
    DEFAULT_COMMISSION_SETTINGS.default_commission_pct,
  ];

  for (const candidate of candidates) {
    if (candidate !== null && candidate !== undefined) {
      const n = Number(candidate);
      if (Number.isFinite(n) && n >= 0 && n <= 100) {
        return Math.round((n + Number.EPSILON) * 100) / 100;
      }
    }
  }
  return DEFAULT_COMMISSION_SETTINGS.default_commission_pct;
}

export type SuborderCommissionSnapshotInput = {
  isFirstParty: boolean;
  pricingModel?: PricingModelType;
  productSubtotal: number;
  agreedSellerPayoutTotal?: number | null;
  sellerFundedDiscount?: number;
  platformFundedDiscount?: number;
  shippingAmount?: number;
  gatewayFeeAmount?: number;
  commissionOnShipping?: boolean;
  platformCommissionEnabled?: boolean;
  sellerCommissionPct?: number | null;
  sellerOverrideActive?: boolean;
  sellerMinCommission?: number | null;
  sellerMaxCommission?: number | null;
  categoryCommissionPct?: number | null;
  categoryRuleActive?: boolean;
  categoryName?: string | null;
  categoryMinCommission?: number | null;
  categoryMaxCommission?: number | null;
  productCommissionPct?: number | null;
  commissionSettings?: CommissionSettings;
};

export type ImmutableCommissionSnapshot = {
  pricing_model: PricingModelType;
  product_subtotal: number;
  seller_funded_discount: number;
  platform_funded_discount: number;
  eligible_commission_amount: number;
  applied_commission_pct: number;
  commission_rule_source: CommissionRuleSource;
  commission_rule_label: string;
  commission_amount: number;
  agreed_seller_payout_total: number | null;
  platform_margin_amount: number;
  seller_net_earnings: number;
  shipping_amount: number;
  commission_on_shipping: boolean;
  gateway_fee_amount: number;
  refund_adjustment_amount: number;
  commission_refund_adjustment: number;
  settlement_status: SettlementStatus;
  double_deduction_prevented: boolean;
  snapshot_version: number;
  captured_at: string;
};

/**
 * Computes an IMMUTABLE, exact integer-paise financial snapshot for a seller suborder.
 *
 * Guarantees:
 * - Zero floating-point drift (all arithmetic in integer paise).
 * - Seller-funded discounts reduce seller eligible value BEFORE commission.
 * - Platform-funded discounts do NOT reduce seller earnings; recorded as platform cost.
 * - Shipping is excluded from commission unless `commissionOnShipping === true`.
 * - In `admin_final_price` mode, platform margin is `product_subtotal - agreed_seller_payout_total`,
 *   and NO additional percentage commission is deducted (strictly preventing double deduction).
 */
export function calculateSuborderCommissionSnapshot(
  input: SuborderCommissionSnapshotInput
): ImmutableCommissionSnapshot {
  const settings = input.commissionSettings || DEFAULT_COMMISSION_SETTINGS;
  const pricingModel: PricingModelType = input.pricingModel || "commission";
  const subtotalPaise = Math.max(0, toPaise(input.productSubtotal));
  const sellerDiscountPaise = Math.min(
    subtotalPaise,
    Math.max(0, toPaise(input.sellerFundedDiscount || 0))
  );
  const platformDiscountPaise = Math.min(
    Math.max(0, subtotalPaise - sellerDiscountPaise),
    Math.max(0, toPaise(input.platformFundedDiscount || 0))
  );
  const shippingPaise = Math.max(0, toPaise(input.shippingAmount || 0));
  const gatewayFeePaise = Math.max(0, toPaise(input.gatewayFeeAmount || 0));
  const commissionOnShipping =
    input.commissionOnShipping ?? settings.commission_on_shipping === true;
  const nowIso = new Date().toISOString();

  // First-party SWAMY FOODS direct products: 0 commission, 100% retained
  if (input.isFirstParty) {
    return {
      pricing_model: pricingModel,
      product_subtotal: fromPaise(subtotalPaise),
      seller_funded_discount: fromPaise(sellerDiscountPaise),
      platform_funded_discount: fromPaise(platformDiscountPaise),
      eligible_commission_amount: 0,
      applied_commission_pct: 0,
      commission_rule_source: "first_party_direct",
      commission_rule_label: "SWAMY FOODS Direct (0%)",
      commission_amount: 0,
      agreed_seller_payout_total: null,
      platform_margin_amount: 0,
      seller_net_earnings: fromPaise(Math.max(0, subtotalPaise - sellerDiscountPaise)),
      shipping_amount: fromPaise(shippingPaise),
      commission_on_shipping: false,
      gateway_fee_amount: fromPaise(gatewayFeePaise),
      refund_adjustment_amount: 0,
      commission_refund_adjustment: 0,
      settlement_status: "eligible",
      double_deduction_prevented: true,
      snapshot_version: 2,
      captured_at: nowIso,
    };
  }

  // MODEL 2 — ADMIN FINAL PRICE / AGREED SELLER PAYOUT MODEL (NO DOUBLE COMMISSION DEDUCTION)
  if (
    pricingModel === "admin_final_price" &&
    input.agreedSellerPayoutTotal !== null &&
    input.agreedSellerPayoutTotal !== undefined &&
    Number.isFinite(Number(input.agreedSellerPayoutTotal)) &&
    Number(input.agreedSellerPayoutTotal) >= 0
  ) {
    const agreedPayoutPaise = Math.max(0, toPaise(Number(input.agreedSellerPayoutTotal)));
    const sellerNetPaise = Math.max(0, agreedPayoutPaise - sellerDiscountPaise);
    const grossMarginPaise = subtotalPaise - agreedPayoutPaise;
    const effectiveMarginPct =
      subtotalPaise > 0
        ? Math.round((Math.max(0, grossMarginPaise) / subtotalPaise) * 10000) / 100
        : 0;

    return {
      pricing_model: "admin_final_price",
      product_subtotal: fromPaise(subtotalPaise),
      seller_funded_discount: fromPaise(sellerDiscountPaise),
      platform_funded_discount: fromPaise(platformDiscountPaise),
      eligible_commission_amount: fromPaise(Math.max(0, subtotalPaise - sellerDiscountPaise)),
      applied_commission_pct: effectiveMarginPct,
      commission_rule_source: "admin_final_price_margin",
      commission_rule_label: `Admin Final Price / Agreed Payout (Margin ${effectiveMarginPct}%)`,
      // Zero separate commission deduction to prevent double deduction
      commission_amount: 0,
      agreed_seller_payout_total: fromPaise(agreedPayoutPaise),
      platform_margin_amount: fromPaise(grossMarginPaise),
      seller_net_earnings: fromPaise(sellerNetPaise),
      shipping_amount: fromPaise(shippingPaise),
      commission_on_shipping: false,
      gateway_fee_amount: fromPaise(gatewayFeePaise),
      refund_adjustment_amount: 0,
      commission_refund_adjustment: 0,
      settlement_status: "pending",
      double_deduction_prevented: true,
      snapshot_version: 2,
      captured_at: nowIso,
    };
  }

  // MODEL 1 — HYBRID COMMISSION MODEL
  const eligibleBasePaise = Math.max(
    0,
    subtotalPaise - sellerDiscountPaise + (commissionOnShipping ? shippingPaise : 0)
  );

  if (input.platformCommissionEnabled === false) {
    return {
      pricing_model: "commission",
      product_subtotal: fromPaise(subtotalPaise),
      seller_funded_discount: fromPaise(sellerDiscountPaise),
      platform_funded_discount: fromPaise(platformDiscountPaise),
      eligible_commission_amount: fromPaise(eligibleBasePaise),
      applied_commission_pct: 0,
      commission_rule_source: "commission_disabled",
      commission_rule_label: "Platform Commission Paused (0%)",
      commission_amount: 0,
      agreed_seller_payout_total: null,
      platform_margin_amount: 0,
      seller_net_earnings: fromPaise(Math.max(0, subtotalPaise - sellerDiscountPaise)),
      shipping_amount: fromPaise(shippingPaise),
      commission_on_shipping: commissionOnShipping,
      gateway_fee_amount: fromPaise(gatewayFeePaise),
      refund_adjustment_amount: 0,
      commission_refund_adjustment: 0,
      settlement_status: "pending",
      double_deduction_prevented: true,
      snapshot_version: 2,
      captured_at: nowIso,
    };
  }

  const rule = resolveHybridCommissionRate({
    sellerCommissionPct: input.sellerCommissionPct,
    sellerOverrideActive: input.sellerOverrideActive,
    sellerMinCommission: input.sellerMinCommission,
    sellerMaxCommission: input.sellerMaxCommission,
    categoryCommissionPct: input.categoryCommissionPct,
    categoryRuleActive: input.categoryRuleActive,
    categoryName: input.categoryName,
    categoryMinCommission: input.categoryMinCommission,
    categoryMaxCommission: input.categoryMaxCommission,
    productCommissionPct: input.productCommissionPct,
    defaultCommissionPct: settings.default_commission_pct,
    globalMinCommission: settings.min_commission_amount,
    globalMaxCommission: settings.max_commission_amount,
  });

  const commissionPaise = computeCommissionPaise({
    eligiblePaise: eligibleBasePaise,
    ratePct: rule.ratePct,
    minCommissionRupees: rule.minCommissionAmount,
    maxCommissionRupees: rule.maxCommissionAmount,
  });

  const sellerProductNetPaise = Math.max(
    0,
    subtotalPaise - sellerDiscountPaise - commissionPaise
  );

  return {
    pricing_model: "commission",
    product_subtotal: fromPaise(subtotalPaise),
    seller_funded_discount: fromPaise(sellerDiscountPaise),
    platform_funded_discount: fromPaise(platformDiscountPaise),
    eligible_commission_amount: fromPaise(eligibleBasePaise),
    applied_commission_pct: rule.ratePct,
    commission_rule_source: rule.source,
    commission_rule_label: rule.ruleLabel,
    commission_amount: fromPaise(commissionPaise),
    agreed_seller_payout_total: null,
    platform_margin_amount: fromPaise(commissionPaise),
    seller_net_earnings: fromPaise(sellerProductNetPaise),
    shipping_amount: fromPaise(shippingPaise),
    commission_on_shipping: commissionOnShipping,
    gateway_fee_amount: fromPaise(gatewayFeePaise),
    refund_adjustment_amount: 0,
    commission_refund_adjustment: 0,
    settlement_status: "pending",
    double_deduction_prevented: true,
    snapshot_version: 2,
    captured_at: nowIso,
  };
}

/**
 * Proportionally reverses seller net earnings & platform commission/margin on a confirmed refund.
 * Strictly integer paise arithmetic; caps cumulative adjustments so duplicate events can never
 * over-reverse a suborder.
 */
export function calculateRefundAccountingAdjustment(params: {
  suborderSubtotal: number;
  suborderCommissionAmount: number;
  suborderPlatformMarginAmount?: number;
  suborderNetSellerPayable: number;
  suborderAllocatedShipping?: number;
  alreadyRefundAdjustedAmount?: number;
  alreadyCommissionReversed?: number;
  refundAmountForSuborder: number;
  isFullOrderRefund?: boolean;
}): {
  deltaRefundAdjustment: number;
  deltaCommissionReversal: number;
  deltaSellerPayableReversal: number;
  newTotalRefundAdjustment: number;
  newTotalCommissionReversal: number;
  newRemainingSellerPayable: number;
  newSettlementStatus: SettlementStatus | null;
} {
  const subtotalPaise = Math.max(0, toPaise(params.suborderSubtotal));
  const shippingPaise = Math.max(0, toPaise(params.suborderAllocatedShipping || 0));
  const origCommissionPaise = Math.max(
    0,
    toPaise(
      params.suborderCommissionAmount > 0
        ? params.suborderCommissionAmount
        : params.suborderPlatformMarginAmount || 0
    )
  );
  const origSellerPayablePaise = Math.max(0, toPaise(params.suborderNetSellerPayable));
  const alreadyRefundPaise = Math.max(0, toPaise(params.alreadyRefundAdjustedAmount || 0));
  const alreadyCommRevPaise = Math.max(0, toPaise(params.alreadyCommissionReversed || 0));

  const maxRefundableBasePaise = subtotalPaise + shippingPaise;
  const remainingRefundablePaise = Math.max(0, maxRefundableBasePaise - alreadyRefundPaise);
  const requestedPaise = params.isFullOrderRefund
    ? remainingRefundablePaise
    : Math.min(remainingRefundablePaise, Math.max(0, toPaise(params.refundAmountForSuborder)));

  if (requestedPaise <= 0 || subtotalPaise <= 0) {
    return {
      deltaRefundAdjustment: 0,
      deltaCommissionReversal: 0,
      deltaSellerPayableReversal: 0,
      newTotalRefundAdjustment: fromPaise(alreadyRefundPaise),
      newTotalCommissionReversal: fromPaise(alreadyCommRevPaise),
      newRemainingSellerPayable: fromPaise(
        Math.max(0, origSellerPayablePaise - Math.max(0, alreadyRefundPaise - alreadyCommRevPaise))
      ),
      newSettlementStatus: null,
    };
  }

  // Product share of the refund (shipping refunded separately, not deducted from seller product earnings)
  const productRefundPaise = params.isFullOrderRefund
    ? Math.max(0, subtotalPaise - Math.min(subtotalPaise, alreadyRefundPaise))
    : Math.min(
        Math.max(0, subtotalPaise - Math.min(subtotalPaise, alreadyRefundPaise)),
        requestedPaise
      );

  const ratioBps =
    subtotalPaise > 0 ? Math.min(10000, Math.round((productRefundPaise * 10000) / subtotalPaise)) : 0;

  const targetCommissionRevPaise = params.isFullOrderRefund
    ? Math.max(0, origCommissionPaise - alreadyCommRevPaise)
    : Math.min(
        Math.max(0, origCommissionPaise - alreadyCommRevPaise),
        Math.floor((origCommissionPaise * ratioBps + 5000) / 10000)
      );

  const remainingSellerPayableBefore = Math.max(
    0,
    origSellerPayablePaise - Math.max(0, alreadyRefundPaise - alreadyCommRevPaise)
  );
  const deltaSellerPayableReversalPaise = params.isFullOrderRefund
    ? remainingSellerPayableBefore
    : Math.min(
        remainingSellerPayableBefore,
        Math.max(0, productRefundPaise - targetCommissionRevPaise)
      );

  const newTotalRefundPaise = Math.min(subtotalPaise, alreadyRefundPaise + productRefundPaise);
  const newTotalCommRevPaise = Math.min(origCommissionPaise, alreadyCommRevPaise + targetCommissionRevPaise);
  const newRemainingSellerPayablePaise = Math.max(
    0,
    remainingSellerPayableBefore - deltaSellerPayableReversalPaise
  );

  const isFullyReversed =
    params.isFullOrderRefund === true || newRemainingSellerPayablePaise <= 0;

  return {
    deltaRefundAdjustment: fromPaise(productRefundPaise),
    deltaCommissionReversal: fromPaise(targetCommissionRevPaise),
    deltaSellerPayableReversal: fromPaise(deltaSellerPayableReversalPaise),
    newTotalRefundAdjustment: fromPaise(newTotalRefundPaise),
    newTotalCommissionReversal: fromPaise(newTotalCommRevPaise),
    newRemainingSellerPayable: fromPaise(newRemainingSellerPayablePaise),
    newSettlementStatus: isFullyReversed ? "reversed" : null,
  };
}

/**
 * Validates settlement status transitions and enforces provider payment evidence before `paid`.
 */
const ALLOWED_SETTLEMENT_TRANSITIONS: Record<string, readonly SettlementStatus[]> = {
  draft: ["pending", "eligible", "reversed"],
  pending_approval: ["pending", "eligible", "processing", "failed", "reversed"],
  approved: ["eligible", "processing", "paid", "failed", "reversed"],
  on_hold: ["pending", "eligible", "failed", "reversed"],
  pending: ["eligible", "processing", "failed", "reversed"],
  eligible: ["processing", "failed", "reversed"],
  processing: ["paid", "failed", "reversed"],
  paid: ["reversed"],
  failed: ["eligible", "processing", "reversed"],
  reversed: [],
  cancelled: [],
};

export function validateSettlementTransition(params: {
  currentStatus: string;
  nextStatus: string;
  payoutProvider?: string | null;
  payoutReference?: string | null;
  providerEvidence?: Record<string, unknown> | null;
  failureReason?: string | null;
}):
  | { allowed: true; nextStatus: SettlementStatus }
  | { allowed: false; error: string } {
  const current = String(params.currentStatus || "pending").trim().toLowerCase();
  const next = String(params.nextStatus || "").trim().toLowerCase();

  const validTargets: readonly SettlementStatus[] = [
    "pending",
    "eligible",
    "processing",
    "paid",
    "failed",
    "reversed",
  ];
  if (!validTargets.includes(next as SettlementStatus)) {
    return {
      allowed: false,
      error: `Unsupported settlement status "${next}". Use pending, eligible, processing, paid, failed, or reversed.`,
    };
  }

  const allowedNext = ALLOWED_SETTLEMENT_TRANSITIONS[current] || [];
  if (current !== next && !allowedNext.includes(next as SettlementStatus)) {
    return {
      allowed: false,
      error: `Cannot transition settlement from "${current}" directly to "${next}".`,
    };
  }

  if (next === "paid") {
    const provider = String(params.payoutProvider || "").trim();
    const reference = String(params.payoutReference || "").trim();
    const hasEvidence =
      params.providerEvidence &&
      typeof params.providerEvidence === "object" &&
      Object.keys(params.providerEvidence).length > 0;

    if (!provider || !reference || !hasEvidence) {
      return {
        allowed: false,
        error:
          "Cannot mark a settlement as PAID without confirmed payout provider, payout reference/UTR, and provider evidence.",
      };
    }
  }

  if (next === "failed") {
    const reason = String(params.failureReason || "").trim();
    if (!reason) {
      return {
        allowed: false,
        error: "Provide a clear failure reason before marking a settlement as FAILED.",
      };
    }
  }

  return { allowed: true, nextStatus: next as SettlementStatus };
}

/**
 * Evaluates whether a seller suborder is eligible for settlement creation.
 * Never auto-pays sellers upon customer payment; strictly checks delivery,
 * cancellation, refund holds, and prevents settling an already-locked suborder.
 */
export function evaluateSuborderSettlementEligibility(params: {
  paymentStatus: string;
  fulfillmentStatus: string;
  settlementStatus?: string | null;
  settlementId?: string | null;
  isCancelled?: boolean;
  hasPendingRefund?: boolean;
  netPayableAmount: number;
  deliveredAt?: string | null;
  settings?: CommissionSettings;
  nowMs?: number;
}): { eligible: boolean; reason?: string } {
  const settings = params.settings || DEFAULT_COMMISSION_SETTINGS;
  const payment = String(params.paymentStatus || "").trim().toLowerCase();
  const fulfillment = String(params.fulfillmentStatus || "").trim().toLowerCase();
  const settlementSt = String(params.settlementStatus || "pending").trim().toLowerCase();

  if (params.settlementId || ["processing", "paid"].includes(settlementSt)) {
    return { eligible: false, reason: "Suborder is already assigned or settled." };
  }
  if (settlementSt === "reversed") {
    return { eligible: false, reason: "Suborder settlement was reversed." };
  }
  if (payment !== "paid" && payment !== "captured") {
    return { eligible: false, reason: "Customer payment not captured." };
  }
  if (
    params.isCancelled ||
    fulfillment === "cancelled" ||
    fulfillment === "rejected" ||
    fulfillment === "refunded"
  ) {
    return { eligible: false, reason: "Suborder was cancelled, rejected, or refunded." };
  }
  if (params.hasPendingRefund && settings.allow_settlement_with_pending_refund !== true) {
    return { eligible: false, reason: "Held due to pending refund verification." };
  }
  if (settings.require_delivery_for_settlement !== false && fulfillment !== "delivered") {
    return { eligible: false, reason: "Awaiting verified delivery completion." };
  }
  if (toPaise(params.netPayableAmount) <= 0) {
    return { eligible: false, reason: "Remaining net seller payable is zero." };
  }

  const holdDays = Math.max(0, Math.floor(Number(settings.settlement_hold_days || 0)));
  if (holdDays > 0 && params.deliveredAt) {
    const deliveredMs = Date.parse(params.deliveredAt);
    const nowMs = params.nowMs ?? Date.now();
    if (Number.isFinite(deliveredMs) && nowMs - deliveredMs < holdDays * 86_400_000) {
      return {
        eligible: false,
        reason: `Within ${holdDays}-day post-delivery settlement hold window.`,
      };
    }
  }

  return { eligible: true };
}

export type CommissionOrderLineInput = {
  orderId: string;
  paymentStatus: string;
  orderStatus: string;
  lineSubtotal: number;
  refundedAmount: number;
  isCancelled: boolean;
  hasPendingRefund: boolean;
  productCommissionPct?: number | null;
  partnerCommissionPct?: number | null;
  categoryCommissionPct?: number | null;
  /** Optional immutable snapshot override so historical orders never recalculate on rate changes */
  snapshotCommissionAmount?: number | null;
  snapshotCommissionPct?: number | null;
  snapshotSellerNetEarnings?: number | null;
  sellerFundedDiscount?: number;
  platformFundedDiscount?: number;
};

export type CommissionCalculationResult = {
  grossSales: number;
  eligibleDeliveredSales: number;
  ineligibleInProgressSales: number;
  sellerFundedDiscounts: number;
  platformFundedDiscounts: number;
  refundDeductions: number;
  cancellationAdjustments: number;
  netSalesAfterAdjustments: number;
  effectiveCommissionPct: number;
  commissionAmount: number;
  netPartnerPayable: number;
  eligibleOrderCount: number;
  blockedByPendingRefundCount: number;
  meetsMinimumSettlement: boolean;
};

export function isLineEligibleForSettlement(line: {
  paymentStatus: string;
  orderStatus: string;
  isCancelled: boolean;
  hasPendingRefund: boolean;
}): { eligible: boolean; reason?: string } {
  const payment = String(line.paymentStatus || "").trim().toLowerCase();
  const status = String(line.orderStatus || "").trim().toLowerCase();

  if (payment !== "paid" && payment !== "captured") {
    return { eligible: false, reason: "Payment not captured" };
  }
  if (
    line.isCancelled ||
    status === "cancelled" ||
    status === "rejected" ||
    status === "refunded"
  ) {
    return { eligible: false, reason: "Order cancelled or refunded" };
  }
  if (line.hasPendingRefund) {
    return { eligible: false, reason: "Pending refund verification" };
  }
  if (status !== "delivered") {
    return { eligible: false, reason: "Delivery not yet completed" };
  }
  return { eligible: true };
}

export function calculatePartnerSettlement(
  lines: CommissionOrderLineInput[],
  settings: CommissionSettings = DEFAULT_COMMISSION_SETTINGS
): CommissionCalculationResult {
  let grossSalesPaise = 0;
  let eligibleDeliveredSalesPaise = 0;
  let ineligibleInProgressSalesPaise = 0;
  let sellerFundedDiscountsPaise = 0;
  let platformFundedDiscountsPaise = 0;
  let refundDeductionsPaise = 0;
  let cancellationAdjustmentsPaise = 0;
  let commissionAmountPaise = 0;
  let netPartnerPayablePaise = 0;
  let blockedByPendingRefundCount = 0;
  const eligibleOrders = new Set<string>();

  for (const line of lines) {
    const subtotalPaise = Math.max(0, toPaise(line.lineSubtotal));
    const sellerDiscPaise = Math.min(
      subtotalPaise,
      Math.max(0, toPaise(line.sellerFundedDiscount || 0))
    );
    const platformDiscPaise = Math.max(0, toPaise(line.platformFundedDiscount || 0));
    const refundedPaise = Math.min(subtotalPaise, Math.max(0, toPaise(line.refundedAmount)));
    const payment = String(line.paymentStatus || "").trim().toLowerCase();

    if (payment === "paid" || payment === "captured") {
      grossSalesPaise += subtotalPaise;
      sellerFundedDiscountsPaise += sellerDiscPaise;
      platformFundedDiscountsPaise += platformDiscPaise;
    }

    if (line.hasPendingRefund) {
      blockedByPendingRefundCount += 1;
      ineligibleInProgressSalesPaise += subtotalPaise;
      continue;
    }

    const orderSt = String(line.orderStatus || "").toLowerCase();
    if (line.isCancelled || orderSt === "cancelled" || orderSt === "rejected") {
      if (settings.adjust_cancellations && (payment === "paid" || payment === "captured")) {
        cancellationAdjustmentsPaise += subtotalPaise;
      }
      continue;
    }

    const eligibility = isLineEligibleForSettlement(line);
    if (!eligibility.eligible) {
      if (payment === "paid" || payment === "captured") {
        ineligibleInProgressSalesPaise += subtotalPaise;
      }
      continue;
    }

    eligibleOrders.add(line.orderId);
    eligibleDeliveredSalesPaise += subtotalPaise;

    const effectiveRefundPaise = settings.deduct_refunds ? refundedPaise : 0;
    refundDeductionsPaise += effectiveRefundPaise;

    // Respect immutable snapshot values when present so historical orders NEVER mutate on future rate updates
    if (
      line.snapshotSellerNetEarnings !== null &&
      line.snapshotSellerNetEarnings !== undefined &&
      line.snapshotCommissionAmount !== null &&
      line.snapshotCommissionAmount !== undefined
    ) {
      const snapCommPaise = Math.max(0, toPaise(line.snapshotCommissionAmount));
      const snapSellerPaise = Math.max(0, toPaise(line.snapshotSellerNetEarnings));
      commissionAmountPaise += snapCommPaise;
      netPartnerPayablePaise += Math.max(0, snapSellerPaise - effectiveRefundPaise);
      continue;
    }

    const eligibleLinePaise = Math.max(0, subtotalPaise - sellerDiscPaise - effectiveRefundPaise);
    const ratePct =
      line.snapshotCommissionPct !== null && line.snapshotCommissionPct !== undefined
        ? Number(line.snapshotCommissionPct)
        : resolveEffectiveCommissionPct({
            productCommissionPct: line.productCommissionPct,
            partnerCommissionPct: line.partnerCommissionPct,
            categoryCommissionPct: line.categoryCommissionPct,
            defaultCommissionPct: settings.default_commission_pct,
          });

    const lineCommissionPaise = computeCommissionPaise({
      eligiblePaise: eligibleLinePaise,
      ratePct,
      minCommissionRupees: settings.min_commission_amount,
      maxCommissionRupees: settings.max_commission_amount,
    });
    commissionAmountPaise += lineCommissionPaise;
    netPartnerPayablePaise += Math.max(0, eligibleLinePaise - lineCommissionPaise);
  }

  const netSalesAfterAdjustmentsPaise = Math.max(
    0,
    eligibleDeliveredSalesPaise - sellerFundedDiscountsPaise - refundDeductionsPaise
  );
  const effectiveCommissionPct =
    netSalesAfterAdjustmentsPaise > 0
      ? Math.round((commissionAmountPaise / netSalesAfterAdjustmentsPaise) * 10000) / 100
      : settings.default_commission_pct;

  const netPartnerPayable = fromPaise(netPartnerPayablePaise);

  return {
    grossSales: fromPaise(grossSalesPaise),
    eligibleDeliveredSales: fromPaise(eligibleDeliveredSalesPaise),
    ineligibleInProgressSales: fromPaise(ineligibleInProgressSalesPaise),
    sellerFundedDiscounts: fromPaise(sellerFundedDiscountsPaise),
    platformFundedDiscounts: fromPaise(platformFundedDiscountsPaise),
    refundDeductions: fromPaise(refundDeductionsPaise),
    cancellationAdjustments: fromPaise(cancellationAdjustmentsPaise),
    netSalesAfterAdjustments: fromPaise(netSalesAfterAdjustmentsPaise),
    effectiveCommissionPct,
    commissionAmount: fromPaise(commissionAmountPaise),
    netPartnerPayable,
    eligibleOrderCount: eligibleOrders.size,
    blockedByPendingRefundCount,
    meetsMinimumSettlement: netPartnerPayable >= settings.min_settlement_amount,
  };
}

export type MarketplaceFinancialReportInputSuborder = {
  is_first_party?: boolean;
  pricing_model?: string | null;
  subtotal_amount: number;
  seller_funded_discount?: number;
  platform_funded_discount?: number;
  commission_amount?: number;
  platform_margin_amount?: number;
  net_seller_payable?: number;
  allocated_shipping_amount?: number;
  gateway_fee_amount?: number;
  refund_adjustment_amount?: number;
  commission_refund_adjustment?: number;
  payment_status?: string;
  fulfillment_status?: string;
  settlement_status?: string;
};

export type MarketplaceFinancialReportInputSettlement = {
  status: string;
  net_payable: number;
};

export type MarketplaceFinancialReport = {
  grossProductSales: number;
  shippingCollectedSeparately: number;
  sellerFundedDiscounts: number;
  platformFundedDiscounts: number;
  grossCommissionAndMarginRevenue: number;
  commissionRevenue: number;
  adminPriceMarginRevenue: number;
  sellerPayableBalance: number;
  gatewayFees: number;
  refundAdjustments: number;
  commissionRefundReversals: number;
  /**
   * Explicitly labeled Platform Contribution (NOT Net Profit).
   * Formula: Gross Commission & Price Margin Revenue - Platform-Funded Discounts
   *          - Gateway Fees - Commission Refund Reversals.
   */
  platformContribution: number;
  platformContributionNote: string;
  settlementTotals: {
    pending: number;
    eligible: number;
    processing: number;
    paid: number;
    failed: number;
    reversed: number;
  };
};

/**
 * Aggregates authoritative server-side Marketplace Financial & Platform Contribution metrics.
 * Strictly separates shipping from product revenue and NEVER labels gross commission as net profit.
 */
export function buildMarketplaceFinancialReport(params: {
  suborders: MarketplaceFinancialReportInputSuborder[];
  settlements?: MarketplaceFinancialReportInputSettlement[];
}): MarketplaceFinancialReport {
  let grossProductSalesPaise = 0;
  let shippingPaise = 0;
  let sellerDiscPaise = 0;
  let platformDiscPaise = 0;
  let commissionRevPaise = 0;
  let adminMarginRevPaise = 0;
  let sellerPayablePaise = 0;
  let gatewayFeesPaise = 0;
  let refundAdjPaise = 0;
  let commRefundRevPaise = 0;

  for (const sub of params.suborders) {
    const payment = String(sub.payment_status || "paid").toLowerCase();
    if (!["paid", "captured", "partially_refunded", "refunded", "refund_pending"].includes(payment)) {
      continue;
    }

    grossProductSalesPaise += Math.max(0, toPaise(sub.subtotal_amount));
    shippingPaise += Math.max(0, toPaise(sub.allocated_shipping_amount || 0));
    sellerDiscPaise += Math.max(0, toPaise(sub.seller_funded_discount || 0));
    platformDiscPaise += Math.max(0, toPaise(sub.platform_funded_discount || 0));
    gatewayFeesPaise += Math.max(0, toPaise(sub.gateway_fee_amount || 0));
    refundAdjPaise += Math.max(0, toPaise(sub.refund_adjustment_amount || 0));
    commRefundRevPaise += Math.max(0, toPaise(sub.commission_refund_adjustment || 0));

    const pricingModel = String(sub.pricing_model || "commission").toLowerCase();
    if (!sub.is_first_party) {
      if (pricingModel === "admin_final_price") {
        adminMarginRevPaise += toPaise(sub.platform_margin_amount || 0);
      } else {
        commissionRevPaise += Math.max(0, toPaise(sub.commission_amount || 0));
      }

      const st = String(sub.settlement_status || "pending").toLowerCase();
      if (st !== "paid" && st !== "reversed") {
        const netRemaining = Math.max(
          0,
          toPaise(sub.net_seller_payable || 0) -
            Math.max(0, toPaise(sub.refund_adjustment_amount || 0) - toPaise(sub.commission_refund_adjustment || 0))
        );
        sellerPayablePaise += netRemaining;
      }
    }
  }

  const grossCommAndMarginPaise = commissionRevPaise + adminMarginRevPaise;
  const platformContributionPaise =
    grossCommAndMarginPaise - platformDiscPaise - gatewayFeesPaise - commRefundRevPaise;

  const settlementBuckets = {
    pending: 0,
    eligible: 0,
    processing: 0,
    paid: 0,
    failed: 0,
    reversed: 0,
  };

  for (const s of params.settlements || []) {
    const st = String(s.status || "pending").toLowerCase();
    const amt = Math.max(0, toPaise(s.net_payable));
    if (st === "paid" || st === "completed" || st === "settled") {
      settlementBuckets.paid += amt;
    } else if (st === "processing") {
      settlementBuckets.processing += amt;
    } else if (st === "eligible" || st === "approved") {
      settlementBuckets.eligible += amt;
    } else if (st === "failed") {
      settlementBuckets.failed += amt;
    } else if (st === "reversed" || st === "cancelled") {
      settlementBuckets.reversed += amt;
    } else {
      settlementBuckets.pending += amt;
    }
  }

  return {
    grossProductSales: fromPaise(grossProductSalesPaise),
    shippingCollectedSeparately: fromPaise(shippingPaise),
    sellerFundedDiscounts: fromPaise(sellerDiscPaise),
    platformFundedDiscounts: fromPaise(platformDiscPaise),
    grossCommissionAndMarginRevenue: fromPaise(grossCommAndMarginPaise),
    commissionRevenue: fromPaise(commissionRevPaise),
    adminPriceMarginRevenue: fromPaise(adminMarginRevPaise),
    sellerPayableBalance: fromPaise(sellerPayablePaise),
    gatewayFees: fromPaise(gatewayFeesPaise),
    refundAdjustments: fromPaise(refundAdjPaise),
    commissionRefundReversals: fromPaise(commRefundRevPaise),
    platformContribution: fromPaise(platformContributionPaise),
    platformContributionNote:
      "Platform Contribution = Commission & Price Margin Revenue − Platform-Funded Discounts − Payment Gateway Fees − Refund Commission Reversals. Excludes fixed operating overhead, taxes, and shipping pass-through; this is NOT Net Profit.",
    settlementTotals: {
      pending: fromPaise(settlementBuckets.pending),
      eligible: fromPaise(settlementBuckets.eligible),
      processing: fromPaise(settlementBuckets.processing),
      paid: fromPaise(settlementBuckets.paid),
      failed: fromPaise(settlementBuckets.failed),
      reversed: fromPaise(settlementBuckets.reversed),
    },
  };
}
