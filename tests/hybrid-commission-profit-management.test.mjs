import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "node:module";

register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, nextResolve) {
      try {
        return await nextResolve(specifier, context);
      } catch (err) {
        if (
          err &&
          err.code === "ERR_MODULE_NOT_FOUND" &&
          (specifier.startsWith("./") || specifier.startsWith("../")) &&
          !/\\.(mjs|cjs|js|ts|tsx|json)$/.test(specifier)
        ) {
          return nextResolve(specifier + ".ts", context);
        }
        throw err;
      }
    }
  `)}`
);

const {
  DEFAULT_COMMISSION_SETTINGS,
  toPaise,
  fromPaise,
  computeCommissionPaise,
  resolveHybridCommissionRate,
  calculateSuborderCommissionSnapshot,
  calculateRefundAccountingAdjustment,
  validateSettlementTransition,
  evaluateSuborderSettlementEligibility,
  calculatePartnerSettlement,
  buildMarketplaceFinancialReport,
} = await import("../lib/marketplace-commission.ts");

const {
  buildSellerSuborders,
  verifyPartnerSuborderOwnership,
} = await import("../lib/multi-seller-orders.ts");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// 1. Default global commission (10%) calculation in exact integer paise
test("Commission #1: Default global commission (10%) computes exact integer paise snapshot", () => {
  const snapshot = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    pricingModel: "commission",
    productSubtotal: 500,
    shippingAmount: 65,
    commissionSettings: DEFAULT_COMMISSION_SETTINGS,
  });

  assert.equal(snapshot.pricing_model, "commission");
  assert.equal(snapshot.commission_rule_source, "global_default");
  assert.equal(snapshot.applied_commission_pct, 10);
  assert.equal(snapshot.eligible_commission_amount, 500);
  assert.equal(snapshot.commission_amount, 50);
  assert.equal(snapshot.seller_net_earnings, 450);
  assert.equal(snapshot.shipping_amount, 65);
  assert.equal(snapshot.commission_on_shipping, false);
  assert.equal(snapshot.double_deduction_prevented, true);
});

// 2. Category-specific commission overrides global default
test("Commission #2: Active category-specific commission overrides global default", () => {
  const rule = resolveHybridCommissionRate({
    categoryCommissionPct: 12.5,
    categoryRuleActive: true,
    categoryName: "Madugula Halwa",
    defaultCommissionPct: 10,
  });

  assert.equal(rule.source, "category_rule");
  assert.equal(rule.ratePct, 12.5);
  assert.match(rule.ruleLabel, /Madugula Halwa/);

  const snapshot = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 400,
    categoryCommissionPct: 12.5,
    categoryRuleActive: true,
    categoryName: "Madugula Halwa",
    commissionSettings: DEFAULT_COMMISSION_SETTINGS,
  });

  assert.equal(snapshot.applied_commission_pct, 12.5);
  assert.equal(snapshot.commission_amount, 50);
  assert.equal(snapshot.seller_net_earnings, 350);
});

// 3. Seller-specific commission overrides both category and global default
test("Commission #3: Active seller-specific override beats category and global default", () => {
  const rule = resolveHybridCommissionRate({
    sellerCommissionPct: 7.5,
    sellerOverrideActive: true,
    categoryCommissionPct: 12,
    categoryRuleActive: true,
    defaultCommissionPct: 10,
  });

  assert.equal(rule.source, "seller_override");
  assert.equal(rule.ratePct, 7.5);

  const snapshot = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 1000,
    sellerCommissionPct: 7.5,
    sellerOverrideActive: true,
    categoryCommissionPct: 12,
    categoryRuleActive: true,
    commissionSettings: DEFAULT_COMMISSION_SETTINGS,
  });

  assert.equal(snapshot.commission_rule_source, "seller_override");
  assert.equal(snapshot.commission_amount, 75);
  assert.equal(snapshot.seller_net_earnings, 925);
});

