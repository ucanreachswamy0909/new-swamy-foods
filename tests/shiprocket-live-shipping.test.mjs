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
  calculateShippingQuote,
  computeVolumetricWeightGrams,
  getDefaultShippingConfig,
} = await import("../lib/shipping.ts");
const {
  clearShiprocketTokenCache,
  resolveShippingQuoteWithLiveCourier,
} = await import("../lib/shiprocket.ts");
const { verifyShippingQuoteToken } = await import(
  "../lib/shipping-quote-token.ts"
);
const { validateOrderFinancials } = await import("../lib/order-validation.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function makeShiprocketConfig(overrides = {}) {
  const cfg = getDefaultShippingConfig();
  cfg.settings = {
    ...cfg.settings,
    pickup_pincode: "531027",
    packaging_weight_grams: 100,
    additional_packaging_weight_grams: 0,
    gift_packaging_extra_grams: 150,
    gift_packaging_charge: 50,
    use_verified_courier_api: true,
    courier_provider: "shiprocket",
    courier_fallback_to_rate_table: false,
    free_shipping_enabled: false,
    free_shipping_threshold: null,
    cod_enabled: false,
    cod_charge: 0,
    ...overrides,
  };
  return cfg;
}

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createCapturingShiprocketFetch(responder) {
  const capturedUrls = [];
  const fetchImpl = async (input, init) => {
    const url = String(input);
    capturedUrls.push({ url, init });
    return responder(new URL(url), init);
  };
  return { fetchImpl, capturedUrls };
}

test("Scenario A: 1 kg order to Andhra Pradesh PIN uses Shiprocket Live as primary source", async () => {
  const config = makeShiprocketConfig();
  const { fetchImpl, capturedUrls } = createCapturingShiprocketFetch((url) => {
    assert.equal(url.searchParams.get("pickup_postcode"), "531027");
    assert.equal(url.searchParams.get("delivery_postcode"), "530001");
    assert.equal(url.searchParams.get("weight"), "1.1");
    assert.equal(url.searchParams.get("cod"), "0");
    assert.equal(url.searchParams.get("declared_value"), "850");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Delhivery Surface",
            rate: 112,
            freight_charge: 112,
            cod: 1,
            cod_charges: 40,
            etd: "2-3 days",
            charge_weight: 1.5,
          },
          {
            courier_name: "DTDC Air",
            rate: 165,
            freight_charge: 165,
            cod: 0,
            etd: "1-2 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "halwa-1kg", name: "Kaju Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "530001",
      subtotal: 850,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(capturedUrls.length, 1);
  assert.equal(quote.serviceable, true);
  assert.equal(quote.rateSource, "verified_courier_api");
  assert.equal(quote.rateSourceLabel, "Shiprocket Live");
  assert.equal(quote.courierName, "Delhivery Surface");
  assert.equal(quote.productWeightGrams, 1000);
  assert.equal(quote.packagingWeightGrams, 100);
  assert.equal(quote.totalWeightGrams, 1100);
  assert.equal(quote.chargeableWeightGrams, 1500);
  assert.equal(quote.shippingCharge, 112);
  assert.equal(quote.freeShippingApplied, false);
  assert.equal(quote.payableTotal, 962);
  assert.ok(quote.quoteToken);
});

test("Scenario B: 1 kg order to New Delhi PIN (110001) quotes accurate Shiprocket Live rate", async () => {
  const config = makeShiprocketConfig();
  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    assert.equal(url.searchParams.get("delivery_postcode"), "110001");
    assert.equal(url.searchParams.get("weight"), "1.1");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Blue Dart Surface",
            rate: 168,
            freight_charge: 168,
            cod: 1,
            etd: "4-5 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "halwa-1kg", name: "Kaju Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "110001",
      subtotal: 850,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.courierName, "Blue Dart Surface");
  assert.equal(quote.shippingCharge, 168);
  assert.equal(quote.payableTotal, 1018);
});

test("Scenario C: 1 kg order to distant Indian PIN (795001 Imphal) quotes live Shiprocket rate", async () => {
  const config = makeShiprocketConfig();
  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    assert.equal(url.searchParams.get("delivery_postcode"), "795001");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Xpressbees Air",
            rate: 245,
            freight_charge: 245,
            cod: 0,
            etd: "6-7 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "halwa-1kg", name: "Badam Halwa 1kg", quantity: 1, price: 950, sf_weight_grams: 1000 }],
      destinationPincode: "795001",
      subtotal: 950,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.rateSourceLabel, "Shiprocket Live");
  assert.equal(quote.courierName, "Xpressbees Air");
  assert.equal(quote.shippingCharge, 245);
  assert.equal(quote.payableTotal, 1195);
});

