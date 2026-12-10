import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { register } from "node:module";

const ROOT = process.cwd();
const ROOT_URL = pathToFileURL(ROOT + path.sep).href;

register(
  `data:text/javascript,${encodeURIComponent(`
    const rootUrl = ${JSON.stringify(ROOT_URL)};
    export async function resolve(specifier, context, nextResolve) {
      let target = specifier;
      if (specifier.startsWith("@/")) {
        target = new URL(specifier.slice(2), rootUrl).href;
      }
      try {
        return await nextResolve(target, context);
      } catch (err) {
        if (
          err &&
          err.code === "ERR_MODULE_NOT_FOUND" &&
          !/\\.(mjs|cjs|js|ts|tsx|json)$/.test(target)
        ) {
          return nextResolve(target + ".ts", context);
        }
        throw err;
      }
    }
  `)}`
);

const {
  generateShiprocketLabel,
  cancelShiprocketShipment,
  sanitizeShiprocketLabelUrl,
  canCancelShiprocketShipmentStatus,
  verifyShipmentOrderRelationship,
} = await import("../lib/shiprocket.ts");

const {
  dispatchNotification,
  buildNotificationIdempotencyKey,
  resetNotificationDedupeCacheForTests,
} = await import("../lib/notifications.ts");

const {
  serializeSellerDeliverySummary,
  serializeSellerSuborder,
  buildSellerPackingSlip,
  findForbiddenSellerPayloadKeys,
} = await import("../lib/customer-privacy.ts");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ============================================================================
// TASK 1: ADMIN LIGHT/DARK THEME CONSISTENCY
// ============================================================================

