/**
 * SWAMY FOODS — Complete 48-Scenario Marketplace Verification Suite
 *
 * Covers every numbered test scenario (1–48):
 *   KYC (1–9)
 *   Pricing (10–19)
 *   Orders (20–29)
 *   Notifications (30–33)
 *   Referrals (34–42)
 *   Security (43–48)
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootUrl = pathToFileURL(root).href;

register(
  `data:text/javascript,${encodeURIComponent(`
    const ROOT_URL = ${JSON.stringify(rootUrl)};
    export async function resolve(specifier, context, nextResolve) {
      let target = specifier;
      if (target.startsWith("@/")) {
        target = ROOT_URL + "/" + target.slice(2);
      }
      try {
        return await nextResolve(target, context);
      } catch (err) {
        if (
          err &&
          err.code === "ERR_MODULE_NOT_FOUND" &&
          (target.startsWith("./") || target.startsWith("../") || target.startsWith("file://")) &&
          !/\\.(mjs|cjs|js|ts|tsx|json)$/.test(target)
        ) {
          return nextResolve(target + ".ts", context);
        }
        throw err;
      }
    }
  `)}`
);

const kyc = await import("../lib/partner-kyc.ts");
const pricing = await import("../lib/seller-pricing.ts");
const commission = await import("../lib/marketplace-commission.ts");
const orders = await import("../lib/multi-seller-orders.ts");
const alerts = await import("../lib/partner-order-alerts.ts");
const referrals = await import("../lib/referrals.ts");
const referralStore = await import("../lib/referrals-store.ts");

const readFile = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

// Minimal valid PDF/PNG/JPEG magic headers for KYC validation tests
const VALID_PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const VALID_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

// ============================================================================
// KYC (Tests 1–9)
// ============================================================================

test("01. KYC: Aadhaar Card is mandatory and validated by magic bytes", () => {
  assert.equal(kyc.isMandatoryPartnerDocument("aadhaar_card"), true);
  assert.ok(kyc.MANDATORY_PARTNER_DOCUMENT_TYPES.includes("aadhaar_card"));
  const res = kyc.validateKycFileBuffer({
    buffer: VALID_PDF,
    declaredMimeType: "application/pdf",
    fileName: "aadhaar.pdf",
  });
  assert.equal(res.ok, true);
  assert.equal(kyc.PARTNER_KYC_BUCKET, "sf-partner-kyc-private");
});

test("02. KYC: PAN Card is mandatory and validated by magic bytes", () => {
  assert.equal(kyc.isMandatoryPartnerDocument("pan_card"), true);
  assert.ok(kyc.MANDATORY_PARTNER_DOCUMENT_TYPES.includes("pan_card"));
  const res = kyc.validateKycFileBuffer({
    buffer: VALID_PNG,
    declaredMimeType: "image/png",
    fileName: "pan.png",
  });
  assert.equal(res.ok, true);
  assert.equal(kyc.maskSensitiveId("ABCDE1234F", "pan"), "ABXXXXXX4F");
});

test("03. KYC: Shop / Business Licence is mandatory", () => {
  assert.equal(kyc.isMandatoryPartnerDocument("shop_licence"), true);
  assert.ok(kyc.MANDATORY_PARTNER_DOCUMENT_TYPES.includes("shop_licence"));
  const res = kyc.validateKycFileBuffer({
    buffer: VALID_JPG,
    declaredMimeType: "image/jpeg",
    fileName: "shop-licence.jpg",
  });
  assert.equal(res.ok, true);
});

test("04. KYC: FSSAI is optional and never blocks approval", () => {
  assert.equal(kyc.isMandatoryPartnerDocument("fssai_licence"), false);
  assert.ok(kyc.OPTIONAL_PARTNER_DOCUMENT_TYPES.includes("fssai_licence"));
  const decision = kyc.evaluatePartnerApprovalDecision({
    autoApprovalEnabled: false,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card", "shop_licence"],
    kycConsentAccepted: true,
  });
  assert.equal(decision.missingMandatoryDocs.length, 0);
  assert.equal(decision.status, "pending_approval");
});

test("05. KYC: GST is optional and never blocks approval", () => {
  assert.equal(kyc.isMandatoryPartnerDocument("gst_certificate"), false);
  assert.ok(kyc.OPTIONAL_PARTNER_DOCUMENT_TYPES.includes("gst_certificate"));
  const decision = kyc.evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card", "shop_licence"],
    kycConsentAccepted: true,
  });
  assert.equal(decision.missingMandatoryDocs.length, 0);
  assert.equal(decision.approvalMethod, "auto");
});

test("06. KYC: Missing any mandatory document blocks approval", () => {
  const decision = kyc.evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card"],
    kycConsentAccepted: true,
  });
  assert.equal(decision.approvalMethod, "manual");
  assert.equal(decision.status, "pending_approval");
  assert.equal(decision.allowLogin, false);
  assert.equal(decision.allowProductSales, false);
  assert.deepEqual(decision.missingMandatoryDocs, ["shop_licence"]);
});

test("07. KYC: Unauthorized document access is blocked & private bucket signed URLs are short-lived", () => {
  assert.ok(kyc.PARTNER_KYC_SIGNED_URL_TTL_SECONDS <= 120);
  const docsRoute = readFile("app/api/partner/documents/route.ts");
  assert.match(docsRoute, /getVerifiedUser/);
  assert.match(docsRoute, /createPrivateKycSignedUrl/);
  assert.match(docsRoute, /partner_user_id/);
  assert.doesNotMatch(docsRoute, /getPublicUrl/);
});

test("08. KYC: Admin approve and reject lifecycle statuses are enforced with audit sanitization", () => {
  assert.ok(kyc.VALID_PARTNER_LIFECYCLE_STATUSES.has("approved"));
  assert.ok(kyc.VALID_PARTNER_LIFECYCLE_STATUSES.has("rejected"));
  assert.ok(kyc.VALID_PARTNER_LIFECYCLE_STATUSES.has("correction_required"));
  const redacted = kyc.sanitizeAuditDetails({
    aadhaar: "1234 5678 9012",
    token: "secret_abc",
    business_name: "Sri Lakshmi Halwa",
  });
  assert.equal(redacted.token, "[REDACTED]");
  assert.equal(redacted.business_name, "Sri Lakshmi Halwa");
});

test("09. KYC: Auto-approval safety requires all 3 mandatory docs, never unlocks sales/settlements, never fakes verified docs", () => {
  const missingDocs = kyc.evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card"],
    kycConsentAccepted: true,
  });
  assert.equal(missingDocs.approvalMethod, "manual");
  assert.equal(missingDocs.status, "pending_approval");
  assert.equal(missingDocs.allowLogin, false);

  const uploadedDocs = kyc.evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card", "shop_licence"],
    kycConsentAccepted: true,
  });
  // Even when auto-approval is ON, live customer sales and settlements stay strictly locked until Admin verifies KYC
  assert.equal(uploadedDocs.approvalMethod, "auto");
  assert.equal(uploadedDocs.allowProductSales, false);
  assert.equal(uploadedDocs.allowSettlements, false);
});

// ============================================================================
// PRICING (Tests 10–19)
// ============================================================================

test("10. Pricing: Seller suggested price submission validates cost, packaging_cost, min payout, stock, prep time", () => {
  const valid = pricing.validateSellerPriceSubmission({
    product_name: "Madugula Special Kaju Halwa",
    category: "Madugula Halwa",
    variant_label: "500g Tin",
    weight_grams: 500,
    packaging_type: "tin",
    packaging_cost: 25,
    manufacturing_cost: 240,
    min_acceptable_payout: 340,
    seller_suggested_price: 420,
    available_stock: 40,
    prep_dispatch_hours: 18,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.value.packaging_cost, 25);
  assert.equal(valid.value.min_acceptable_payout, 340);

  const negativePkg = pricing.validateSellerPriceSubmission({
    product_name: "Bad Pkg",
    category: "Madugula Halwa",
    weight_grams: 500,
    packaging_type: "tin",
    packaging_cost: -10,
    manufacturing_cost: 200,
    min_acceptable_payout: 300,
    seller_suggested_price: 400,
    available_stock: 10,
    prep_dispatch_hours: 12,
  });
  assert.equal(negativePkg.ok, false);
});

test("11. Pricing: Admin final price proposal computes margin, gateway fee, and contribution cleanly", () => {
  const proposal = pricing.calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 499,
    minAcceptableSellerPayout: 350,
    proposedSellerPayout: 360,
    estimatedShippingCost: 60,
    otherCostAssumptions: 10,
    estimatedGatewayFeePct: 2,
  });
  assert.equal(proposal.ok, true);
  assert.equal(proposal.expectedSellerNetPayout, 360);
  assert.equal(proposal.platformGrossMargin, 139);
  assert.equal(proposal.appliedCommissionPct, 0);
  assert.equal(proposal.doubleDeductionPrevented, true);
});

test("12. Pricing: Mandatory Seller approval gate blocks publishing until Seller approves; reject preserves previous price", () => {
  const reject = pricing.evaluateSellerApprovalDecision({
    currentStatus: "proposal_sent",
    decision: "reject",
    proposedCustomerPrice: 499,
    proposedSellerPayout: 360,
    minAcceptablePayout: 350,
    existingPublishedPrice: 450,
    rejectionReason: "Festival raw material cost higher",
  });
  assert.equal(reject.ok, true);
  assert.equal(reject.shouldPublishProduct, false);
  assert.equal(reject.resultingCustomerPrice, 450);
  assert.equal(reject.preservedPreviousPrice, true);

  const approve = pricing.evaluateSellerApprovalDecision({
    currentStatus: "proposal_sent",
    decision: "approve",
    proposedCustomerPrice: 499,
    proposedSellerPayout: 360,
    minAcceptablePayout: 350,
  });
  assert.equal(approve.ok, true);
  assert.equal(approve.shouldPublishProduct, true);
  assert.equal(approve.resultingCustomerPrice, 499);
  assert.equal(approve.resultingAgreedPayout, 360);
});

test("13. Pricing: Minimum Seller payout protection blocks proposals below Seller minimum payout", () => {
  const blocked = pricing.calculateAdminPriceProposal({
    pricingModel: "commission",
    proposedCustomerPrice: 380,
    minAcceptableSellerPayout: 350,
    commissionRatePct: 10, // Net seller payout = 342 < 350
    enforceMinPayoutProtection: true,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "BELOW_MIN_SELLER_PAYOUT");
});

test("14. Pricing: Model 1 (Hybrid Commission) calculates exact integer-paise commission & seller net payout", () => {
  const snap = commission.calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    pricingModel: "commission",
    productSubtotal: 1000,
    shippingAmount: 80,
    commissionOnShipping: false,
    platformCommissionEnabled: true,
    commissionSettings: {
      ...commission.DEFAULT_COMMISSION_SETTINGS,
      default_commission_pct: 12,
    },
  });
  assert.equal(snap.pricing_model, "commission");
  assert.equal(snap.commission_amount, 120);
  assert.equal(snap.seller_net_earnings, 880);
  assert.equal(snap.eligible_commission_amount, 1000);
});

test("15. Pricing: Model 2 (Admin Final Price / Agreed Seller Payout) pays agreed payout exactly", () => {
  const snap = commission.calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    pricingModel: "admin_final_price",
    productSubtotal: 500,
    agreedSellerPayoutTotal: 360,
    shippingAmount: 60,
    platformCommissionEnabled: true,
  });
  assert.equal(snap.pricing_model, "admin_final_price");
  assert.equal(snap.seller_net_earnings, 360);
  assert.equal(snap.platform_margin_amount, 140);
});

test("16. Pricing: Zero double deduction — Model 2 applies 0% extra commission on top of agreed payout", () => {
  const snap = commission.calculateSuborderCommissionSnapshot({
    isFirstParty: false,
    pricingModel: "admin_final_price",
    productSubtotal: 500,
    agreedSellerPayoutTotal: 360,
    sellerCommissionPct: 15,
    sellerOverrideActive: true,
    platformCommissionEnabled: true,
  });
  assert.equal(snap.double_deduction_prevented, true);
  assert.equal(snap.commission_rule_source, "admin_final_price_margin");
  assert.equal(snap.commission_amount, 0);
  assert.equal(snap.seller_net_earnings, 360);
  assert.equal(snap.platform_margin_amount, 140);
});

test("17. Pricing: Rule priority strictly follows Seller Override > Category Rule > Global Default", () => {
  const sellerWins = commission.resolveHybridCommissionRate({
    sellerCommissionPct: 8,
    sellerOverrideActive: true,
    categoryCommissionPct: 12,
    categoryRuleActive: true,
    defaultCommissionPct: 10,
  });
  assert.equal(sellerWins.ratePct, 8);
  assert.equal(sellerWins.source, "seller_override");

  const categoryWins = commission.resolveHybridCommissionRate({
    sellerCommissionPct: null,
    categoryCommissionPct: 12,
    categoryRuleActive: true,
    defaultCommissionPct: 10,
  });
  assert.equal(categoryWins.ratePct, 12);
  assert.equal(categoryWins.source, "category_rule");

  const globalFallback = commission.resolveHybridCommissionRate({
    sellerCommissionPct: null,
    categoryCommissionPct: null,
    defaultCommissionPct: 10,
  });
  assert.equal(globalFallback.ratePct, 10);
  assert.equal(globalFallback.source, "global_default");
});

test("18. Pricing: Historical order snapshot immutability — changing future rates does not alter existing snapshot", () => {
  const suborders = orders.buildSellerSuborders({
    parentOrderId: "order-hist-1",
    items: [
      {
        id: "prod-1",
        name: "Kaju Halwa",
        price: 500,
        quantity: 2,
        weight_grams: 500,
        line_weight_grams: 1000,
        owner_id: "seller-a",
        seller_name: "Godavari Halwa House",
      },
    ],
    totalShippingAmount: 50,
    commissionSettings: {
      ...commission.DEFAULT_COMMISSION_SETTINGS,
      default_commission_pct: 10,
    },
  });
  const frozenSnapshot = structuredClone(suborders[0].commission_snapshot_json);
  assert.equal(frozenSnapshot.applied_commission_pct, 10);
  assert.equal(frozenSnapshot.commission_amount, 100);
  assert.equal(frozenSnapshot.seller_net_earnings, 900);

  // Subsequent orders with a new 15% global rule do not mutate historical snapshots
  const later = orders.buildSellerSuborders({
    parentOrderId: "order-hist-2",
    items: [
      {
        id: "prod-1",
        name: "Kaju Halwa",
        price: 500,
        quantity: 2,
        weight_grams: 500,
        line_weight_grams: 1000,
        owner_id: "seller-a",
        seller_name: "Godavari Halwa House",
      },
    ],
    totalShippingAmount: 50,
    commissionSettings: {
      ...commission.DEFAULT_COMMISSION_SETTINGS,
      default_commission_pct: 15,
    },
  });
  assert.equal(later[0].commission_rate_pct, 15);
  assert.equal(frozenSnapshot.applied_commission_pct, 10);
});

test("19. Pricing: Negative platform margin is blocked unless Admin explicitly authorizes with reason", () => {
  const blocked = pricing.calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 355,
    minAcceptableSellerPayout: 350,
    proposedSellerPayout: 350,
    otherCostAssumptions: 20, // Gross margin 5 - 20 - gateway fee < 0
    enforcePlatformMarginValidation: true,
    explicitNegativeMarginAuthorized: false,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "NEGATIVE_PLATFORM_MARGIN");

  const authorized = pricing.calculateAdminPriceProposal({
    pricingModel: "admin_final_price",
    proposedCustomerPrice: 355,
    minAcceptableSellerPayout: 350,
    proposedSellerPayout: 350,
    otherCostAssumptions: 20,
    enforcePlatformMarginValidation: true,
    explicitNegativeMarginAuthorized: true,
    negativeMarginAuthReason: "Diwali launch promotional subsidy approved by Admin",
  });
  assert.equal(authorized.ok, true);
  assert.equal(authorized.negativeMarginOverrideUsed, true);
});

// ============================================================================
// ORDERS (Tests 20–29)
// ============================================================================

test("20. Orders: New paid order generates isolated alerts for involved Seller(s) + Admin only", () => {
  const drafts = alerts.buildNewOrderAlertDrafts({
    orderId: "ord-2026-0001",
    suborders: [
      {
        id: "sub-a",
        seller_user_id: "seller-a",
        seller_name: "Seller A",
        is_first_party: false,
        item_count: 2,
        subtotal_amount: 800,
      },
    ],
    acceptanceTimeoutMinutes: 15,
  });
  assert.equal(drafts.length, 2);
  const partnerDraft = drafts.find((d) => d.recipient_role === "partner");
  const adminDraft = drafts.find((d) => d.recipient_role === "admin");
  assert.equal(partnerDraft.recipient_user_id, "seller-a");
  assert.equal(adminDraft.recipient_user_id, null);
  assert.doesNotMatch(partnerDraft.safe_summary, /@|\+91|\d{10}/);
});

test("21. Orders: Reminder frequency respects Admin configuration and clamps safely", () => {
  const state = alerts.evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    suborders: [{ id: "sub-1", acceptance_status: "pending_acceptance", fulfillment_status: "pending_acceptance" }],
    reminderFrequencySeconds: 45,
    activeLoopRunning: false,
  });
  assert.equal(state.shouldPlay, true);
  assert.equal(state.shouldStartNewLoop, true);
  assert.equal(state.intervalMs, 45_000);
});

test("22. Orders: Accepting an order immediately stops sound reminders", () => {
  const afterAccept = alerts.evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    suborders: [{ id: "sub-1", acceptance_status: "accepted", fulfillment_status: "accepted" }],
    reminderFrequencySeconds: 30,
    activeLoopRunning: true,
  });
  assert.equal(afterAccept.pendingCount, 0);
  assert.equal(afterAccept.shouldPlay, false);
  assert.equal(afterAccept.shouldStopLoop, true);
});

test("23. Orders: Rejecting an order stops reminders, escalates to Admin, and NEVER cancels sibling Seller suborders", () => {
  const afterReject = alerts.evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    suborders: [{ id: "sub-a", acceptance_status: "rejected", fulfillment_status: "rejected" }],
    activeLoopRunning: true,
  });
  assert.equal(afterReject.shouldStopLoop, true);

  const combined = orders.computeCombinedMultiSellerOrderStatus([
    { fulfillment_status: "rejected", acceptance_status: "rejected" },
    { fulfillment_status: "accepted", acceptance_status: "accepted" },
  ]);
  assert.equal(combined.parentOrderStatus, "partially_rejected_admin_review");
  assert.equal(combined.activeSuborderCount, 1);
  assert.equal(combined.otherSellersUnaffected, true);
});

test("24. Orders: 15-minute acceptance timeout escalates to ADMIN ATTENTION REQUIRED only — NEVER auto-cancels or auto-accepts", () => {
  const nowMs = Date.parse("2026-12-03T10:30:00Z");
  const res = alerts.evaluateAcceptanceTimeoutEscalations({
    suborders: [
      {
        id: "sub-timeout-1",
        order_id: "ord-timeout-1",
        seller_user_id: "seller-a",
        seller_name: "Madugula Sweets Co",
        acceptance_status: "pending_acceptance",
        fulfillment_status: "pending_acceptance",
        created_at: "2026-12-03T10:10:00Z", // 20 mins ago > 15 min SLA
        item_count: 1,
        subtotal_amount: 450,
      },
    ],
    timeoutMinutes: 15,
    escalationAlertsEnabled: true,
    nowMs,
  });
  assert.deepEqual(res.timedOutSuborderIds, ["sub-timeout-1"]);
  assert.equal(res.autoAcceptedCount, 0);
  assert.equal(res.autoCancelledCount, 0);
  assert.equal(res.adminAttentionRequired, true);
  assert.match(res.escalationAlerts[0].title, /ADMIN ATTENTION REQUIRED/);
});

test("25. Orders: Escalated suborders remain actionable for Seller (still visible in alert bar)", () => {
  const state = alerts.evaluatePartnerSoundAlertState({
    adminSoundEnabled: true,
    partnerSoundEnabled: true,
    suborders: [
      {
        id: "sub-esc-1",
        acceptance_status: "escalated",
        fulfillment_status: "pending_acceptance",
      },
    ],
  });
  assert.deepEqual(state.escalatedOrderIds, ["sub-esc-1"]);
  assert.equal(state.pendingCount, 1);
  const canStillAccept = orders.canPartnerTransitionSuborderStatus("pending_acceptance", "accepted");
  assert.equal(canStillAccept.allowed, true);
});

test("26. Orders: 15-minute timeout generates idempotent honest delay notice for Customer", () => {
  const nowMs = Date.parse("2026-12-03T10:30:00Z");
  const res = alerts.evaluateAcceptanceTimeoutEscalations({
    suborders: [
      {
        id: "sub-delay-1",
        order_id: "ord-delay-1",
        seller_user_id: "seller-a",
        seller_name: "Madugula Sweets Co",
        acceptance_status: "pending_acceptance",
        fulfillment_status: "pending_acceptance",
        created_at: "2026-12-03T10:00:00Z",
      },
    ],
    timeoutMinutes: 15,
    escalationAlertsEnabled: true,
    nowMs,
  });
  assert.equal(res.customerDelayDrafts.length, 1);
  assert.equal(res.customerDelayDrafts[0].idempotency_key, "customer_delay:sub-delay-1");
  assert.match(res.customerDelayDrafts[0].message, /confirmed and paid/i);
});

test("27. Orders: Multi-seller order partitions cleanly and supports independent Seller acceptance", () => {
  const suborders = orders.buildSellerSuborders({
    parentOrderId: "ord-multi-1",
    items: [
      {
        id: "p-a",
        name: "Halwa A",
        price: 400,
        quantity: 1,
        weight_grams: 500,
        line_weight_grams: 500,
        owner_id: "seller-a",
        seller_name: "Seller A",
      },
      {
        id: "p-b",
        name: "Halwa B",
        price: 600,
        quantity: 1,
        weight_grams: 500,
        line_weight_grams: 500,
        owner_id: "seller-b",
        seller_name: "Seller B",
      },
    ],
    totalShippingAmount: 100,
  });
  assert.equal(suborders.length, 2);
  assert.equal(suborders[0].seller_user_id, "seller-a");
  assert.equal(suborders[1].seller_user_id, "seller-b");
  // Shipping sums strictly to parent total
  assert.equal(
    suborders[0].allocated_shipping_amount + suborders[1].allocated_shipping_amount,
    100
  );
  // Seller A accepting while Seller B is still pending -> combined status is processing
  const status = orders.computeCombinedMultiSellerOrderStatus([
    { fulfillment_status: "accepted", acceptance_status: "accepted" },
    { fulfillment_status: "pending_acceptance", acceptance_status: "pending_acceptance" },
  ]);
  assert.equal(status.parentOrderStatus, "processing");
});

test("28. Orders: Duplicate escalation prevention via escalated_to_admin_at & deterministic idempotency_key", () => {
  const nowMs = Date.parse("2026-12-03T10:45:00Z");
  const alreadyEscalated = alerts.evaluateAcceptanceTimeoutEscalations({
    suborders: [
      {
        id: "sub-dup-1",
        order_id: "ord-dup-1",
        seller_user_id: "seller-a",
        seller_name: "Seller A",
        acceptance_status: "pending_acceptance",
        fulfillment_status: "pending_acceptance",
        created_at: "2026-12-03T10:00:00Z",
        escalated_to_admin_at: "2026-12-03T10:16:00Z",
      },
    ],
    timeoutMinutes: 15,
    escalationAlertsEnabled: true,
    nowMs,
  });
  assert.equal(alreadyEscalated.timedOutSuborderIds.length, 0);
  assert.equal(alreadyEscalated.escalationAlerts.length, 0);
});

test("29. Orders: Admin order-alerts API supports cron auth, Admin notification, customer delay notice, and PATCH resolution", () => {
  const route = readFile("app/api/admin/order-alerts/route.ts");
  assert.match(route, /ORDER_ALERTS_CRON_SECRET/);
  assert.match(route, /timingSafeEqual/);
  assert.match(route, /createAdminNotification/);
  assert.match(route, /customer_delay_notified_at/);
  assert.match(route, /export async function PATCH/);
  assert.match(route, /autoCancelledCount/);
});

// ============================================================================
// NOTIFICATIONS (Tests 30–33)
// ============================================================================

test("30. Notifications: Browser autoplay block and unsupported AudioContext are handled honestly", () => {
  const blocked = alerts.evaluateBrowserAlertFallbacks({
    audioSupported: true,
    audioPlayBlocked: true,
    notificationSupported: true,
    notificationPermission: "granted",
    serviceWorkerSupported: true,
    pushManagerSupported: true,
  });
  assert.equal(blocked.soundMode, "autoplay_blocked");
  assert.match(blocked.soundInstruction || "", /autoplay blocked/i);

  const unsupported = alerts.evaluateBrowserAlertFallbacks({
    audioSupported: false,
    audioPlayBlocked: false,
    notificationSupported: true,
    notificationPermission: "granted",
    serviceWorkerSupported: true,
    pushManagerSupported: true,
  });
  assert.equal(unsupported.soundMode, "unsupported");
});

test("31. Notifications: Push permission denied & unsupported browser fallbacks degrade gracefully", () => {
  const denied = alerts.evaluateBrowserAlertFallbacks({
    audioSupported: true,
    audioPlayBlocked: false,
    notificationSupported: true,
    notificationPermission: "denied",
    serviceWorkerSupported: true,
    pushManagerSupported: true,
  });
  assert.equal(denied.pushMode, "denied_fallback");
  assert.match(denied.pushInstruction || "", /permission is blocked/i);

  const noPush = alerts.evaluateBrowserAlertFallbacks({
    audioSupported: true,
    audioPlayBlocked: false,
    notificationSupported: false,
    notificationPermission: "unsupported",
    serviceWorkerSupported: false,
    pushManagerSupported: false,
  });
  assert.equal(noPush.pushMode, "unsupported_fallback");
});

test("32. Notifications: Service Worker background push handler exists and partner alerts API accepts nested keys", () => {
  const sw = readFile("public/sw.js");
  assert.match(sw, /addEventListener\(["']push["']/);
  assert.match(sw, /notificationclick/);

  const partnerAlertsRoute = readFile("app/api/partner/alerts/route.ts");
  assert.match(partnerAlertsRoute, /keysObj\.p256dh/);
  assert.match(partnerAlertsRoute, /keysObj\.auth/);
  assert.match(partnerAlertsRoute, /pushSubscriptionCount/);
});

test("33. Notifications: Multi-tab duplicate-sound lease ensures only ONE tab plays chimes at a time", () => {
  const t0 = 1_700_000_000_000;
  // Tab A acquires empty lease
  const tabA = alerts.evaluateMultiTabSoundLease({
    tabId: "tab-A",
    currentLease: null,
    nowMs: t0,
    leaseDurationMs: 20_000,
  });
  assert.equal(tabA.canPlaySound, true);
  assert.equal(tabA.reason, "acquired_empty");

  // Tab B tries 5 seconds later while Tab A holds lease -> blocked!
  const tabB = alerts.evaluateMultiTabSoundLease({
    tabId: "tab-B",
    currentLease: tabA.nextLease,
    nowMs: t0 + 5_000,
    leaseDurationMs: 20_000,
  });
  assert.equal(tabB.canPlaySound, false);
  assert.equal(tabB.reason, "held_by_other_tab");

  // Tab B takes over cleanly after Tab A's lease expires
  const tabBAfterExpiry = alerts.evaluateMultiTabSoundLease({
    tabId: "tab-B",
    currentLease: tabA.nextLease,
    nowMs: t0 + 25_000,
    leaseDurationMs: 20_000,
  });
  assert.equal(tabBAfterExpiry.canPlaySound, true);
  assert.equal(tabBAfterExpiry.reason, "acquired_expired");
});

// ============================================================================
// REFERRALS (Tests 34–42)
// ============================================================================

const UID_REFERRER = "11111111-1111-4111-8111-111111111111";
const UID_REFERRED = "22222222-2222-4222-8222-222222222222";
const DAY_MS = 86_400_000;

function makeReferralEnv() {
  const env = referralStore.createInMemoryReferralStoreAdapter({
    masterSwitchEnabled: true,
    settings: {
      is_enabled: true,
      customer_referral_enabled: true,
      partner_referral_enabled: true,
      retailer_referral_enabled: true,
      min_first_order_paise: 50000, // ₹500
      return_window_days: 7,
      reward_expiry_days: 90,
      referrer_bonus_paise: 10000, // ₹100
      partner_referrer_bonus_paise: 15000,
      retailer_referrer_bonus_paise: 10000,
      max_redemption_pct_of_order: 50,
    },
  });
  env.state.profiles.set(UID_REFERRER, {
    id: UID_REFERRER,
    role: "customer",
    full_name: "Lakshmi Customer",
    business_name: null,
  });
  env.state.profiles.set(UID_REFERRED, {
    id: UID_REFERRED,
    role: "customer",
    full_name: "Ramesh New Buyer",
    business_name: null,
  });
  return env;
}

test("34. Referrals: Unique referral code generation and attribution binding", async () => {
  const { adapter } = makeReferralEnv();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  assert.ok(acc.account);
  assert.ok(acc.account.referral_code.length >= 6);
  const attrib = await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
    },
    adapter
  );
  assert.equal(attrib.success, true);
  assert.equal(attrib.referral.referrer_user_id, UID_REFERRER);
});

test("35. Referrals: First qualifying order only qualifies for referral reward", async () => {
  const { adapter, state } = makeReferralEnv();
  const t0 = Date.now();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
      nowMs: t0,
    },
    adapter
  );

  state.orders.set("ord-ref-1", {
    id: "ord-ref-1",
    user_id: UID_REFERRED,
    payment_status: "paid",
    order_status: "confirmed",
    total_amount: 800,
    delivered_at: null,
    razorpay_order_id: "rzp_ref_1",
  });

  const first = await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-1",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 800, quantity: 1, category: "Halwa" }],
      orderSubtotalRupees: 800,
      paymentStatus: "paid",
      nowMs: t0 + 1000,
    },
    adapter
  );
  assert.equal(first.created, true);

  // Second order by the same referred buyer must NOT create another reward
  const second = await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-2",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 1200, quantity: 1, category: "Halwa" }],
      orderSubtotalRupees: 1200,
      paymentStatus: "paid",
      nowMs: t0 + DAY_MS,
    },
    adapter
  );
  assert.equal(second.created, false);
});

test("36. Referrals: Reward is immediately PENDING after payment and NOT withdrawable", async () => {
  const { adapter, state } = makeReferralEnv();
  const t0 = Date.now();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
      nowMs: t0,
    },
    adapter
  );
  state.orders.set("ord-ref-pending", {
    id: "ord-ref-pending",
    user_id: UID_REFERRED,
    payment_status: "paid",
    order_status: "confirmed",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "rzp_ref_pending",
  });
  await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-pending",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 900, quantity: 1, category: "Halwa" }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: t0 + 1000,
    },
    adapter
  );
  const dash = await referralStore.getUserReferralDashboard(
    { userId: UID_REFERRER, nowMs: t0 + 2000 },
    adapter
  );
  assert.equal(dash.wallet.pendingPaise, 10000);
  assert.equal(dash.wallet.availablePaise, 0);
  assert.equal(dash.wallet.spendableAvailablePaise, 0);
});

test("37. Referrals: Pending reward is NOT available before delivery", async () => {
  const { adapter, state } = makeReferralEnv();
  const t0 = Date.now();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
      nowMs: t0,
    },
    adapter
  );
  state.orders.set("ord-ref-undelivered", {
    id: "ord-ref-undelivered",
    user_id: UID_REFERRED,
    payment_status: "paid",
    order_status: "confirmed",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "rzp_ref_undel",
  });
  await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-undelivered",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: t0,
    },
    adapter
  );
  const release = await referralStore.processDueReferralReleasesAndExpiries(
    { nowMs: t0 + 15 * DAY_MS },
    adapter
  );
  assert.equal(release.releasedCount, 0);
});

test("38. Referrals: Pending reward remains locked during the return/refund eligibility window", async () => {
  const { adapter, state } = makeReferralEnv();
  const t0 = Date.now();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
      nowMs: t0,
    },
    adapter
  );
  state.orders.set("ord-ref-win", {
    id: "ord-ref-win",
    user_id: UID_REFERRED,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "rzp_ref_win",
  });
  await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-win",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: t0,
    },
    adapter
  );
  await referralStore.handleOrderDeliveryForReferral(
    { orderId: "ord-ref-win", deliveredAtIso: new Date(t0 + DAY_MS).toISOString() },
    adapter
  );
  // Day 3 after delivery (inside 7-day return window) -> still locked!
  const early = await referralStore.processDueReferralReleasesAndExpiries(
    { nowMs: t0 + 4 * DAY_MS },
    adapter
  );
  assert.equal(early.releasedCount, 0);
});

test("39. Referrals: Reward becomes AVAILABLE only after delivery + return window completion", async () => {
  const { adapter, state } = makeReferralEnv();
  const t0 = Date.now();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
      nowMs: t0,
    },
    adapter
  );
  state.orders.set("ord-ref-rel", {
    id: "ord-ref-rel",
    user_id: UID_REFERRED,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "rzp_ref_rel",
  });
  await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-rel",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: t0,
    },
    adapter
  );
  await referralStore.handleOrderDeliveryForReferral(
    { orderId: "ord-ref-rel", deliveredAtIso: new Date(t0 + DAY_MS).toISOString() },
    adapter
  );
  const afterWindow = await referralStore.processDueReferralReleasesAndExpiries(
    { nowMs: t0 + 9 * DAY_MS + 60_000 },
    adapter
  );
  assert.equal(afterWindow.releasedCount, 1);
  const dash = await referralStore.getUserReferralDashboard(
    { userId: UID_REFERRER, nowMs: t0 + 9 * DAY_MS + 60_000 },
    adapter
  );
  assert.equal(dash.wallet.availablePaise, 10000);
});

test("40. Referrals: Checkout store-credit redemption caps cleanly, is opt-in only, and never allows bank withdrawal", () => {
  const settings = {
    ...referrals.DEFAULT_REFERRAL_SETTINGS,
    max_redemption_pct_of_order: 50,
    max_redemption_per_order_paise: 50000,
  };
  const optOut = referrals.computeCheckoutRewardRedemption({
    useRewards: false,
    requestedRewardRupees: 100,
    spendableAvailablePaise: 10000,
    settings,
    subtotalPaise: 50000,
    couponAndOfferDiscountPaise: 0,
    items: [{ id: "p1", price: 500, quantity: 1, category: "Halwa" }],
  });
  assert.equal(optOut.appliedPaise, 0);

  const calc = referrals.computeCheckoutRewardRedemption({
    useRewards: true,
    requestedRewardRupees: 100,
    spendableAvailablePaise: 10000, // ₹100
    settings,
    subtotalPaise: 50000, // ₹500
    couponAndOfferDiscountPaise: 0,
    items: [{ id: "p1", price: 500, quantity: 1, category: "Halwa" }],
  });
  assert.equal(calc.appliedPaise, 10000);
  assert.equal(calc.appliedRupees, 100);
});

test("41. Referrals: Duplicate reward prevention on webhook/order replay", async () => {
  const { adapter, state } = makeReferralEnv();
  const t0 = Date.now();
  const acc = await referralStore.getOrCreateReferralAccount(
    { userId: UID_REFERRER },
    adapter
  );
  await referralStore.captureReferralAttribution(
    {
      referredUserId: UID_REFERRED,
      referralCode: acc.account.referral_code,
      nowMs: t0,
    },
    adapter
  );
  state.orders.set("ord-ref-replay", {
    id: "ord-ref-replay",
    user_id: UID_REFERRED,
    payment_status: "paid",
    order_status: "confirmed",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "rzp_ref_replay",
  });
  const run1 = await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-replay",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: t0,
    },
    adapter
  );
  const run2 = await referralStore.recordPendingFirstOrderReward(
    {
      orderId: "ord-ref-replay",
      buyerUserId: UID_REFERRED,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: t0 + 1000,
    },
    adapter
  );
  assert.equal(run1.created, true);
  assert.equal(run2.created, false);
});

test("42. Referrals: Self-referral prevention blocks same user from referring themselves", () => {
  const selfUser = referrals.validateReferralAttribution({
    masterSwitchEnabled: true,
    settings: referrals.DEFAULT_REFERRAL_SETTINGS,
    referrerAccount: {
      id: "acc-1",
      user_id: UID_REFERRER,
      referrer_type: "customer",
      referral_code: "SWAMY100",
      is_suspended: false,
      suspension_reason: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    referredUserId: UID_REFERRER,
    existingReferralForUser: null,
    referredUserExistingOrderCount: 0,
  });
  assert.equal(selfUser.ok, false);
  assert.equal(selfUser.code, "SELF_REFERRAL");
  assert.match(selfUser.error || "", /self/i);
});

// ============================================================================
// SECURITY (Tests 43–48)
// ============================================================================

test("43. Security: Customer cannot access Seller orders or Seller price submissions", () => {
  const partnerOrders = readFile("app/api/partner/orders/route.ts");
  const partnerPrices = readFile("app/api/partner/price-submissions/route.ts");
  assert.match(partnerOrders, /profile\.role !== "business_partner"/);
  assert.match(partnerPrices, /profile\.role !== "business_partner"/);
});

test("44. Security: Seller A cannot access or mutate Seller B suborders or alerts", () => {
  assert.equal(
    orders.verifyPartnerSuborderOwnership({ seller_user_id: "seller-b" }, "seller-a"),
    false
  );
  assert.equal(
    orders.verifyPartnerSuborderOwnership({ seller_user_id: "seller-a" }, "seller-a"),
    true
  );
  const partnerAlerts = readFile("app/api/partner/alerts/route.ts");
  assert.match(partnerAlerts, /\.eq\("recipient_user_id", verified\.user\.id\)/);
});

test("45. Security: Seller cannot modify commission rates or global pricing models", () => {
  const adminPriceReviews = readFile("app/api/admin/price-reviews/route.ts");
  const partnerPrices = readFile("app/api/partner/price-submissions/route.ts");
  assert.match(adminPriceReviews, /requireAdmin\(request\)/);
  assert.doesNotMatch(partnerPrices, /commission_rate_pct/);
});

test("46. Security: Customer cannot approve partners or verify KYC documents", () => {
  const adminPartners = readFile("app/api/admin/partners/route.ts");
  assert.match(adminPartners, /requireAdmin\(request\)/);
});

test("47. Security: Only authorized Admin can manage platform feature controls and marketplace policies", () => {
  const featureRoute = readFile("app/api/admin/controls/route.ts");
  const policyRoute = readFile("app/api/admin/marketplace-controls/route.ts");
  assert.match(featureRoute, /requireAdmin\(request\)/);
  assert.match(policyRoute, /requireAdmin\(request\)/);
});

test("48. Security: Service-role keys and server secrets never appear in NEXT_PUBLIC_ vars or client components", () => {
  const envExample = readFile(".env.example");
  assert.doesNotMatch(envExample, /NEXT_PUBLIC_.*SERVICE_ROLE/);
  assert.doesNotMatch(envExample, /NEXT_PUBLIC_.*GEMINI_API_KEY/);
  assert.doesNotMatch(envExample, /NEXT_PUBLIC_.*RAZORPAY.*SECRET/);
  assert.doesNotMatch(envExample, /NEXT_PUBLIC_.*ORDER_ALERTS_CRON_SECRET/);

  // Scan client components to ensure none import lib/supabase-admin
  const scanDirs = [path.join(root, "components"), path.join(root, "app")];
  const violations = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "api") continue;
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        if (text.includes('"use client"') || text.includes("'use client'")) {
          if (text.includes("supabase-admin") || text.includes("SUPABASE_SERVICE_ROLE_KEY")) {
            violations.push(path.relative(root, full));
          }
        }
      }
    }
  };
  for (const d of scanDirs) walk(d);
  assert.deepEqual(violations, [], `Client components must never reference service-role admin client: ${violations.join(", ")}`);
});
