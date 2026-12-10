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
  validateSellerPriceSubmission,
  calculateAdminPriceProposal,
  evaluateSellerApprovalDecision,
  validateAutomaticPriceUpdate,
} = await import("../lib/seller-pricing.ts");

const {
  DEFAULT_COMMISSION_SETTINGS,
  resolveCommercialPricingModel,
  calculateSuborderCommissionSnapshot,
} = await import("../lib/marketplace-commission.ts");

const {
  buildNewOrderAlertDrafts,
  evaluatePartnerSoundAlertState,
  evaluateBrowserAlertFallbacks,
  evaluateAcceptanceTimeoutEscalations,
} = await import("../lib/partner-order-alerts.ts");

const {
  buildSellerSuborders,
  canPartnerTransitionSuborderStatus,
} = await import("../lib/multi-seller-orders.ts");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// 1. Seller price submission validation (Module A1)
test("Module D #1: Seller price submission validates all required fields and rejects suggested price below minimum payout", () => {
  const valid = validateSellerPriceSubmission({
    product_name: "Madugula Special Kaju Halwa",
    category: "Madugula Halwa",
    description: "Slow-cooked traditional ghee & cashew halwa.",
    variant_label: "500g Gift Box",
    weight_grams: 500,
    packaging_type: "vacuum_tin",
    image_url: "https://example.com/halwa.jpg",
    manufacturing_cost: 210,
    min_acceptable_payout: 280,
    seller_suggested_price: 340,
    available_stock: 50,
    prep_dispatch_hours: 18,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.value.min_acceptable_payout, 280);
  assert.equal(valid.value.seller_suggested_price, 340);

  const invalidSuggested = validateSellerPriceSubmission({
    product_name: "Madugula Special Kaju Halwa",
    category: "Madugula Halwa",
    weight_grams: 500,
    packaging_type: "box",
    manufacturing_cost: 210,
    min_acceptable_payout: 300,
    seller_suggested_price: 270,
    available_stock: 20,
    prep_dispatch_hours: 24,
  });
  assert.equal(invalidSuggested.ok, false);
  assert.match(invalidSuggested.error, /minimum acceptable payout/i);
});

// 2. Admin final price proposal calculation & margin preview (Module A2)
test("Module D #2: Admin final price proposal calculates margin, gateway fee, and contribution accurately", () => {
  const calc = calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 400,
    minAcceptableSellerPayout: 300,
    proposedSellerPayout: 310,
    estimatedShippingCost: 65,
    otherCostAssumptions: 10,
    estimatedGatewayFeePct: 2,
    enforceMinPayoutProtection: true,
    enforcePlatformMarginValidation: true,
  });

  assert.equal(calc.ok, true);
  assert.equal(calc.proposedCustomerPrice, 400);
  assert.equal(calc.expectedSellerNetPayout, 310);
  assert.equal(calc.platformGrossMargin, 90);
  assert.equal(calc.platformGrossMarginPct, 22.5);
  assert.equal(calc.estimatedGatewayFee, 8);
  // Estimated contribution = 90 - 10 (other costs) - 8 (gateway fee) = 72 (shipping tracked separately)
  assert.equal(calc.estimatedPlatformContribution, 72);
  assert.equal(calc.estimatedShippingCost, 65);
  assert.equal(calc.doubleDeductionPrevented, true);
});

// 3. Seller approves Admin final price proposal -> publishes product (Module A3)
test("Module D #3: Seller approving Admin final price proposal publishes product with agreed payout", () => {
  const decision = evaluateSellerApprovalDecision({
    currentStatus: "proposal_sent",
    decision: "approve",
    proposedCustomerPrice: 399,
    proposedSellerPayout: 320,
    minAcceptablePayout: 300,
    existingPublishedPrice: null,
  });

  assert.equal(decision.ok, true);
  assert.equal(decision.nextStatus, "published");
  assert.equal(decision.shouldPublishProduct, true);
  assert.equal(decision.resultingCustomerPrice, 399);
  assert.equal(decision.resultingAgreedPayout, 320);
  assert.equal(decision.preservedPreviousPrice, false);
});