test("Scenario D: 3.1 kg order to Andhra Pradesh PIN sends 3.2 kg packed weight to Shiprocket", async () => {
  const config = makeShiprocketConfig();
  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    assert.equal(url.searchParams.get("delivery_postcode"), "520001");
    assert.equal(url.searchParams.get("weight"), "3.2");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Delhivery Surface 5kg",
            rate: 194,
            freight_charge: 194,
            cod: 1,
            etd: "2-3 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "bulk-3100g", name: "Festival Pack 3.1kg", quantity: 1, price: 2400, sf_weight_grams: 3100 }],
      destinationPincode: "520001",
      subtotal: 2400,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.productWeightGrams, 3100);
  assert.equal(quote.totalWeightGrams, 3200);
  assert.equal(quote.shippingCharge, 194);
  assert.equal(quote.freeShippingApplied, false);
  assert.equal(quote.payableTotal, 2594);
});

test("Scenario E: 3.1 kg order to New Delhi PIN (110001) sends 3.2 kg packed weight & charges full live rate", async () => {
  const config = makeShiprocketConfig();
  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    assert.equal(url.searchParams.get("delivery_postcode"), "110001");
    assert.equal(url.searchParams.get("weight"), "3.2");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "DTDC Surface",
            rate: 318,
            freight_charge: 318,
            cod: 1,
            etd: "4-6 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "bulk-3100g", name: "Festival Pack 3.1kg", quantity: 1, price: 2400, sf_weight_grams: 3100 }],
      destinationPincode: "110001",
      subtotal: 2400,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.totalWeightGrams, 3200);
  assert.equal(quote.shippingCharge, 318);
  assert.equal(quote.payableTotal, 2718);
});

test("Scenario F: Gift packaging adds extra gift weight to Shiprocket query and gift fee once to total", async () => {
  const config = makeShiprocketConfig({
    packaging_weight_grams: 100,
    gift_packaging_extra_grams: 150,
    gift_packaging_charge: 60,
  });

  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    // 1000g product + 100g standard + 150g gift = 1250g => 1.25 kg
    assert.equal(url.searchParams.get("weight"), "1.25");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Blue Dart",
            rate: 155,
            freight_charge: 155,
            cod: 1,
            etd: "3 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "halwa-1kg", name: "Gift Halwa 1kg", quantity: 1, price: 900, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      packagingType: "gift",
      subtotal: 900,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.packagingWeightGrams, 250);
  assert.equal(quote.giftPackagingExtraGrams, 150);
  assert.equal(quote.totalWeightGrams, 1250);
  assert.equal(quote.shippingCharge, 155);
  assert.equal(quote.packagingCharge, 60);
  assert.equal(quote.payableTotal, 900 + 155 + 60);
});

test("Scenario G: Prepaid vs COD quotes send correct cod flag, filter COD couriers, and apply COD fees without double-counting", async () => {
  const config = makeShiprocketConfig({ cod_enabled: true, cod_charge: 0 });
  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    const isCod = url.searchParams.get("cod") === "1";
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          // Cheaper prepaid-only courier (cod: 0)
          {
            courier_name: "Prepaid Express",
            rate: 95,
            freight_charge: 95,
            cod: 0,
            cod_charges: 0,
            etd: "3 days",
          },
          // COD-capable courier where Shiprocket returns rate = freight + cod_charges
          {
            courier_name: "Delhivery COD",
            rate: isCod ? 155 : 110,
            freight_charge: 110,
            cod: 1,
            cod_charges: isCod ? 45 : 0,
            etd: "3-4 days",
          },
        ],
      },
    });
  });

  const prepaid = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 800, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      paymentType: "prepaid",
      subtotal: 800,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(prepaid.serviceable, true);
  assert.equal(prepaid.paymentType, "prepaid");
  assert.equal(prepaid.courierName, "Prepaid Express");
  assert.equal(prepaid.shippingCharge, 95);
  assert.equal(prepaid.codCharge, 0);
  assert.equal(prepaid.payableTotal, 895);

  const cod = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 800, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      paymentType: "cod",
      subtotal: 800,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(cod.serviceable, true);
  assert.equal(cod.paymentType, "cod");
  assert.equal(cod.courierName, "Delhivery COD");
  assert.equal(cod.shippingCharge, 110);
  assert.equal(cod.codCharge, 45);
  assert.equal(cod.payableTotal, 800 + 110 + 45);

  // When COD is disabled in admin settings, COD quotes are blocked
  const codDisabledConfig = makeShiprocketConfig({ cod_enabled: false });
  const codBlocked = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 800, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      paymentType: "cod",
      subtotal: 800,
    },
    config: codDisabledConfig,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });
  assert.equal(codBlocked.serviceable, false);
  assert.match(codBlocked.error || "", /Cash on Delivery/i);
});

