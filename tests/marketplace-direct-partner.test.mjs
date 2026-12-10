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
  parseDbRole,
  isCustomerRole,
  getRoleDisplayLabel,
} = await import("../lib/auth-helpers.ts");
const {
  normalizeBulkPriceSlabs,
  computeSlabUnitPrice,
  resolveBulkQuantityPrice,
} = await import("../lib/bulk-pricing.ts");
const {
  FIRST_PARTY_SELLER_KEY,
  FIRST_PARTY_SELLER_NAME,
  validateMultiSellerCartRule,
  buildSellerSuborders,
  verifyPartnerSuborderOwnership,
  canPartnerTransitionSuborderStatus,
} = await import("../lib/multi-seller-orders.ts");
const {
  verifyDatabaseProductsAgainstCart,
} = await import("../lib/order-validation.ts");
const {
  WELCOME_HALWA_COUPON_CODE,
  WELCOME_HALWA_COUPON_DISPLAY_NAME,
  WELCOME_HALWA_DISCOUNT_PERCENT,
  WELCOME_HALWA_MIN_WEIGHT_GRAMS,
  evaluateCouponServerSide,
} = await import("../lib/coupons.ts");
const {
  DEFAULT_COMMISSION_SETTINGS,
  calculatePartnerSettlement,
} = await import("../lib/marketplace-commission.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("Unified 3-role model: CUSTOMER (retail/customer), BUSINESS PARTNER, ADMIN with zero separate Retailer role", () => {
  // Production DB rows storing 'retail' and unified 'customer' both resolve to the single Customer buyer role
  assert.equal(parseDbRole("retail"), "retail");
  assert.equal(parseDbRole("customer"), "retail");
  assert.equal(parseDbRole("business_partner"), "business_partner");
  assert.equal(parseDbRole("admin"), "admin");

  // Unknown/empty roles are NEVER coerced to retail/customer or admin
  assert.equal(parseDbRole("retailer"), null);
  assert.equal(parseDbRole("superadmin"), null);
  assert.equal(parseDbRole("seller"), null);
  assert.equal(parseDbRole(""), null);
  assert.equal(parseDbRole(null), null);

  // Unified Customer display label
  assert.equal(isCustomerRole(parseDbRole("retail")), true);
  assert.equal(isCustomerRole(parseDbRole("customer")), true);
  assert.equal(isCustomerRole(parseDbRole("business_partner")), false);
  assert.equal(isCustomerRole(parseDbRole("admin")), false);
  assert.equal(getRoleDisplayLabel(parseDbRole("retail")), "Customer");
  assert.equal(getRoleDisplayLabel(parseDbRole("customer")), "Customer");
  assert.equal(getRoleDisplayLabel(parseDbRole("business_partner")), "Business Partner");
  assert.equal(getRoleDisplayLabel(parseDbRole("admin")), "Admin");

  // No separate retailer routes/dashboards exist in app/
  assert.equal(fs.existsSync(path.join(root, "app/retailer")), false);
  assert.equal(fs.existsSync(path.join(root, "app/retailer-login")), false);
  assert.equal(fs.existsSync(path.join(root, "app/retailer-register")), false);

  // Partner-only endpoints strictly check business_partner (never retail/customer)
  const checkInSrc = read("app/api/location/check-in/route.ts");
  assert.match(checkInSrc, /role\s*!==\s*"business_partner"/);
  assert.doesNotMatch(checkInSrc, /\["business_partner",\s*"retail"\]/);

  const adminCategoriesApi = read("app/api/admin/categories/route.ts");
  assert.doesNotMatch(adminCategoriesApi, /\.in\("role",\s*\["business_partner",\s*"retail"\]\)/);
  assert.match(adminCategoriesApi, /\.eq\("role",\s*"business_partner"\)/);
});