// 4. Seller rejects Admin final price proposal -> keeps unpublished OR retains prior approved live price
test("Module D #4: Seller rejecting Admin proposal keeps new product unpublished or retains previously approved live price", () => {
  const rejectNewProduct = evaluateSellerApprovalDecision({
    currentStatus: "proposal_sent",
    decision: "reject",
    proposedCustomerPrice: 360,
    proposedSellerPayout: 300,
    minAcceptablePayout: 300,
    existingPublishedPrice: null,
    rejectionReason: "Festive ghee costs increased",
  });
  assert.equal(rejectNewProduct.ok, true);
  assert.equal(rejectNewProduct.nextStatus, "seller_rejected");
  assert.equal(rejectNewProduct.shouldPublishProduct, false);
  assert.equal(rejectNewProduct.resultingCustomerPrice, null);

  const rejectExistingProduct = evaluateSellerApprovalDecision({
    currentStatus: "proposal_sent",
    decision: "reject",
    proposedCustomerPrice: 350,
    proposedSellerPayout: 300,
    minAcceptablePayout: 300,
    existingPublishedPrice: 420,
    rejectionReason: "Keep existing approved price",
  });
  assert.equal(rejectExistingProduct.ok, true);
  assert.equal(rejectExistingProduct.shouldPublishProduct, false);
  assert.equal(rejectExistingProduct.preservedPreviousPrice, true);
  assert.equal(rejectExistingProduct.resultingCustomerPrice, 420);
});

// 5. Minimum Seller payout protection blocks Admin price/payout below Seller minimum & cannot be disabled
test("Module D #5: Minimum Seller payout protection blocks low payouts and policy control permanently locks it ON", () => {
  const blockedModel2 = calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 380,
    minAcceptableSellerPayout: 320,
    proposedSellerPayout: 295,
    enforceMinPayoutProtection: true,
  });
  assert.equal(blockedModel2.ok, false);
  assert.equal(blockedModel2.code, "BELOW_MIN_SELLER_PAYOUT");

  const blockedModel1 = calculateAdminPriceProposal({
    pricingModel: "commission",
    proposedCustomerPrice: 340,
    minAcceptableSellerPayout: 320,
    commissionRatePct: 10, // Net payout = 306 < 320
    enforceMinPayoutProtection: true,
  });
  assert.equal(blockedModel1.ok, false);
  assert.equal(blockedModel1.code, "BELOW_MIN_SELLER_PAYOUT");

  const policySource = readProjectFile("lib/marketplace-policy-controls.ts");
  assert.match(policySource, /minimum_seller_payout_protection/);
  assert.match(policySource, /cannot be disabled/i);
});

// 6. Category vs Seller commercial pricing model resolution (Module A5)
test("Module D #6: Commercial pricing model resolves Product > Seller > Category > Global", () => {
  assert.equal(
    resolveCommercialPricingModel({
      productPricingModel: "admin_final_price",
      sellerPricingModel: "commission",
      categoryPricingModel: "commission",
      globalPricingModel: "commission",
    }),
    "admin_final_price"
  );

  assert.equal(
    resolveCommercialPricingModel({
      productPricingModel: null,
      sellerPricingModel: "admin_final_price",
      categoryPricingModel: "commission",
      globalPricingModel: "commission",
    }),
    "admin_final_price"
  );

  assert.equal(
    resolveCommercialPricingModel({
      productPricingModel: null,
      sellerPricingModel: null,
      categoryPricingModel: "admin_final_price",
      globalPricingModel: "commission",
    }),
    "admin_final_price"
  );

  assert.equal(
    resolveCommercialPricingModel({
      productPricingModel: null,
      sellerPricingModel: null,
      categoryPricingModel: null,
      globalPricingModel: "commission",
    }),
    "commission"
  );
});

// 7. Model 1 (Hybrid Commission) calculates commission cleanly
test("Module D #7: Model 1 (Commission) applies percentage commission cleanly without agreed payout override", () => {
  const snap = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    pricingModel: "commission",
    productSubtotal: 500,
    agreedSellerPayoutTotal: null,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });

  assert.equal(snap.pricing_model, "commission");
  assert.equal(snap.commission_amount, 50);
  assert.equal(snap.seller_net_earnings, 450);
  assert.equal(snap.agreed_seller_payout_total, null);
});

