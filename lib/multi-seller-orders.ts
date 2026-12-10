/**
 * SWAMY FOODS — Multi-Seller Order Partitioning, Seller Isolation & Immutable Suborder Snapshot Engine
 *
 * Supports direct Customer-to-Business Partner orders (single or multi-seller carts):
 * - Groups verified cart items cleanly by seller (`owner_id` or `swamy_foods_direct`).
 * - Enforces Admin ON/OFF control `multi_seller_cart_enabled`.
 * - Allocates shipping, seller-funded discounts, platform-funded discounts, and gateway fees
 *   proportionally in exact integer paise (summing strictly to parent order totals).
 * - Calculates immutable commission / agreed-payout snapshots separately per seller using
 *   `marketplace-commission.ts` (Seller override > Category rule > Global default) with
 *   zero double deduction in Admin Final Price mode.
 * - Enforces strict Partner A vs Partner B ownership isolation and full Order Acceptance +
 *   Fulfilment status transitions (`pending_acceptance`, `accepted`, `rejected`, `preparing`,
 *   `ready_to_ship`, `shipped`, `delivered`, `cancelled`, plus legacy statuses).
 */

import {
  DEFAULT_COMMISSION_SETTINGS,
  calculateSuborderCommissionSnapshot,
  fromPaise,
  resolveCommercialPricingModel,
  toPaise,
  type CommissionRuleSource,
  type CommissionSettings,
  type ImmutableCommissionSnapshot,
  type PricingModelType,
  type SettlementStatus,
} from "./marketplace-commission";

export const FIRST_PARTY_SELLER_KEY = "swamy_foods_direct";
export const FIRST_PARTY_SELLER_NAME = "SWAMY FOODS";

export type SuborderFulfillmentStatus =
  | "pending_acceptance"
  | "accepted"
  | "rejected"
  | "preparing"
  | "confirmed"
  | "processing"
  | "packed"
  | "ready_to_ship"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export type SuborderAcceptanceStatus =
  | "pending_acceptance"
  | "accepted"
  | "rejected"
  | "expired"
  | "escalated"
  | "cancelled";

export type SellerPartitionItemInput = {
  id: string;
  name: string;
  price: number;
  base_unit_price?: number;
  applied_bulk_slab_label?: string | null;
  quantity: number;
  image_url?: string | null;
  category?: string | null;
  weight_grams: number;
  line_weight_grams: number;
  owner_id?: string | null;
  seller_name?: string | null;
  product_commission_pct?: number | null;
  partner_commission_pct?: number | null;
  partner_commission_override_active?: boolean;
  partner_min_commission?: number | null;
  partner_max_commission?: number | null;
  category_commission_pct?: number | null;
  category_rule_active?: boolean;
  category_min_commission?: number | null;
  category_max_commission?: number | null;
  pricing_model?: PricingModelType | null;
  seller_pricing_model?: PricingModelType | null;
  category_pricing_model?: PricingModelType | null;
  agreed_seller_payout?: number | null;
};

export type SellerSuborderDraft = {
  parent_order_id: string;
  seller_key: string;
  seller_user_id: string | null;
  seller_name: string;
  is_first_party: boolean;
  items: Array<{
    product_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    base_unit_price: number;
    agreed_seller_payout: number | null;
    applied_bulk_slab_label: string | null;
    line_subtotal: number;
    weight_grams: number;
    line_weight_grams: number;
    image_url: string | null;
    category: string | null;
  }>;
  item_count: number;
  total_weight_grams: number;
  subtotal_amount: number;
  allocated_shipping_amount: number;
  pricing_model: PricingModelType;
  agreed_seller_payout_total: number | null;
  platform_margin_amount: number;
  seller_funded_discount: number;
  platform_funded_discount: number;
  eligible_commission_amount: number;
  commission_rate_pct: number;
  commission_rule_source: CommissionRuleSource;
  commission_rule_label: string;
  commission_amount: number;
  net_seller_payable: number;
  gateway_fee_amount: number;
  refund_adjustment_amount: number;
  commission_refund_adjustment: number;
  settlement_status: SettlementStatus;
  commission_snapshot_json: ImmutableCommissionSnapshot;
  payment_status: string;
  fulfillment_status: SuborderFulfillmentStatus;
  acceptance_status: SuborderAcceptanceStatus;
};

