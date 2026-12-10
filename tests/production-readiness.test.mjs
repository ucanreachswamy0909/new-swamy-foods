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
  computeParcelWeightMetrics,
  computeVolumetricWeightGrams,
  getDefaultShippingConfig,
  resolvePackageDimensions,
} = await import("../lib/shipping.ts");
const { resolveShippingQuoteWithLiveCourier } = await import(
  "../lib/shiprocket.ts"
);
const {
  isQuoteSigningSecretConfigured,
  signShippingQuote,
} = await import("../lib/shipping-quote-token.ts");
const { validateOrderFinancials } = await import("../lib/order-validation.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("Quote signing secret fails closed in production and never contains a hardcoded fallback key", () => {
  const quoteTokenSource = read("lib/shipping-quote-token.ts");
  assert.doesNotMatch(quoteTokenSource, /swamy-foods-dev-quote-fallback-key/i);

  assert.equal(isQuoteSigningSecretConfigured({}), false);
  assert.equal(
    isQuoteSigningSecretConfigured({ SHIPPING_QUOTE_SECRET: "live_secret_123" }),
    true
  );

  // In production without any server secret, token creation MUST throw (fail closed)
  const prevNodeEnv = process.env.NODE_ENV;
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevSecrets = {
    SHIPPING_QUOTE_SECRET: process.env.SHIPPING_QUOTE_SECRET,
    RAZORPAY_LIVE_KEY_SECRET: process.env.RAZORPAY_LIVE_KEY_SECRET,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_TEST_KEY_SECRET: process.env.RAZORPAY_TEST_KEY_SECRET,
    INVOICE_SECRET: process.env.INVOICE_SECRET,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  try {
    process.env.NODE_ENV = "production";
    process.env.VERCEL_ENV = "production";
    for (const k of Object.keys(prevSecrets)) {
      delete process.env[k];
    }

    assert.throws(() => {
      signShippingQuote({
        quote: {
          serviceable: true,
          pickupPincode: "531027",
          destinationPincode: "500001",
          packagingType: "standard",
          paymentType: "prepaid",
          productWeightGrams: 500,
          standardPackagingWeightGrams: 100,
          additionalPackagingWeightGrams: 0,
          giftPackagingExtraGrams: 0,
          packagingWeightGrams: 100,
          totalWeightGrams: 600,
          volumetricWeightGrams: null,
          chargeableWeightGrams: 600,
          billableWeightGrams: 1000,
          packageDimensionsCm: null,
          dimensionsConfigured: false,
          dimensionsWarning: null,
          zone: null,
          slab: null,
          baseShippingCharge: 110,
          shippingCharge: 110,
          packagingCharge: 0,
          codCharge: 0,
          freeShippingEnabled: false,
          freeShippingApplied: false,
          freeShippingThreshold: null,
          amountForFreeShipping: null,
          merchantShippingSubsidy: 0,
          subtotal: 550,
          discount: 0,
          payableTotal: 660,
          estimatedDays: "3 days",
          rateSource: "verified_courier_api",
          rateSourceLabel: "Shiprocket Live",
          courierName: "Delhivery",
          fallbackNotice: null,
          quoteToken: null,
          quoteExpiresAt: null,
          error: null,
          itemWeights: [],
        },
        items: [{ id: "p1", name: "Halwa", quantity: 1, sf_weight_grams: 500 }],
      });
    }, /signing secret is not configured/i);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevVercelEnv === undefined) {
      delete process.env.VERCEL_ENV;
    } else {
      process.env.VERCEL_ENV = prevVercelEnv;
    }
    for (const [k, v] of Object.entries(prevSecrets)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("Volumetric weight uses CEIL rounding, validates dimensions/divisors strictly, and rejects partial/invalid inputs", () => {
  // 10.25 x 10.25 x 10.25 / 5000 * 1000 = 215.378125g -> Math.ceil = 216g (never rounded down to 215g)
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: 10.25, breadthCm: 10.25, heightCm: 10.25 },
      5000
    ),
    216
  );

  // Exact integer boundary: 20 x 25 x 10 / 5000 * 1000 = 1000g (no floating-point overshoot to 1001g)
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: 20, breadthCm: 25, heightCm: 10 },
      5000
    ),
    1000
  );

  // Out-of-range divisor returns null (must NOT silently default to 5000)
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: 20, breadthCm: 20, heightCm: 20 },
      500
    ),
    null
  );
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: 20, breadthCm: 20, heightCm: 20 },
      25000
    ),
    null
  );

  // Zero / negative / excessive (>300cm) dimensions return null
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: 0, breadthCm: 20, heightCm: 20 },
      5000
    ),
    null
  );
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: -5, breadthCm: 20, heightCm: 20 },
      5000
    ),
    null
  );
  assert.equal(
    computeVolumetricWeightGrams(
      { lengthCm: 350, breadthCm: 20, heightCm: 20 },
      5000
    ),
    null
  );

  // Partial product dimensions MUST surface dimensionsError instead of silently ignoring
  const config = getDefaultShippingConfig();
  const partialRes = resolvePackageDimensions(
    [
      {
        id: "p1",
        name: "Halwa Box",
        quantity: 1,
        sf_length_cm: 20,
        sf_breadth_cm: 15,
        sf_height_cm: null,
      },
    ],
    config.settings
  );
  assert.equal(partialRes.dimensions, null);
  assert.match(partialRes.dimensionsError || "", /incomplete/i);

  // Invalid volumetric_divisor in settings triggers configurationError (fail closed)
  const badDivisorConfig = getDefaultShippingConfig();
  badDivisorConfig.settings.volumetric_divisor = 0;
  const metrics = computeParcelWeightMetrics({
    items: [{ id: "p1", name: "Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
    settings: badDivisorConfig.settings,
  });
  assert.equal(metrics.volumetricDivisorValid, false);
  assert.match(metrics.configurationError || "", /volumetric divisor/i);
});

