import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculateShippingQuote,
  formatWeightGrams,
  getDefaultShippingConfig,
  isValidIndianPincode,
  matchShippingZone,
  parseWeightGramsFromName,
  resolveItemWeights,
} from "../lib/shipping.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("Indian PIN code validation accepts 6-digit non-zero-start PINs and rejects invalid formats", () => {
  assert.equal(isValidIndianPincode("531027"), true);
  assert.equal(isValidIndianPincode("500001"), true);
  assert.equal(isValidIndianPincode("000001"), false);
  assert.equal(isValidIndianPincode("53102"), false);
  assert.equal(isValidIndianPincode("53102A"), false);
  assert.equal(isValidIndianPincode(""), false);
});

test("Weight parsing and weight resolution read DB sf_weight_grams accurately across 250g, 500g, 750g, 1kg", () => {
  assert.equal(parseWeightGramsFromName("Madugula Kaju Halwa 250g"), 250);
  assert.equal(parseWeightGramsFromName("Madugula Dry Fruit Halwa 1 kg"), 1000);
  assert.equal(parseWeightGramsFromName("Special Box 1.5kg"), 1500);
  assert.equal(formatWeightGrams(750), "750 g");
  assert.equal(formatWeightGrams(1250), "1.25 kg (1,250 g)");

  const resolved = resolveItemWeights(
    [
      { id: "p1", name: "Normal Halwa 250g", quantity: 2, sf_weight_grams: 250 },
      { id: "p2", name: "Kaju Halwa 500g", quantity: 1, sf_weight_grams: 500 },
      { id: "p3", name: "Badam Halwa 1kg", quantity: 1, sf_weight_grams: 1000 },
    ],
    500
  );

  assert.equal(resolved.productWeightGrams, 2000);
  assert.deepEqual(
    resolved.itemWeights.map((i) => ({
      id: i.id,
      unit: i.unitWeightGrams,
      line: i.lineWeightGrams,
      src: i.weightSource,
    })),
    [
      { id: "p1", unit: 250, line: 500, src: "database" },
      { id: "p2", unit: 500, line: 500, src: "database" },
      { id: "p3", unit: 1000, line: 1000, src: "database" },
    ]
  );
});