export function getSellerKey(ownerId: string | null | undefined): string {
  const trimmed = typeof ownerId === "string" ? ownerId.trim() : "";
  return trimmed || FIRST_PARTY_SELLER_KEY;
}

export function getDistinctSellerKeys(
  items: Array<{ owner_id?: string | null }>
): string[] {
  const keys = new Set<string>();
  for (const item of items) {
    keys.add(getSellerKey(item.owner_id));
  }
  return Array.from(keys);
}

/**
 * Validates whether a cart is allowed under the Admin `multi_seller_cart_enabled` setting.
 */
export function validateMultiSellerCartRule(
  items: Array<{ owner_id?: string | null }>,
  multiSellerCartEnabled: boolean
):
  | { ok: true; sellerCount: number; sellerKeys: string[] }
  | { ok: false; sellerCount: number; error: string } {
  const sellerKeys = getDistinctSellerKeys(items);
  if (!multiSellerCartEnabled && sellerKeys.length > 1) {
    return {
      ok: false,
      sellerCount: sellerKeys.length,
      error:
        "Multi-seller checkout is currently disabled by the administrator. Please checkout items from one seller at a time.",
    };
  }
  return {
    ok: true,
    sellerCount: sellerKeys.length,
    sellerKeys,
  };
}

/**
 * Allocates an exact integer paise total across weights so the sum equals `totalPaise` exactly.
 */
function allocatePaiseProportionally(totalPaise: number, weights: number[]): number[] {
  const count = weights.length;
  if (count === 0) return [];
  const normalizedTotal = Math.max(0, Math.round(totalPaise));
  if (normalizedTotal === 0) return weights.map(() => 0);

  const safeWeights = weights.map((w) => Math.max(0, Number(w || 0)));
  const sumWeights = safeWeights.reduce((a, b) => a + b, 0);

  const shares: number[] = [];
  let running = 0;
  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      shares.push(Math.max(0, normalizedTotal - running));
    } else if (sumWeights > 0) {
      const part = Math.round((normalizedTotal * safeWeights[i]) / sumWeights);
      shares.push(part);
      running += part;
    } else {
      const part = Math.round(normalizedTotal / count);
      shares.push(part);
      running += part;
    }
  }
  return shares;
}

/**
 * Builds isolated seller suborders from a parent order's verified items with immutable
 * integer-paise commission & pricing snapshots.
 */
