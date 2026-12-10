import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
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
  getRazorpayPublicStatus,
  resolveRazorpayConfig,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} = await import("../lib/razorpay.ts");
const {
  validateOrderFinancials,
  validateRazorpayPaymentIntegrity,
} = await import("../lib/order-validation.ts");
const {
  calculateShippingQuote,
  computeCourierBillableWeightGrams,
  getDefaultShippingConfig,
} = await import("../lib/shipping.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("Razorpay config enforces Live keys in Vercel Production and isolates Test keys for Dev/Staging", () => {
  // 1. Production with Live keys succeeds in live mode
  const prodLive = resolveRazorpayConfig({
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    RAZORPAY_LIVE_KEY_ID: "rzp_live_1234567890abcd",
    RAZORPAY_LIVE_KEY_SECRET: "live_secret_xyz",
    RAZORPAY_WEBHOOK_SECRET: "whsec_live_abc",
  });
  assert.equal(prodLive.ok, true);
  if (prodLive.ok) {
    assert.equal(prodLive.mode, "live");
    assert.equal(prodLive.keyId, "rzp_live_1234567890abcd");
    assert.equal(prodLive.webhookSecretConfigured, true);
  }

  // 2. Production with Test keys is rejected unless RAZORPAY_MODE=test is explicitly forced
  const prodTestBlocked = resolveRazorpayConfig({
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    NEXT_PUBLIC_RAZORPAY_KEY_ID: "rzp_test_1234567890abcd",
    RAZORPAY_KEY_SECRET: "test_secret_xyz",
  });
  assert.equal(prodTestBlocked.ok, false);
  if (!prodTestBlocked.ok) {
    assert.match(prodTestBlocked.error, /Razorpay Live credentials/i);
  }

  // 3. Preview/Development with Test keys succeeds in test mode
  const previewTest = resolveRazorpayConfig({
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    RAZORPAY_TEST_KEY_ID: "rzp_test_9999999999abcd",
    RAZORPAY_TEST_KEY_SECRET: "test_secret_only",
  });
  assert.equal(previewTest.ok, true);
  if (previewTest.ok) {
    assert.equal(previewTest.mode, "test");
    assert.equal(previewTest.keyId, "rzp_test_9999999999abcd");
  }

  // 4. Public status NEVER exposes secret or full key ID
  const status = getRazorpayPublicStatus({
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    RAZORPAY_LIVE_KEY_ID: "rzp_live_SECRET_SUFFIX_9999",
    RAZORPAY_LIVE_KEY_SECRET: "super_secret_should_never_leak",
    RAZORPAY_WEBHOOK_SECRET: "webhook_secret_should_never_leak",
  });
  const serialized = JSON.stringify(status);
  assert.equal(status.configured, true);
  assert.equal(status.mode, "live");
  assert.equal(status.webhookSecretConfigured, true);
  assert.equal(serialized.includes("super_secret_should_never_leak"), false);
  assert.equal(serialized.includes("webhook_secret_should_never_leak"), false);
  assert.equal(serialized.includes("SECRET_SUFFIX_9999"), false);
});

test("Razorpay payment signature and webhook HMAC verification accept valid signatures and reject tampering", () => {
  const secret = "rzp_test_secret_123";
  const orderId = "order_SwamyTest001";
  const paymentId = "pay_SwamyTest001";

  const validSig = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.equal(
    verifyRazorpayPaymentSignature({
      orderId,
      paymentId,
      signature: validSig,
      keySecret: secret,
    }),
    true
  );

  assert.equal(
    verifyRazorpayPaymentSignature({
      orderId,
      paymentId: "pay_Tampered002",
      signature: validSig,
      keySecret: secret,
    }),
    false
  );

  const rawBody = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: paymentId, order_id: orderId } } },
  });
  const webhookSecret = "whsec_swamy_123";
  const validWebhookSig = crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");

  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody,
      signature: validWebhookSig,
      webhookSecret,
    }),
    true
  );

  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody: rawBody + " ",
      signature: validWebhookSig,
      webhookSecret,
    }),
    false
  );
});

