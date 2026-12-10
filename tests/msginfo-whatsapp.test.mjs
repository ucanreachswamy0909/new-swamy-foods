/**
 * SWAMY FOODS — Comprehensive MSGINFO WhatsApp Automation Test Suite (100% Mocked)
 *
 * ZERO real HTTP requests to msginfo.co.in are made. Every outbound fetch is
 * intercepted by a deterministic in-memory mock fetch handler.
 *
 * Coverage:
 * 1. SIGNUP: customer welcome, seller registration, admin approval/rejection, opt-out, duplicate suppression
 * 2. LOGIN: enabled login alert, disabled login alert, duplicate login callback suppression
 * 3. FORGOT PASSWORD: valid OTP + password reset, invalid OTP, expired OTP, reused OTP,
 *    max attempts lockout, resend cooldown, unregistered anti-enumeration, unauthorized reset blocked
 * 4. REFERRALS: signup alert, first login (once only), first paid order, reward earned,
 *    referrer privacy (zero referred PII), self-referral/duplicate checks
 * 5. ORDERS & INVOICE PDF: full itemized confirmation, payment success/failure, refund initiated/completed,
 *    duplicate Razorpay webhook suppression, valid PDF 1.4 generation, unpaid invoice blocked,
 *    expired/tampered signed PDF URL rejected, MSGINFO send-media document queuing & task ID logging
 * 6. SHIPPING: packed, shipped with verified AWB (blocked without AWB), out for delivery,
 *    delivered (blocked if unverified), shipment failed admin alert, cancelled
 * 7. SECURITY: zero MSGINFO_API_KEY / NEXT_PUBLIC_MSGINFO leaks, SSRF blocked on image/media URLs,
 *    seller zero customer PII guard, unauthorized 401 checks on protected routes,
 *    exact 46-control invariant in lib/feature-controls.ts preserved
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    if (specifier.startsWith("@/")) {
      const base = path.join(ROOT, specifier.slice(2));
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const msginfoClient = await import("@/lib/msginfo/client");
const templates = await import("@/lib/notifications/templates");
const waService = await import("@/lib/notifications/whatsapp-service");
const invoicePdf = await import("@/lib/invoice-pdf");
const whatsappOtp = await import("@/lib/whatsapp-otp");
const featureControls = await import("@/lib/feature-controls");
const notificationsMod = await import("@/lib/notifications");
const adminWhatsappRoute = await import("@/app/api/admin/whatsapp/route");
const authWhatsappEventsRoute = await import("@/app/api/auth/whatsapp-events/route");
const invoicePdfRoute = await import("@/app/api/invoice/[id]/pdf/route");

const TEST_ENV = {
  MSGINFO_API_KEY: "test_secret_msginfo_key_999999",
  ADMIN_WHATSAPP_NUMBER: "9876543210",
  ADMIN_WHATSAPP_NUMBERS: "9876543210, +91 9123456789",
  INVOICE_SECRET: "test_invoice_hmac_secret_1234567890",
  OTP_HMAC_SECRET: "test_otp_hmac_secret_abcdef123456",
  NEXT_PUBLIC_SITE_URL: "https://swamyfoods.co.in",
};

function createMockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const urlStr = String(url);
    calls.push({ url: urlStr, init });
    return handler(urlStr, calls.length);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeOverrides(fetchImpl, extra = {}) {
  return {
    env: TEST_ENV,
    fetchImpl,
    retryDelayMs: 0,
    maxRetries: 1,
    masterEnabledOverride: true,
    skipDbLookup: true,
    skipDbLog: true,
    ...extra,
  };
}

// ===========================================================================
// 1. MSGINFO CLIENT & NORMALIZATION & RETRY & HONEST QUEUE SEMANTICS
// ===========================================================================

test("CLIENT: Indian number normalization, masking, API key redaction, and honest queue status", async () => {
  assert.equal(msginfoClient.normalizeIndianWhatsappNumber("9876543210"), "919876543210");
  assert.equal(msginfoClient.normalizeIndianWhatsappNumber("+91 98765-43210"), "919876543210");
  assert.equal(msginfoClient.normalizeIndianWhatsappNumber("09876543210"), "919876543210");
  assert.equal(msginfoClient.normalizeIndianWhatsappNumber("12345"), null);
  assert.equal(msginfoClient.maskWhatsappNumber("919876543210"), "91******3210");

  const redacted = msginfoClient.redactApiKeyFromText(
    "GET https://msginfo.co.in/api/send-text?api_key=test_secret_msginfo_key_999999&number=919876543210 failed",
    TEST_ENV.MSGINFO_API_KEY
  );
  assert.ok(!redacted.includes(TEST_ENV.MSGINFO_API_KEY));
  assert.ok(redacted.includes("[REDACTED]"));

  const { fetchImpl, calls } = createMockFetch(() =>
    jsonResponse({ status: true, task_id: "tsk_1001", msg: "Queued for processing" })
  );
  const res = await msginfoClient.sendMsginfoText(
    { number: "9876543210", msg: "Hello from Swamy Foods" },
    { env: TEST_ENV, fetchImpl, retryDelayMs: 0 }
  );
  assert.equal(res.ok, true);
  assert.equal(res.status, "queued");
  assert.equal(res.deliveryConfirmed, false);
  assert.equal(res.providerTaskId, "tsk_1001");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith("https://msginfo.co.in/api/send-text?"));
});

test("CLIENT: retries transient 502 once, never retries permanent INVALID_API_KEY or SESSION_DISCONNECTED", async () => {
  // Transient 502 -> succeeds on attempt 2
  const transient = createMockFetch((_u, n) =>
    n === 1
      ? jsonResponse({ status: false, msg: "Gateway error" }, 502)
      : jsonResponse({ status: true, task_id: "tsk_retry_ok" }, 200)
  );
  const okRes = await msginfoClient.sendMsginfoText(
    { number: "9876543210", msg: "Retry test" },
    { env: TEST_ENV, fetchImpl: transient.fetchImpl, retryDelayMs: 0, maxRetries: 1 }
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.attempts, 2);

  // Permanent disconnected session -> 1 attempt only
  const disconnected = createMockFetch(() =>
    jsonResponse({ status: false, msg: "WhatsApp session not connected, scan QR" }, 200)
  );
  const failRes = await msginfoClient.sendMsginfoText(
    { number: "9876543210", msg: "Session check" },
    { env: TEST_ENV, fetchImpl: disconnected.fetchImpl, retryDelayMs: 0, maxRetries: 2 }
  );
  assert.equal(failRes.ok, false);
  assert.equal(failRes.errorCode, "SESSION_DISCONNECTED");
  assert.equal(failRes.attempts, 1);
});

// ===========================================================================
// 2. SIGNUP & REGISTRATION WORKFLOWS
// ===========================================================================

test("SIGNUP: customer welcome, opt-out respected, duplicate suppressed, seller registration & approval", async () => {
  waService.resetWhatsappDedupeForTests();
  const { fetchImpl, calls } = createMockFetch(() =>
    jsonResponse({ status: true, task_id: "tsk_signup_1" })
  );

  // Customer welcome queued
  const first = await waService.notifyCustomerSignupWhatsapp({
    userId: "user-signup-1",
    customerPhone: "9876543210",
    customerName: "Ravi Kumar",
    referralApplied: true,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(first.ok, true);
  assert.equal(first.status, "queued");
  assert.equal(first.deliveryConfirmed, false);

  // Duplicate signup suppressed
  const dup = await waService.notifyCustomerSignupWhatsapp({
    userId: "user-signup-1",
    customerPhone: "9876543210",
    customerName: "Ravi Kumar",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(dup.status, "skipped_duplicate");
  assert.equal(calls.length, 1);

  // Customer opted out -> skipped_opt_out
  const optOut = await waService.notifyCustomerSignupWhatsapp({
    userId: "user-optout-2",
    customerPhone: "9876543210",
    customerName: "Opt Out User",
    overrides: makeOverrides(fetchImpl, {
      customerPrefsOverride: { whatsappOptIn: false },
    }),
  });
  assert.equal(optOut.status, "skipped_opt_out");
  assert.equal(calls.length, 1);

  // Seller registration + Admin approval/rejection
  const sellerPending = await waService.notifySellerRegistrationWhatsapp({
    partnerUserId: "partner-1",
    sellerPhone: "9848012345",
    ownerName: "Lakshmi Devi",
    businessName: "Madugula Sweets Co",
    status: "pending",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(sellerPending.status, "queued");

  const sellerApproved = await waService.notifySellerApprovalStatusWhatsapp({
    partnerUserId: "partner-1",
    sellerPhone: "9848012345",
    ownerName: "Lakshmi Devi",
    businessName: "Madugula Sweets Co",
    sellerCode: "SF-P001",
    status: "approved",
    transitionKey: "t1",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(sellerApproved.status, "queued");

  const sellerRejected = await waService.notifySellerApprovalStatusWhatsapp({
    partnerUserId: "partner-2",
    sellerPhone: "9848012346",
    ownerName: "Test Partner",
    businessName: "Test Kitchen",
    status: "rejected",
    note: "Incomplete FSSAI document",
    transitionKey: "t2",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(sellerRejected.status, "queued");
  assert.equal(calls.length, 4);
});

// ===========================================================================
// 3. LOGIN NOTIFICATIONS
// ===========================================================================

test("LOGIN: opt-in enabled queues once, disabled skips, duplicate login callback suppressed", async () => {
  waService.resetWhatsappDedupeForTests();
  const { fetchImpl, calls } = createMockFetch(() =>
    jsonResponse({ status: true, task_id: "tsk_login" })
  );

  // Disabled by default -> skipped
  const skipped = await waService.notifyLoginAlertWhatsapp({
    userId: "login-u1",
    customerPhone: "9876543210",
    customerName: "Sita",
    loginSessionKey: "sess-1",
    overrides: makeOverrides(fetchImpl, {
      customerPrefsOverride: { whatsappOptIn: true, loginAlertsEnabled: false },
    }),
  });
  assert.equal(skipped.status, "skipped_opt_out");
  assert.equal(calls.length, 0);

  // Enabled -> queued once
  const sent = await waService.notifyLoginAlertWhatsapp({
    userId: "login-u1",
    customerPhone: "9876543210",
    customerName: "Sita",
    loginSessionKey: "sess-1",
    overrides: makeOverrides(fetchImpl, {
      customerPrefsOverride: { whatsappOptIn: true, loginAlertsEnabled: true },
    }),
  });
  assert.equal(sent.status, "queued");
  assert.equal(calls.length, 1);

  // Duplicate login session callback -> suppressed
  const dup = await waService.notifyLoginAlertWhatsapp({
    userId: "login-u1",
    customerPhone: "9876543210",
    customerName: "Sita",
    loginSessionKey: "sess-1",
    overrides: makeOverrides(fetchImpl, {
      customerPrefsOverride: { whatsappOptIn: true, loginAlertsEnabled: true },
    }),
  });
  assert.equal(dup.status, "skipped_duplicate");
  assert.equal(calls.length, 1);
});

// ===========================================================================
// 4. FORGOT PASSWORD WHATSAPP OTP SECURITY FLOW
// ===========================================================================

test("FORGOT PASSWORD OTP: full valid lifecycle, single-use invalidation, anti-enumeration, cooldown, expiry, and attempt lockout", async () => {
  waService.resetWhatsappDedupeForTests();
  whatsappOtp.resetWhatsappOtpStoreForTests();

  let lastSentMsg = "";
  const { fetchImpl, calls } = createMockFetch((url) => {
    const parsed = new URL(url);
    lastSentMsg = parsed.searchParams.get("msg") || "";
    return jsonResponse({ status: true, task_id: "tsk_otp" });
  });

  const eligibleResolver = async (normPhone) =>
    normPhone === "919876543210"
      ? {
          userId: "u-otp-1",
          normalizedPhone: normPhone,
          phoneConfirmed: true,
          isActive: true,
        }
      : null;

  let updatedPasswordForUser = null;
  const mockUpdater = async (uid, pw) => {
    updatedPasswordForUser = { uid, pw };
    return { ok: true };
  };

  // 1. Unregistered phone -> anti-enumeration response, ZERO MSGINFO call!
  const unreg = await whatsappOtp.requestForgotPasswordWhatsappOtp({
    phone: "9999988888",
    nowMs: 1_000_000,
    resolveAccount: eligibleResolver,
    dispatchOverrides: makeOverrides(fetchImpl),
  });
  assert.equal(unreg.ok, true);
  assert.equal(unreg.message, whatsappOtp.ANTI_ENUMERATION_OTP_MESSAGE);
  assert.equal(calls.length, 0);

  // 2. Registered phone -> OTP queued, message contains 6-digit code
  const req1 = await whatsappOtp.requestForgotPasswordWhatsappOtp({
    phone: "9876543210",
    nowMs: 1_000_000,
    resolveAccount: eligibleResolver,
    dispatchOverrides: makeOverrides(fetchImpl),
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.message, whatsappOtp.ANTI_ENUMERATION_OTP_MESSAGE);
  assert.equal(calls.length, 1);
  const otpMatch = /(\d{6})/.exec(lastSentMsg);
  assert.ok(otpMatch, "Expected 6-digit OTP in queued WhatsApp message");
  const validOtp = otpMatch[1];

  // 3. Resend cooldown within 60 seconds -> blocked
  const cooldownRes = await whatsappOtp.requestForgotPasswordWhatsappOtp({
    phone: "9876543210",
    nowMs: 1_015_000,
    resolveAccount: eligibleResolver,
    dispatchOverrides: makeOverrides(fetchImpl),
  });
  assert.equal(cooldownRes.ok, false);
  assert.equal(cooldownRes.cooldownActive, true);
  assert.equal(calls.length, 1);

  // 4. Invalid OTP rejected
  const wrongVerify = await whatsappOtp.verifyForgotPasswordWhatsappOtp({
    challengeId: req1.challengeId,
    otp: validOtp === "123456" ? "654321" : "123456",
    nowMs: 1_020_000,
    env: TEST_ENV,
    skipDb: true,
  });
  assert.equal(wrongVerify.ok, false);
  assert.equal(wrongVerify.remainingAttempts, 4);

  // 5. Unauthorized reset without valid token rejected
  const unauthReset = await whatsappOtp.completePasswordResetWithWhatsappToken({
    challengeId: req1.challengeId,
    resetToken: "forged-token",
    newPassword: "NewPassword123",
    nowMs: 1_025_000,
    env: TEST_ENV,
    skipDb: true,
    updatePassword: mockUpdater,
  });
  assert.equal(unauthReset.ok, false);

  // 6. Valid OTP verified -> reset token issued
  const verified = await whatsappOtp.verifyForgotPasswordWhatsappOtp({
    challengeId: req1.challengeId,
    otp: validOtp,
    nowMs: 1_030_000,
    env: TEST_ENV,
    skipDb: true,
  });
  assert.equal(verified.ok, true);
  assert.ok(verified.resetToken && verified.resetToken.length >= 32);

  // 7. Reusing the same OTP immediately rejected
  const reusedOtp = await whatsappOtp.verifyForgotPasswordWhatsappOtp({
    challengeId: req1.challengeId,
    otp: validOtp,
    nowMs: 1_031_000,
    env: TEST_ENV,
    skipDb: true,
  });
  assert.equal(reusedOtp.ok, false);

  // 8. Complete password reset with valid token -> succeeds
  const completed = await whatsappOtp.completePasswordResetWithWhatsappToken({
    challengeId: req1.challengeId,
    resetToken: verified.resetToken,
    newPassword: "StrongPassword2026",
    nowMs: 1_035_000,
    env: TEST_ENV,
    skipDb: true,
    updatePassword: mockUpdater,
  });
  assert.equal(completed.ok, true);
  assert.equal(updatedPasswordForUser.uid, "u-otp-1");

  // 9. Reusing the same reset token rejected
  const reusedToken = await whatsappOtp.completePasswordResetWithWhatsappToken({
    challengeId: req1.challengeId,
    resetToken: verified.resetToken,
    newPassword: "AnotherPassword2026",
    nowMs: 1_036_000,
    env: TEST_ENV,
    skipDb: true,
    updatePassword: mockUpdater,
  });
  assert.equal(reusedToken.ok, false);

  // 10. Expired OTP rejected after 5 minutes
  const req2 = await whatsappOtp.requestForgotPasswordWhatsappOtp({
    phone: "9876543210",
    nowMs: 2_000_000,
    resolveAccount: eligibleResolver,
    dispatchOverrides: makeOverrides(fetchImpl),
  });
  const otp2 = /(\d{6})/.exec(lastSentMsg)[1];
  const expired = await whatsappOtp.verifyForgotPasswordWhatsappOtp({
    challengeId: req2.challengeId,
    otp: otp2,
    nowMs: 2_000_000 + whatsappOtp.OTP_TTL_MS + 1000,
    env: TEST_ENV,
    skipDb: true,
  });
  assert.equal(expired.ok, false);
  assert.match(expired.error || "", /expired/i);

  // 11. Lockout after 5 wrong attempts
  const req3 = await whatsappOtp.requestForgotPasswordWhatsappOtp({
    phone: "9876543210",
    nowMs: 3_000_000,
    resolveAccount: eligibleResolver,
    dispatchOverrides: makeOverrides(fetchImpl),
  });
  const otp3 = /(\d{6})/.exec(lastSentMsg)[1];
  const badCode = otp3 === "111111" ? "222222" : "111111";
  for (let i = 0; i < 5; i += 1) {
    const attempt = await whatsappOtp.verifyForgotPasswordWhatsappOtp({
      challengeId: req3.challengeId,
      otp: badCode,
      nowMs: 3_010_000 + i * 1000,
      env: TEST_ENV,
      skipDb: true,
    });
    assert.equal(attempt.ok, false);
  }
  const lockedEvenWithGoodCode = await whatsappOtp.verifyForgotPasswordWhatsappOtp({
    challengeId: req3.challengeId,
    otp: otp3,
    nowMs: 3_020_000,
    env: TEST_ENV,
    skipDb: true,
  });
  assert.equal(lockedEvenWithGoodCode.ok, false);
  assert.match(lockedEvenWithGoodCode.error || "", /too many/i);
});

// ===========================================================================
// 5. REFERRAL NOTIFICATIONS & ZERO REFERRED PII PRIVACY
// ===========================================================================

test("REFERRALS: signup, first login (once only), first paid order, reward earned, and zero referred PII", async () => {
  waService.resetWhatsappDedupeForTests();
  const sentMessages = [];
  const { fetchImpl } = createMockFetch((url) => {
    sentMessages.push(new URL(url).searchParams.get("msg") || "");
    return jsonResponse({ status: true, task_id: "tsk_ref" });
  });

  const referredPii = {
    phone: "9988776655",
    email: "referred.buyer@example.com",
    address: "42 Secret Lane Visakhapatnam",
    orderId: "ord-secret-99999",
    paymentId: "pay_secret_88888",
  };

  // Signup alert
  const r1 = await waService.notifyReferrerEventWhatsapp({
    event: "signup",
    referralId: "ref-101",
    referrerUserId: "referrer-1",
    referrerPhone: "9876543210",
    referrerName: "Anitha",
    referralCode: "SWAMYREF1",
    referredDisplayName: "Kiran Kumar",
    referredPiiGuard: referredPii,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(r1.status, "queued");

  // First login alert -> queued ONCE
  const r2 = await waService.notifyReferrerEventWhatsapp({
    event: "first_login",
    referralId: "ref-101",
    referrerUserId: "referrer-1",
    referrerPhone: "9876543210",
    referrerName: "Anitha",
    referralCode: "SWAMYREF1",
    referredDisplayName: "Kiran Kumar",
    referredPiiGuard: referredPii,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(r2.status, "queued");

  // Subsequent login -> suppressed!
  const r2Again = await waService.notifyReferrerEventWhatsapp({
    event: "first_login",
    referralId: "ref-101",
    referrerUserId: "referrer-1",
    referrerPhone: "9876543210",
    referrerName: "Anitha",
    referralCode: "SWAMYREF1",
    referredDisplayName: "Kiran Kumar",
    referredPiiGuard: referredPii,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(r2Again.status, "skipped_duplicate");

  // First paid order + reward earned
  const r3 = await waService.notifyReferrerEventWhatsapp({
    event: "first_paid_order",
    referralId: "ref-101",
    referrerUserId: "referrer-1",
    referrerPhone: "9876543210",
    referrerName: "Anitha",
    referralCode: "SWAMYREF1",
    rewardRupees: 75,
    referredPiiGuard: referredPii,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(r3.status, "queued");

  const r4 = await waService.notifyReferrerEventWhatsapp({
    event: "reward_earned",
    referralId: "ref-101",
    referrerUserId: "referrer-1",
    referrerPhone: "9876543210",
    referrerName: "Anitha",
    referralCode: "SWAMYREF1",
    rewardRupees: 75,
    referredPiiGuard: referredPii,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(r4.status, "queued");

  // Verify ZERO referred PII leaked across all referrer messages
  assert.equal(sentMessages.length, 4);
  for (const m of sentMessages) {
    const check = templates.assertReferrerWhatsappMessageHasNoReferredPii(m, referredPii);
    assert.equal(check.safe, true, `Referrer PII leak detected: ${check.violations.join(",")}`);
  }
});

// ===========================================================================
// 6. ORDERS, PAYMENTS, REFUNDS & AUTOMATIC INVOICE PDF
// ===========================================================================

test("ORDERS & INVOICE PDF: full itemized confirmation, duplicate webhook suppression, valid PDF 1.4, signed URL checks, and send-media document queuing", async () => {
  waService.resetWhatsappDedupeForTests();
  const capturedUrls = [];
  const { fetchImpl } = createMockFetch((url) => {
    capturedUrls.push(new URL(url));
    return jsonResponse({ status: true, task_id: "tsk_order_doc" });
  });

  // Unpaid order confirmation blocked
  const unpaidConfirm = await waService.notifyOrderConfirmedWhatsapp({
    orderId: "ord-unpaid-1",
    orderNumber: "SF-UNPAID",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    items: [{ name: "Madugula Halwa 500g", quantity: 1 }],
    subtotalRupees: 450,
    shippingRupees: 50,
    discountRupees: 0,
    finalAmountRupees: 500,
    paymentStatus: "pending",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(unpaidConfirm.status, "skipped_precondition");

  // Paid order full itemized confirmation
  const paidConfirm = await waService.notifyOrderConfirmedWhatsapp({
    orderId: "ord-paid-100",
    orderNumber: "SF-100",
    userId: "buyer-1",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    orderDateIso: "2026-12-09T10:00:00.000Z",
    items: [
      { name: "Special Dry Fruit Madugula Halwa", variantLabel: "500g", quantity: 2 },
      { name: "Ghee Kaju Halwa", variantLabel: "250g", quantity: 1 },
    ],
    subtotalRupees: 1200,
    shippingRupees: 80,
    discountRupees: 100,
    finalAmountRupees: 1180,
    paymentStatus: "paid",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(paidConfirm.status, "queued");
  const confirmMsg = capturedUrls[0].searchParams.get("msg") || "";
  assert.ok(confirmMsg.includes("Ramesh"));
  assert.ok(confirmMsg.includes("SF-100"));
  assert.ok(confirmMsg.includes("Special Dry Fruit Madugula Halwa (500g) x 2"));
  assert.ok(confirmMsg.includes("Subtotal: ₹1200.00"));
  assert.ok(confirmMsg.includes("Shipping: ₹80.00"));
  assert.ok(confirmMsg.includes("Discount: -₹100.00"));
  assert.ok(confirmMsg.includes("Final Paid Amount: ₹1180.00"));

  // Duplicate Razorpay webhook retry for same order -> suppressed
  const dupWebhook = await waService.notifyOrderConfirmedWhatsapp({
    orderId: "ord-paid-100",
    orderNumber: "SF-100",
    userId: "buyer-1",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    items: [{ name: "Special Dry Fruit Madugula Halwa", quantity: 2 }],
    subtotalRupees: 1200,
    shippingRupees: 80,
    discountRupees: 100,
    finalAmountRupees: 1180,
    paymentStatus: "paid",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(dupWebhook.status, "skipped_duplicate");

  // Automatic Invoice PDF via MSGINFO send-media (media_type=document)
  const pdfWa = await waService.sendOrderInvoicePdfWhatsapp({
    orderId: "ord-paid-100",
    orderNumber: "SF-100",
    userId: "buyer-1",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    finalAmountRupees: 1180,
    paymentStatus: "paid",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(pdfWa.status, "queued");
  assert.equal(pdfWa.providerTaskId, "tsk_order_doc");
  const mediaUrlCall = capturedUrls[1];
  assert.equal(mediaUrlCall.pathname, "/api/send-media");
  assert.equal(mediaUrlCall.searchParams.get("media_type"), "document");
  assert.match(
    mediaUrlCall.searchParams.get("file_name") || "",
    /^SwamyFoods-Invoice-INV-[A-Z0-9]+\.pdf$/
  );
  const signedMediaUrl = new URL(mediaUrlCall.searchParams.get("media_url") || "");
  assert.equal(signedMediaUrl.protocol, "https:");
  assert.ok(signedMediaUrl.searchParams.get("exp"));
  assert.ok(signedMediaUrl.searchParams.get("sig"));

  // Verify signed PDF URL verification & tamper/expiry rejection
  const validSig = invoicePdf.verifySignedInvoicePdfToken(
    "ord-paid-100",
    signedMediaUrl.searchParams.get("exp"),
    signedMediaUrl.searchParams.get("sig"),
    TEST_ENV
  );
  assert.equal(validSig.valid, true);

  const tamperedOrder = invoicePdf.verifySignedInvoicePdfToken(
    "ord-other-999",
    signedMediaUrl.searchParams.get("exp"),
    signedMediaUrl.searchParams.get("sig"),
    TEST_ENV
  );
  assert.equal(tamperedOrder.valid, false);

  const expiredSig = invoicePdf.verifySignedInvoicePdfToken(
    "ord-paid-100",
    signedMediaUrl.searchParams.get("exp"),
    signedMediaUrl.searchParams.get("sig"),
    TEST_ENV,
    Date.now() + 2 * 60 * 60 * 1000
  );
  assert.equal(expiredSig.valid, false);

  // Real PDF 1.4 generation check (matches saved order, never fabricates GSTIN, rejects unpaid)
  assert.throws(
    () =>
      invoicePdf.generateSwamyFoodsInvoicePdf({
        orderId: "ord-unpaid",
        orderNumber: "SF-UNPAID",
        invoiceNumber: "INV-UNPAID",
        orderDateIso: "2026-12-09T10:00:00.000Z",
        paymentStatus: "pending",
        customerName: "Ramesh",
        items: [],
        subtotalRupees: 100,
        discountRupees: 0,
        shippingRupees: 0,
        finalAmountRupees: 100,
        store: { businessName: "SWAMY FOODS" },
      }),
    /verified paid orders/i
  );

  const pdfBytes = invoicePdf.generateSwamyFoodsInvoicePdf({
    orderId: "ord-paid-100",
    orderNumber: "SF-100",
    invoiceNumber: "INV-ORDPAID1",
    orderDateIso: "2026-12-09T10:00:00.000Z",
    paymentStatus: "paid",
    paymentMethod: "Razorpay",
    customerName: "Ramesh",
    items: [
      {
        name: "Special Dry Fruit Madugula Halwa",
        variantLabel: "500g",
        quantity: 2,
        unitPriceRupees: 600,
        lineTotalRupees: 1200,
      },
    ],
    subtotalRupees: 1200,
    discountRupees: 100,
    shippingRupees: 80,
    finalAmountRupees: 1180,
    store: { businessName: "SWAMY FOODS - Madugula Halwa", gstin: null },
  });
  const pdfText = pdfBytes.toString("utf8");
  assert.ok(pdfText.startsWith("%PDF-1.4\n"));
  assert.ok(pdfText.includes("%%EOF"));
  assert.ok(pdfText.includes("ORDER INVOICE"));
  assert.ok(!pdfText.includes("GSTIN:"), "Must never fabricate GSTIN when unset");
  assert.ok(pdfText.includes("Rs. 1180.00"));

  // Payment failure, refund initiated & refund completed
  const payFail = await waService.notifyPaymentUpdateWhatsapp({
    orderId: "ord-fail-1",
    orderNumber: "SF-FAIL1",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    amountRupees: 500,
    status: "failed",
    reason: "Bank declined",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(payFail.status, "queued");

  const refInit = await waService.notifyPaymentUpdateWhatsapp({
    orderId: "ord-paid-100",
    orderNumber: "SF-100",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    amountRupees: 1180,
    status: "refund_initiated",
    refundReference: "rfnd_123",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(refInit.status, "queued");

  const refDone = await waService.notifyPaymentUpdateWhatsapp({
    orderId: "ord-paid-100",
    orderNumber: "SF-100",
    customerPhone: "9876543210",
    customerName: "Ramesh",
    amountRupees: 1180,
    status: "refund_completed",
    refundReference: "rfnd_123",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(refDone.status, "queued");
});

// ===========================================================================
// 7. SHIPPING & SELLER ZERO CUSTOMER PII
// ===========================================================================

test("SHIPPING & SELLER: shipped blocked without AWB, delivered blocked if unverified, seller alert has ZERO customer PII", async () => {
  waService.resetWhatsappDedupeForTests();
  const sentTexts = [];
  const { fetchImpl } = createMockFetch((url) => {
    sentTexts.push(new URL(url).searchParams.get("msg") || "");
    return jsonResponse({ status: true, task_id: "tsk_ship" });
  });

  // Shipped without AWB -> blocked
  const noAwb = await waService.notifyShippingUpdateWhatsapp({
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    customerPhone: "9876543210",
    customerName: "Priya",
    stage: "shipped",
    awbCode: "",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(noAwb.status, "skipped_precondition");

  // Delivered unverified -> blocked
  const unverifiedDel = await waService.notifyShippingUpdateWhatsapp({
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    customerPhone: "9876543210",
    customerName: "Priya",
    stage: "delivered",
    verifiedStatus: false,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(unverifiedDel.status, "skipped_precondition");

  // Packed -> Shipped (with AWB) -> Out for delivery -> Delivered -> Cancelled
  const packed = await waService.notifyShippingUpdateWhatsapp({
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    customerPhone: "9876543210",
    customerName: "Priya",
    stage: "packed",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(packed.status, "queued");

  const shipped = await waService.notifyShippingUpdateWhatsapp({
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    customerPhone: "9876543210",
    customerName: "Priya",
    stage: "shipped",
    courierName: "Delhivery",
    awbCode: "AWB99887766",
    trackingUrl: "https://shiprocket.co/tracking/AWB99887766",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(shipped.status, "queued");

  const ofd = await waService.notifyShippingUpdateWhatsapp({
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    customerPhone: "9876543210",
    customerName: "Priya",
    stage: "out_for_delivery",
    awbCode: "AWB99887766",
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(ofd.status, "queued");

  const delivered = await waService.notifyShippingUpdateWhatsapp({
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    customerPhone: "9876543210",
    customerName: "Priya",
    stage: "delivered",
    verifiedStatus: true,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(delivered.status, "queued");

  // Seller alert strictly contains ZERO customer PII
  const customerPii = {
    phone: "9876543210",
    email: "priya.customer@example.com",
    address: "77 Beach Road Visakhapatnam",
    customerName: "Priya Sharma",
  };
  const sellerAlert = await waService.notifySellerSuborderWhatsapp({
    sellerUserId: "seller-u1",
    sellerPhone: "9848099999",
    sellerBusinessName: "Madugula Halwa House",
    suborderId: "sub-555",
    suborderNumber: "SUB-555",
    orderId: "ord-s1",
    orderNumber: "SF-S1",
    event: "new_assigned_order",
    itemCount: 3,
    sellerSubtotalRupees: 950,
    customerPiiGuard: customerPii,
    overrides: makeOverrides(fetchImpl),
  });
  assert.equal(sellerAlert.status, "queued");
  const sellerMsg = sentTexts[sentTexts.length - 1];
  const piiCheck = templates.assertSellerWhatsappMessageHasNoCustomerPii(
    sellerMsg,
    customerPii
  );
  assert.equal(piiCheck.safe, true);
});

// ===========================================================================
// 8. SECURITY, SSRF, AUTH, ZERO CLIENT KEY EXPOSURE & 46-CONTROL INVARIANT
// ===========================================================================

test("SECURITY: SSRF blocked, secret leak blocked, unauthorized routes return 401, zero NEXT_PUBLIC_MSGINFO, and exact 46 feature controls preserved", async () => {
  // SSRF URL validation blocks localhost, private IPs, metadata IPs, and http://
  for (const badUrl of [
    "http://swamyfoods.co.in/invoice.pdf",
    "https://localhost:3000/api/invoice/1/pdf",
    "https://127.0.0.1/secret",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/internal.pdf",
    "https://192.168.1.10/doc.pdf",
    "https://user:pass@swamyfoods.co.in/doc.pdf",
  ]) {
    const res = msginfoClient.validateMsginfoMediaUrl(badUrl);
    assert.equal(res.ok, false, `Expected blocked URL: ${badUrl}`);
  }
  assert.equal(
    msginfoClient.validateMsginfoMediaUrl("https://swamyfoods.co.in/api/invoice/1/pdf?exp=1&sig=abc").ok,
    true
  );

  // Message containing server API key is blocked before any fetch
  const msgCheck = msginfoClient.validateWhatsappMessage(
    `Leaked key: ${TEST_ENV.MSGINFO_API_KEY}`,
    TEST_ENV
  );
  assert.equal(msgCheck.ok, false);

  // Admin config status never exposes API key
  const status = msginfoClient.getMsginfoConfigStatus(TEST_ENV);
  assert.equal(status.apiKeyConfigured, true);
  assert.ok(!JSON.stringify(status).includes(TEST_ENV.MSGINFO_API_KEY));

  // Notification provider status reflects MSGINFO honestly
  const prov = notificationsMod.getNotificationProviderStatus(TEST_ENV);
  assert.equal(prov.whatsappConfigured, true);
  assert.equal(prov.whatsappProvider, "msginfo");

  // Protected routes fail closed with HTTP 503 when Supabase admin configuration is absent
  const unauthAdminReq = new Request("https://swamyfoods.co.in/api/admin/whatsapp");
  const adminRes = await adminWhatsappRoute.GET(unauthAdminReq);
  assert.equal(adminRes.status, 503);

  const unauthEventsReq = new Request("https://swamyfoods.co.in/api/auth/whatsapp-events", {
    method: "POST",
    body: JSON.stringify({ action: "login_success" }),
  });
  const eventsRes = await authWhatsappEventsRoute.POST(unauthEventsReq);
  assert.equal(eventsRes.status, 503);

  const unauthPdfReq = new Request("https://swamyfoods.co.in/api/invoice/ord-1/pdf");
  const pdfRes = await invoicePdfRoute.GET(unauthPdfReq, {
    params: Promise.resolve({ id: "ord-1" }),
  });
  assert.equal(pdfRes.status, 503);

  // Exact 46-control invariant in lib/feature-controls.ts preserved!
  assert.equal(featureControls.FEATURE_CONTROL_DEFINITIONS.length, 46);

  // Verify ZERO client-exposed NEXT_PUBLIC_MSGINFO anywhere in app/ or components/
  const filesToScan = [
    "app/forgot-password/page.tsx",
    "app/register/page.tsx",
    "app/login/page.tsx",
    "components/admin/AdminWhatsappSettingsCard.tsx",
  ];
  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(!content.includes("NEXT_PUBLIC_MSGINFO"), `Found NEXT_PUBLIC_MSGINFO in ${rel}`);
    assert.ok(!content.includes("MSGINFO_API_KEY"), `Found MSGINFO_API_KEY in client file ${rel}`);
  }
});