export function buildSellerSuborders(params: {
  parentOrderId: string;
  items: SellerPartitionItemInput[];
  totalShippingAmount: number;
  sellerFundedDiscountTotal?: number;
  platformFundedDiscountTotal?: number;
  couponFundingSource?: "platform" | "seller" | null;
  totalDiscountAmount?: number;
  gatewayFeeAmount?: number;
  paymentStatus?: string;
  fulfillmentStatus?: SuborderFulfillmentStatus;
  commissionSettings?: CommissionSettings;
  platformCommissionEnabled?: boolean;
}): SellerSuborderDraft[] {
  const {
    parentOrderId,
    items,
    totalShippingAmount,
    paymentStatus = "paid",
    fulfillmentStatus = "confirmed",
    commissionSettings = DEFAULT_COMMISSION_SETTINGS,
    platformCommissionEnabled = true,
  } = params;

  const grouped = new Map<string, SellerPartitionItemInput[]>();
  for (const item of items) {
    const key = getSellerKey(item.owner_id);
    const list = grouped.get(key) || [];
    list.push(item);
    grouped.set(key, list);
  }

  const entries = Array.from(grouped.entries());
  const sellerWeights = entries.map(([, list]) =>
    list.reduce(
      (s, i) => s + Math.max(0, Number(i.line_weight_grams || i.weight_grams * i.quantity || 0)),
      0
    )
  );
  const sellerSubtotalsPaise = entries.map(([, list]) =>
    list.reduce((s, i) => s + toPaise(Number(i.price) * Number(i.quantity)), 0)
  );

  const totalShippingPaise = Math.max(0, toPaise(totalShippingAmount));
  const shippingSharesPaise = allocatePaiseProportionally(
    totalShippingPaise,
    sellerWeights.some((w) => w > 0) ? sellerWeights : sellerSubtotalsPaise
  );

  // Determine total seller-funded and platform-funded discounts
  const explicitSellerDisc =
    params.sellerFundedDiscountTotal !== undefined
      ? Math.max(0, toPaise(params.sellerFundedDiscountTotal))
      : params.couponFundingSource === "seller"
        ? Math.max(0, toPaise(params.totalDiscountAmount || 0))
        : 0;

  const explicitPlatformDisc =
    params.platformFundedDiscountTotal !== undefined
      ? Math.max(0, toPaise(params.platformFundedDiscountTotal))
      : params.couponFundingSource !== "seller"
        ? Math.max(0, toPaise(params.totalDiscountAmount || 0))
        : 0;

  const sellerDiscountSharesPaise = allocatePaiseProportionally(
    explicitSellerDisc,
    sellerSubtotalsPaise
  );
  const platformDiscountSharesPaise = allocatePaiseProportionally(
    explicitPlatformDisc,
    sellerSubtotalsPaise
  );
  const gatewayFeeSharesPaise = allocatePaiseProportionally(
    Math.max(0, toPaise(params.gatewayFeeAmount || 0)),
    sellerSubtotalsPaise
  );

  return entries.map(([sellerKey, sellerItems], index) => {
    const isFirstParty = sellerKey === FIRST_PARTY_SELLER_KEY;
    const sellerUserId = isFirstParty ? null : sellerKey;
    const sellerName = isFirstParty
      ? FIRST_PARTY_SELLER_NAME
      : sellerItems.find((i) => i.seller_name && i.seller_name.trim())?.seller_name?.trim() ||
        "Verified Business Partner";

    const sellerWeight = sellerWeights[index];
    const sellerSubtotalPaise = sellerSubtotalsPaise[index];
    const sellerSubtotal = fromPaise(sellerSubtotalPaise);
    const allocatedShipping = fromPaise(shippingSharesPaise[index] || 0);
    const sellerFundedDisc = fromPaise(sellerDiscountSharesPaise[index] || 0);
    const platformFundedDisc = fromPaise(platformDiscountSharesPaise[index] || 0);
    const allocatedGatewayFee = fromPaise(gatewayFeeSharesPaise[index] || 0);

    // Resolve pricing model for this seller suborder
    const firstItem = sellerItems[0];
    const pricingModel = resolveCommercialPricingModel({
      productPricingModel: firstItem?.pricing_model,
      sellerPricingModel: firstItem?.seller_pricing_model,
      categoryPricingModel: firstItem?.category_pricing_model,
      globalPricingModel: commissionSettings.default_pricing_model,
    });

    // If Admin Final Price model applies and every item has an agreed seller payout, sum exact payout
    const allHaveAgreedPayout =
      !isFirstParty &&
      pricingModel === "admin_final_price" &&
      sellerItems.every(
        (i) =>
          i.agreed_seller_payout !== null &&
          i.agreed_seller_payout !== undefined &&
          Number.isFinite(Number(i.agreed_seller_payout)) &&
          Number(i.agreed_seller_payout) >= 0
      );

    const agreedSellerPayoutTotalPaise = allHaveAgreedPayout
      ? sellerItems.reduce(
          (sum, i) => sum + toPaise(Number(i.agreed_seller_payout || 0) * Number(i.quantity || 0)),
          0
        )
      : null;

    // Pick representative commission overrides (seller override applies to whole seller; category/product fallback)
    const sellerOverrideItem = sellerItems.find(
      (i) => i.partner_commission_pct !== null && i.partner_commission_pct !== undefined
    );
    const categoryRuleItem = sellerItems.find(
      (i) => i.category_commission_pct !== null && i.category_commission_pct !== undefined
    );
    const productOverrideItem = sellerItems.find(
      (i) => i.product_commission_pct !== null && i.product_commission_pct !== undefined
    );

    const snapshot = calculateSuborderCommissionSnapshot({
      isFirstParty,
      pricingModel,
      productSubtotal: sellerSubtotal,
      agreedSellerPayoutTotal:
        agreedSellerPayoutTotalPaise !== null ? fromPaise(agreedSellerPayoutTotalPaise) : null,
      sellerFundedDiscount: sellerFundedDisc,
      platformFundedDiscount: platformFundedDisc,
      shippingAmount: allocatedShipping,
      gatewayFeeAmount: allocatedGatewayFee,
      commissionOnShipping: commissionSettings.commission_on_shipping === true,
      platformCommissionEnabled,
      sellerCommissionPct: sellerOverrideItem?.partner_commission_pct ?? null,
      sellerOverrideActive: sellerOverrideItem?.partner_commission_override_active,
      sellerMinCommission: sellerOverrideItem?.partner_min_commission ?? null,
      sellerMaxCommission: sellerOverrideItem?.partner_max_commission ?? null,
      categoryCommissionPct: categoryRuleItem?.category_commission_pct ?? null,
      categoryRuleActive: categoryRuleItem?.category_rule_active,
      categoryName: categoryRuleItem?.category ?? firstItem?.category ?? null,
      categoryMinCommission: categoryRuleItem?.category_min_commission ?? null,
      categoryMaxCommission: categoryRuleItem?.category_max_commission ?? null,
      productCommissionPct: productOverrideItem?.product_commission_pct ?? null,
      commissionSettings,
    });

    const acceptanceStatus: SuborderAcceptanceStatus = isFirstParty
      ? "accepted"
      : fulfillmentStatus === "pending_acceptance" || fulfillmentStatus === "confirmed"
        ? "pending_acceptance"
        : fulfillmentStatus === "rejected"
          ? "rejected"
          : fulfillmentStatus === "cancelled"
            ? "cancelled"
            : "accepted";

    return {
      parent_order_id: parentOrderId,
      seller_key: sellerKey,
      seller_user_id: sellerUserId,
      seller_name: sellerName,
      is_first_party: isFirstParty,
      items: sellerItems.map((i) => ({
        product_id: i.id,
        name: i.name,
        quantity: i.quantity,
        unit_price: fromPaise(toPaise(i.price)),
        base_unit_price: fromPaise(toPaise(i.base_unit_price ?? i.price)),
        agreed_seller_payout:
          i.agreed_seller_payout !== null && i.agreed_seller_payout !== undefined
            ? fromPaise(toPaise(Number(i.agreed_seller_payout)))
            : null,
        applied_bulk_slab_label: i.applied_bulk_slab_label ?? null,
        line_subtotal: fromPaise(toPaise(Number(i.price) * Number(i.quantity))),
        weight_grams: Math.max(0, Math.round(Number(i.weight_grams || 0))),
        line_weight_grams: Math.max(
          0,
          Math.round(Number(i.line_weight_grams || i.weight_grams * i.quantity || 0))
        ),
        image_url: i.image_url ?? null,
        category: i.category ?? null,
      })),
      item_count: sellerItems.reduce((sum, i) => sum + Number(i.quantity || 0), 0),
      total_weight_grams: Math.round(sellerWeight),
      subtotal_amount: sellerSubtotal,
      allocated_shipping_amount: allocatedShipping,
      pricing_model: snapshot.pricing_model,
      agreed_seller_payout_total: snapshot.agreed_seller_payout_total,
      platform_margin_amount: snapshot.platform_margin_amount,
      seller_funded_discount: snapshot.seller_funded_discount,
      platform_funded_discount: snapshot.platform_funded_discount,
      eligible_commission_amount: snapshot.eligible_commission_amount,
      commission_rate_pct: snapshot.applied_commission_pct,
      commission_rule_source: snapshot.commission_rule_source,
      commission_rule_label: snapshot.commission_rule_label,
      commission_amount: snapshot.commission_amount,
      net_seller_payable: snapshot.seller_net_earnings,
      gateway_fee_amount: snapshot.gateway_fee_amount,
      refund_adjustment_amount: 0,
      commission_refund_adjustment: 0,
      settlement_status: snapshot.settlement_status,
      commission_snapshot_json: snapshot,
      payment_status: paymentStatus,
      fulfillment_status: fulfillmentStatus,
      acceptance_status: acceptanceStatus,
    };
  });
}