test("Bulk quantity buying & bulk price slabs resolve deterministically server-side and enforce min/max/switches", () => {
  const slabs = normalizeBulkPriceSlabs([
    { min_qty: 10, unit_price: 380, label: "10+ Bulk Pack" },
    { min_qty: 5, unit_price: 420 },
    { min_qty: 1, unit_price: 100 }, // invalid: min_qty must be >= 2
    { min_qty: 20, discount_pct: 25, label: "20+ Wholesale" },
  ]);

  assert.equal(slabs.length, 3);
  assert.deepEqual(
    slabs.map((s) => s.min_qty),
    [5, 10, 20]
  );

  // Slab price never exceeds base price
  assert.equal(computeSlabUnitPrice(400, { min_qty: 5, unit_price: 550, discount_pct: null, label: "5+" }), 400);
  // Percentage slab computes accurately
  assert.equal(computeSlabUnitPrice(500, slabs[2]), 375);

  // Single unit buys at base price
  const single = resolveBulkQuantityPrice({
    productName: "Avakaya Pickle 500g",
    baseUnitPrice: 450,
    quantity: 1,
    slabs,
  });
  assert.equal(single.effectiveUnitPrice, 450);
  assert.equal(single.lineSubtotal, 450);
  assert.equal(single.appliedSlab, null);

  // 5 units triggers 5+ slab
  const slab5 = resolveBulkQuantityPrice({
    productName: "Avakaya Pickle 500g",
    baseUnitPrice: 450,
    quantity: 5,
    slabs,
  });
  assert.equal(slab5.effectiveUnitPrice, 420);
  assert.equal(slab5.lineSubtotal, 2100);
  assert.equal(slab5.bulkSavings, 150);
  assert.equal(slab5.appliedSlab?.min_qty, 5);

  // 12 units triggers 10+ slab
  const slab10 = resolveBulkQuantityPrice({
    productName: "Avakaya Pickle 500g",
    baseUnitPrice: 450,
    quantity: 12,
    slabs,
  });
  assert.equal(slab10.effectiveUnitPrice, 380);
  assert.equal(slab10.lineSubtotal, 4560);
  assert.equal(slab10.appliedSlab?.label, "10+ Bulk Pack");

  // Min/Max order qty strictly enforced
  assert.throws(
    () =>
      resolveBulkQuantityPrice({
        productName: "Bulk Millet Sack",
        baseUnitPrice: 300,
        quantity: 2,
        minOrderQty: 3,
      }),
    /Minimum order quantity/
  );
  assert.throws(
    () =>
      resolveBulkQuantityPrice({
        productName: "Limited Pickle Jar",
        baseUnitPrice: 300,
        quantity: 11,
        maxOrderQty: 10,
      }),
    /Maximum order quantity/
  );

  // Admin switch: bulkSlabsEnabled = false keeps base price even at bulk qty
  const slabsOff = resolveBulkQuantityPrice({
    productName: "Avakaya Pickle 500g",
    baseUnitPrice: 450,
    quantity: 10,
    slabs,
    bulkQuantityEnabled: true,
    bulkSlabsEnabled: false,
  });
  assert.equal(slabsOff.effectiveUnitPrice, 450);
  assert.equal(slabsOff.appliedSlab, null);

  // Admin switch: bulkQuantityEnabled = false caps quantity at 5
  assert.throws(
    () =>
      resolveBulkQuantityPrice({
        productName: "Avakaya Pickle 500g",
        baseUnitPrice: 450,
        quantity: 6,
        slabs,
        bulkQuantityEnabled: false,
      }),
    /Bulk quantity buying/
  );

  // Server order-validation ignores client-tampered price & applies authoritative DB bulk slab
  const verified = verifyDatabaseProductsAgainstCart(
    [{ id: "prod-p1", quantity: 5 }],
    [
      {
        id: "prod-p1",
        name: "Avakaya Pickle 500g",
        price: 450,
        stock: 50,
        is_active: true,
        sf_weight_grams: 500,
        owner_id: "partner-a-uuid",
        seller_name: "Godavari Pickles Co.",
        bulk_price_slabs: slabs,
        commission_rate_pct: 12,
      },
    ]
  );
  assert.equal(verified.snapshots.length, 1);
  assert.equal(verified.subtotal, 2100);
  assert.equal(verified.snapshots[0].price, 420);
  assert.equal(verified.snapshots[0].base_unit_price, 450);
  assert.equal(verified.snapshots[0].owner_id, "partner-a-uuid");
  assert.equal(verified.snapshots[0].seller_name, "Godavari Pickles Co.");
  assert.equal(verified.snapshots[0].commission_rate_pct, 12);
});

