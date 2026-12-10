/**
 * SWAMY FOODS — Comprehensive MSGINFO SMS & OTP Test Suite (100% Mocked)
 *
 * ZERO real SMS messages or live HTTP requests are made.
 * Every outbound fetch call is intercepted by a deterministic in-memory mock.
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

const smsTemplates = await import("@/lib/notifications/sms-templates");
const smsClient = await import("@/lib/notifications/sms-client");
const smsService = await import("@/lib/notifications/sms-service");
const smsOtp = await import("@/lib/sms-otp");
const notifications = await import("@/lib/notifications");
const featureControls = await import("@/lib/feature-controls");

function buildFullMockSmsEnv(overrides = {}) {
  return {
    MSGINFO_SMS_API_URL: "https://sms-api.example-provider.in/v1/send",
    MSGINFO_SMS_API_KEY: "sms-live-secret-key-99887766",
    MSGINFO_SMS_SENDER_ID: "SWAMYF",
    MSGINFO_SMS_DLT_ENTITY_ID: "1201159876543210987",
    MSGINFO_SMS_ROUTE: "transactional",
    MSGINFO_SMS_TEMPLATE_ID_OTP_SIGNUP: "1207169000000000001",
    MSGINFO_SMS_TEMPLATE_ID_OTP_LOGIN: "1207169000000000002",
    MSGINFO_SMS_TEMPLATE_ID_OTP_FORGOT_PASSWORD: "1207169000000000003",
    MSGINFO_SMS_TEMPLATE_ID_ORDER_PLACED: "1207169000000000004",
    MSGINFO_SMS_TEMPLATE_ID_PAYMENT_SUCCESS: "1207169000000000005",
    MSGINFO_SMS_TEMPLATE_ID_PAYMENT_FAILED: "1207169000000000006",
    MSGINFO_SMS_TEMPLATE_ID_ORDER_CONFIRMED: "1207169000000000007",
    MSGINFO_SMS_TEMPLATE_ID_ORDER_PACKED: "1207169000000000008",
    MSGINFO_SMS_TEMPLATE_ID_ORDER_SHIPPED: "1207169000000000009",
    MSGINFO_SMS_TEMPLATE_ID_TRACKING_UPDATE: "1207169000000000010",
    MSGINFO_SMS_TEMPLATE_ID_OUT_FOR_DELIVERY: "1207169000000000011",
    MSGINFO_SMS_TEMPLATE_ID_ORDER_DELIVERED: "1207169000000000012",
    MSGINFO_SMS_TEMPLATE_ID_ORDER_CANCELLED: "1207169000000000013",
    MSGINFO_SMS_TEMPLATE_ID_REFUND_INITIATED: "1207169000000000014",
    MSGINFO_SMS_TEMPLATE_ID_REFUND_PROCESSED: "1207169000000000015",
    MSGINFO_SMS_TEMPLATE_ID_REFUND_FAILED: "1207169000000000016",
    OTP_HMAC_SECRET: "unit-test-otp-hmac-secret-123456",
    ...overrides,
  };
}

function buildEnabledControls(overrides = {}) {
  return {
    notifications_sms_enabled: true,
    notify_order_confirmation: true,
    notify_payment_failure: true,
    notify_shipment_updates: true,
    notify_delivery_confirmation: true,
    notify_cancellation: true,
    notify_refund_updates: true,
    ...overrides,
  };
}

// ============================================================================
// 1. FAIL-CLOSED & WHATSAPP ISOLATION TESTS
// ============================================================================

test("SMS client fails closed when unconfigured and NEVER reuses WhatsApp MSGINFO_API_KEY", async () => {
  let fetchCalled = false;
  const mockFetch = async () => {
    fetchCalled = true;
    return new Response("{}", { status: 200 });
  };

  // Only WhatsApp key present — SMS must still fail closed!
  const res1 = await smsClient.sendMsginfoSms(
    {
      mobile: "9876543210",
      message: "Test message",
      dltTemplateId: "1207169000000000001",
    },
    {
      env: {
        MSGINFO_API_KEY: "whatsapp-only-key-should-never-be-reused",
      },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(res1.ok, false);
  assert.equal(res1.status, "skipped_unconfigured");
  assert.equal(res1.errorCode, "UNVERIFIED_SMS_ENDPOINT");
  assert.equal(fetchCalled, false);

  // Endpoint present, WhatsApp key present, but MSGINFO_SMS_API_KEY missing
  const res2 = await smsClient.sendMsginfoSms(
    {
      mobile: "9876543210",
      message: "Test message",
      dltTemplateId: "1207169000000000001",
    },
    {
      env: {
        MSGINFO_API_KEY: "whatsapp-only-key-should-never-be-reused",
        MSGINFO_SMS_API_URL: "https://sms-api.example-provider.in/v1/send",
        MSGINFO_SMS_SENDER_ID: "SWAMYF",
        MSGINFO_SMS_DLT_ENTITY_ID: "1201159876543210987",
      },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(res2.ok, false);
  assert.equal(res2.status, "skipped_unconfigured");
  assert.equal(res2.errorCode, "MISSING_SMS_API_KEY");
  assert.equal(fetchCalled, false);
});

test("SMS endpoint validator rejects WhatsApp endpoints, HTTP, loopback, private IPs, and metadata hosts", () => {
  const blockedUrls = [
    "https://msginfo.co.in/api/send-text",
    "https://msginfo.co.in/api/send-image",
    "https://msginfo.co.in/api/send-media",
    "http://sms-api.example-provider.in/send",
    "https://localhost/send",
    "https://127.0.0.1/send",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.5/send",
    "https://192.168.1.10/send",
    "https://user:pass@sms-api.example-provider.in/send",
    "https://metadata.google.internal/computeMetadata/v1/",
  ];

  for (const url of blockedUrls) {
    const check = smsClient.validateSmsApiUrl(url);
    assert.equal(check.ok, false, `Expected blocked URL: ${url}`);
  }

  const valid = smsClient.validateSmsApiUrl("https://sms-api.example-provider.in/v1/send");
  assert.equal(valid.ok, true);
});

test("Indian mobile normalization & masking validates numbers strictly", () => {
  const formats = ["9876543210", "09876543210", "919876543210", "+91 98765-43210", "00919876543210"];
  for (const raw of formats) {
    const norm = smsClient.normalizeIndianSmsNumber(raw);
    assert.ok(norm, `Expected valid number: ${raw}`);
    assert.equal(norm.tenDigit, "9876543210");
    assert.equal(norm.e164Digits, "919876543210");
    assert.equal(norm.e164Plus, "+919876543210");
    assert.equal(norm.masked, "91******3210");
  }

  for (const bad of ["", "12345", "5876543210", "abc", "+14155552671"]) {
    assert.equal(smsClient.normalizeIndianSmsNumber(bad), null, `Expected invalid: ${bad}`);
  }
});

// ============================================================================
// 2. TRAI DLT TEMPLATE VALIDATION & RENDERING
// ============================================================================

test("TRAI DLT template rendering enforces template IDs, sanitizes variables, and never logs OTPs", () => {
  const missing = smsTemplates.renderSmsTemplate({
    eventType: "otp_signup",
    variables: { otp: "654321", expiryMinutes: "5" },
    env: {},
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.errorCode, "MISSING_DLT_TEMPLATE_ID");

  const malformed = smsTemplates.renderSmsTemplate({
    eventType: "otp_signup",
    variables: { otp: "654321", expiryMinutes: "5" },
    env: { MSGINFO_SMS_TEMPLATE_ID_OTP_SIGNUP: "not-a-numeric-dlt-id" },
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.errorCode, "INVALID_DLT_TEMPLATE_ID");

  const env = buildFullMockSmsEnv();
  const okOtp = smsTemplates.renderSmsTemplate({
    eventType: "otp_signup",
    variables: { otp: "654321", expiryMinutes: "5" },
    env,
  });
  assert.equal(okOtp.ok, true);
  assert.match(okOtp.messageText, /654321/);
  assert.ok(!okOtp.safeSummary.includes("654321"), "OTP must never appear in safeSummary");

  // Long variable truncation to TRAI DLT 30-char ceiling & newline stripping
  const shipped = smsTemplates.renderSmsTemplate({
    eventType: "order_shipped",
    variables: {
      orderRef: "SF-2026-001",
      courier: "Delhivery\nSurface\rExpress Very Long Name Exceeding 30 Chars",
      awb: "AWB{#var#}99887766",
    },
    env,
  });
  assert.equal(shipped.ok, true);
  assert.ok(!shipped.messageText.includes("\n"));
  assert.ok(!shipped.messageText.includes("{#var#}"));
});

// ============================================================================
// 3. MOCKED PROVIDER SEND, RETRIES, TIMEOUT, REDACTION & DLR
// ============================================================================

test("SMS client queues message with mocked provider, retries transient 500, and redacts secrets", async () => {
  const env = buildFullMockSmsEnv();
  let calls = 0;
  let capturedBody = null;
  let capturedAuth = null;

  const mockFetch = async (_url, init) => {
    calls += 1;
    capturedAuth = init?.headers?.Authorization;
    capturedBody = JSON.parse(String(init?.body || "{}"));
    if (calls === 1) {
      return new Response(JSON.stringify({ status: false, message: "Temporary gateway error" }), {
        status: 500,
      });
    }
    return new Response(
      JSON.stringify({ status: "queued", message_id: "sms_job_1001" }),
      { status: 200 }
    );
  };

  const res = await smsClient.sendMsginfoSms(
    {
      mobile: "9876543210",
      message: "Your Swamy Foods order #SF1001 has been placed.",
      dltTemplateId: env.MSGINFO_SMS_TEMPLATE_ID_ORDER_PLACED,
    },
    { env, fetchImpl: mockFetch, maxRetries: 1, retryDelayMs: 1 }
  );

  assert.equal(res.ok, true);
  assert.equal(res.status, "queued");
  assert.equal(res.deliveryConfirmed, false);
  assert.equal(res.providerMessageId, "sms_job_1001");
  assert.equal(res.attempts, 2);
  assert.equal(res.recipientMasked, "91******3210");
  assert.equal(capturedAuth, `Bearer ${env.MSGINFO_SMS_API_KEY}`);
  assert.equal(capturedBody.sender_id, "SWAMYF");
  assert.equal(capturedBody.dlt_entity_id, env.MSGINFO_SMS_DLT_ENTITY_ID);
  assert.equal(capturedBody.dlt_template_id, env.MSGINFO_SMS_TEMPLATE_ID_ORDER_PLACED);

  // Permanent DLT rejection must NOT retry and must redact secrets
  let dltCalls = 0;
  const dltReject = await smsClient.sendMsginfoSms(
    {
      mobile: "9876543210",
      message: "Hello",
      dltTemplateId: env.MSGINFO_SMS_TEMPLATE_ID_ORDER_PLACED,
    },
    {
      env,
      maxRetries: 2,
      retryDelayMs: 1,
      fetchImpl: async () => {
        dltCalls += 1;
        return new Response(
          JSON.stringify({
            status: "rejected",
            message: `DLT template mismatch for key ${env.MSGINFO_SMS_API_KEY}`,
          }),
          { status: 400 }
        );
      },
    }
  );
  assert.equal(dltReject.ok, false);
  assert.equal(dltReject.errorCode, "DLT_REJECTED");
  assert.equal(dltCalls, 1);
  assert.ok(!String(dltReject.errorMessage).includes(env.MSGINFO_SMS_API_KEY));

  // Optional DLR query confirms delivery only when provider explicitly reports delivered
  const dlr = await smsClient.fetchMsginfoSmsDeliveryReport("sms_job_1001", {
    env: buildFullMockSmsEnv({
      MSGINFO_SMS_DLR_URL: "https://sms-api.example-provider.in/v1/dlr",
    }),
    fetchImpl: async () =>
      new Response(JSON.stringify({ delivery_status: "DELIVRD" }), { status: 200 }),
  });
  assert.equal(dlr.ok, true);
  assert.equal(dlr.deliveryConfirmed, true);
  assert.equal(dlr.deliveryStatus, "delivered");
});

// ============================================================================
// 4. CENTRAL SMS SERVICE: CONTROLS, DEDUP, RATE LIMIT & TRANSACTIONAL EVENTS
// ============================================================================

test("SMS service respects feature controls, deduplicates webhook retries, and enforces rate limits", async () => {
  smsService.resetSmsServiceCachesForTests();
  const env = buildFullMockSmsEnv();
  let fetchCount = 0;
  const mockFetch = async () => {
    fetchCount += 1;
    return new Response(
      JSON.stringify({ success: true, message_id: `msg_${fetchCount}` }),
      { status: 200 }
    );
  };

  // Disabled master control skips honestly
  const disabled = await smsService.notifyOrderPlacedSms({
    orderId: "ord-101",
    customerPhone: "9876543210",
    totalAmountRupees: 549,
    overrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls({ notifications_sms_enabled: false }),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.status, "skipped_disabled");
  assert.equal(fetchCount, 0);

  // First verified payment success queues SMS
  const first = await smsService.notifyPaymentStatusSms({
    status: "success",
    orderId: "ord-101",
    paymentId: "pay_RZP_001",
    customerPhone: "9876543210",
    amountRupees: 549,
    overrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(first.ok, true);
  assert.equal(first.status, "queued");
  assert.equal(fetchCount, 1);

  // Duplicate Razorpay webhook retry with same paymentId is suppressed
  const dup = await smsService.notifyPaymentStatusSms({
    status: "success",
    orderId: "ord-101",
    paymentId: "pay_RZP_001",
    customerPhone: "9876543210",
    amountRupees: 549,
    overrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(dup.ok, true);
  assert.equal(dup.status, "skipped_duplicate");
  assert.equal(dup.duplicate, true);
  assert.equal(fetchCount, 1);

  // Cover all transactional order/payment/shipping/cancellation/refund helpers
  const events = [
    () =>
      smsService.notifyPaymentStatusSms({
        status: "failed",
        orderId: "ord-102",
        paymentId: "pay_FAIL_001",
        customerPhone: "9876543211",
        amountRupees: 320,
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyOrderStatusSms({
        stage: "confirmed",
        orderId: "ord-101",
        customerPhone: "9876543211",
        amountRupees: 549,
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyOrderStatusSms({
        stage: "packed",
        orderId: "ord-101",
        customerPhone: "9876543211",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyShippingUpdateSms({
        stage: "shipped",
        orderId: "ord-101",
        customerPhone: "9876543211",
        courierName: "Delhivery",
        awbCode: "AWB123456",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyShippingUpdateSms({
        stage: "tracking_update",
        orderId: "ord-101",
        customerPhone: "9876543211",
        awbCode: "AWB123456",
        trackingStatus: "Reached Hub",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyShippingUpdateSms({
        stage: "out_for_delivery",
        orderId: "ord-101",
        customerPhone: "9876543211",
        awbCode: "AWB123456",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyShippingUpdateSms({
        stage: "delivered",
        orderId: "ord-101",
        customerPhone: "9876543211",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyCancellationOrRefundSms({
        stage: "order_cancelled",
        orderId: "ord-103",
        customerPhone: "9876543211",
        reason: "Customer requested",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyCancellationOrRefundSms({
        stage: "refund_initiated",
        orderId: "ord-103",
        customerPhone: "9876543211",
        amountRupees: 549,
        refundReference: "rfnd_001",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
    () =>
      smsService.notifyCancellationOrRefundSms({
        stage: "refund_processed",
        orderId: "ord-103",
        customerPhone: "9876543211",
        amountRupees: 549,
        refundReference: "rfnd_001",
        overrides: {
          env,
          fetchImpl: mockFetch,
          featureControlsOverride: buildEnabledControls(),
          skipDbLookup: true,
          skipDbLog: true,
        },
      }),
  ];

  for (const fn of events) {
    const out = await fn();
    assert.equal(out.ok, true, `Expected queued for ${out.eventType}, got ${out.status}: ${out.errorMessage}`);
    assert.equal(out.status, "queued");
  }

  // 11th SMS to the same number within 15 minutes hits per-recipient rate limit
  const rateLimited = await smsService.notifyCancellationOrRefundSms({
    stage: "refund_failed",
    orderId: "ord-104",
    customerPhone: "9876543211",
    overrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.status, "skipped_rate_limited");
});

// ============================================================================
// 5. SECURE SMS OTP LIFECYCLE (SIGNUP, LOGIN, FORGOT PASSWORD)
// ============================================================================

test("Signup SMS OTP: phone is NEVER verified until OTP succeeds, supports single-use token, blocks replay", async () => {
  smsOtp.resetSmsOtpStoreForTests();
  smsService.resetSmsServiceCachesForTests();

  const env = buildFullMockSmsEnv();
  let capturedOtp = "";
  let verifiedCallbackCalled = false;
  const now = 1_750_000_000_000;

  const mockFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || "{}"));
    const match = /\b(\d{6})\b/.exec(String(body.message || ""));
    capturedOtp = match ? match[1] : "";
    return new Response(JSON.stringify({ success: true, message_id: "otp_msg_1" }), {
      status: 200,
    });
  };

  const req = await smsOtp.requestSmsOtp({
    purpose: "signup",
    phone: "9876543212",
    authenticatedUserId: "user-signup-1",
    nowMs: now,
    dispatchOverrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });

  assert.equal(req.ok, true);
  assert.equal(req.phoneVerified, false);
  assert.ok(/^\d{6}$/.test(capturedOtp));
  assert.ok(!JSON.stringify(req).includes(capturedOtp), "OTP must NEVER be in API response");

  // Resend cooldown enforced for 60s
  const resendTooSoon = await smsOtp.requestSmsOtp({
    purpose: "signup",
    phone: "9876543212",
    nowMs: now + 10_000,
    dispatchOverrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(resendTooSoon.ok, false);
  assert.equal(resendTooSoon.cooldownActive, true);

  // Wrong OTP does NOT mark phone verified
  const badVerify = await smsOtp.verifySmsOtp({
    challengeId: req.challengeId,
    purpose: "signup",
    phone: "9876543212",
    otp: capturedOtp === "000000" ? "111111" : "000000",
    nowMs: now + 5_000,
    env,
    skipDb: true,
    onPhoneVerified: async () => {
      verifiedCallbackCalled = true;
    },
  });
  assert.equal(badVerify.ok, false);
  assert.equal(badVerify.phoneVerified, false);
  assert.equal(verifiedCallbackCalled, false);
  assert.equal(badVerify.remainingAttempts, 4);

  // Valid OTP marks phone verified & issues single-use token
  const goodVerify = await smsOtp.verifySmsOtp({
    challengeId: req.challengeId,
    purpose: "signup",
    phone: "9876543212",
    otp: capturedOtp,
    nowMs: now + 15_000,
    env,
    skipDb: true,
    onPhoneVerified: async () => {
      verifiedCallbackCalled = true;
    },
  });
  assert.equal(goodVerify.ok, true);
  assert.equal(goodVerify.phoneVerified, true);
  assert.equal(verifiedCallbackCalled, true);
  assert.ok(goodVerify.actionToken);

  // OTP replay is blocked
  const replayOtp = await smsOtp.verifySmsOtp({
    challengeId: req.challengeId,
    purpose: "signup",
    phone: "9876543212",
    otp: capturedOtp,
    nowMs: now + 20_000,
    env,
    skipDb: true,
  });
  assert.equal(replayOtp.ok, false);

  // Action token can be consumed once, then rejected on replay
  const consume1 = await smsOtp.consumeVerifiedSmsActionToken({
    challengeId: req.challengeId,
    purpose: "signup",
    phone: "9876543212",
    actionToken: goodVerify.actionToken,
    nowMs: now + 25_000,
    env,
    skipDb: true,
  });
  assert.equal(consume1.ok, true);

  const consume2 = await smsOtp.consumeVerifiedSmsActionToken({
    challengeId: req.challengeId,
    purpose: "signup",
    phone: "9876543212",
    actionToken: goodVerify.actionToken,
    nowMs: now + 26_000,
    env,
    skipDb: true,
  });
  assert.equal(consume2.ok, false);
});

test("Forgot Password & Login SMS OTP enforce anti-enumeration, lockout, expiry, and single-use reset", async () => {
  smsOtp.resetSmsOtpStoreForTests();
  smsService.resetSmsServiceCachesForTests();

  const env = buildFullMockSmsEnv();
  const now = 1_750_000_000_000;
  let capturedOtp = "";
  let updatedUserId = null;

  const mockFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || "{}"));
    const match = /\b(\d{6})\b/.exec(String(body.message || ""));
    capturedOtp = match ? match[1] : "";
    return new Response(JSON.stringify({ success: true, message_id: "otp_fp_1" }), {
      status: 200,
    });
  };

  // Unregistered account returns anti-enumeration response without sending SMS
  let fetchHit = false;
  const unreg = await smsOtp.requestSmsOtp({
    purpose: "forgot_password",
    phone: "9876543299",
    nowMs: now,
    resolveAccount: async () => null,
    dispatchOverrides: {
      env,
      fetchImpl: async () => {
        fetchHit = true;
        return new Response("{}", { status: 200 });
      },
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(unreg.ok, true);
  assert.equal(unreg.message, smsOtp.ANTI_ENUMERATION_SMS_OTP_MESSAGE);
  assert.equal(fetchHit, false);

  // Registered account completes full Forgot Password reset
  const req = await smsOtp.requestSmsOtp({
    purpose: "forgot_password",
    phone: "9876543213",
    nowMs: now,
    resolveAccount: async (norm) => ({
      userId: "user-fp-1",
      normalizedPhone: norm,
      phoneConfirmed: true,
      isActive: true,
    }),
    dispatchOverrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(req.ok, true);
  assert.ok(/^\d{6}$/.test(capturedOtp));

  const verified = await smsOtp.verifySmsOtp({
    challengeId: req.challengeId,
    purpose: "forgot_password",
    phone: "9876543213",
    otp: capturedOtp,
    nowMs: now + 10_000,
    env,
    skipDb: true,
  });
  assert.equal(verified.ok, true);
  assert.ok(verified.actionToken);

  const reset = await smsOtp.completePasswordResetWithSmsToken({
    challengeId: req.challengeId,
    phone: "9876543213",
    actionToken: verified.actionToken,
    newPassword: "NewPassword2026",
    nowMs: now + 20_000,
    env,
    skipDb: true,
    updatePassword: async (uid) => {
      updatedUserId = uid;
      return { ok: true };
    },
  });
  assert.equal(reset.ok, true);
  assert.equal(updatedUserId, "user-fp-1");

  // Second reset with same token is blocked
  const resetReplay = await smsOtp.completePasswordResetWithSmsToken({
    challengeId: req.challengeId,
    phone: "9876543213",
    actionToken: verified.actionToken,
    newPassword: "AnotherPassword2026",
    nowMs: now + 25_000,
    env,
    skipDb: true,
    updatePassword: async () => ({ ok: true }),
  });
  assert.equal(resetReplay.ok, false);

  // Expiry check on login OTP
  const loginReq = await smsOtp.requestSmsOtp({
    purpose: "login",
    phone: "9876543214",
    nowMs: now,
    resolveAccount: async (norm) => ({
      userId: "user-login-1",
      normalizedPhone: norm,
      phoneConfirmed: true,
      isActive: true,
    }),
    dispatchOverrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  assert.equal(loginReq.ok, true);

  const expiredVerify = await smsOtp.verifySmsOtp({
    challengeId: loginReq.challengeId,
    purpose: "login",
    phone: "9876543214",
    otp: capturedOtp,
    nowMs: now + smsOtp.SMS_OTP_TTL_MS + 1_000,
    env,
    skipDb: true,
  });
  assert.equal(expiredVerify.ok, false);
  assert.match(String(expiredVerify.error), /expired/i);

  // Max attempts lockout check (5 wrong attempts)
  const lockReq = await smsOtp.requestSmsOtp({
    purpose: "login",
    phone: "9876543215",
    nowMs: now,
    resolveAccount: async (norm) => ({
      userId: "user-login-2",
      normalizedPhone: norm,
      phoneConfirmed: true,
      isActive: true,
    }),
    dispatchOverrides: {
      env,
      fetchImpl: mockFetch,
      featureControlsOverride: buildEnabledControls(),
      skipDbLookup: true,
      skipDbLog: true,
    },
  });
  const wrongCode = capturedOtp === "999999" ? "888888" : "999999";
  for (let i = 1; i <= 5; i += 1) {
    const attempt = await smsOtp.verifySmsOtp({
      challengeId: lockReq.challengeId,
      purpose: "login",
      phone: "9876543215",
      otp: wrongCode,
      nowMs: now + i * 1000,
      env,
      skipDb: true,
    });
    assert.equal(attempt.ok, false);
  }
  const lockedAttempt = await smsOtp.verifySmsOtp({
    challengeId: lockReq.challengeId,
    purpose: "login",
    phone: "9876543215",
    otp: capturedOtp,
    nowMs: now + 10_000,
    env,
    skipDb: true,
  });
  assert.equal(lockedAttempt.ok, false);
  assert.equal(lockedAttempt.remainingAttempts, 0);
});

// ============================================================================
// 6. SECURITY & INVARIANT CHECKS (NO CLIENT SECRETS, 46 CONTROLS PRESERVED)
// ============================================================================

test("Security invariants: zero SMS secrets in client bundles, honest provider status, 46 feature controls intact", () => {
  assert.equal(featureControls.FEATURE_CONTROL_DEFINITIONS.length, 46);

  const unconfiguredStatus = notifications.getNotificationProviderStatus({
    MSGINFO_API_KEY: "whatsapp-only-key",
  });
  assert.equal(unconfiguredStatus.smsConfigured, false);
  assert.equal(unconfiguredStatus.whatsappConfigured, true);

  const configuredStatus = notifications.getNotificationProviderStatus(
    buildFullMockSmsEnv()
  );
  assert.equal(configuredStatus.smsConfigured, true);
  assert.equal(configuredStatus.smsDltConfigured, true);
  assert.equal(configuredStatus.smsDeliveryConfirmationAvailable, false);

  // Scan client components & app client pages for forbidden SMS/WhatsApp secret env strings
  const scanDirs = [path.join(ROOT, "components"), path.join(ROOT, "app")];
  const forbidden = ["MSGINFO_SMS_API_KEY", "NEXT_PUBLIC_MSGINFO"];

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "api") continue; // server-only API routes
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        for (const token of forbidden) {
          assert.ok(
            !text.includes(token),
            `Forbidden secret reference "${token}" found in client-side file: ${full}`
          );
        }
      }
    }
  }

  for (const d of scanDirs) walk(d);
});