// 4. Inactive seller override or inactive category falls back to next active priority tier
test("Commission #4: Inactive seller override falls back to active category, and inactive category falls back to global", () => {
  const fallbackToCategory = resolveHybridCommissionRate({
    sellerCommissionPct: 5,
    sellerOverrideActive: false,
    categoryCommissionPct: 14,
    categoryRuleActive: true,
    categoryName: "Festive Gift Boxes",
    defaultCommissionPct: 10,
  });
  assert.equal(fallbackToCategory.source, "category_rule");
  assert.equal(fallbackToCategory.ratePct, 14);

  const fallbackToGlobal = resolveHybridCommissionRate({
    sellerCommissionPct: 5,
    sellerOverrideActive: false,
    categoryCommissionPct: 14,
    categoryRuleActive: false,
    defaultCommissionPct: 11,
  });
  assert.equal(fallbackToGlobal.source, "global_default");
  assert.equal(fallbackToGlobal.ratePct, 11);
});

// 5. Optional min/max commission limits enforced cleanly without exceeding eligible subtotal
test("Commission #5: Optional minimum and maximum commission limits clamp accurately", () => {
  // Min cap raised from ₹10 (10% of ₹100) to ₹25
  const minCapped = computeCommissionPaise({
    eligiblePaise: toPaise(100),
    ratePct: 10,
    minCommissionRupees: 25,
    maxCommissionRupees: 200,
  });
  assert.equal(fromPaise(minCapped), 25);

  // Max cap lowered from ₹500 (10% of ₹5000) to ₹200
  const maxCapped = computeCommissionPaise({
    eligiblePaise: toPaise(5000),
    ratePct: 10,
    minCommissionRupees: 25,
    maxCommissionRupees: 200,
  });
  assert.equal(fromPaise(maxCapped), 200);

  // Never exceeds eligible subtotal even if min cap > subtotal
  const boundedBySubtotal = computeCommissionPaise({
    eligiblePaise: toPaise(15),
    ratePct: 10,
    minCommissionRupees: 25,
  });
  assert.equal(fromPaise(boundedBySubtotal), 15);
});

// 6. Shipping excluded from commission by default, configurable when enabled
test("Commission #6: Shipping excluded from commission by default and included only when enabled", () => {
  const excluded = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 300,
    shippingAmount: 80,
    commissionOnShipping: false,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });
  assert.equal(excluded.eligible_commission_amount, 300);
  assert.equal(excluded.commission_amount, 30);
  assert.equal(excluded.seller_net_earnings, 270);

  const included = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 300,
    shippingAmount: 80,
    commissionOnShipping: true,
    commissionSettings: {
      ...DEFAULT_COMMISSION_SETTINGS,
      default_commission_pct: 10,
      commission_on_shipping: true,
    },
  });
  assert.equal(included.eligible_commission_amount, 380);
  assert.equal(included.commission_amount, 38);
  assert.equal(included.seller_net_earnings, 262);
});

// 7. Platform-funded coupon does NOT reduce seller commission base or seller payout
test("Commission #7: Platform-funded coupon preserves seller eligible base and seller payout", () => {
  const snapshot = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 500,
    platformFundedDiscount: 50,
    sellerFundedDiscount: 0,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });

  assert.equal(snapshot.platform_funded_discount, 50);
  assert.equal(snapshot.seller_funded_discount, 0);
  assert.equal(snapshot.eligible_commission_amount, 500);
  assert.equal(snapshot.commission_amount, 50);
  assert.equal(snapshot.seller_net_earnings, 450);
});

// 8. Seller-funded coupon reduces seller eligible base before commission
test("Commission #8: Seller-funded coupon reduces eligible commission base and seller payout", () => {
  const snapshot = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 500,
    sellerFundedDiscount: 100,
    platformFundedDiscount: 0,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });

  assert.equal(snapshot.seller_funded_discount, 100);
  assert.equal(snapshot.eligible_commission_amount, 400);
  assert.equal(snapshot.commission_amount, 40);
  assert.equal(snapshot.seller_net_earnings, 360);
});