// 8. Model 2 (Admin Final Price Margin) calculates platform margin with agreed payout
test("Module D #8: Model 2 (Admin Final Price) pays Seller exact agreed payout and records platform gross margin", () => {
  const snap = calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    pricingModel: "admin_final_price",
    productSubtotal: 500,
    agreedSellerPayoutTotal: 410,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 10 },
  });

  assert.equal(snap.pricing_model, "admin_final_price");
  assert.equal(snap.agreed_seller_payout_total, 410);
  assert.equal(snap.seller_net_earnings, 410);
  assert.equal(snap.platform_margin_amount, 90);
  assert.equal(snap.commission_rule_source, "admin_final_price_margin");
});

// 9. Zero double deduction guarantee in Model 2 (never deducts commission on top of agreed payout)
test("Module D #9: Zero double deduction in Admin Final Price model (commission_amount === 0)", () => {
  const proposal = calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 450,
    minAcceptableSellerPayout: 360,
    proposedSellerPayout: 370,
    commissionRatePct: 15, // Must be ignored in admin_final_price model
  });
  assert.equal(proposal.ok, true);
  assert.equal(proposal.appliedCommissionPct, 0);
  assert.equal(proposal.expectedSellerNetPayout, 370);
  assert.equal(proposal.platformGrossMargin, 80);
  assert.equal(proposal.doubleDeductionPrevented, true);

  const suborders = buildSellerSuborders({
    parentOrderId: "order-model2-nodouble",
    totalShippingAmount: 50,
    commissionSettings: { ...DEFAULT_COMMISSION_SETTINGS, default_commission_pct: 15 },
    items: [
      {
        id: "prod-m2",
        name: "Halwa Tin 1kg",
        price: 450,
        quantity: 2,
        weight_grams: 1000,
        line_weight_grams: 2000,
        owner_id: "seller-m2",
        seller_name: "Madugula Sweets",
        pricing_model: "admin_final_price",
        agreed_seller_payout: 370,
        partner_commission_pct: 15,
        partner_commission_override_active: true,
      },
    ],
  });

  assert.equal(suborders.length, 1);
  assert.equal(suborders[0].pricing_model, "admin_final_price");
  assert.equal(suborders[0].commission_amount, 0);
  assert.equal(suborders[0].agreed_seller_payout_total, 740);
  assert.equal(suborders[0].net_seller_payable, 740);
  assert.equal(suborders[0].platform_margin_amount, 160);
  assert.equal(suborders[0].commission_snapshot_json.double_deduction_prevented, true);
});

// 10. Negative platform margin blocked unless explicit Admin authorization + reason provided
test("Module D #10: Negative platform margin is blocked unless explicit Admin authorization and reason are recorded", () => {
  const blocked = calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 305,
    minAcceptableSellerPayout: 300,
    proposedSellerPayout: 300,
    otherCostAssumptions: 15, // Gross margin = 5, gateway fee = 6.10, contribution = -16.10
    enforcePlatformMarginValidation: true,
    explicitNegativeMarginAuthorized: false,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "NEGATIVE_PLATFORM_MARGIN");

  const authorized = calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 305,
    minAcceptableSellerPayout: 300,
    proposedSellerPayout: 300,
    otherCostAssumptions: 15,
    enforcePlatformMarginValidation: true,
    explicitNegativeMarginAuthorized: true,
    negativeMarginAuthReason: "Approved introductory launch campaign subsidy",
  });
  assert.equal(authorized.ok, true);
  assert.equal(authorized.negativeMarginOverrideUsed, true);
  assert.ok(authorized.estimatedPlatformContribution < 0);
});

// 11. Historical price & payout snapshot immutability + automatic price update guard
test("Module D #11: Automatic price update guard protects Seller-approved payout & historical order snapshots stay frozen", () => {
  // Automatic price updates blocked when disabled or when seller_approval_required is ON
  const blockedDisabled = validateAutomaticPriceUpdate({
    automaticPriceUpdatesEnabled: false,
    sellerApprovalRequired: true,
    currentApprovedPrice: 400,
    proposedNewPrice: 420,
    agreedSellerPayout: 320,
    pricingModel: "admin_final_price",
  });
  assert.equal(blockedDisabled.allowed, false);

  const blockedBelowPayout = validateAutomaticPriceUpdate({
    automaticPriceUpdatesEnabled: true,
    sellerApprovalRequired: false,
    currentApprovedPrice: 400,
    proposedNewPrice: 310,
    agreedSellerPayout: 320,
    pricingModel: "admin_final_price",
  });
  assert.equal(blockedBelowPayout.allowed, false);
  assert.match(blockedBelowPayout.error, /Seller-approved payout/i);

  // Order suborder snapshot records exact unit_price and agreed_seller_payout at purchase time
  const orderSub = buildSellerSuborders({
    parentOrderId: "order-snap-immutable",
    totalShippingAmount: 40,
    items: [
      {
        id: "prod-1",
        name: "Kaju Halwa",
        price: 400,
        quantity: 1,
        weight_grams: 500,
        line_weight_grams: 500,
        owner_id: "seller-1",
        pricing_model: "admin_final_price",
        agreed_seller_payout: 320,
      },
    ],
  })[0];

  assert.equal(orderSub.items[0].unit_price, 400);
  assert.equal(orderSub.items[0].agreed_seller_payout, 320);
  assert.equal(orderSub.net_seller_payable, 320);
});

