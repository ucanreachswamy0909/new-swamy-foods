import test from "node:test";
import assert from "node:assert/strict";
import {
  WELCOME_HALWA_COUPON_CODE,
  WELCOME_HALWA_COUPON_DISPLAY_NAME,
  WELCOME_HALWA_DISCOUNT_PERCENT,
  WELCOME_HALWA_MIN_WEIGHT_GRAMS,
  computeEligibleCouponCartMetrics,
  evaluateCouponServerSide,
  filterVisibleCouponsForCustomer,
  isCustomerEligibleToViewCoupon,
  normalizeCouponCodeInput,
  parseAdminCouponInput,
  resolveCouponDisplayName,
} from "../lib/coupons.ts";
import {
  parseAdminOfferInput,
  resolveDiscountStacking,
  selectHighestPriorityOffer,
} from "../lib/offers.ts";

const NOW = Date.parse("2026-11-21T12:00:00.000Z");

const welcomeCoupon = {
  id: "coupon-welcome-5kg",
  code: "MADUGULAHALWA",
  display_name: "MADUGULA HALWA",
  description: "10% OFF for newly registered customers ordering 5 kg+ Madugula Halwa",
  campaign_type: "5kg_special",
  discount_type: "percentage",
  discount_value: 10,
  min_order_amount: 0,
  max_discount: null,
  usage_limit: 500,
  usage_count: 12,
  max_uses_per_customer: 1,
  min_eligible_weight_grams: 5000,
  new_customer_only: true,
  first_order_only: true,
  eligible_product_ids: null,
  eligible_category_slugs: null,
  eligible_user_ids: null,
  auto_display: true,
  stackable_with_offers: false,
  starts_at: "2026-01-01T00:00:00.000Z",
  expires_at: "2027-01-01T00:00:00.000Z",
  is_active: true,
  archived_at: null,
};

test("MADUGULA HALWA naming normalization accepts space & space-free input and always renders exact display name", () => {
  assert.equal(WELCOME_HALWA_COUPON_DISPLAY_NAME, "MADUGULA HALWA");
  assert.equal(WELCOME_HALWA_COUPON_CODE, "MADUGULAHALWA");
  assert.equal(WELCOME_HALWA_MIN_WEIGHT_GRAMS, 5000);
  assert.equal(WELCOME_HALWA_DISCOUNT_PERCENT, 10);

  assert.equal(normalizeCouponCodeInput("MADUGULA HALWA"), "MADUGULAHALWA");
  assert.equal(normalizeCouponCodeInput("  madugula   halwa  "), "MADUGULAHALWA");
  assert.equal(normalizeCouponCodeInput("MADUGULAHALWA"), "MADUGULAHALWA");

  assert.equal(
    resolveCouponDisplayName({ code: "MADUGULAHALWA" }),
    "MADUGULA HALWA"
  );
  assert.equal(
    resolveCouponDisplayName({ code: "MADUGULA HALWA", display_name: "MADUGULA HALWA" }),
    "MADUGULA HALWA"
  );

  const parsed = parseAdminCouponInput({
    code: "MADUGULA HALWA",
    discount_type: "percentage",
    discount_value: 10,
    min_eligible_weight_grams: 5000,
    new_customer_only: true,
    first_order_only: true,
    max_uses_per_customer: 1,
  });
  assert.equal("error" in parsed, false);
  if (!("error" in parsed)) {
    assert.equal(parsed.value.code, "MADUGULAHALWA");
    assert.equal(parsed.value.display_name, "MADUGULA HALWA");
  }
});

test("MADUGULA HALWA is strictly hidden from guests and existing customers, visible ONLY to eligible new customers", () => {
  // 1. Unauthenticated guest -> hidden
  assert.equal(
    isCustomerEligibleToViewCoupon({
      coupon: welcomeCoupon,
      customer: { userId: null, priorValidOrderCount: 0 },
      nowMs: NOW,
    }),
    false
  );

  // 2. Existing customer with 1+ prior paid order -> hidden
  assert.equal(
    isCustomerEligibleToViewCoupon({
      coupon: welcomeCoupon,
      customer: { userId: "user-existing", priorValidOrderCount: 1, customerRedemptionCount: 0 },
      nowMs: NOW,
    }),
    false
  );

  // 3. New customer who already redeemed once -> hidden
  assert.equal(
    isCustomerEligibleToViewCoupon({
      coupon: welcomeCoupon,
      customer: { userId: "user-used", priorValidOrderCount: 0, customerRedemptionCount: 1 },
      nowMs: NOW,
    }),
    false
  );

  // 4. Newly registered authenticated customer with 0 prior orders -> visible with exact display name
  const visible = filterVisibleCouponsForCustomer({
    coupons: [welcomeCoupon],
    customer: { userId: "user-new-1", priorValidOrderCount: 0, customerRedemptionCount: 0 },
    items: [
      { id: "p1", name: "Dry Fruit Madugula Halwa 1kg", price: 650, quantity: 3, weight_grams: 1000, category_slug: "madugula-halwa" },
    ],
    subtotal: 1950,
    nowMs: NOW,
  });
  assert.equal(visible.length, 1);
  assert.equal(visible[0].display_name, "MADUGULA HALWA");
  assert.equal(visible[0].code, "MADUGULAHALWA");
  assert.equal(visible[0].eligible_now, false);
  assert.equal(visible[0].remaining_weight_grams, 2000);
});