test("Multi-seller cart partitioning splits Partner A, Partner B, and SWAMY FOODS Direct with exact shipping and separate commissions", () => {
  const mixedItems = [
    {
      id: "halwa-1kg",
      name: "Madugula Kaju Halwa 1 kg",
      price: 840,
      quantity: 1,
      weight_grams: 1000,
      line_weight_grams: 1000,
      owner_id: null,
      seller_name: null,
    },
    {
      id: "pickle-500g",
      name: "Godavari Avakaya 500g",
      price: 400,
      quantity: 5,
      weight_grams: 500,
      line_weight_grams: 2500,
      owner_id: "partner-a-uuid",
      seller_name: "Godavari Foods",
      product_commission_pct: 10,
    },
    {
      id: "honey-500g",
      name: "Araku Forest Honey 500g",
      price: 600,
      quantity: 2,
      weight_grams: 500,
      line_weight_grams: 1000,
      owner_id: "partner-b-uuid",
      seller_name: "Araku Tribal Collective",
      partner_commission_pct: 12,
    },
  ];

  // Admin switch: multi_seller_cart_enabled = false blocks mixed-seller cart
  const blocked = validateMultiSellerCartRule(mixedItems, false);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.sellerCount, 3);

  // Single seller cart still succeeds even when multi_seller_cart_enabled = false
  const singleSellerOk = validateMultiSellerCartRule([mixedItems[1]], false);
  assert.equal(singleSellerOk.ok, true);

  // Enabled multi-seller cart produces 3 isolated suborders
  const allowed = validateMultiSellerCartRule(mixedItems, true);
  assert.equal(allowed.ok, true);

  const suborders = buildSellerSuborders({
    parentOrderId: "ORD-2026-9901",
    items: mixedItems,
    totalShippingAmount: 247.35,
    commissionSettings: DEFAULT_COMMISSION_SETTINGS,
    platformCommissionEnabled: true,
  });

  assert.equal(suborders.length, 3);

  // Shipping allocation across all 3 suborders sums EXACTLY to parent shipping (to the paise)
  const shippingSum =
    Math.round(
      suborders.reduce((s, sub) => s + sub.allocated_shipping_amount, 0) * 100
    ) / 100;
  assert.equal(shippingSum, 247.35);

  const direct = suborders.find((s) => s.seller_key === FIRST_PARTY_SELLER_KEY);
  const partnerA = suborders.find((s) => s.seller_user_id === "partner-a-uuid");
  const partnerB = suborders.find((s) => s.seller_user_id === "partner-b-uuid");

  assert.ok(direct && partnerA && partnerB);

  // First-party SWAMY FOODS direct order: 0 commission, full subtotal retained
  assert.equal(direct.is_first_party, true);
  assert.equal(direct.seller_name, FIRST_PARTY_SELLER_NAME);
  assert.equal(direct.commission_amount, 0);
  assert.equal(direct.subtotal_amount, 840);
  assert.equal(direct.net_seller_payable, 840);

  // Partner A: ₹2,000 subtotal @ 10% product override = ₹200 commission, ₹1,800 net payable
  assert.equal(partnerA.is_first_party, false);
  assert.equal(partnerA.subtotal_amount, 2000);
  assert.equal(partnerA.commission_rate_pct, 10);
  assert.equal(partnerA.commission_amount, 200);
  assert.equal(partnerA.net_seller_payable, 1800);

  // Partner B: ₹1,200 subtotal @ 12% partner override = ₹144 commission, ₹1,056 net payable
  assert.equal(partnerB.is_first_party, false);
  assert.equal(partnerB.subtotal_amount, 1200);
  assert.equal(partnerB.commission_rate_pct, 12);
  assert.equal(partnerB.commission_amount, 144);
  assert.equal(partnerB.net_seller_payable, 1056);

  // Admin switch: platform_commission_enabled = false zeroes partner commission
  const zeroCommSuborders = buildSellerSuborders({
    parentOrderId: "ORD-2026-9902",
    items: [mixedItems[1]],
    totalShippingAmount: 100,
    platformCommissionEnabled: false,
  });
  assert.equal(zeroCommSuborders[0].commission_amount, 0);
  assert.equal(zeroCommSuborders[0].net_seller_payable, 2000);
});