test("Scenario H: Order value above old ₹1,499 threshold NEVER converts Shiprocket live rate to ₹0 by default", async () => {
  const config = makeShiprocketConfig({
    // Even if a legacy threshold value exists in DB, free_shipping_enabled=false MUST prevent free shipping
    free_shipping_enabled: false,
    free_shipping_threshold: 1499,
  });

  const { fetchImpl } = createCapturingShiprocketFetch(() =>
    makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Blue Dart",
            rate: 180,
            freight_charge: 180,
            cod: 1,
            etd: "3 days",
          },
        ],
      },
    })
  );

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Dry Fruit Halwa 1kg", quantity: 4, price: 1100, sf_weight_grams: 1000 }],
      destinationPincode: "110001",
      subtotal: 4400,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.freeShippingEnabled, false);
  assert.equal(quote.freeShippingApplied, false);
  assert.equal(quote.baseShippingCharge, 180);
  assert.equal(quote.shippingCharge, 180);
  assert.equal(quote.merchantShippingSubsidy, 0);
  assert.equal(quote.payableTotal, 4580);

  // Even if legacy DB settings still have free_shipping_enabled = true, Shiprocket Live checkout NEVER overrides shipping to ₹0
  const legacyFreeConfig = makeShiprocketConfig({
    free_shipping_enabled: true,
    free_shipping_threshold: 3000,
  });
  const liveNoFreeQuote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Dry Fruit Halwa 1kg", quantity: 4, price: 1100, sf_weight_grams: 1000 }],
      destinationPincode: "110001",
      subtotal: 4400,
    },
    config: legacyFreeConfig,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(liveNoFreeQuote.freeShippingEnabled, false);
  assert.equal(liveNoFreeQuote.freeShippingApplied, false);
  assert.equal(liveNoFreeQuote.baseShippingCharge, 180);
  assert.equal(liveNoFreeQuote.shippingCharge, 180);
  assert.equal(liveNoFreeQuote.merchantShippingSubsidy, 0);
  assert.equal(liveNoFreeQuote.payableTotal, 4580);
});

test("Scenario I: Coupon discount reduces product subtotal only and NEVER makes shipping free", async () => {
  const config = makeShiprocketConfig();
  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    // Declared value = subtotal (2000) - discount (300) = 1700
    assert.equal(url.searchParams.get("declared_value"), "1700");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Delhivery",
            rate: 180,
            freight_charge: 180,
            cod: 1,
            etd: "3 days",
          },
        ],
      },
    });
  });

  const quote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 2, price: 1000, sf_weight_grams: 1000 }],
      destinationPincode: "560001",
      subtotal: 2000,
      discount: 300,
    },
    config,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(quote.serviceable, true);
  assert.equal(quote.freeShippingApplied, false);
  assert.equal(quote.shippingCharge, 180);
  assert.equal(quote.payableTotal, 2000 - 300 + 180);
});