test("Shiprocket Live rejects underpriced courier charge_weight and fails closed on bad divisor or partial dimensions", async () => {
  const config = getDefaultShippingConfig();
  config.settings.default_package_length_cm = 30;
  config.settings.default_package_breadth_cm = 25;
  config.settings.default_package_height_cm = 20; // 3000g volumetric vs 600g actual

  // Shiprocket returns an underpriced charge_weight of 0.6 kg when chargeable weight is 3.0 kg -> MUST REJECT
  const underpricedFetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("weight"), "3");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Underpriced Courier",
            rate: 65,
            freight_charge: 65,
            charge_weight: 0.6,
            etd: "3 days",
          },
        ],
      },
    });
  };

  const rejectedUnderpriced = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Gift Box 500g", quantity: 1, price: 650, sf_weight_grams: 500 }],
      destinationPincode: "110001",
      subtotal: 650,
    },
    config,
    fetchImpl: underpricedFetch,
    shiprocketTokenOverride: "sr_token",
    quoteSecret: "test-secret",
  });
  assert.equal(rejectedUnderpriced.serviceable, false);
  assert.match(rejectedUnderpriced.error || "", /under-weighted shipping quote/i);

  // Invalid volumetric_divisor blocks live quote BEFORE even calling Shiprocket
  let fetchCalled = false;
  const badDivConfig = getDefaultShippingConfig();
  badDivConfig.settings.volumetric_divisor = 99999;
  const blockedBadDiv = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 500g", quantity: 1, price: 550, sf_weight_grams: 500 }],
      destinationPincode: "500001",
      subtotal: 550,
    },
    config: badDivConfig,
    fetchImpl: async () => {
      fetchCalled = true;
      return makeJsonResponse({});
    },
    shiprocketTokenOverride: "sr_token",
  });
  assert.equal(blockedBadDiv.serviceable, false);
  assert.equal(fetchCalled, false);
});