test("Partner A vs Partner B strict isolation, fulfilment state machine, and unpaid/cancelled earnings exclusion", () => {
  const partnerASuborder = { seller_user_id: "partner-a-uuid" };
  const partnerBSuborder = { seller_user_id: "partner-b-uuid" };
  const directSuborder = { seller_user_id: null };

  assert.equal(verifyPartnerSuborderOwnership(partnerASuborder, "partner-a-uuid"), true);
  assert.equal(verifyPartnerSuborderOwnership(partnerASuborder, "partner-b-uuid"), false);
  assert.equal(verifyPartnerSuborderOwnership(partnerBSuborder, "partner-a-uuid"), false);
  assert.equal(verifyPartnerSuborderOwnership(directSuborder, "partner-a-uuid"), false);
  assert.equal(verifyPartnerSuborderOwnership(partnerASuborder, ""), false);

  // Valid forward transitions
  assert.equal(canPartnerTransitionSuborderStatus("confirmed", "processing").allowed, true);
  assert.equal(canPartnerTransitionSuborderStatus("processing", "packed").allowed, true);
  assert.equal(canPartnerTransitionSuborderStatus("packed", "ready_to_ship").allowed, true);
  assert.equal(canPartnerTransitionSuborderStatus("ready_to_ship", "shipped").allowed, true);
  assert.equal(canPartnerTransitionSuborderStatus("shipped", "delivered").allowed, true);

  // Invalid jumps / backward transitions / direct partner cancellation blocked
  assert.equal(canPartnerTransitionSuborderStatus("confirmed", "delivered").allowed, false);
  assert.equal(canPartnerTransitionSuborderStatus("delivered", "processing").allowed, false);
  assert.equal(canPartnerTransitionSuborderStatus("confirmed", "cancelled").allowed, false);

  // Partner orders API enforces ownership, AWB on shipped, and http/https tracking URL
  const partnerOrdersApi = read("app/api/partner/orders/route.ts");
  assert.match(partnerOrdersApi, /\.eq\("seller_user_id",\s*partnerUserId\)/);
  assert.match(partnerOrdersApi, /verifyPartnerSuborderOwnership/);
  assert.match(partnerOrdersApi, /transition\.next === "shipped" && !awbCode/);
  assert.match(partnerOrdersApi, /parsed\.protocol !== "https:" && parsed\.protocol !== "http:"/);

  // Partner products, dashboard earnings, and settlements enforce strict Partner A vs B isolation
  const productsApi = read("app/api/products/route.ts");
  assert.match(productsApi, /currentProduct\.owner_id !== user\.id/);
  assert.match(productsApi, /updateQuery = updateQuery\.eq\("owner_id",\s*user\.id\)/);

  const partnerDashboardApi = read("app/api/partner/dashboard/route.ts");
  assert.match(partnerDashboardApi, /\.eq\("owner_id",\s*partnerUserId\)/);
  assert.match(partnerDashboardApi, /\.eq\("partner_user_id",\s*partnerUserId\)/);
  assert.match(partnerDashboardApi, /const ownedProd = ownProductMap\.get\(pid\);\s*if \(!ownedProd\) continue;/);

  const settlementsApi = read("app/api/admin/settlements/route.ts");
  assert.match(settlementsApi, /requireAdmin\(request\)/);

  // Unpaid, cancelled, and refunded orders are excluded from net partner payable earnings
  const summary = calculatePartnerSettlement(
    [
      {
        orderId: "ord-delivered",
        paymentStatus: "paid",
        orderStatus: "delivered",
        lineSubtotal: 2000,
        productCommissionPct: 15,
        isCancelled: false,
        hasPendingRefund: false,
        refundedAmount: 0,
      },
      {
        orderId: "ord-cancelled",
        paymentStatus: "paid",
        orderStatus: "cancelled",
        lineSubtotal: 1500,
        productCommissionPct: 15,
        isCancelled: true,
        hasPendingRefund: false,
        refundedAmount: 0,
      },
      {
        orderId: "ord-unpaid",
        paymentStatus: "pending",
        orderStatus: "confirmed",
        lineSubtotal: 1000,
        productCommissionPct: 15,
        isCancelled: false,
        hasPendingRefund: false,
        refundedAmount: 0,
      },
    ],
    DEFAULT_COMMISSION_SETTINGS
  );
  assert.equal(summary.eligibleDeliveredSales, 2000);
  assert.equal(summary.commissionAmount, 300);
  assert.equal(summary.netPartnerPayable, 1700);
});