// 12. Single-seller order alert notifies ONLY involved Seller + Admin (never unrelated Sellers, zero customer PII)
test("Module D #12: Single-seller order alert notifies ONLY involved Seller and Admin with zero customer PII", () => {
  const alerts = buildNewOrderAlertDrafts({
    orderId: "ord-single-9999",
    acceptanceTimeoutMinutes: 15,
    suborders: [
      {
        id: "sub-1",
        seller_user_id: "seller-alpha",
        seller_name: "Alpha Halwa",
        is_first_party: false,
        item_count: 2,
        subtotal_amount: 700,
      },
    ],
  });

  assert.equal(alerts.length, 2);
  const partnerAlert = alerts.find((a) => a.recipient_role === "partner");
  const adminAlert = alerts.find((a) => a.recipient_role === "admin");

  assert.equal(partnerAlert.recipient_user_id, "seller-alpha");
  assert.equal(adminAlert.recipient_user_id, null);
  assert.equal(alerts.some((a) => a.recipient_user_id === "seller-unrelated"), false);

  // Verify zero customer phone/email/address leakage in safe_summary
  assert.doesNotMatch(partnerAlert.safe_summary, /@|\+91|\d{10}|street|road/i);
  assert.match(partnerAlert.target_url, /^\/partner\?/);
});

// 13. Multi-seller order alerts notify EACH involved Seller independently + single Admin summary
test("Module D #13: Multi-seller order notifies Seller A and Seller B independently + 1 Admin alert, never Seller C", () => {
  const alerts = buildNewOrderAlertDrafts({
    orderId: "ord-multi-7777",
    acceptanceTimeoutMinutes: 20,
    suborders: [
      {
        id: "sub-a",
        seller_user_id: "seller-a",
        seller_name: "Seller A",
        is_first_party: false,
        item_count: 1,
        subtotal_amount: 350,
      },
      {
        id: "sub-b",
        seller_user_id: "seller-b",
        seller_name: "Seller B",
        is_first_party: false,
        item_count: 3,
        subtotal_amount: 900,
      },
      {
        id: "sub-fp",
        seller_user_id: null,
        seller_name: "SWAMY FOODS",
        is_first_party: true,
        item_count: 1,
        subtotal_amount: 200,
      },
    ],
  });

  const partnerRecipients = alerts
    .filter((a) => a.recipient_role === "partner")
    .map((a) => a.recipient_user_id);
  const adminAlerts = alerts.filter((a) => a.recipient_role === "admin");

  assert.deepEqual(partnerRecipients.sort(), ["seller-a", "seller-b"]);
  assert.equal(adminAlerts.length, 1);
  assert.equal(partnerRecipients.includes("seller-c"), false);
});

// 14. Sound alert state machine stops immediately when pending order is accepted
test("Module D #14: Sound alert plays for pending_acceptance and stops immediately upon acceptance", () => {
  const beforeAccept = evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    reminderFrequencySeconds: 30,
    activeLoopRunning: false,
    suborders: [
      { id: "sub-1", acceptance_status: "pending_acceptance", fulfillment_status: "pending_acceptance" },
    ],
  });
  assert.equal(beforeAccept.pendingCount, 1);
  assert.equal(beforeAccept.shouldPlay, true);
  assert.equal(beforeAccept.shouldStartNewLoop, true);
  assert.equal(beforeAccept.intervalMs, 30000);

  // Prevents overlapping duplicate timer loops when already running
  const whileRunning = evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    activeLoopRunning: true,
    suborders: [
      { id: "sub-1", acceptance_status: "pending_acceptance", fulfillment_status: "pending_acceptance" },
    ],
  });
  assert.equal(whileRunning.shouldStartNewLoop, false);
  assert.equal(whileRunning.shouldStopLoop, false);

  // Stops immediately when accepted
  const afterAccept = evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    activeLoopRunning: true,
    suborders: [
      { id: "sub-1", acceptance_status: "accepted", fulfillment_status: "accepted" },
    ],
  });
  assert.equal(afterAccept.pendingCount, 0);
  assert.equal(afterAccept.shouldPlay, false);
  assert.equal(afterAccept.shouldStopLoop, true);
});