test("validateOrderFinancials enforces verified_courier_api, positive shipping, courier name, and payment intent parity", () => {
  const baseQuote = {
    serviceable: true,
    pickupPincode: "531027",
    destinationPincode: "500001",
    packagingType: "standard",
    paymentType: "prepaid",
    productWeightGrams: 500,
    standardPackagingWeightGrams: 100,
    additionalPackagingWeightGrams: 0,
    giftPackagingExtraGrams: 0,
    packagingWeightGrams: 100,
    totalWeightGrams: 600,
    volumetricWeightGrams: null,
    chargeableWeightGrams: 600,
    billableWeightGrams: 1000,
    packageDimensionsCm: null,
    dimensionsConfigured: false,
    dimensionsWarning: null,
    zone: null,
    slab: null,
    baseShippingCharge: 112,
    shippingCharge: 112,
    packagingCharge: 0,
    codCharge: 0,
    freeShippingEnabled: false,
    freeShippingApplied: false,
    freeShippingThreshold: null,
    amountForFreeShipping: null,
    merchantShippingSubsidy: 0,
    subtotal: 550,
    discount: 50,
    payableTotal: 612,
    estimatedDays: "3 days",
    rateSource: "verified_courier_api",
    rateSourceLabel: "Shiprocket Live",
    courierName: "Delhivery Surface",
    fallbackNotice: null,
    quoteToken: null,
    quoteExpiresAt: null,
    error: null,
    itemWeights: [],
  };

  // Matching verified intent passes
  const ok = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: baseQuote,
    noteShipping: 112,
    notePackagingCharge: 0,
    noteRateSource: "verified_courier_api",
    noteCourierName: "Delhivery Surface",
    razorpayOrderAmountPaise: 61200,
    paymentIntent: {
      subtotal_amount: 550,
      discount_amount: 50,
      shipping_amount: 112,
      packaging_charge: 0,
      total_amount: 612,
      rate_source: "verified_courier_api",
      courier_name: "Delhivery Surface",
    },
  });
  assert.equal(ok.ok, true);

  // Payment intent shipping mismatch is rejected
  const mismatchIntent = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: baseQuote,
    noteShipping: 112,
    notePackagingCharge: 0,
    noteRateSource: "verified_courier_api",
    noteCourierName: "Delhivery Surface",
    razorpayOrderAmountPaise: 61200,
    paymentIntent: {
      subtotal_amount: 550,
      discount_amount: 50,
      shipping_amount: 150,
      packaging_charge: 0,
      total_amount: 650,
      rate_source: "verified_courier_api",
      courier_name: "Delhivery Surface",
    },
  });
  assert.equal(mismatchIntent.ok, false);

  // Empty courier name is rejected
  const missingCourier = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: baseQuote,
    noteShipping: 112,
    notePackagingCharge: 0,
    noteRateSource: "verified_courier_api",
    noteCourierName: "",
    razorpayOrderAmountPaise: 61200,
  });
  assert.equal(missingCourier.ok, false);
});