test("Admin ON/OFF feature controls define all required marketplace & storefront switches", () => {
  const controlsSrc = `${read("lib/feature-controls-definitions.ts")}\n${read("lib/feature-controls.ts")}`;
  const requiredKeys = [
    "marketplace_enabled",
    "partner_registration_enabled",
    "partner_login_enabled",
    "partner_product_submission_enabled",
    "partner_product_approval_required",
    "partner_product_sales_enabled",
    "multi_seller_cart_enabled",
    "bulk_quantity_buying_enabled",
    "bulk_price_slabs_enabled",
    "platform_commission_enabled",
    "partner_settlements_enabled",
    "coupons_enabled",
    "reviews_enabled",
    "video_reviews_enabled",
    "gift_boxes_enabled",
    "referral_program_enabled",
    "notifications_email_enabled",
  ];

  for (const key of requiredKeys) {
    assert.match(
      controlsSrc,
      new RegExp(`"${key}"`),
      `Expected Admin control key "${key}" to be defined in lib/feature-controls.ts`
    );
  }

  // Verify exact counts of total (46) and public-exposed (23) Admin ON/OFF controls
  const controlMatches = [
    ...controlsSrc.matchAll(
      /control_key:\s*"([a-z0-9_]+)"[\s\S]*?default_enabled:\s*(true|false)(?:[\s\S]*?public_exposed:\s*(true|false))?/g
    ),
  ];
  assert.equal(controlMatches.length, 46);
  const publicExposedCount = controlMatches.filter((m) => m[3] === "true").length;
  assert.equal(publicExposedCount, 23);

  // Feature controls audit logging & reads align with verified 003 sf_audit_events columns
  assert.match(controlsSrc, /event_type:\s*"feature_control_updated"/);
  assert.match(controlsSrc, /user_id:\s*params\.adminUserId/);
  const adminControlsApi = read("app/api/admin/controls/route.ts");
  assert.match(adminControlsApi, /\.select\("id, user_id, event_type, route, details, created_at"\)/);
  assert.match(adminControlsApi, /\.eq\("event_type",\s*"feature_control_updated"\)/);

  // Server routes enforce marketplace & partner switches
  const shippingStoreSrc = read("lib/shipping-store.ts");
  assert.match(shippingStoreSrc, /multi_seller_cart_enabled/);
  assert.match(shippingStoreSrc, /bulk_quantity_buying_enabled/);
  assert.match(shippingStoreSrc, /bulk_price_slabs_enabled/);
  assert.match(shippingStoreSrc, /partner_product_sales_enabled/);

  const productsApiSrc = read("app/api/products/route.ts");
  assert.match(productsApiSrc, /partner_product_approval_required/);
});