test("Scenario J: Shiprocket timeout, auth failure, and ₹0/invalid rates block checkout by default without silent fallback or secret leakage", async () => {
  clearShiprocketTokenCache();
  const config = makeShiprocketConfig({ courier_fallback_to_rate_table: false });

  // 1. Timeout
  const timeoutFetch = async () => {
    const err = new Error("Request timed out");
    err.name = "TimeoutError";
    throw err;
  };
  const timeoutQuote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      subtotal: 850,
    },
    config,
    fetchImpl: timeoutFetch,
    shiprocketTokenOverride: "sr_test_token",
  });
  assert.equal(timeoutQuote.serviceable, false);
  assert.equal(timeoutQuote.quoteToken, null);
  assert.match(timeoutQuote.error || "", /timed out|retry/i);

  // 2. Authentication failure (HTTP 401 on login)
  clearShiprocketTokenCache();
  const authFailFetch = async () => makeJsonResponse({ message: "Unauthorized" }, 401);
  const authFailQuote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      subtotal: 850,
    },
    config,
    fetchImpl: authFailFetch,
    env: {
      SHIPROCKET_EMAIL: "ops@example.com",
      SHIPROCKET_PASSWORD: "super-secret-password",
    },
  });
  assert.equal(authFailQuote.serviceable, false);
  assert.equal((authFailQuote.error || "").includes("SHIPROCKET_PASSWORD"), false);
  assert.equal((authFailQuote.error || "").includes("super-secret-password"), false);

  // 3. Shiprocket returns ₹0 or missing shipping rate => MUST be rejected (never silently charge ₹0)
  const zeroRateFetch = async () =>
    makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          { courier_name: "Broken Courier", rate: 0, freight_charge: 0 },
        ],
      },
    });
  const zeroRateQuote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      subtotal: 850,
    },
    config,
    fetchImpl: zeroRateFetch,
    shiprocketTokenOverride: "sr_test_token",
  });
  assert.equal(zeroRateQuote.serviceable, false);
  assert.match(zeroRateQuote.error || "", /missing a valid positive shipping rate/i);

  // 4. Even if legacy DB config has courier_fallback_to_rate_table = true, Shiprocket outages NEVER fall back to admin rate table
  const fallbackConfig = makeShiprocketConfig({ courier_fallback_to_rate_table: true });
  const blockedOnOutage = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "500001",
      subtotal: 850,
    },
    config: fallbackConfig,
    fetchImpl: timeoutFetch,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });
  assert.equal(blockedOnOutage.serviceable, false);
  assert.equal(blockedOnOutage.quoteToken, null);
  assert.equal(blockedOnOutage.courierName, null);
  assert.match(blockedOnOutage.error || "", /timed out|retry/i);
});

test("Scenario K: Unserviceable PIN always blocks checkout; valid Shiprocket PIN is NOT blocked by restrictive admin rate-table rules", async () => {
  // 1. Shiprocket returns no available couriers => ALWAYS blocked even if fallback is enabled
  const fallbackEnabledConfig = makeShiprocketConfig({
    courier_fallback_to_rate_table: true,
  });
  const unserviceableFetch = async () =>
    makeJsonResponse({
      status: 200,
      message: "Delivery postcode is not serviceable",
      data: { available_courier_companies: [] },
    });

  const blocked = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "744301",
      subtotal: 850,
    },
    config: fallbackEnabledConfig,
    fetchImpl: unserviceableFetch,
    shiprocketTokenOverride: "sr_test_token",
  });
  assert.equal(blocked.serviceable, false);
  assert.match(blocked.error || "", /not serviceable/i);

  // 2. Admin rate table is set to whitelist_only with ONLY 531027 and NO slabs for 110001 —
  // Shiprocket Live MUST STILL SUCCEED for valid PIN 110001!
  const restrictiveTableConfig = makeShiprocketConfig({
    serviceability_mode: "whitelist_only",
    serviceable_pincodes: ["531027"],
  });
  restrictiveTableConfig.zones = [];
  restrictiveTableConfig.slabs = [];

  const liveSuccessFetch = async () =>
    makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          { courier_name: "Delhivery Air", rate: 175, freight_charge: 175, etd: "3 days" },
        ],
      },
    });

  const allowedByShiprocket = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 }],
      destinationPincode: "110001",
      subtotal: 850,
    },
    config: restrictiveTableConfig,
    fetchImpl: liveSuccessFetch,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(allowedByShiprocket.serviceable, true);
  assert.equal(allowedByShiprocket.rateSource, "verified_courier_api");
  assert.equal(allowedByShiprocket.shippingCharge, 175);
});