// 9. Multi-seller order splits into isolated suborders with exact paise conservation
test("Commission #9: Multi-seller order splits cleanly with exact paise conservation across shipping, discounts, and fees", () => {
  const suborders = buildSellerSuborders({
    parentOrderId: "order-multi-001",
    totalShippingAmount: 100,
    totalDiscountAmount: 50,
    couponFundingSource: "platform",
    gatewayFeeAmount: 24.55,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
    items: [
      {
        id: "prod-a",
        name: "Madugula Kaju Halwa 500g",
        price: 350,
        quantity: 1,
        weight_grams: 500,
        line_weight_grams: 500,
        owner_id: "seller-a",
        seller_name: "Sri Lakshmi Halwa House",
        partner_commission_pct: 8,
        partner_commission_override_active: true,
        category: "Madugula Halwa",
      },
      {
        id: "prod-b",
        name: "Badam Halwa 500g",
        price: 450,
        quantity: 1,
        weight_grams: 500,
        line_weight_grams: 500,
        owner_id: "seller-b",
        seller_name: "Godavari Sweets",
        category_commission_pct: 12,
        category_rule_active: true,
        category: "Madugula Halwa",
      },
      {
        id: "prod-fp",
        name: "SWAMY FOODS Signature Pack",
        price: 200,
        quantity: 1,
        weight_grams: 500,
        line_weight_grams: 500,
        owner_id: null,
        category: "Madugula Halwa",
      },
    ],
  });

  assert.equal(suborders.length, 3);

  // Conservation of shipping, discount, and gateway fee in exact integer paise
  const sumShippingPaise = suborders.reduce(
    (sum, s) => sum + toPaise(s.allocated_shipping_amount),
    0
  );
  const sumPlatformDiscPaise = suborders.reduce(
    (sum, s) => sum + toPaise(s.platform_funded_discount),
    0
  );
  const sumGatewayFeePaise = suborders.reduce(
    (sum, s) => sum + toPaise(s.gateway_fee_amount),
    0
  );

  assert.equal(sumShippingPaise, toPaise(100));
  assert.equal(sumPlatformDiscPaise, toPaise(50));
  assert.equal(sumGatewayFeePaise, toPaise(24.55));

  const subA = suborders.find((s) => s.seller_user_id === "seller-a");
  const subB = suborders.find((s) => s.seller_user_id === "seller-b");
  const subFP = suborders.find((s) => s.is_first_party);

  assert.equal(subA.commission_rate_pct, 8);
  assert.equal(subA.commission_amount, 28);
  assert.equal(subA.net_seller_payable, 322);

  assert.equal(subB.commission_rate_pct, 12);
  assert.equal(subB.commission_amount, 54);
  assert.equal(subB.net_seller_payable, 396);

  assert.equal(subFP.commission_amount, 0);
  assert.equal(subFP.commission_rule_source, "first_party_direct");

  // Strict seller ownership isolation
  assert.equal(verifyPartnerSuborderOwnership(subA, "seller-a"), true);
  assert.equal(verifyPartnerSuborderOwnership(subA, "seller-b"), false);
});