test("MADUGULA HALWA 10% / 5kg new-registrant coupon remains preserved and strictly validated server-side", () => {
  assert.equal(WELCOME_HALWA_COUPON_DISPLAY_NAME, "MADUGULA HALWA");
  assert.equal(WELCOME_HALWA_COUPON_CODE, "MADUGULAHALWA");
  assert.equal(WELCOME_HALWA_DISCOUNT_PERCENT, 10);
  assert.equal(WELCOME_HALWA_MIN_WEIGHT_GRAMS, 5000);

  const coupon = {
    id: "welcome-halwa-10",
    code: "MADUGULAHALWA",
    display_name: "MADUGULA HALWA",
    description: "10% OFF on 5kg+ Madugula Halwa for newly registered customers",
    campaign_type: "5kg_special",
    discount_type: "percentage",
    discount_value: 10,
    min_order_amount: 0,
    max_discount: null,
    usage_limit: 500,
    usage_count: 0,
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
    expires_at: "2027-12-31T00:00:00.000Z",
    is_active: true,
    archived_at: null,
  };

  // New registrant with 5 kg Madugula Halwa -> 10% OFF applied
  const ok = evaluateCouponServerSide({
    coupon,
    subtotal: 4000,
    items: [
      {
        id: "halwa-1kg",
        name: "Madugula Kaju Halwa 1 kg",
        category: "Halwa",
        price: 800,
        quantity: 5,
        weight_grams: 1000,
        line_weight_grams: 5000,
      },
    ],
    customer: {
      userId: "new-customer-1",
      priorValidOrderCount: 0,
      customerRedemptionCount: 0,
    },
    nowMs: Date.parse("2026-11-24T12:00:00.000Z"),
  });
  assert.equal(ok.eligible, true);
  assert.equal(ok.discount, 400);
  assert.equal(ok.displayName, "MADUGULA HALWA");
  assert.equal(ok.code, "MADUGULAHALWA");

  // Under 5 kg -> rejected
  const underWeight = evaluateCouponServerSide({
    coupon,
    subtotal: 3200,
    items: [
      {
        id: "halwa-1kg",
        name: "Madugula Kaju Halwa 1 kg",
        category: "Halwa",
        price: 800,
        quantity: 4,
        weight_grams: 1000,
        line_weight_grams: 4000,
      },
    ],
    customer: {
      userId: "new-customer-1",
      priorValidOrderCount: 0,
      customerRedemptionCount: 0,
    },
    nowMs: Date.parse("2026-11-24T12:00:00.000Z"),
  });
  assert.equal(underWeight.eligible, false);
});

test("Migration 20261126_direct_customer_partner_marketplace.sql is additive, idempotent, and enforces strict RLS", () => {
  const sql = read(
    "database/migrations/20261126_direct_customer_partner_marketplace.sql"
  );
  const executableSql = sql.replace(/--.*$/gm, "");

  // Additive & idempotent DDL
  assert.match(executableSql, /ADD COLUMN IF NOT EXISTS bulk_price_slabs/i);
  assert.match(executableSql, /CREATE TABLE IF NOT EXISTS public\.sf_seller_suborders/i);
  assert.match(executableSql, /CREATE TABLE IF NOT EXISTS public\.sf_inventory_history/i);
  assert.match(executableSql, /ON CONFLICT \(control_key\) DO NOTHING/i);

  // Strict RLS & least-privilege grants (no direct authenticated UPDATE on financial suborder columns)
  assert.match(executableSql, /ALTER TABLE public\.sf_seller_suborders ENABLE ROW LEVEL SECURITY/i);
  assert.match(executableSql, /ALTER TABLE public\.sf_inventory_history ENABLE ROW LEVEL SECURITY/i);
  assert.match(executableSql, /REVOKE ALL ON TABLE public\.sf_seller_suborders FROM PUBLIC/i);
  assert.match(executableSql, /REVOKE ALL ON TABLE public\.sf_seller_suborders FROM anon/i);
  assert.match(executableSql, /GRANT SELECT ON TABLE public\.sf_seller_suborders TO authenticated/i);
  assert.match(executableSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_seller_suborders TO service_role/i);
  assert.doesNotMatch(executableSql, /GRANT SELECT, UPDATE ON TABLE public\.sf_seller_suborders TO authenticated/i);
  assert.doesNotMatch(executableSql, /sf_seller_suborders_partner_update_own/i);
  assert.match(executableSql, /REVOKE ALL ON TABLE public\.sf_inventory_history FROM PUBLIC/i);
  assert.match(executableSql, /REVOKE ALL ON TABLE public\.sf_inventory_history FROM anon/i);
  assert.match(executableSql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_inventory_history TO service_role/i);
  assert.match(executableSql, /sf_seller_suborders_partner_select_own/i);
  assert.match(executableSql, /sf_seller_suborders_customer_select_own/i);

  // Zero destructive table/column/data mutations
  assert.doesNotMatch(executableSql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(executableSql, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(executableSql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(executableSql, /UPDATE\s+public\.sf_profiles\s+SET\s+role/i);
});