test("MADUGULA HALWA calculates 5 kg weight across multiple packs, excludes non-halwa items, and applies exact 10% discount", () => {
  // Mixed packs totaling 5,000 g eligible Madugula Halwa + 2,000 g non-halwa snack
  const mixedCart = [
    { id: "h-500", name: "Special Madugula Halwa 500g", price: 320, quantity: 4, weight_grams: 500, category: "Madugula Halwa" }, // 2,000g, ₹1,280
    { id: "h-1000", name: "Kaju Madugula Halwa 1kg", price: 650, quantity: 3, weight_grams: 1000, category: "Madugula Halwa" }, // 3,000g, ₹1,950
    { id: "snack-1", name: "Kara Mixture 1kg", price: 400, quantity: 2, weight_grams: 1000, category: "Snacks" }, // 2,000g non-halwa, ₹800
  ];
  // Eligible halwa subtotal = 1280 + 1950 = 3230; total subtotal = 4030; 10% of eligible = ₹323

  const metrics = computeEligibleCouponCartMetrics(mixedCart, welcomeCoupon);
  assert.equal(metrics.eligibleWeightGrams, 5000);
  assert.equal(metrics.eligibleSubtotal, 3230);
  assert.equal(metrics.totalSubtotal, 4030);

  const res = evaluateCouponServerSide({
    coupon: welcomeCoupon,
    subtotal: 4030,
    items: mixedCart,
    customer: { userId: "user-new-2", priorValidOrderCount: 0, customerRedemptionCount: 0 },
    nowMs: NOW,
  });
  assert.equal(res.eligible, true);
  if (res.eligible) {
    assert.equal(res.displayName, "MADUGULA HALWA");
    assert.equal(res.code, "MADUGULAHALWA");
    assert.equal(res.eligibleWeightGrams, 5000);
    assert.equal(res.discount, 323);
    assert.equal(res.discountedSubtotal, 3707);
  }

  // Cart with 4.5 kg halwa + 2 kg non-halwa snack must FAIL 5 kg threshold (non-halwa cannot pad weight)
  const underWeightCart = [
    { id: "h-500", name: "Special Madugula Halwa 500g", price: 320, quantity: 9, weight_grams: 500, category: "Madugula Halwa" }, // 4,500g
    { id: "snack-1", name: "Kara Mixture 1kg", price: 400, quantity: 2, weight_grams: 1000, category: "Snacks" }, // 2,000g non-halwa
  ];
  const failWeight = evaluateCouponServerSide({
    coupon: welcomeCoupon,
    subtotal: 3680,
    items: underWeightCart,
    customer: { userId: "user-new-2", priorValidOrderCount: 0, customerRedemptionCount: 0 },
    nowMs: NOW,
  });
  assert.equal(failWeight.eligible, false);
  if (!failWeight.eligible) {
    assert.equal(failWeight.reasonCode, "MIN_WEIGHT_NOT_MET");
    assert.equal(failWeight.eligibleWeightGrams, 4500);
  }

  // Existing customer attempting manual entry of MADUGULA HALWA is blocked server-side
  const existingCustomerBlocked = evaluateCouponServerSide({
    coupon: welcomeCoupon,
    subtotal: 4030,
    items: mixedCart,
    customer: { userId: "user-returning", priorValidOrderCount: 2, customerRedemptionCount: 0 },
    nowMs: NOW,
  });
  assert.equal(existingCustomerBlocked.eligible, false);
  if (!existingCustomerBlocked.eligible) {
    assert.equal(existingCustomerBlocked.reasonCode, "NOT_NEW_CUSTOMER");
  }
});