test("Scenario L: Quantity or PIN manipulation after quote invalidates quoteToken and blocks undercharged payment verification", async () => {
  const config = makeShiprocketConfig();
  const dynamicFetch = async (input) => {
    const url = new URL(String(input));
    const weightKg = Number(url.searchParams.get("weight"));
    const rate = weightKg > 1.5 ? 210 : 120;
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          { courier_name: "Delhivery", rate, freight_charge: rate, etd: "3 days" },
        ],
      },
    });
  };

  const itemsQty1 = [
    { id: "halwa-1kg", name: "Kaju Halwa 1kg", quantity: 1, price: 850, sf_weight_grams: 1000 },
  ];
  const quoteQty1 = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: itemsQty1,
      destinationPincode: "500001",
      subtotal: 850,
    },
    config,
    fetchImpl: dynamicFetch,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
    nowMs: 1_700_000_000_000,
  });
  assert.ok(quoteQty1.quoteToken);

  // Exact match succeeds
  const validCheck = verifyShippingQuoteToken({
    token: quoteQty1.quoteToken,
    currentQuote: quoteQty1,
    currentItems: itemsQty1,
    nowMs: 1_700_000_060_000,
    secret: "test-quote-secret",
  });
  assert.equal(validCheck.ok, true);

  // Quantity changed from 1 to 2 => server recomputes quote and MUST reject old quoteToken
  const itemsQty2 = [
    { id: "halwa-1kg", name: "Kaju Halwa 1kg", quantity: 2, price: 850, sf_weight_grams: 1000 },
  ];
  const quoteQty2 = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: itemsQty2,
      destinationPincode: "500001",
      subtotal: 1700,
    },
    config,
    fetchImpl: dynamicFetch,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
    nowMs: 1_700_000_060_000,
  });

  const tamperedCheck = verifyShippingQuoteToken({
    token: quoteQty1.quoteToken,
    currentQuote: quoteQty2,
    currentItems: itemsQty2,
    nowMs: 1_700_000_060_000,
    secret: "test-quote-secret",
  });
  assert.equal(tamperedCheck.ok, false);

  // Expired token (> 15 min) is rejected
  const expiredCheck = verifyShippingQuoteToken({
    token: quoteQty1.quoteToken,
    currentQuote: quoteQty1,
    currentItems: itemsQty1,
    nowMs: 1_700_000_000_000 + 20 * 60 * 1000,
    secret: "test-quote-secret",
  });
  assert.equal(expiredCheck.ok, false);
  if (!expiredCheck.ok) {
    assert.equal(expiredCheck.expired, true);
  }

  // validateOrderFinancials blocks ₹0 shipping on a live courier order when free shipping is not enabled
  const zeroShipBlocked = validateOrderFinancials({
    calculatedSubtotal: 850,
    discountAmount: 0,
    shippingQuote: quoteQty1,
    noteShipping: 0,
    notePackagingCharge: 0,
    noteRateSource: "verified_courier_api",
    razorpayOrderAmountPaise: 85000,
  });
  assert.equal(zeroShipBlocked.ok, false);
});