test("Razorpay payment integrity handles captured, authorized (pending capture), failed, and mismatched amounts", () => {
  const baseOrder = { id: "order_100", currency: "INR", amount: 74000 };

  const authorizedCheck = validateRazorpayPaymentIntegrity({
    orderId: "order_100",
    paymentId: "pay_100",
    payment: {
      id: "pay_100",
      order_id: "order_100",
      status: "authorized",
      currency: "INR",
      amount: 74000,
    },
    razorpayOrder: baseOrder,
  });
  assert.equal(authorizedCheck.ok, false);
  if (!authorizedCheck.ok) {
    assert.equal(authorizedCheck.pending, true);
  }

  const failedCheck = validateRazorpayPaymentIntegrity({
    orderId: "order_100",
    paymentId: "pay_101",
    payment: {
      id: "pay_101",
      order_id: "order_100",
      status: "failed",
      currency: "INR",
      amount: 74000,
    },
    razorpayOrder: baseOrder,
  });
  assert.equal(failedCheck.ok, false);
  if (!failedCheck.ok) {
    assert.equal(Boolean(failedCheck.pending), false);
  }

  const mismatchAmount = validateRazorpayPaymentIntegrity({
    orderId: "order_100",
    paymentId: "pay_102",
    payment: {
      id: "pay_102",
      order_id: "order_100",
      status: "captured",
      currency: "INR",
      amount: 50000,
    },
    razorpayOrder: baseOrder,
  });
  assert.equal(mismatchAmount.ok, false);
});

test("Weight calculations support 250g × 2 + packaging + additional packaging + gift box and 500g billable weight", () => {
  const config = getDefaultShippingConfig();
  config.settings.packaging_weight_grams = 100;
  config.settings.additional_packaging_weight_grams = 50;
  config.settings.gift_packaging_extra_grams = 150;
  config.settings.gift_packaging_charge = 40;

  // 250g × 2 = 500g net + 100g std + 50g additional = 650g total -> 1000g billable -> 501g-1kg slab
  const standardQuote = calculateShippingQuote(
    {
      items: [
        { id: "halwa-250", name: "Madugula Halwa 250g", quantity: 2, sf_weight_grams: 250 },
      ],
      destinationPincode: "500001",
      packagingType: "standard",
      subtotal: 640,
    },
    config
  );
  assert.equal(standardQuote.serviceable, true);
  assert.equal(standardQuote.productWeightGrams, 500);
  assert.equal(standardQuote.standardPackagingWeightGrams, 100);
  assert.equal(standardQuote.additionalPackagingWeightGrams, 50);
  assert.equal(standardQuote.giftPackagingExtraGrams, 0);
  assert.equal(standardQuote.packagingWeightGrams, 150);
  assert.equal(standardQuote.totalWeightGrams, 650);
  assert.equal(standardQuote.billableWeightGrams, 1000);
  assert.equal(standardQuote.slab?.label, "501 g – 1 kg");
  assert.equal(standardQuote.shippingCharge, 90);
  assert.equal(standardQuote.payableTotal, 730);
  assert.equal(
    standardQuote.rateSourceLabel,
    "Admin Estimated Fallback"
  );

  // Gift packaging adds +150g => 800g total, still <=1000g slab, +₹40 gift fee
  const giftQuote = calculateShippingQuote(
    {
      items: [
        { id: "halwa-250", name: "Madugula Halwa 250g", quantity: 2, sf_weight_grams: 250 },
      ],
      destinationPincode: "500001",
      packagingType: "gift",
      subtotal: 640,
    },
    config
  );
  assert.equal(giftQuote.packagingWeightGrams, 300);
  assert.equal(giftQuote.totalWeightGrams, 800);
  assert.equal(giftQuote.billableWeightGrams, 1000);
  assert.equal(giftQuote.packagingCharge, 40);
  assert.equal(giftQuote.payableTotal, 770);

  // Billable weight rounding checks
  assert.equal(computeCourierBillableWeightGrams(350), 500);
  assert.equal(computeCourierBillableWeightGrams(500), 500);
  assert.equal(computeCourierBillableWeightGrams(600), 1000);
  assert.equal(computeCourierBillableWeightGrams(1001), 1500);
});