// 10. Immutable commission snapshot: changing global/category/seller rate later NEVER mutates historical earnings
test("Commission #10: Historical order snapshots remain immutable when commission rates change later", () => {
  // Original order placed when commission was 10%
  const historicalSnapshot = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 1000,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });
  assert.equal(historicalSnapshot.commission_amount, 100);
  assert.equal(historicalSnapshot.seller_net_earnings, 900);

  // Admin later increases global commission to 20% and seller rate to 18%
  const futureSettings = {
    ...DEFAULT_COMMISSION_SETTINGS,
    default_commission_pct: 20,
    min_settlement_amount: 100,
  };

  const settlement = calculatePartnerSettlement(
    [
      {
        orderId: "hist-order-1",
        paymentStatus: "paid",
        orderStatus: "delivered",
        lineSubtotal: 1000,
        refundedAmount: 0,
        isCancelled: false,
        hasPendingRefund: false,
        partnerCommissionPct: 18,
        snapshotCommissionPct: historicalSnapshot.applied_commission_pct,
        snapshotCommissionAmount: historicalSnapshot.commission_amount,
        snapshotSellerNetEarnings: historicalSnapshot.seller_net_earnings,
      },
    ],
    futureSettings
  );

  // Historical order MUST keep ₹100 commission and ₹900 net payable, NOT ₹180/₹200
  assert.equal(settlement.commissionAmount, 100);
  assert.equal(settlement.netPartnerPayable, 900);
});

// 11. Full & partial refund accounting reverses commission and seller payable without over-reversal
test("Commission #11: Partial and full refund accounting reverses commission & seller payable safely without over-reversal", () => {
  // 50% partial refund on ₹1000 order (10% commission = ₹100, seller payable = ₹900)
  const partial = calculateRefundAccountingAdjustment({
    suborderSubtotal: 1000,
    suborderCommissionAmount: 100,
    suborderNetSellerPayable: 900,
    suborderAllocatedShipping: 60,
    refundAmountForSuborder: 500,
    isFullOrderRefund: false,
  });

  assert.equal(partial.deltaRefundAdjustment, 500);
  assert.equal(partial.deltaCommissionReversal, 50);
  assert.equal(partial.deltaSellerPayableReversal, 450);
  assert.equal(partial.newRemainingSellerPayable, 450);
  assert.equal(partial.newSettlementStatus, null);

  // Remaining full refund reverses the exact remaining half and marks status reversed
  const remainingFull = calculateRefundAccountingAdjustment({
    suborderSubtotal: 1000,
    suborderCommissionAmount: 100,
    suborderNetSellerPayable: 900,
    suborderAllocatedShipping: 60,
    alreadyRefundAdjustedAmount: partial.newTotalRefundAdjustment,
    alreadyCommissionReversed: partial.newTotalCommissionReversal,
    refundAmountForSuborder: 9999,
    isFullOrderRefund: true,
  });

  assert.equal(remainingFull.deltaRefundAdjustment, 500);
  assert.equal(remainingFull.deltaCommissionReversal, 50);
  assert.equal(remainingFull.deltaSellerPayableReversal, 450);
  assert.equal(remainingFull.newTotalRefundAdjustment, 1000);
  assert.equal(remainingFull.newTotalCommissionReversal, 100);
  assert.equal(remainingFull.newRemainingSellerPayable, 0);
  assert.equal(remainingFull.newSettlementStatus, "reversed");

  // Re-applying after full reversal produces zero delta (no over-reversal)
  const duplicateAfterFull = calculateRefundAccountingAdjustment({
    suborderSubtotal: 1000,
    suborderCommissionAmount: 100,
    suborderNetSellerPayable: 900,
    alreadyRefundAdjustedAmount: 1000,
    alreadyCommissionReversed: 100,
    refundAmountForSuborder: 500,
    isFullOrderRefund: true,
  });
  assert.equal(duplicateAfterFull.deltaRefundAdjustment, 0);
  assert.equal(duplicateAfterFull.deltaCommissionReversal, 0);
  assert.equal(duplicateAfterFull.deltaSellerPayableReversal, 0);
});