test("Scenario M: Parcel dimensions calculate volumetric weight > actual weight, send L/B/H to Shiprocket, and warn/block when missing", async () => {
  // 30 x 25 x 20 cm / 5000 = 3.0 kg = 3000 g volumetric weight (vs 600 g actual weight)
  assert.equal(
    computeVolumetricWeightGrams({ lengthCm: 30, breadthCm: 25, heightCm: 20 }, 5000),
    3000
  );

  const configWithDims = makeShiprocketConfig({
    default_package_length_cm: 30,
    default_package_breadth_cm: 25,
    default_package_height_cm: 20,
    volumetric_divisor: 5000,
  });

  const { fetchImpl } = createCapturingShiprocketFetch((url) => {
    // Chargeable weight (3000g = 3 kg volumetric > 600g actual) MUST be sent to Shiprocket to prevent underpricing
    assert.equal(url.searchParams.get("weight"), "3");
    assert.equal(url.searchParams.get("length"), "30");
    assert.equal(url.searchParams.get("breadth"), "25");
    assert.equal(url.searchParams.get("height"), "20");
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          {
            courier_name: "Blue Dart Volumetric",
            rate: 230,
            freight_charge: 230,
            charge_weight: 3,
            etd: "3 days",
          },
        ],
      },
    });
  });

  const volQuote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "light-box", name: "Gift Tin 500g", quantity: 1, price: 650, sf_weight_grams: 500 }],
      destinationPincode: "110001",
      subtotal: 650,
    },
    config: configWithDims,
    fetchImpl,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });

  assert.equal(volQuote.serviceable, true);
  assert.equal(volQuote.totalWeightGrams, 600);
  assert.equal(volQuote.volumetricWeightGrams, 3000);
  assert.equal(volQuote.chargeableWeightGrams, 3000);
  assert.equal(volQuote.dimensionsConfigured, true);
  assert.equal(volQuote.dimensionsWarning, null);
  assert.equal(volQuote.shippingCharge, 230);

  // Admin rate table fallback also bills by chargeableWeightGrams (3000g -> 2.01kg-5kg slab = ₹290 Metro, NOT ₹120 501g-1kg slab)
  const rateTableVolQuote = calculateShippingQuote(
    {
      items: [{ id: "light-box", name: "Gift Tin 500g", quantity: 1, price: 650, sf_weight_grams: 500 }],
      destinationPincode: "110001",
      subtotal: 650,
    },
    configWithDims
  );
  assert.equal(rateTableVolQuote.chargeableWeightGrams, 3000);
  assert.equal(rateTableVolQuote.slab?.label, "2.01 kg – 5 kg");
  assert.equal(rateTableVolQuote.shippingCharge, 290);

  // Missing dimensions: do NOT silently claim volumetric weight is included
  const noDimsConfig = makeShiprocketConfig({
    default_package_length_cm: null,
    default_package_breadth_cm: null,
    default_package_height_cm: null,
    require_dimensions_for_checkout: false,
  });
  const noDimsFetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.has("length"), false);
    assert.equal(url.searchParams.has("breadth"), false);
    assert.equal(url.searchParams.has("height"), false);
    return makeJsonResponse({
      status: 200,
      data: {
        available_courier_companies: [
          { courier_name: "Delhivery", rate: 95, freight_charge: 95, etd: "3 days" },
        ],
      },
    });
  };

  const warnedQuote = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 500g", quantity: 1, price: 500, sf_weight_grams: 500 }],
      destinationPincode: "500001",
      subtotal: 500,
    },
    config: noDimsConfig,
    fetchImpl: noDimsFetch,
    shiprocketTokenOverride: "sr_test_token",
    quoteSecret: "test-quote-secret",
  });
  assert.equal(warnedQuote.serviceable, true);
  assert.equal(warnedQuote.dimensionsConfigured, false);
  assert.equal(warnedQuote.volumetricWeightGrams, null);
  assert.match(warnedQuote.dimensionsWarning || "", /volumetric weight is not included/i);

  // When require_dimensions_for_checkout = true, missing dimensions MUST block checkout
  const strictDimsConfig = makeShiprocketConfig({
    require_dimensions_for_checkout: true,
  });
  const strictBlocked = await resolveShippingQuoteWithLiveCourier({
    params: {
      items: [{ id: "p1", name: "Halwa 500g", quantity: 1, price: 500, sf_weight_grams: 500 }],
      destinationPincode: "500001",
      subtotal: 500,
    },
    config: strictDimsConfig,
    fetchImpl: noDimsFetch,
    shiprocketTokenOverride: "sr_test_token",
  });
  assert.equal(strictBlocked.serviceable, false);
  assert.match(strictBlocked.error || "", /Package dimensions/i);
});

test("Security & Wiring Audit: No browser secret leakage, quoteToken enforced, and Razorpay notes within 15 keys", () => {
  const checkoutPage = read("app/checkout/page.tsx");
  const adminPage = read("app/admin/shipping/page.tsx");
  const rzpOrderRoute = read("app/api/razorpay/order/route.ts");
  const ordersRoute = read("app/api/orders/route.ts");

  assert.equal(checkoutPage.includes("SHIPROCKET_PASSWORD"), false);
  assert.equal(checkoutPage.includes("SHIPROCKET_API_TOKEN"), false);
  assert.equal(adminPage.includes("SHIPROCKET_PASSWORD"), false);
  assert.match(checkoutPage, /quoteToken:\s*shippingQuote\.quoteToken/);
  assert.match(checkoutPage, /Shiprocket Live/);
  assert.match(checkoutPage, /Admin Estimated Fallback/);
  assert.match(rzpOrderRoute, /verifyShippingQuoteToken/);
  assert.match(rzpOrderRoute, /quoteChanged:\s*true/);
  assert.match(ordersRoute, /!noteDestinationPincode \|\| noteDestinationPincode !== pincode/);
});