// 15. Sound alert stops on reject/cancel and NEVER plays for already-accepted orders
test("Module D #15: Sound alert stops on rejection/cancellation and ignores already-accepted orders", () => {
  const afterRejectOrCancel = evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    activeLoopRunning: true,
    suborders: [
      { id: "sub-1", acceptance_status: "rejected", fulfillment_status: "rejected" },
      { id: "sub-2", acceptance_status: "cancelled", fulfillment_status: "cancelled" },
      { id: "sub-3", acceptance_status: "accepted", fulfillment_status: "preparing" },
    ],
  });

  assert.equal(afterRejectOrCancel.pendingCount, 0);
  assert.equal(afterRejectOrCancel.shouldPlay, false);
  assert.equal(afterRejectOrCancel.shouldStopLoop, true);

  // Verify partner fulfilment state machine allows pending_acceptance -> accepted | rejected
  assert.equal(canPartnerTransitionSuborderStatus("pending_acceptance", "accepted").allowed, true);
  assert.equal(canPartnerTransitionSuborderStatus("pending_acceptance", "rejected").allowed, true);
  assert.equal(canPartnerTransitionSuborderStatus("accepted", "preparing").allowed, true);
});

// 16. Duplicate webhook / retry alert deduplication via deterministic idempotency_key
test("Module D #16: Duplicate order alert generation produces identical deterministic idempotency keys", () => {
  const firstRun = buildNewOrderAlertDrafts({
    orderId: "ord-retry-555",
    nowMs: 1_700_000_000_000,
    suborders: [
      {
        id: "sub-555",
        seller_user_id: "seller-x",
        seller_name: "Seller X",
        is_first_party: false,
        item_count: 1,
        subtotal_amount: 450,
      },
      // Duplicate row for same seller in same order must also be deduplicated
      {
        id: "sub-555",
        seller_user_id: "seller-x",
        seller_name: "Seller X",
        is_first_party: false,
        item_count: 1,
        subtotal_amount: 450,
      },
    ],
  });

  const retryRun = buildNewOrderAlertDrafts({
    orderId: "ord-retry-555",
    nowMs: 1_700_000_005_000,
    suborders: [
      {
        id: "sub-555",
        seller_user_id: "seller-x",
        seller_name: "Seller X",
        is_first_party: false,
        item_count: 1,
        subtotal_amount: 450,
      },
    ],
  });

  assert.equal(firstRun.length, 2);
  assert.equal(retryRun.length, 2);
  assert.equal(firstRun[0].idempotency_key, "new_order:ord-retry-555:partner:seller-x");
  assert.equal(retryRun[0].idempotency_key, firstRun[0].idempotency_key);
  assert.equal(firstRun[1].idempotency_key, "new_order:ord-retry-555:admin");
  assert.equal(retryRun[1].idempotency_key, firstRun[1].idempotency_key);
});

// 17. Unauthorized Seller isolation across all new partner pricing & alerts API routes
test("Module D #17: Partner price submissions, alerts, and order routes strictly isolate each authenticated Seller", () => {
  const submissionsRoute = readProjectFile("app/api/partner/price-submissions/route.ts");
  assert.match(submissionsRoute, /getVerifiedUser/);
  assert.match(submissionsRoute, /business_partner/);
  assert.match(submissionsRoute, /\.eq\("seller_user_id",\s*auth\.user\.id\)/);
  assert.match(submissionsRoute, /evaluateSellerApprovalDecision/);

  const alertsRoute = readProjectFile("app/api/partner/alerts/route.ts");
  assert.match(alertsRoute, /getVerifiedUser/);
  assert.match(alertsRoute, /business_partner/);
  assert.match(alertsRoute, /\.eq\("recipient_user_id",\s*verified\.user\.id\)/);

  const partnerOrdersRoute = readProjectFile("app/api/partner/orders/route.ts");
  assert.match(partnerOrdersRoute, /verifyPartnerSuborderOwnership/);
  assert.match(partnerOrdersRoute, /sf_partner_order_alerts/);

  const adminPricingRoute = readProjectFile("app/api/admin/price-reviews/route.ts");
  assert.match(adminPricingRoute, /requireAdmin/);
  assert.match(adminPricingRoute, /calculateAdminPriceProposal/);

  const adminPolicyRoute = readProjectFile("app/api/admin/marketplace-controls/route.ts");
  assert.match(adminPolicyRoute, /requireAdmin/);
});