// 12. Settlement eligibility blocks non-delivered, already-settled, or pending-refund suborders
test("Commission #12: Settlement eligibility enforces delivery, refund-hold, and duplicate-settlement protection", () => {
  const undelivered = evaluateSuborderSettlementEligibility({
    paymentStatus: "paid",
    fulfillmentStatus: "shipped",
    settlementStatus: "pending",
    netPayableAmount: 900,
  });
  assert.equal(undelivered.eligible, false);
  assert.match(undelivered.reason, /delivery/i);

  const pendingRefund = evaluateSuborderSettlementEligibility({
    paymentStatus: "paid",
    fulfillmentStatus: "delivered",
    settlementStatus: "eligible",
    hasPendingRefund: true,
    netPayableAmount: 900,
  });
  assert.equal(pendingRefund.eligible, false);
  assert.match(pendingRefund.reason, /refund/i);

  const alreadySettled = evaluateSuborderSettlementEligibility({
    paymentStatus: "paid",
    fulfillmentStatus: "delivered",
    settlementStatus: "paid",
    settlementId: "settle-123",
    netPayableAmount: 900,
  });
  assert.equal(alreadySettled.eligible, false);

  const valid = evaluateSuborderSettlementEligibility({
    paymentStatus: "paid",
    fulfillmentStatus: "delivered",
    settlementStatus: "eligible",
    hasPendingRefund: false,
    netPayableAmount: 900,
  });
  assert.equal(valid.eligible, true);
});

// 13. Settlement lifecycle transitions require verified provider evidence before PAID and reason before FAILED
test("Commission #13: Settlement transitions enforce provider evidence before PAID and failure reason before FAILED", () => {
  // Cannot jump directly from pending to paid
  const skipProcessing = validateSettlementTransition({
    currentStatus: "pending",
    nextStatus: "paid",
    payoutProvider: "razorpayx",
    payoutReference: "UTR123456",
    providerEvidence: { utr: "UTR123456" },
  });
  assert.equal(skipProcessing.allowed, false);

  // Cannot mark processing -> paid without provider evidence
  const missingEvidence = validateSettlementTransition({
    currentStatus: "processing",
    nextStatus: "paid",
    payoutProvider: "razorpayx",
    payoutReference: "UTR123456",
    providerEvidence: {},
  });
  assert.equal(missingEvidence.allowed, false);
  assert.match(missingEvidence.error, /provider evidence/i);

  // Valid processing -> paid with full provider evidence
  const validPaid = validateSettlementTransition({
    currentStatus: "processing",
    nextStatus: "paid",
    payoutProvider: "razorpayx",
    payoutReference: "UTR99887766",
    providerEvidence: { utr: "UTR99887766", confirmed_by: "bank_statement" },
  });
  assert.equal(validPaid.allowed, true);
  assert.equal(validPaid.nextStatus, "paid");

  // Cannot mark failed without a failure reason
  const missingFailureReason = validateSettlementTransition({
    currentStatus: "processing",
    nextStatus: "failed",
    failureReason: "",
  });
  assert.equal(missingFailureReason.allowed, false);
});

// 14. Marketplace Financial Report computes honest Platform Contribution (NOT Net Profit) & separates shipping
test("Commission #14: Financial report calculates honest Platform Contribution, separates shipping, and splits commission vs admin margin", () => {
  const report = buildMarketplaceFinancialReport({
    suborders: [
      {
        is_first_party: false,
        pricing_model: "commission",
        subtotal_amount: 1000,
        allocated_shipping_amount: 80,
        seller_funded_discount: 0,
        platform_funded_discount: 50,
        commission_amount: 100,
        platform_margin_amount: 100,
        net_seller_payable: 900,
        gateway_fee_amount: 20,
        refund_adjustment_amount: 0,
        commission_refund_adjustment: 0,
        payment_status: "paid",
        settlement_status: "eligible",
      },
      {
        is_first_party: false,
        pricing_model: "admin_final_price",
        subtotal_amount: 600,
        allocated_shipping_amount: 60,
        seller_funded_discount: 0,
        platform_funded_discount: 0,
        commission_amount: 0,
        platform_margin_amount: 120,
        net_seller_payable: 480,
        gateway_fee_amount: 12,
        refund_adjustment_amount: 100,
        commission_refund_adjustment: 20,
        payment_status: "partially_refunded",
        settlement_status: "pending",
      },
    ],
    settlements: [
      { status: "paid", net_payable: 450 },
      { status: "processing", net_payable: 300 },
      { status: "failed", net_payable: 120 },
    ],
  });

  // Shipping is strictly excluded from product sales
  assert.equal(report.grossProductSales, 1600);
  assert.equal(report.shippingCollectedSeparately, 140);
  assert.equal(report.commissionRevenue, 100);
  assert.equal(report.adminPriceMarginRevenue, 120);
  assert.equal(report.grossCommissionAndMarginRevenue, 220);

  // Platform Contribution = 220 - 50 (platform discount) - 32 (gateway fees) - 20 (commission refund reversals) = 118
  assert.equal(report.platformContribution, 118);
  assert.match(report.platformContributionNote, /NOT Net Profit/);

  assert.equal(report.settlementTotals.paid, 450);
  assert.equal(report.settlementTotals.processing, 300);
  assert.equal(report.settlementTotals.failed, 120);
});