test("Verified courier API locked rate in Razorpay notes prevents false HTTP 409 on post-payment courier drift", () => {
  const config = getDefaultShippingConfig();
  const rateTableQuote = calculateShippingQuote(
    {
      items: [{ id: "p1", name: "Kaju Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "500001",
      subtotal: 550,
    },
    config
  );
  // Rate table quotes ₹90, but Shiprocket quoted ₹78 at Razorpay order creation time
  const lockedCourierCheck = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 0,
    shippingQuote: rateTableQuote,
    noteShipping: 78,
    notePackagingCharge: 0,
    noteRateSource: "verified_courier_api",
    razorpayOrderAmountPaise: 62800,
  });
  assert.equal(lockedCourierCheck.ok, true);
  if (lockedCourierCheck.ok) {
    assert.equal(lockedCourierCheck.shippingAmount, 78);
    assert.equal(lockedCourierCheck.payableTotal, 628);
  }

  // Tampering total paise still fails even for verified_courier_api
  const tamperedLocked = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 0,
    shippingQuote: rateTableQuote,
    noteShipping: 78,
    notePackagingCharge: 0,
    noteRateSource: "verified_courier_api",
    razorpayOrderAmountPaise: 55000,
  });
  assert.equal(tamperedLocked.ok, false);
});

test("End-to-end architecture wires server-resolved Razorpay keyId, webhook reconciliation, pending capture, and verified orders banner", () => {
  const rzpOrderRoute = read("app/api/razorpay/order/route.ts");
  const webhookRoute = read("app/api/razorpay/webhook/route.ts");
  const ordersRoute = read("app/api/orders/route.ts");
  const checkoutPage = read("app/checkout/page.tsx");
  const ordersPage = read("app/orders/page.tsx");
  const migrationSql = read(
    "database/migrations/20261120_live_payments_and_shipping_enhancements.sql"
  );

  // Server resolves Razorpay keyId & persists payment intent without leaking secret
  assert.match(rzpOrderRoute, /resolveRazorpayConfig/);
  assert.match(rzpOrderRoute, /keyId:\s*config\.keyId/);
  assert.match(rzpOrderRoute, /paymentMode:\s*config\.mode/);
  assert.match(rzpOrderRoute, /sf_payment_intents/);
  assert.doesNotMatch(rzpOrderRoute, /keySecret:\s*config/);

  // Webhook verifies HMAC signature over raw body, deduplicates, and records atomically
  assert.match(webhookRoute, /x-razorpay-signature/);
  assert.match(webhookRoute, /verifyRazorpayWebhookSignature/);
  assert.match(webhookRoute, /sf_razorpay_webhook_events/);
  assert.match(webhookRoute, /sf_record_paid_order_with_shipping/);

  // Orders POST attempts capture on authorized status and returns 202 when still pending
  assert.match(ordersRoute, /payments\.capture/);
  assert.match(ordersRoute, /paymentPending:\s*Boolean\(paymentCheck\.pending\)/);
  assert.match(ordersRoute, /paymentCheck\.pending \? 202 : 400/);

  // Checkout uses server-resolved keyId and does not silently show subtotal-only as final payable
  assert.match(checkoutPage, /razorpayData\.keyId/);
  assert.match(checkoutPage, /Pending delivery charge/);
  assert.match(checkoutPage, /paymentPending === true/);

  // Orders page verifies paid order from server before showing confirmed success banner
  assert.match(ordersPage, /verifiedSuccessOrder/);
  assert.match(ordersPage, /Payment Verification Pending/);

  // New SQL migration enforces unique payment ID index, advisory lock, RLS, and service_role isolation
  assert.match(migrationSql, /orders_razorpay_payment_id_unique_idx/);
  assert.match(migrationSql, /pg_advisory_xact_lock/);
  assert.match(migrationSql, /sf_razorpay_webhook_events/);
  assert.match(migrationSql, /sf_payment_intents/);
  assert.match(migrationSql, /revoke all on function public\.sf_record_paid_order_with_shipping/i);
  assert.match(migrationSql, /to service_role/i);
});