// 18. Browser sound autoplay blocked fallback shows clear actionable banner
test("Module D #18: Browser autoplay block returns explicit actionable instruction fallback", () => {
  const blocked = evaluateBrowserAlertFallbacks({
    audioSupported: true,
    audioPlayBlocked: true,
    notificationSupported: true,
    notificationPermission: "granted",
    serviceWorkerSupported: true,
    pushManagerSupported: true,
  });

  assert.equal(blocked.soundMode, "autoplay_blocked");
  assert.match(blocked.soundInstruction, /autoplay blocked/i);
  assert.match(blocked.soundInstruction, /Enable Sound Alerts/i);
  assert.equal(blocked.pushMode, "ready");
});

// 19. Browser push denied/unsupported fallback + acceptance timeout escalates to Admin without EVER auto-accepting
test("Module D #19: Push denied/unsupported shows honest fallback AND acceptance timeout escalates to Admin without auto-accepting", () => {
  const denied = evaluateBrowserAlertFallbacks({
    audioSupported: true,
    audioPlayBlocked: false,
    notificationSupported: true,
    notificationPermission: "denied",
    serviceWorkerSupported: true,
    pushManagerSupported: true,
  });
  assert.equal(denied.pushMode, "denied_fallback");
  assert.match(denied.pushInstruction, /blocked/i);

  const unsupported = evaluateBrowserAlertFallbacks({
    audioSupported: false,
    audioPlayBlocked: false,
    notificationSupported: false,
    notificationPermission: "unsupported",
    serviceWorkerSupported: false,
    pushManagerSupported: false,
  });
  assert.equal(unsupported.soundMode, "unsupported");
  assert.equal(unsupported.pushMode, "unsupported_fallback");
  assert.match(unsupported.pushInstruction, /not supported/i);

  // Timeout escalation check: 20 minutes past deadline -> escalates to Admin, NEVER auto-accepts
  const nowMs = Date.parse("2026-11-28T10:30:00.000Z");
  const escalation = evaluateAcceptanceTimeoutEscalations({
    timeoutMinutes: 15,
    escalationAlertsEnabled: true,
    nowMs,
    suborders: [
      {
        id: "sub-timed-out",
        order_id: "ord-timeout-001",
        seller_user_id: "seller-slow",
        seller_name: "Slow Kitchen",
        acceptance_status: "pending_acceptance",
        fulfillment_status: "pending_acceptance",
        acceptance_deadline_at: "2026-11-28T10:10:00.000Z",
        item_count: 2,
        subtotal_amount: 640,
      },
      {
        id: "sub-already-accepted",
        order_id: "ord-ok-002",
        seller_user_id: "seller-fast",
        seller_name: "Fast Kitchen",
        acceptance_status: "accepted",
        fulfillment_status: "preparing",
        acceptance_deadline_at: "2026-11-28T10:05:00.000Z",
        item_count: 1,
        subtotal_amount: 320,
      },
    ],
  });

  assert.deepEqual(escalation.timedOutSuborderIds, ["sub-timed-out"]);
  assert.equal(escalation.escalationAlerts.length, 1);
  assert.equal(escalation.escalationAlerts[0].recipient_role, "admin");
  assert.equal(escalation.escalationAlerts[0].alert_type, "acceptance_timeout_escalation");
  assert.match(escalation.escalationAlerts[0].safe_summary, /NOT auto-accepted/);
  assert.equal(escalation.autoAcceptedCount, 0);

  // Verify Service Worker exists and handles push & same-origin notificationclick safely
  const swSource = readProjectFile("public/sw.js");
  assert.match(swSource, /addEventListener\("push"/);
  assert.match(swSource, /addEventListener\("notificationclick"/);
});