test("Location & weight shipping rates vary accurately by zone and weight slab (250g, 500g, 1kg, multi-item)", () => {
  const config = getDefaultShippingConfig();

  // 250g + 100g pack = 350g -> Up to 500g slab across zones
  const pinRatesFor350g = [
    ["531027", "local", 40],
    ["530016", "local", 40],
    ["500001", "ap_ts", 60],
    ["560001", "metro", 80],
    ["795001", "remote", 130],
    ["462001", "national", 90],
  ];

  for (const [pin, expectedZone, expectedRate] of pinRatesFor350g) {
    const q = calculateShippingQuote(
      {
        items: [{ id: "250g-pack", name: "Halwa 250g", quantity: 1, sf_weight_grams: 250 }],
        destinationPincode: pin,
        subtotal: 320,
      },
      config
    );

    assert.equal(q.serviceable, true);
    assert.equal(q.productWeightGrams, 250);
    assert.equal(q.packagingWeightGrams, 100);
    assert.equal(q.totalWeightGrams, 350);
    assert.equal(q.zone?.code, expectedZone);
    assert.equal(q.shippingCharge, expectedRate);
    assert.equal(q.payableTotal, 320 + expectedRate);
  }

  // 500g + 100g pack = 600g -> 501g–1kg slab
  const q500Metro = calculateShippingQuote(
    {
      items: [{ id: "500g-pack", name: "Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "560001",
      subtotal: 580,
    },
    config
  );
  assert.equal(q500Metro.totalWeightGrams, 600);
  assert.equal(q500Metro.slab?.label, "501 g – 1 kg");
  assert.equal(q500Metro.shippingCharge, 120);

  // 1kg + 100g pack = 1100g -> 1.01kg–2kg slab
  const q1kgApTs = calculateShippingQuote(
    {
      items: [{ id: "1kg-pack", name: "Halwa 1kg", quantity: 1, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      subtotal: 980,
    },
    config
  );
  assert.equal(q1kgApTs.totalWeightGrams, 1100);
  assert.equal(q1kgApTs.slab?.label, "1.01 kg – 2 kg");
  assert.equal(q1kgApTs.shippingCharge, 140);

  // Multiple-product order crossing 2kg into 2.01kg–5kg slab
  const qMulti = calculateShippingQuote(
    {
      items: [
        { id: "p1", name: "Normal 250g", quantity: 2, sf_weight_grams: 250 },
        { id: "p2", name: "Kaju 500g", quantity: 1, sf_weight_grams: 500 },
        { id: "p3", name: "Mixed 1kg", quantity: 1, sf_weight_grams: 1000 },
      ],
      destinationPincode: "500001",
      subtotal: 1400,
    },
    config
  );
  assert.equal(qMulti.productWeightGrams, 2000);
  assert.equal(qMulti.totalWeightGrams, 2100);
  assert.equal(qMulti.slab?.label, "2.01 kg – 5 kg");
  assert.equal(qMulti.shippingCharge, 220);
  assert.equal(qMulti.payableTotal, 1620);
});

test("Quantity changes and packaging changes dynamically recalculate total weight and shipping fee", () => {
  const config = getDefaultShippingConfig();
  config.settings.gift_packaging_charge = 50;

  // Qty 1 of 750g + 100g standard pack = 850g (501-1000g slab => Rs 90 AP/TS)
  const q1 = calculateShippingQuote(
    {
      items: [{ id: "750g", name: "Halwa 750g", quantity: 1, sf_weight_grams: 750 }],
      destinationPincode: "500001",
      packagingType: "standard",
      subtotal: 750,
    },
    config
  );
  assert.equal(q1.totalWeightGrams, 850);
  assert.equal(q1.shippingCharge, 90);
  assert.equal(q1.packagingCharge, 0);

  // Gift packaging adds +150g => 1000g (still <=1000g) and Rs 50 packaging fee
  const q1Gift = calculateShippingQuote(
    {
      items: [{ id: "750g", name: "Halwa 750g", quantity: 1, sf_weight_grams: 750 }],
      destinationPincode: "500001",
      packagingType: "gift",
      subtotal: 750,
    },
    config
  );
  assert.equal(q1Gift.totalWeightGrams, 1000);
  assert.equal(q1Gift.shippingCharge, 90);
  assert.equal(q1Gift.packagingCharge, 50);
  assert.equal(q1Gift.payableTotal, 890);

  // Qty 2 of 750g + 250g gift pack = 1750g => crosses to 1.01kg-2kg slab (Rs 140)
  const q2Gift = calculateShippingQuote(
    {
      items: [{ id: "750g", name: "Halwa 750g", quantity: 2, sf_weight_grams: 750 }],
      destinationPincode: "500001",
      packagingType: "gift",
      subtotal: 1450,
    },
    config
  );
  assert.equal(q2Gift.totalWeightGrams, 1750);
  assert.equal(q2Gift.shippingCharge, 140);
  assert.equal(q2Gift.payableTotal, 1640);
});

test("Free shipping is disabled by default and only applies when explicitly enabled by admin", () => {
  const defaultConfig = getDefaultShippingConfig();
  assert.equal(defaultConfig.settings.free_shipping_enabled, false);
  assert.equal(defaultConfig.settings.free_shipping_threshold, null);

  // Even for ₹2,500 order (> legacy ₹1,499 threshold), shipping MUST be charged by default
  const defaultHighValue = calculateShippingQuote(
    {
      items: [{ id: "1kg", name: "Halwa 1kg", quantity: 2, sf_weight_grams: 1000 }],
      destinationPincode: "560001",
      subtotal: 2500,
      discount: 0,
    },
    defaultConfig
  );
  assert.equal(defaultHighValue.freeShippingEnabled, false);
  assert.equal(defaultHighValue.freeShippingApplied, false);
  assert.equal(defaultHighValue.shippingCharge, 290);
  assert.equal(defaultHighValue.merchantShippingSubsidy, 0);
  assert.equal(defaultHighValue.payableTotal, 2790);

  // Only when an authorized admin explicitly enables free shipping + threshold
  const config = getDefaultShippingConfig();
  config.settings.free_shipping_enabled = true;
  config.settings.free_shipping_threshold = 1499;
  config.settings.free_shipping_applies_to_discounted = true;

  // Subtotal 1550 with Rs 100 coupon => eligible 1450 (< 1499) => shipping charged
  const afterDiscountBelow = calculateShippingQuote(
    {
      items: [{ id: "1kg", name: "Halwa 1kg", quantity: 2, sf_weight_grams: 1000 }],
      destinationPincode: "560001",
      subtotal: 1550,
      discount: 100,
    },
    config
  );
  assert.equal(afterDiscountBelow.freeShippingApplied, false);
  assert.equal(afterDiscountBelow.shippingCharge, 290);
  assert.equal(afterDiscountBelow.amountForFreeShipping, 49);
  assert.equal(afterDiscountBelow.merchantShippingSubsidy, 0);
  assert.equal(afterDiscountBelow.payableTotal, 1740);

  // Subtotal 1600 with Rs 100 coupon => eligible 1500 (>= 1499) => admin-funded free shipping applied
  const afterDiscountEligible = calculateShippingQuote(
    {
      items: [{ id: "1kg", name: "Halwa 1kg", quantity: 2, sf_weight_grams: 1000 }],
      destinationPincode: "560001",
      subtotal: 1600,
      discount: 100,
    },
    config
  );
  assert.equal(afterDiscountEligible.freeShippingApplied, true);
  assert.equal(afterDiscountEligible.baseShippingCharge, 290);
  assert.equal(afterDiscountEligible.shippingCharge, 0);
  assert.equal(afterDiscountEligible.merchantShippingSubsidy, 290);
  assert.equal(afterDiscountEligible.payableTotal, 1500);
});

test("Heavy orders above 5kg compute open-slab per-kg surcharges accurately", () => {
  const config = getDefaultShippingConfig();

  // 6kg items + 100g packaging = 6100g => exceeds 5000g by 1100g => 2 extra started kgs * 45 + 220 = 310
  const heavyQuote = calculateShippingQuote(
    {
      items: [{ id: "1kg", name: "Halwa 1kg", quantity: 6, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      subtotal: 1200,
    },
    config
  );

  assert.equal(heavyQuote.totalWeightGrams, 6100);
  assert.equal(heavyQuote.slab?.label, "Above 5 kg");
  assert.equal(heavyQuote.shippingCharge, 310);
});

test("Serviceability modes enforce blocked PINs, whitelist-only, and zone restrictions", () => {
  const blockedCfg = getDefaultShippingConfig();
  blockedCfg.settings.blocked_pincodes = ["500099"];

  const blockedRes = calculateShippingQuote(
    {
      items: [{ id: "500g", name: "Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "500099",
      subtotal: 500,
    },
    blockedCfg
  );
  assert.equal(blockedRes.serviceable, false);
  assert.match(blockedRes.error || "", /unavailable/i);

  const whitelistCfg = getDefaultShippingConfig();
  whitelistCfg.settings.serviceability_mode = "whitelist_only";
  whitelistCfg.settings.serviceable_pincodes = ["500001"];

  const deniedRes = calculateShippingQuote(
    {
      items: [{ id: "500g", name: "Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "560001",
      subtotal: 500,
    },
    whitelistCfg
  );
  assert.equal(deniedRes.serviceable, false);

  const allowedRes = calculateShippingQuote(
    {
      items: [{ id: "500g", name: "Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "500001",
      subtotal: 500,
    },
    whitelistCfg
  );
  assert.equal(allowedRes.serviceable, true);

  const zoneWhitelistCfg = getDefaultShippingConfig();
  zoneWhitelistCfg.settings.serviceability_mode = "zone_whitelist";
  assert.equal(matchShippingZone("462001", zoneWhitelistCfg).matchedVia, "default");
  const zoneDenied = calculateShippingQuote(
    {
      items: [{ id: "500g", name: "Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "462001",
      subtotal: 500,
    },
    zoneWhitelistCfg
  );
  assert.equal(zoneDenied.serviceable, false);
});

test("Payment & order endpoints enforce server-side weight and PIN shipping verification", () => {
  const razorpayRoute = read("app/api/razorpay/order/route.ts");
  const ordersRoute = read("app/api/orders/route.ts");
  const checkoutPage = read("app/checkout/page.tsx");
  const adminShippingPage = read("app/admin/shipping/page.tsx");

  assert.match(razorpayRoute, /calculateServerShipping/);
  assert.match(razorpayRoute, /isValidIndianPincode/);
  assert.match(razorpayRoute, /destination_pincode:\s*quote\.destinationPincode/);

  assert.match(ordersRoute, /calculateServerShipping/);
  assert.match(ordersRoute, /noteDestinationPincode !== pincode/);
  assert.match(ordersRoute, /sf_record_paid_order_with_shipping/);

  assert.match(checkoutPage, /\/api\/shipping\/quote/);
  assert.match(checkoutPage, /\/api\/addresses/);
  assert.match(adminShippingPage, /\/api\/admin\/shipping/);
});