test("Database migrations enforce additive safety, duplicate-index guard, coupon recalculation, CEIL volumetric weight, and service_role isolation", () => {
  const m20261023 = read("database/migrations/20261023_dynamic_categories.sql");
  const m20261118 = read("database/migrations/20261118_shipping_delivery_charges.sql");
  const m20261120 = read("database/migrations/20261120_live_payments_and_shipping_enhancements.sql");
  const m20261121 = read("database/migrations/20261121_shiprocket_live_shipping_loss_prevention.sql");

  // 20261023 seeds existing active product categories safely
  assert.match(m20261023, /from public\.products/i);
  assert.match(m20261023, /'Halwa'/);
  assert.doesNotMatch(m20261023, /\bdrop\s+table\b/i);

  // 20261118 sets Shiprocket defaults and drops anon public read on shipping tables
  assert.match(m20261118, /use_verified_courier_api boolean not null default true/i);
  assert.match(m20261118, /courier_provider text not null default 'shiprocket'/i);
  assert.doesNotMatch(m20261118, /create policy sf_shipping_settings_public_read/i);

  // 20261120 guards against duplicate unique index on orders(razorpay_payment_id) & hardens RPC
  assert.match(m20261120, /from pg_index ix/i);
  assert.match(m20261120, /orders_razorpay_payment_id_unique_idx/);
  assert.match(m20261120, /from public\.sf_payment_intents/i);
  assert.match(m20261120, /Discount amount does not match server-calculated coupon discount/i);
  assert.match(m20261120, /Verified Shiprocket live courier quote is required/i);
  assert.doesNotMatch(m20261120, /\bdrop\s+table\b/i);

  // 20261121 enforces Shiprocket live only, CEIL volumetric weight, divisor check, and service_role-only RPC
  assert.match(m20261121, /use_verified_courier_api = true/i);
  assert.match(m20261121, /courier_provider = 'shiprocket'/i);
  assert.match(m20261121, /courier_fallback_to_rate_table = false/i);
  assert.match(m20261121, /free_shipping_enabled = false/i);
  assert.match(m20261121, /ceil\(v_vol_raw_grams/i);
  assert.match(m20261121, /IF v_vol_divisor IS NULL OR v_vol_divisor < 1000 OR v_vol_divisor > 10000/i);
  assert.match(m20261121, /REVOKE ALL ON FUNCTION public\.sf_record_paid_order_with_shipping/i);
  assert.match(m20261121, /TO service_role/i);
  assert.doesNotMatch(m20261121, /coalesce\(v_settings\.volumetric_divisor,\s*5000\)/i);
  assert.doesNotMatch(m20261121, /\bdrop\s+table\b/i);
});

test("Production API & UI routes enforce security, legacy compatibility, and flexible product weights/dimensions", () => {
  const couponsAdmin = read("app/api/admin/coupons/route.ts");
  assert.doesNotMatch(couponsAdmin, /diagnostic:\s*\{/);
  assert.doesNotMatch(couponsAdmin, /console\.log\(["']COUPON/);

  const authSession = read("app/api/auth/session/route.ts");
  assert.match(authSession, /loadProfileByUserId/);
  assert.match(authSession, /42703/);

  const addressesRoute = read("app/api/addresses/route.ts");
  assert.match(addressesRoute, /\.from\("addresses"\)/);

  const productsRoute = read("app/api/products/route.ts");
  assert.match(productsRoute, /parseWeightGramsField/);
  assert.match(productsRoute, /parseDimensionFields/);
  assert.match(productsRoute, /sf_length_cm/);
  assert.match(productsRoute, /sf_breadth_cm/);
  assert.match(productsRoute, /sf_height_cm/);

  const categoriesRoute = read("app/api/admin/categories/route.ts");
  assert.match(categoriesRoute, /previousRows/);

  const rzpOrderRoute = read("app/api/razorpay/order/route.ts");
  assert.match(rzpOrderRoute, /quote\.rateSource !== "verified_courier_api"/);
  assert.match(rzpOrderRoute, /!quoteToken/);

  const ordersRoute = read("app/api/orders/route.ts");
  assert.match(ordersRoute, /PGRST202/);
  assert.match(ordersRoute, /sf_payment_intents/);

  const adminProducts = read("app/admin/products/page.tsx");
  assert.match(adminProducts, /\/api\/admin\/categories/);
  assert.match(adminProducts, /sf_length_cm/);
  assert.match(adminProducts, /sf_weight_grams/);

  const partnerPage = read("app/partner/page.tsx");
  assert.match(partnerPage, /sf_length_cm/);
  assert.match(partnerPage, /sf_weight_grams/);
});