// 15. Exact integer paise rounding edge cases (no floating-point drift)
test("Commission #15: Integer paise arithmetic eliminates floating-point drift on decimal prices and 3-way splits", () => {
  // Real incident price ₹275.72 with 10% commission -> exact ₹27.57 commission, ₹248.15 seller net
  const snap = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    productSubtotal: 275.72,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });
  assert.equal(snap.commission_amount, 27.57);
  assert.equal(snap.seller_net_earnings, 248.15);
  assert.equal(toPaise(snap.commission_amount) + toPaise(snap.seller_net_earnings), toPaise(275.72));

  // 3-way split of ₹100.00 shipping across 3 equal-weight sellers -> sums to exact ₹100.00
  const subs = buildSellerSuborders({
    parentOrderId: "order-rounding-3way",
    totalShippingAmount: 100,
    items: [
      { id: "p1", name: "A", price: 333.33, quantity: 1, weight_grams: 500, line_weight_grams: 500, owner_id: "s1" },
      { id: "p2", name: "B", price: 333.33, quantity: 1, weight_grams: 500, line_weight_grams: 500, owner_id: "s2" },
      { id: "p3", name: "C", price: 333.34, quantity: 1, weight_grams: 500, line_weight_grams: 500, owner_id: "s3" },
    ],
  });
  const totalAllocatedShippingPaise = subs.reduce(
    (s, x) => s + toPaise(x.allocated_shipping_amount),
    0
  );
  assert.equal(totalAllocatedShippingPaise, 10000);
});

// 16. Route security, admin authorization, duplicate settlement link, and zero hardcoded admin emails
test("Commission #16: Admin settlements, orders, refunds, and reports enforce server auth, confirmation guards, and idempotency", () => {
  const settlementsRoute = readProjectFile("app/api/admin/settlements/route.ts");
  assert.match(settlementsRoute, /requireAdmin/);
  assert.match(settlementsRoute, /sf_settlement_suborder_links/);
  assert.match(settlementsRoute, /validateSettlementTransition/);
  assert.match(settlementsRoute, /confirmed\s*!==\s*true/);
  assert.doesNotMatch(settlementsRoute, /swamyfoods\.co\.in/i);

  const ordersRoute = readProjectFile("app/api/orders/route.ts");
  assert.match(ordersRoute, /commission_snapshot_json/);
  assert.match(ordersRoute, /sf_partner_order_alerts/);
  assert.match(ordersRoute, /funding_source/);

  const refundsRoute = readProjectFile("app/api/admin/refunds/route.ts");
  assert.match(refundsRoute, /applyIdempotentSuborderRefundAccounting/);

  const webhookRoute = readProjectFile("app/api/razorpay/webhook/route.ts");
  assert.match(webhookRoute, /applyIdempotentSuborderRefundAccounting/);

  const reportsRoute = readProjectFile("app/api/admin/reports/route.ts");
  assert.match(reportsRoute, /buildMarketplaceFinancialReport/);
  assert.match(reportsRoute, /marketplaceFinancials/);
});