/**
 * Strict Seller Isolation check: verifies a suborder belongs strictly to the authenticated partner.
 */
export function verifyPartnerSuborderOwnership(
  suborder: { seller_user_id?: string | null } | null | undefined,
  partnerUserId: string | null | undefined
): boolean {
  const owner =
    typeof suborder?.seller_user_id === "string" ? suborder.seller_user_id.trim() : "";
  const caller = typeof partnerUserId === "string" ? partnerUserId.trim() : "";
  if (!owner || !caller) return false;
  return owner === caller;
}

const PARTNER_ALLOWED_TRANSITIONS: Record<
  SuborderFulfillmentStatus,
  readonly SuborderFulfillmentStatus[]
> = {
  pending_acceptance: ["accepted", "rejected"],
  confirmed: ["accepted", "rejected", "preparing", "processing", "packed", "ready_to_ship"],
  accepted: ["preparing", "processing", "packed", "ready_to_ship"],
  rejected: [],
  preparing: ["packed", "ready_to_ship", "shipped"],
  processing: ["preparing", "packed", "ready_to_ship", "shipped"],
  packed: ["ready_to_ship", "shipped"],
  ready_to_ship: ["shipped"],
  shipped: ["out_for_delivery", "delivered"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

export function normalizeSuborderStatus(raw: unknown): SuborderFulfillmentStatus | null {
  const v = String(raw || "").trim().toLowerCase();
  if (
    v === "pending_acceptance" ||
    v === "accepted" ||
    v === "rejected" ||
    v === "preparing" ||
    v === "confirmed" ||
    v === "processing" ||
    v === "packed" ||
    v === "ready_to_ship" ||
    v === "shipped" ||
    v === "out_for_delivery" ||
    v === "delivered" ||
    v === "cancelled"
  ) {
    return v;
  }
  return null;
}

export function canPartnerTransitionSuborderStatus(
  currentStatus: unknown,
  nextStatus: unknown
): { allowed: true; next: SuborderFulfillmentStatus } | { allowed: false; error: string } {
  const current = normalizeSuborderStatus(currentStatus) || "confirmed";
  const next = normalizeSuborderStatus(nextStatus);

  if (!next) {
    return { allowed: false, error: "Unsupported fulfilment status." };
  }
  if (next === "cancelled") {
    return {
      allowed: false,
      error:
        "Partners cannot directly cancel paid customer orders. Submit a cancellation request to Admin or reject before accepting.",
    };
  }
  if (current === next) {
    return { allowed: true, next };
  }
  const allowedNext = PARTNER_ALLOWED_TRANSITIONS[current] || [];
  if (!allowedNext.includes(next)) {
    return {
      allowed: false,
      error: `Cannot move suborder from "${current}" directly to "${next}".`,
    };
  }
  return { allowed: true, next };
}

export type CombinedMultiSellerOrderStatus =
  | "confirmed"
  | "processing"
  | "partially_shipped"
  | "shipped"
  | "delivered"
  | "partially_rejected_admin_review"
  | "admin_attention_required"
  | "cancelled";

/**
 * Computes the authoritative parent order status across one or more Seller suborders.
 * CRITICAL RULES:
 * - In a multi-seller order, one Seller rejecting or timing out NEVER silently cancels
 *   another Seller's active suborder or cancels the entire parent order.
 * - Escalated (timed-out) suborders flag `admin_attention_required` without cancelling.
 */
export function computeCombinedMultiSellerOrderStatus(
  suborders: Array<{
    fulfillment_status?: string | null;
    acceptance_status?: string | null;
  }>
): {
  parentOrderStatus: CombinedMultiSellerOrderStatus;
  activeSuborderCount: number;
  rejectedSuborderCount: number;
  escalatedSuborderCount: number;
  deliveredSuborderCount: number;
  otherSellersUnaffected: boolean;
} {
  if (!Array.isArray(suborders) || suborders.length === 0) {
    return {
      parentOrderStatus: "confirmed",
      activeSuborderCount: 0,
      rejectedSuborderCount: 0,
      escalatedSuborderCount: 0,
      deliveredSuborderCount: 0,
      otherSellersUnaffected: true,
    };
  }

  let rejected = 0;
  let cancelled = 0;
  let escalated = 0;
  let delivered = 0;
  let shipped = 0;
  let processing = 0;
  let active = 0;

  for (const sub of suborders) {
    const ful = String(sub.fulfillment_status || "confirmed").toLowerCase();
    const acc = String(sub.acceptance_status || "").toLowerCase();

    if (ful === "rejected" || acc === "rejected") {
      rejected += 1;
      continue;
    }
    if (ful === "cancelled" || acc === "cancelled") {
      cancelled += 1;
      continue;
    }

    active += 1;
    if (acc === "escalated") {
      escalated += 1;
    }
    if (ful === "delivered") {
      delivered += 1;
    } else if (ful === "shipped" || ful === "out_for_delivery") {
      shipped += 1;
    } else if (
      ["accepted", "preparing", "processing", "packed", "ready_to_ship"].includes(ful)
    ) {
      processing += 1;
    }
  }

  const total = suborders.length;

  // All cancelled by Admin
  if (cancelled === total) {
    return {
      parentOrderStatus: "cancelled",
      activeSuborderCount: 0,
      rejectedSuborderCount: rejected,
      escalatedSuborderCount: escalated,
      deliveredSuborderCount: 0,
      otherSellersUnaffected: true,
    };
  }

  // Some or all sellers rejected — NEVER auto-cancel the parent order; flag for Admin review
  if (rejected > 0) {
    return {
      parentOrderStatus: "partially_rejected_admin_review",
      activeSuborderCount: active,
      rejectedSuborderCount: rejected,
      escalatedSuborderCount: escalated,
      deliveredSuborderCount: delivered,
      otherSellersUnaffected: active > 0 || total === 1,
    };
  }

  // One or more sellers timed out (escalated) — NEVER auto-cancel; require Admin attention
  if (escalated > 0) {
    return {
      parentOrderStatus: "admin_attention_required",
      activeSuborderCount: active,
      rejectedSuborderCount: 0,
      escalatedSuborderCount: escalated,
      deliveredSuborderCount: delivered,
      otherSellersUnaffected: true,
    };
  }

  if (active > 0 && delivered === active) {
    return {
      parentOrderStatus: "delivered",
      activeSuborderCount: active,
      rejectedSuborderCount: 0,
      escalatedSuborderCount: 0,
      deliveredSuborderCount: delivered,
      otherSellersUnaffected: true,
    };
  }

  if (active > 0 && shipped + delivered === active) {
    return {
      parentOrderStatus: "shipped",
      activeSuborderCount: active,
      rejectedSuborderCount: 0,
      escalatedSuborderCount: 0,
      deliveredSuborderCount: delivered,
      otherSellersUnaffected: true,
    };
  }

  if (shipped > 0 || delivered > 0) {
    return {
      parentOrderStatus: "partially_shipped",
      activeSuborderCount: active,
      rejectedSuborderCount: 0,
      escalatedSuborderCount: 0,
      deliveredSuborderCount: delivered,
      otherSellersUnaffected: true,
    };
  }

  if (processing > 0) {
    return {
      parentOrderStatus: "processing",
      activeSuborderCount: active,
      rejectedSuborderCount: 0,
      escalatedSuborderCount: 0,
      deliveredSuborderCount: 0,
      otherSellersUnaffected: true,
    };
  }

  return {
    parentOrderStatus: "confirmed",
    activeSuborderCount: active,
    rejectedSuborderCount: 0,
    escalatedSuborderCount: 0,
    deliveredSuborderCount: 0,
    otherSellersUnaffected: true,
  };
}