test("Task 1: AdminMarketplacePolicyPanel, AdminPartnerActivityPanel, and DownloadInvoicePdfButton support dark theme with no window.alert", () => {
  const policyPanel = readRepoFile("components/admin/AdminMarketplacePolicyPanel.tsx");
  assert.match(policyPanel, /dark:bg-amber-950\/40/);
  assert.match(policyPanel, /dark:bg-red-950\/40/);
  assert.match(policyPanel, /dark:bg-emerald-950\/40/);
  assert.match(policyPanel, /dark:bg-emerald-900\/60/);
  assert.match(policyPanel, /dark:bg-\[#081510\] dark:text-\[#fff3dc\]/);

  const activityPanel = readRepoFile("components/admin/AdminPartnerActivityPanel.tsx");
  assert.match(activityPanel, /text-stone-900 placeholder:text-stone-400.*dark:text-stone-100/);

  const invoiceBtn = readRepoFile("components/admin/DownloadInvoicePdfButton.tsx");
  assert.doesNotMatch(invoiceBtn, /window\.alert/);
  assert.match(invoiceBtn, /role="alert"/);
  assert.match(invoiceBtn, /dark:bg-red-950\/50/);
});

// ============================================================================
// TASK 2: SHIPROCKET LABEL PDF GENERATION & SHIPMENT CANCELLATION (MOCKED)
// ============================================================================

test("Task 2: generateShiprocketLabel calls official endpoint and validates HTTPS label_url", async () => {
  let capturedUrl = "";
  let capturedBody = null;

  const mockFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(String(init?.body || "{}"));
    return new Response(
      JSON.stringify({
        label_created: 1,
        label_url: "https://kr-shipmultichannel-mum.s3.ap-south-1.amazonaws.com/labels/5544332.pdf",
        response: "Label has been created and uploaded successfully!",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const res = await generateShiprocketLabel(
    { shipmentId: "5544332" },
    { fetchImpl: mockFetch, tokenOverride: "mock-sr-token" }
  );

  assert.equal(res.ok, true);
  assert.equal(
    capturedUrl,
    "https://apiv2.shiprocket.in/v1/external/courier/generate/label"
  );
  assert.deepEqual(capturedBody, { shipment_id: [5544332] });
  assert.equal(
    res.data.labelUrl,
    "https://kr-shipmultichannel-mum.s3.ap-south-1.amazonaws.com/labels/5544332.pdf"
  );
  assert.equal(res.data.labelCreated, true);
});

test("Task 2: generateShiprocketLabel blocks unsafe/non-HTTPS/untrusted-host label URLs and handles API errors safely", async () => {
  // Sanitizer unit checks: protocol, private IPs, IPv6 link-local, untrusted public domains, userinfo, non-443 ports
  assert.equal(sanitizeShiprocketLabelUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeShiprocketLabelUrl("http://shiprocket.in/label.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://localhost/label.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://127.0.0.1/label.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://10.0.0.5/label.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://169.254.169.254/latest"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://[fe80::1]/label.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://evil-phishing.example/fake.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://shiprocket.in@evil.example/fake.pdf"), null);
  assert.equal(sanitizeShiprocketLabelUrl("https://shiprocket.in:8443/label.pdf"), null);
  assert.equal(
    sanitizeShiprocketLabelUrl("https://shiprocket.s3.ap-south-1.amazonaws.com/ok.pdf"),
    "https://shiprocket.s3.ap-south-1.amazonaws.com/ok.pdf"
  );
  assert.equal(
    sanitizeShiprocketLabelUrl("https://apiv2.shiprocket.in/labels/123.pdf"),
    "https://apiv2.shiprocket.in/labels/123.pdf"
  );

  // Unsafe URL returned by upstream API
  const unsafeRes = await generateShiprocketLabel(
    { shipmentId: "5544332" },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            label_created: 1,
            label_url: "javascript:alert(document.cookie)",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    }
  );
  assert.equal(unsafeRes.ok, false);
  assert.equal(unsafeRes.status, "api_error");

  // label_created === 0 (e.g. missing AWB)
  const notCreatedRes = await generateShiprocketLabel(
    { shipmentId: "5544332" },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            label_created: 0,
            response: "AWB not assigned for shipment",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    }
  );
  assert.equal(notCreatedRes.ok, false);
  assert.match(notCreatedRes.error, /AWB not assigned/i);

  // Unconfigured credentials
  const unconfiguredRes = await generateShiprocketLabel(
    { shipmentId: "5544332" },
    { env: {} }
  );
  assert.equal(unconfiguredRes.ok, false);
  assert.equal(unconfiguredRes.status, "unconfigured");
});

test("Task 2: cancelShiprocketShipment supports official order-ID cancel (200 JSON) and AWB cancel (204 No Content)", async () => {
  // 1. Order ID cancel (200 OK JSON)
  let orderCancelUrl = "";
  let orderCancelBody = null;
  const orderCancelRes = await cancelShiprocketShipment(
    { shiprocketOrderId: "9876543" },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async (url, init) => {
        orderCancelUrl = String(url);
        orderCancelBody = JSON.parse(String(init?.body || "{}"));
        return new Response(
          JSON.stringify({ message: "Order cancelled successfully." }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    }
  );
  assert.equal(orderCancelRes.ok, true);
  assert.equal(
    orderCancelUrl,
    "https://apiv2.shiprocket.in/v1/external/orders/cancel"
  );
  assert.deepEqual(orderCancelBody, { ids: [9876543] });
  assert.equal(orderCancelRes.data.cancelledBy, "order_id");

  // 2. AWB cancel (204 No Content empty body)
  let awbCancelUrl = "";
  let awbCancelBody = null;
  const awbCancelRes = await cancelShiprocketShipment(
    { awbCode: "SR99887766IN" },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async (url, init) => {
        awbCancelUrl = String(url);
        awbCancelBody = JSON.parse(String(init?.body || "{}"));
        return new Response(null, { status: 204 });
      },
    }
  );
  assert.equal(awbCancelRes.ok, true);
  assert.equal(
    awbCancelUrl,
    "https://apiv2.shiprocket.in/v1/external/orders/cancel/shipment/awbs"
  );
  assert.deepEqual(awbCancelBody, { awbs: ["SR99887766IN"] });
  assert.equal(awbCancelRes.data.cancelledBy, "awb");

  // 2b. When BOTH shiprocketOrderId and awbCode exist (cancelOrder: false), MUST call /cancel/shipment/awbs FIRST (not /orders/cancel)
  const bothCalls = [];
  const bothAwbOnly = await cancelShiprocketShipment(
    { shiprocketOrderId: "9876543", awbCode: "SR99887766IN", cancelOrder: false },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async (url) => {
        bothCalls.push(String(url));
        return new Response(null, { status: 204 });
      },
    }
  );
  assert.equal(bothAwbOnly.ok, true);
  assert.equal(bothAwbOnly.data.cancelledBy, "awb");
  assert.deepEqual(bothCalls, [
    "https://apiv2.shiprocket.in/v1/external/orders/cancel/shipment/awbs",
  ]);

  // 2c. When BOTH exist and cancelOrder: true, calls /cancel/shipment/awbs THEN /orders/cancel
  const bothOrderCalls = [];
  const bothAndOrder = await cancelShiprocketShipment(
    { shiprocketOrderId: "9876543", awbCode: "SR99887766IN", cancelOrder: true },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async (url) => {
        bothOrderCalls.push(String(url));
        return new Response(JSON.stringify({ message: "Cancelled" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    }
  );
  assert.equal(bothAndOrder.ok, true);
  assert.equal(bothAndOrder.data.cancelledBy, "awb_and_order");
  assert.deepEqual(bothOrderCalls, [
    "https://apiv2.shiprocket.in/v1/external/orders/cancel/shipment/awbs",
    "https://apiv2.shiprocket.in/v1/external/orders/cancel",
  ]);

  // 3. Missing both IDs rejected safely
  const missingRes = await cancelShiprocketShipment(
    {},
    { tokenOverride: "mock-sr-token" }
  );
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.status, "api_error");

  // 4. Upstream HTTP 422 handled safely
  const errRes = await cancelShiprocketShipment(
    { shiprocketOrderId: "9876543" },
    {
      tokenOverride: "mock-sr-token",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ message: "Shipment already picked up by courier." }),
          { status: 422, headers: { "Content-Type": "application/json" } }
        ),
    }
  );
  assert.equal(errRes.ok, false);
  assert.match(errRes.error, /picked up/i);
});

test("Task 2: Shiprocket status cancellation guards and order-shipment ownership checks block invalid transitions and tampering", () => {
  // Pre-dispatch statuses allowed
  assert.deepEqual(canCancelShiprocketShipmentStatus("created", "ready_to_ship"), {
    allowed: true,
    alreadyCancelled: false,
  });
  assert.deepEqual(canCancelShiprocketShipmentStatus("awb_assigned", "ready_to_ship"), {
    allowed: true,
    alreadyCancelled: false,
  });

  // Already cancelled is idempotent
  assert.deepEqual(canCancelShiprocketShipmentStatus("cancelled", "confirmed"), {
    allowed: true,
    alreadyCancelled: true,
  });

  // Post-dispatch statuses strictly blocked
  for (const status of ["shipped", "in_transit", "picked_up", "out_for_delivery", "delivered", "returned"]) {
    const check = canCancelShiprocketShipmentStatus(status, "shipped");
    assert.equal(check.allowed, false, `Expected "${status}" to block cancellation`);
  }

  // Delivered order blocks cancellation even if shipment status lagged
  assert.equal(canCancelShiprocketShipmentStatus("pickup_scheduled", "delivered").allowed, false);

  // Order-shipment relationship checks
  assert.equal(
    verifyShipmentOrderRelationship({
      expectedShipmentId: "5544332",
      expectedShiprocketOrderId: "9876543",
      expectedAwbCode: "SR12345",
      requestedShipmentId: "5544332",
      requestedShiprocketOrderId: "9876543",
      requestedAwbCode: "SR12345",
    }).ok,
    true
  );

  const badShipment = verifyShipmentOrderRelationship({
    expectedShipmentId: "5544332",
    requestedShipmentId: "9999999",
  });
  assert.equal(badShipment.ok, false);

  const badOrder = verifyShipmentOrderRelationship({
    expectedShiprocketOrderId: "9876543",
    requestedShiprocketOrderId: "1111111",
  });
  assert.equal(badOrder.ok, false);

  const badAwb = verifyShipmentOrderRelationship({
    expectedAwbCode: "SR12345",
    requestedAwbCode: "SR99999",
  });
  assert.equal(badAwb.ok, false);
});

test("Task 2: /api/admin/shipments enforces requireAdmin, in-flight lock, idempotency, dual audit logs, and Admin UI wires label & cancel safely", () => {
  const routeSrc = readRepoFile("app/api/admin/shipments/route.ts");
  assert.match(routeSrc, /requireAdmin\(request\)/);
  assert.match(routeSrc, /acquireInFlightLock/);
  assert.match(routeSrc, /action === "generate_label"/);
  assert.match(routeSrc, /action === "cancel_shipment"/);
  assert.match(routeSrc, /verifyShipmentOrderRelationship/);
  assert.match(routeSrc, /canCancelShiprocketShipmentStatus/);
  assert.match(routeSrc, /alreadyGenerated: true/);
  assert.match(routeSrc, /alreadyCancelled: true/);
  assert.match(routeSrc, /alreadyAssigned: true/);
  assert.match(routeSrc, /alreadyScheduled: true/);
  assert.match(routeSrc, /sf_order_events/);
  assert.match(routeSrc, /sf_audit_events/);
  assert.match(routeSrc, /shiprocket_label_generated/);
  assert.match(routeSrc, /shiprocket_shipment_cancelled/);

  const ordersUiSrc = readRepoFile("app/admin/orders/page.tsx");
  assert.match(ordersUiSrc, /"generate_label"/);
  assert.match(ordersUiSrc, /"cancel_shipment"/);
  assert.match(ordersUiSrc, /Generate Label PDF/);
  assert.match(ordersUiSrc, /Download Label PDF/);
  assert.match(ordersUiSrc, /Cancel Shipment/);
  assert.match(ordersUiSrc, /confirmCancelOrderId/);
  assert.doesNotMatch(ordersUiSrc, /window\.confirm/);
});

// ============================================================================
// TASK 3: EMAIL NOTIFICATION DUPLICATE PREVENTION, RETRIES & EVENT COVERAGE
// ============================================================================

test("Task 3: dispatchNotification sends with Idempotency-Key and prevents duplicate sends for the same key", async () => {
  resetNotificationDedupeCacheForTests();
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers || {}, body: JSON.parse(String(init?.body || "{}")) });
    return new Response(JSON.stringify({ id: "re_msg_1001" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const env = {
    RESEND_API_KEY: "re_test_mock_key",
    NOTIFICATION_FROM_EMAIL: "orders@swamyfoods.co.in",
  };
  const controls = {
    notifications_email_enabled: true,
    notify_order_confirmation: true,
  };

  const first = await dispatchNotification({
    eventType: "order_confirmed",
    orderId: "ORD-777",
    recipientEmail: "customer@example.com",
    subject: "Order #ORD-777 Confirmed",
    bodyText: "Thank you for your order.",
    fetchImpl: mockFetch,
    env,
    featureControlsOverride: controls,
    skipDbLookup: true,
    skipDbLog: true,
  });

  assert.equal(first.status, "sent");
  assert.equal(first.provider, "resend");
  assert.equal(first.providerMessageId, "re_msg_1001");
  assert.equal(first.attempts, 1);
  assert.equal(first.idempotencyKey, "order_confirmed:ORD-777");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["Idempotency-Key"], "order_confirmed:ORD-777");

  // Second call with same order_confirmed + orderId must be skipped as duplicate
  const second = await dispatchNotification({
    eventType: "order_confirmed",
    orderId: "ORD-777",
    recipientEmail: "customer@example.com",
    subject: "Order #ORD-777 Confirmed",
    bodyText: "Thank you for your order.",
    fetchImpl: mockFetch,
    env,
    featureControlsOverride: controls,
    skipDbLookup: true,
    skipDbLog: true,
  });

  assert.equal(second.status, "skipped_duplicate");
  assert.equal(second.duplicate, true);
  assert.equal(second.attempts, 0);
  assert.equal(calls.length, 1);

  // Concurrent duplicate calls with the same idempotencyKey must invoke Resend ONLY ONCE
  let concurrentCalls = 0;
  const slowFetch = async () => {
    concurrentCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return new Response(JSON.stringify({ id: "re_msg_concurrent" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const [c1, c2] = await Promise.all([
    dispatchNotification({
      eventType: "order_confirmed",
      orderId: "ORD-RACE-1",
      recipientEmail: "customer@example.com",
      subject: "Race Test",
      bodyText: "Body",
      fetchImpl: slowFetch,
      env,
      featureControlsOverride: controls,
      skipDbLookup: true,
      skipDbLog: true,
    }),
    dispatchNotification({
      eventType: "order_confirmed",
      orderId: "ORD-RACE-1",
      recipientEmail: "customer@example.com",
      subject: "Race Test",
      bodyText: "Body",
      fetchImpl: slowFetch,
      env,
      featureControlsOverride: controls,
      skipDbLookup: true,
      skipDbLog: true,
    }),
  ]);
  const statuses = [c1.status, c2.status].sort();
  assert.deepEqual(statuses, ["sent", "skipped_duplicate"]);
  assert.equal(concurrentCalls, 1);
});

test("Task 3: dispatchNotification retries transient 503/429 failures safely and does NOT retry 400 client errors", async () => {
  resetNotificationDedupeCacheForTests();
  const env = {
    RESEND_API_KEY: "re_test_mock_key",
    NOTIFICATION_FROM_EMAIL: "orders@swamyfoods.co.in",
  };
  const controls = {
    notifications_email_enabled: true,
    notify_shipment_updates: true,
  };

  // Transient 503 followed by 200 OK
  let transientCalls = 0;
  const seenKeys = [];
  const retryRes = await dispatchNotification({
    eventType: "order_shipped",
    orderId: "ORD-888",
    idempotencyKey: "order_shipped:ORD-888:AWB001",
    recipientEmail: "buyer@example.com",
    subject: "Order Dispatched",
    bodyText: "AWB001",
    maxRetries: 2,
    retryDelayMs: 1,
    env,
    featureControlsOverride: controls,
    skipDbLookup: true,
    skipDbLog: true,
    fetchImpl: async (_url, init) => {
      transientCalls += 1;
      seenKeys.push(init?.headers?.["Idempotency-Key"]);
      if (transientCalls === 1) {
        return new Response(JSON.stringify({ message: "Upstream temporary outage" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: "re_msg_retry_ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  assert.equal(retryRes.status, "sent");
  assert.equal(retryRes.attempts, 2);
  assert.equal(transientCalls, 2);
  assert.deepEqual(seenKeys, [
    "order_shipped:ORD-888:AWB001",
    "order_shipped:ORD-888:AWB001",
  ]);

  // Permanent 400 error must NOT retry
  let badReqCalls = 0;
  const badReqRes = await dispatchNotification({
    eventType: "order_shipped",
    orderId: "ORD-889",
    idempotencyKey: "order_shipped:ORD-889:AWB002",
    recipientEmail: "invalid-email",
    subject: "Order Dispatched",
    bodyText: "AWB002",
    maxRetries: 2,
    retryDelayMs: 1,
    env,
    featureControlsOverride: controls,
    skipDbLookup: true,
    skipDbLog: true,
    fetchImpl: async () => {
      badReqCalls += 1;
      return new Response(JSON.stringify({ message: "Invalid recipient address" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  assert.equal(badReqRes.status, "failed");
  assert.equal(badReqRes.attempts, 1);
  assert.equal(badReqCalls, 1);

  // Disabled control skips cleanly without calling Resend
  let disabledCalls = 0;
  const disabledRes = await dispatchNotification({
    eventType: "order_shipped",
    orderId: "ORD-890",
    recipientEmail: "buyer@example.com",
    subject: "Order Dispatched",
    bodyText: "AWB003",
    env,
    featureControlsOverride: {
      notifications_email_enabled: true,
      notify_shipment_updates: false,
    },
    skipDbLookup: true,
    skipDbLog: true,
    fetchImpl: async () => {
      disabledCalls += 1;
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(disabledRes.status, "skipped_disabled");
  assert.equal(disabledCalls, 0);

  // Idempotency key builder deterministic behavior
  assert.equal(
    buildNotificationIdempotencyKey({ eventType: "order_delivered", orderId: 42 }),
    "order_delivered:42"
  );
});

test("Task 3: All 7 email notification lifecycle triggers are wired across the codebase", () => {
  // 1. Registration
  assert.match(readRepoFile("app/register/page.tsx"), /auth\.signUp/);
  // 2. Password reset
  assert.match(readRepoFile("app/forgot-password/page.tsx"), /resetPasswordForEmail/);
  // 3. Order & Payment confirmation (checkout + webhook reconciliation)
  assert.match(readRepoFile("app/api/orders/route.ts"), /eventType:\s*"order_confirmed"/);
  assert.match(readRepoFile("app/api/razorpay/webhook/route.ts"), /eventType:\s*"order_confirmed"/);
  assert.match(readRepoFile("app/api/razorpay/webhook/route.ts"), /eventType:\s*"refund_processed"/);
  // 4. Shipment dispatch
  assert.match(readRepoFile("app/api/admin/shipments/route.ts"), /eventType:\s*"order_shipped"/);
  // 5. Delivery confirmation
  assert.match(readRepoFile("app/api/admin/shipments/route.ts"), /eventType:\s*"order_delivered"/);
  // 6. Cancellation & Refund
  assert.match(readRepoFile("app/api/orders/cancel/route.ts"), /"refund_initiated"/);
  assert.match(readRepoFile("app/api/orders/cancel/route.ts"), /"order_cancelled"/);
  // 7. Seller notifications
  assert.match(readRepoFile("app/api/partner/register/route.ts"), /"partner_application_submitted"/);
  assert.match(readRepoFile("app/api/admin/partners/route.ts"), /"partner_approved"/);
  assert.match(readRepoFile("app/api/admin/partners/route.ts"), /"partner_suspended"/);
  // 8. Admin payment failure alerts route strictly to ADMIN_ALERT_EMAIL (never customer email)
  const ordersRouteSrc = readRepoFile("app/api/orders/route.ts");
  assert.match(ordersRouteSrc, /ADMIN_ALERT_EMAIL/);
  assert.match(ordersRouteSrc, /recipientEmail:\s*autoRefund\.ok\s*\?\s*user\.email \|\| null\s*:\s*adminAlertEmail/);
  // 9. Cancelled shipments cannot sync tracking
  assert.match(readRepoFile("app/api/admin/shipments/route.ts"), /Cannot sync live tracking for a cancelled shipment/);
  assert.match(readRepoFile("app/api/orders/track/route.ts"), /isCancelledShipment/);
});

// ============================================================================
// TASK 4: CUSTOMER & SELLER PRIVACY AUDIT (MOCKED FIXTURES, ZERO PROD WRITES)
// ============================================================================

test("Task 4: Seller A cannot access Seller B suborders and Seller serializers strip all customer PII", () => {
  const sellerA = "seller-uuid-A";

  // Verify /api/partner/orders enforces strict seller_user_id ownership isolation for GET & PATCH
  const partnerOrdersSrc = readRepoFile("app/api/partner/orders/route.ts");
  assert.match(partnerOrdersSrc, /\.eq\("seller_user_id",\s*partnerUserId\)/);
  assert.match(partnerOrdersSrc, /\.eq\("seller_user_id",\s*auth\.user\.id\)/);
  assert.match(partnerOrdersSrc, /partner_unauthorized_order_access/);

  // Full raw customer order fixture with sensitive PII
  const rawOrderWithPii = {
    id: "ORD-9001",
    user_id: "cust-uuid-123",
    customer_name: "Lakshmi Narayana",
    customer_mobile: "9876543210",
    customer_email: "lakshmi.private@example.com",
    email: "lakshmi.private@example.com",
    address: "Flat 402, Jubilee Hills Road 10",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "500033",
    razorpay_payment_id: "pay_Secret12345",
    razorpay_order_id: "order_Secret999",
    total_amount: 1450,
  };

  const deliverySummary = serializeSellerDeliverySummary({
    parentOrder: rawOrderWithPii,
    fulfillmentStatus: "confirmed",
  });
  assert.ok(deliverySummary, "Expected non-null delivery summary");
  const serializedStr = JSON.stringify(deliverySummary);

  assert.equal(serializedStr.includes("9876543210"), false, "Raw phone must NEVER appear in seller delivery summary");
  assert.equal(serializedStr.includes("lakshmi.private@example.com"), false, "Customer email must NEVER appear in seller delivery summary");
  assert.equal(serializedStr.includes("Flat 402"), false, "Street address must NEVER appear in seller delivery summary");
  assert.equal(serializedStr.includes("pay_Secret12345"), false, "Payment ID must NEVER appear in seller delivery summary");
  assert.equal(serializedStr.includes("cust-uuid-123"), false, "Customer user_id must NEVER appear in seller delivery summary");
  assert.equal(deliverySummary.city, "Hyderabad");
  assert.equal(deliverySummary.pincode, "500033");
  assert.deepEqual(findForbiddenSellerPayloadKeys(deliverySummary), []);

  const safeSuborder = serializeSellerSuborder(
    {
      id: "sub-1",
      order_id: "ORD-9001",
      seller_user_id: sellerA,
      seller_name: "Madugula Sweets",
      items: [{ id: "p1", name: "Halwa 500g", quantity: 2, price: 450 }],
      subtotal_amount: 900,
      commission_rate_pct: 10,
      commission_amount: 90,
      net_seller_payable: 810,
      settlement_status: "pending",
      fulfillment_status: "confirmed",
      created_at: "2026-12-07T00:00:00Z",
      updated_at: "2026-12-07T00:00:00Z",
      // Attempted leaked PII keys on raw row
      customer_mobile: "9876543210",
      customer_email: "lakshmi.private@example.com",
      user_id: "cust-uuid-123",
    },
    deliverySummary
  );

  const suborderJson = JSON.stringify(safeSuborder);
  assert.equal(suborderJson.includes("9876543210"), false);
  assert.equal(suborderJson.includes("lakshmi.private@example.com"), false);
  assert.equal(suborderJson.includes("cust-uuid-123"), false);
  assert.deepEqual(findForbiddenSellerPayloadKeys(safeSuborder), []);

  const packingSlip = buildSellerPackingSlip(safeSuborder);
  const slipJson = JSON.stringify(packingSlip);
  assert.equal(slipJson.includes("9876543210"), false);
  assert.equal(slipJson.includes("lakshmi.private@example.com"), false);
  assert.equal(slipJson.includes("Flat 402"), false);
});

test("Task 4: Suspended sellers are blocked across all 7 partner/seller endpoints and customer/admin isolation holds", () => {
  const partnerRoutes = [
    "app/api/partner/dashboard/route.ts",
    "app/api/partner/orders/route.ts",
    "app/api/partner/alerts/route.ts",
    "app/api/partner/notifications/route.ts",
    "app/api/partner/documents/route.ts",
    "app/api/partner/price-submissions/route.ts",
    "app/api/seller/categories/route.ts",
  ];

  const sharedAuthSrc = readRepoFile("lib/sf-admin-auth.ts");
  assert.match(sharedAuthSrc, /from\("sf_partners"\)/);
  assert.match(sharedAuthSrc, /"suspended"/);
  assert.match(sharedAuthSrc, /allow_login === false/);
  assert.match(sharedAuthSrc, /pStatus !== "approved"/);

  for (const route of partnerRoutes) {
    const src = readRepoFile(route);
    assert.match(
      src,
      /(suspended|status\s*!==\s*"approved"|allow_login\s*===\s*false|verifyApprovedPartnerRecord)/i,
      `${route} must enforce active/non-suspended seller check`
    );
    assert.match(src, /(403|check\.status|partnerCheck\.status)/, `${route} must reject suspended/unauthorized sellers with 403`);
  }

  // Customer A cannot access Customer B orders in /api/orders, /api/orders/track, /api/orders/cancel
  const ordersSrc = readRepoFile("app/api/orders/route.ts");
  assert.match(ordersSrc, /\.eq\("user_id",\s*user\.id\)/);

  const trackSrc = readRepoFile("app/api/orders/track/route.ts");
  assert.match(trackSrc, /String\(order\.user_id \|\| ""\) !== user\.id/);
  assert.match(trackSrc, /status:\s*403/);

  const cancelSrc = readRepoFile("app/api/orders/cancel/route.ts");
  assert.match(cancelSrc, /user\.id/);
  assert.match(cancelSrc, /status:\s*403/);

  // Admin-only APIs strictly enforce requireAdmin
  const adminRoutes = [
    "app/api/admin/shipments/route.ts",
    "app/api/admin/partners/route.ts",
    "app/api/admin/order-alerts/route.ts",
    "app/api/admin/refunds/route.ts",
    "app/api/admin/controls/route.ts",
    "app/api/admin/marketplace-controls/route.ts",
    "app/api/admin/settlements/route.ts",
    "app/api/admin/settings/route.ts",
  ];
  for (const route of adminRoutes) {
    const src = readRepoFile(route);
    assert.match(src, /requireAdmin\(/, `${route} must enforce requireAdmin()`);
  }
});