test("Coupon engine enforces expired, archived, global usage limit, and per-customer usage limits", () => {
  const expired = evaluateCouponServerSide({
    coupon: { ...welcomeCoupon, expires_at: "2026-01-01T00:00:00.000Z" },
    subtotal: 3500,
    items: [{ id: "h1", name: "Madugula Halwa 1kg", price: 700, quantity: 5, weight_grams: 1000 }],
    customer: { userId: "u1", priorValidOrderCount: 0 },
    nowMs: NOW,
  });
  assert.equal(expired.eligible, false);
  if (!expired.eligible) assert.equal(expired.reasonCode, "EXPIRED");

  const archived = evaluateCouponServerSide({
    coupon: { ...welcomeCoupon, archived_at: "2026-10-01T00:00:00.000Z" },
    subtotal: 3500,
    items: [{ id: "h1", name: "Madugula Halwa 1kg", price: 700, quantity: 5, weight_grams: 1000 }],
    customer: { userId: "u1", priorValidOrderCount: 0 },
    nowMs: NOW,
  });
  assert.equal(archived.eligible, false);
  if (!archived.eligible) assert.equal(archived.reasonCode, "ARCHIVED");

  const limitHit = evaluateCouponServerSide({
    coupon: { ...welcomeCoupon, usage_limit: 10, usage_count: 10 },
    subtotal: 3500,
    items: [{ id: "h1", name: "Madugula Halwa 1kg", price: 700, quantity: 5, weight_grams: 1000 }],
    customer: { userId: "u1", priorValidOrderCount: 0 },
    nowMs: NOW,
  });
  assert.equal(limitHit.eligible, false);
  if (!limitHit.eligible) assert.equal(limitHit.reasonCode, "USAGE_LIMIT_REACHED");
});

test("Offers engine selects highest-priority active offer and enforces anti-stacking policy", () => {
  const offers = [
    {
      id: "offer-low-priority",
      title: "Storewide 5% Off",
      scope: "storewide",
      discount_type: "percentage",
      discount_value: 5,
      min_order_amount: 500,
      priority: 50,
      stackable_with_coupons: false,
      show_homepage_banner: true,
      show_checkout_banner: true,
      is_active: true,
      starts_at: "2026-01-01T00:00:00.000Z",
      expires_at: "2027-01-01T00:00:00.000Z",
    },
    {
      id: "offer-high-priority",
      title: "Sankranti ₹150 Off",
      scope: "storewide",
      discount_type: "fixed",
      discount_value: 150,
      min_order_amount: 1000,
      priority: 10,
      stackable_with_coupons: false,
      show_homepage_banner: true,
      show_checkout_banner: true,
      is_active: true,
      starts_at: "2026-01-01T00:00:00.000Z",
      expires_at: "2027-01-01T00:00:00.000Z",
    },
  ];

  const items = [{ id: "h1", name: "Madugula Halwa 1kg", price: 650, quantity: 5, weight_grams: 1000 }];
  const selected = selectHighestPriorityOffer({ offers, items, subtotal: 3250, nowMs: NOW });
  assert.ok(selected);
  assert.equal(selected.id, "offer-high-priority");
  assert.equal(selected.discount, 150);

  // Anti-stacking: non-stackable offer (₹150) vs MADUGULA HALWA coupon (₹325) -> coupon wins cleanly, no double discount
  const noStack = resolveDiscountStacking({
    subtotal: 3250,
    offer: selected,
    couponDiscount: 325,
    couponStackableWithOffers: false,
    couponDisplayName: "MADUGULA HALWA",
  });
  assert.equal(noStack.finalDiscount, 325);
  assert.equal(noStack.offerDiscount, 0);
  assert.equal(noStack.couponKept, true);
  assert.equal(noStack.stackingRuleApplied, "best_single_discount_coupon_won");

  // Explicit stacking only when BOTH offer and coupon allow stacking
  const stacked = resolveDiscountStacking({
    subtotal: 3250,
    offer: { ...selected, stackableWithCoupons: true },
    couponDiscount: 325,
    couponStackableWithOffers: true,
    couponDisplayName: "FESTIVE10",
  });
  assert.equal(stacked.finalDiscount, 475);
  assert.equal(stacked.stackingRuleApplied, "stacked");

  // Admin offer input validation rejects bad URLs/negative values cleanly
  const parsed = parseAdminOfferInput({
    title: "Festival Offer",
    scope: "storewide",
    discount_type: "percentage",
    discount_value: 15,
    priority: 5,
    cta_href: "https://evil.example/phish",
  });
  assert.equal("error" in parsed, false);
  if (!("error" in parsed)) {
    // External CTA URLs are safely normalized back to internal /shop path
    assert.equal(parsed.value.cta_href, "/shop");
  }
});
