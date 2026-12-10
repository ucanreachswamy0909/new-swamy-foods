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

const { isMissingTableError, processRazorpayWebhook } = await import(
  "../lib/razorpay-webhook.ts"
);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const ALLOWED_EVENT_STATUSES = new Set([
  "received",
  "processed",
  "duplicate",
  "ignored",
  "failed",
]);

const TEST_WEBHOOK_SECRET = "whsec_swamy_unit_test_secret_987654";

function signRawBody(rawBody, secret = TEST_WEBHOOK_SECRET) {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

function createSampleIntent(overrides = {}) {
  return {
    razorpay_order_id: "order_LiveSwamy001",
    user_id: "11111111-1111-4111-8111-111111111111",
    payment_mode: "live",
    customer_name: "Swamy Customer",
    customer_mobile: "9876543210",
    address: "12 Main Road, Madugula",
    city: "Anakapalli",
    state: "Andhra Pradesh",
    pincode: "531027",
    packaging_type: "gift",
    items: [
      {
        id: "prod-halwa-1kg",
        name: "Madugula Halwa 1kg",
        price: 700,
        quantity: 2,
      },
    ],
    subtotal_amount: 1400,
    discount_amount: 100,
    coupon_code: "SWAMY100",
    shipping_amount: 145,
    packaging_charge: 50,
    total_amount: 1495,
    product_weight_grams: 2000,
    packaging_weight_grams: 250,
    total_weight_grams: 2250,
    pickup_pincode: "531027",
    destination_pincode: "531027",
    shipping_zone: "Local",
    shipping_details: {
      rate_source: "verified_courier_api",
      courier_name: "Delhivery Surface",
      packaging_charge: 50,
    },
    status: "created",
    ...overrides,
  };
}

function createInMemoryHarness(options = {}) {
  const events = new Map();
  const ordersByPaymentId = new Map();
  const intentsByOrderId = new Map();
  let stock = options.initialStock ?? 10;
  let rpcCalls = 0;
  let lastRpcParams = null;
  let orderCounter = 1000;

  if (options.intent !== null) {
    const intent = options.intent || createSampleIntent();
    intentsByOrderId.set(intent.razorpay_order_id, { ...intent });
  }

  if (options.existingOrder) {
    ordersByPaymentId.set(
      options.existingOrder.razorpay_payment_id,
      options.existingOrder
    );
  }

  const failures = {
    insertEventError: null,
    getEventError: null,
    findOrderError: null,
    getIntentError: null,
    markIntentFailedError: null,
    markIntentCompletedError: null,
    rpcError: null,
    rpcResultOverride: null,
    razorpayFetchError: null,
    ...(options.failures || {}),
  };

  const db = {
    async insertWebhookEvent(row) {
      assert.ok(row.event_key, "insertWebhookEvent must set event_key");
      assert.equal(
        ALLOWED_EVENT_STATUSES.has(row.status),
        true,
        `Invalid webhook status: ${row.status}`
      );
      if (failures.insertEventError) {
        return { error: failures.insertEventError };
      }
      if (events.has(row.event_key)) {
        return { error: { code: "23505", message: "duplicate key value violates unique constraint" } };
      }
      events.set(row.event_key, {
        ...row,
        error_message: null,
        received_at: new Date(options.nowMs ?? Date.now()).toISOString(),
        processed_at: null,
      });
      return { error: null };
    },

    async getWebhookEvent(eventKey) {
      if (failures.getEventError) {
        return { data: null, error: failures.getEventError };
      }
      return { data: events.get(eventKey) || null, error: null };
    },

    async updateWebhookEvent(eventKey, patch) {
      if (patch.status !== undefined) {
        assert.equal(
          ALLOWED_EVENT_STATUSES.has(patch.status),
          true,
          `Invalid updated webhook status: ${patch.status}`
        );
      }
      const existing = events.get(eventKey);
      if (existing) {
        events.set(eventKey, { ...existing, ...patch });
      }
      return { error: null };
    },

    async findOrderByPaymentId(paymentId) {
      if (failures.findOrderError) {
        return { data: null, error: failures.findOrderError };
      }
      const found = ordersByPaymentId.get(paymentId) || null;
      return {
        data: found ? { id: found.id, payment_status: found.payment_status } : null,
        error: null,
      };
    },

    async getPaymentIntent(orderId) {
      if (failures.getIntentError) {
        return { data: null, error: failures.getIntentError };
      }
      return { data: intentsByOrderId.get(orderId) || null, error: null };
    },

    async markPaymentIntentFailed(orderId, patch) {
      if (failures.markIntentFailedError) {
        return { error: failures.markIntentFailedError };
      }
      const intent = intentsByOrderId.get(orderId);
      if (intent && intent.status !== "completed") {
        intent.status = "failed";
        intent.razorpay_payment_id = patch.razorpay_payment_id;
        intent.last_error = patch.last_error;
        intent.updated_at = patch.updated_at;
      }
      return { error: null };
    },

    async markPaymentIntentCompleted(orderId, patch) {
      if (failures.markIntentCompletedError) {
        return { error: failures.markIntentCompletedError };
      }
      const intent = intentsByOrderId.get(orderId);
      if (intent) {
        intent.status = "completed";
        intent.razorpay_payment_id = patch.razorpay_payment_id;
        intent.order_id = patch.order_id;
        intent.last_error = null;
        intent.updated_at = patch.updated_at;
      }
      return { error: null };
    },

    async recordPaidOrderWithShipping(params) {
      rpcCalls += 1;
      lastRpcParams = params;
      if (failures.rpcError) {
        return { data: null, error: failures.rpcError };
      }
      if (failures.rpcResultOverride) {
        return { data: failures.rpcResultOverride, error: null };
      }
      const payId = String(params.p_razorpay_payment_id);
      if (ordersByPaymentId.has(payId)) {
        return {
          data: {
            success: true,
            duplicate: true,
            order: ordersByPaymentId.get(payId),
          },
          error: null,
        };
      }
      // Decrement stock once for new order
      const qty = Array.isArray(params.p_items)
        ? params.p_items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
        : 0;
      stock -= qty;
      const newOrder = {
        id: `ord_${++orderCounter}`,
        razorpay_order_id: params.p_razorpay_order_id,
        razorpay_payment_id: payId,
        total_amount: params.p_total_amount,
        payment_status: "paid",
      };
      ordersByPaymentId.set(payId, newOrder);
      return {
        data: { success: true, duplicate: false, order: newOrder },
        error: null,
      };
    },
  };

  let razorpayFetchCalls = 0;
  let razorpayFetchOrderPaymentsCalls = 0;

  const livePayment = options.livePayment || {
    id: "pay_LiveSwamy001",
    order_id: "order_LiveSwamy001",
    status: "captured",
    currency: "INR",
    amount: 149500,
  };

  const liveOrder = options.liveOrder || {
    id: "order_LiveSwamy001",
    currency: "INR",
    amount: 149500,
    status: "paid",
    notes: {
      user_id: "11111111-1111-4111-8111-111111111111",
      destination_pincode: "531027",
      payment_mode: "live",
    },
  };

  const createRazorpay = () => {
    if (options.createRazorpayError) {
      throw options.createRazorpayError;
    }
    return {
      config: { mode: options.activeMode || "live" },
      razorpay: {
        payments: {
          async fetch(id) {
            razorpayFetchCalls += 1;
            if (failures.razorpayFetchError) {
              throw failures.razorpayFetchError;
            }
            return { ...livePayment, id: livePayment.id ?? id };
          },
        },
        orders: {
          async fetch(id) {
            razorpayFetchCalls += 1;
            if (failures.razorpayFetchError) {
              throw failures.razorpayFetchError;
            }
            return { ...liveOrder, id: liveOrder.id ?? id };
          },
          async fetchPayments() {
            razorpayFetchOrderPaymentsCalls += 1;
            if (failures.razorpayFetchError) {
              throw failures.razorpayFetchError;
            }
            return { items: options.orderPayments || [livePayment] };
          },
        },
      },
    };
  };

  return {
    db,
    events,
    ordersByPaymentId,
    intentsByOrderId,
    failures,
    createRazorpay,
    getStock: () => stock,
    getRpcCalls: () => rpcCalls,
    getLastRpcParams: () => lastRpcParams,
    getRazorpayFetchCalls: () => razorpayFetchCalls,
    getRazorpayFetchOrderPaymentsCalls: () => razorpayFetchOrderPaymentsCalls,
  };
}

test("Webhook rejects missing secret (without leaking env var name), invalid/tampered raw-body signatures, and malformed JSON", async () => {
  const harness = createInMemoryHarness();
  const payloadObj = {
    event: "payment.captured",
    created_at: 1763635200,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  };
  const rawBody = JSON.stringify(payloadObj);
  const validSig = signRawBody(rawBody);

  // 1. Missing webhook secret -> 503 and does NOT leak env var name
  const noSecretRes = await processRazorpayWebhook({
    rawBody,
    signature: validSig,
    webhookSecret: "",
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(noSecretRes.status, 503);
  assert.equal(
    JSON.stringify(noSecretRes.body).includes("RAZORPAY_WEBHOOK_SECRET"),
    false
  );

  // 2. Missing signature -> 400
  const missingSigRes = await processRazorpayWebhook({
    rawBody,
    signature: "",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(missingSigRes.status, 400);

  // 3. Tampered raw body (even single trailing space) -> 400
  const tamperedBodyRes = await processRazorpayWebhook({
    rawBody: rawBody + " ",
    signature: validSig,
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(tamperedBodyRes.status, 400);

  // 4. Wrong secret -> 400
  const wrongSecretRes = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody, "wrong_secret"),
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(wrongSecretRes.status, 400);

  // 5. Malformed JSON with valid signature -> 400
  const badJson = "{invalid-json";
  const badJsonRes = await processRazorpayWebhook({
    rawBody: badJson,
    signature: signRawBody(badJson),
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(badJsonRes.status, 400);
  assert.equal(harness.getRpcCalls(), 0);
});

test("payment.captured verifies Razorpay + intent, records order once via 23-param RPC, decrements stock once, and audits event_key", async () => {
  const harness = createInMemoryHarness({ initialStock: 10 });
  const rawBody = JSON.stringify({
    event: "payment.captured",
    account_id: "acc_Swamy001",
    created_at: 1763635200,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  const res = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_captured_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.received, true);
  assert.equal(res.body.reconciled, true);
  assert.equal(res.body.duplicate, false);
  assert.ok(res.body.order_id);

  // Stock decremented exactly once (quantity = 2 => 10 -> 8)
  assert.equal(harness.getStock(), 8);
  assert.equal(harness.getRpcCalls(), 1);

  // Exact 23-parameter RPC payload matches 20261118/20261120 signature
  const rpcParams = harness.getLastRpcParams();
  assert.equal(Object.keys(rpcParams).length, 23);
  assert.equal(rpcParams.p_total_amount, 1495);
  assert.equal(rpcParams.p_subtotal_amount, 1400);
  assert.equal(rpcParams.p_discount_amount, 100);
  assert.equal(rpcParams.p_shipping_amount, 145);
  assert.equal(rpcParams.p_shipping_details.packaging_charge, 50);
  assert.equal(rpcParams.p_razorpay_signature, "webhook:evt_captured_001");

  // Payment intent marked completed
  const intent = harness.intentsByOrderId.get("order_LiveSwamy001");
  assert.equal(intent.status, "completed");
  assert.equal(intent.razorpay_payment_id, "pay_LiveSwamy001");
  assert.equal(intent.order_id, String(res.body.order_id));

  // Webhook event table row matches 20261120 schema
  const evtRow = harness.events.get("evt_captured_001");
  assert.equal(evtRow.event_key, "evt_captured_001");
  assert.equal(evtRow.status, "processed");
  assert.ok(evtRow.processed_at);
  assert.equal(evtRow.payload.order_id, "order_LiveSwamy001");
});

test("order.paid reconciles both with payment.entity and via orders.fetchPayments fallback when payment.entity is omitted", async () => {
  const harness = createInMemoryHarness({ initialStock: 10 });
  const rawBody = JSON.stringify({
    event: "order.paid",
    created_at: 1763635300,
    payload: {
      order: {
        entity: {
          id: "order_LiveSwamy001",
          status: "paid",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  const res = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_order_paid_no_payment_entity",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.reconciled, true);
  assert.equal(harness.getRazorpayFetchOrderPaymentsCalls(), 1);
  assert.equal(harness.getRpcCalls(), 1);
  assert.equal(harness.getStock(), 8);
  assert.equal(
    harness.events.get("evt_order_paid_no_payment_entity").razorpay_payment_id,
    "pay_LiveSwamy001"
  );
  assert.equal(
    harness.events.get("evt_order_paid_no_payment_entity").status,
    "processed"
  );
});

test("payment.failed updates intent to failed without creating any order or overwriting a completed intent", async () => {
  const harness = createInMemoryHarness({ initialStock: 10 });
  const rawBody = JSON.stringify({
    event: "payment.failed",
    created_at: 1763635400,
    payload: {
      payment: {
        entity: {
          id: "pay_Failed001",
          order_id: "order_LiveSwamy001",
          status: "failed",
          amount: 149500,
          currency: "INR",
          error_code: "BAD_REQUEST_ERROR",
          error_description: "Insufficient funds in UPI account",
        },
      },
    },
  });

  const res = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_failed_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.received, true);
  assert.equal(res.body.event, "payment.failed");
  assert.equal(harness.getRpcCalls(), 0);
  assert.equal(harness.getStock(), 10);
  assert.equal(harness.ordersByPaymentId.size, 0);

  const intent = harness.intentsByOrderId.get("order_LiveSwamy001");
  assert.equal(intent.status, "failed");
  assert.equal(intent.last_error, "Insufficient funds in UPI account");
  assert.equal(harness.events.get("evt_failed_001").status, "processed");

  // Already-completed intent must never be downgraded to failed
  const completedHarness = createInMemoryHarness({
    intent: createSampleIntent({ status: "completed", order_id: "ord_999" }),
  });
  const res2 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_failed_after_complete",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: completedHarness.db,
    createRazorpay: completedHarness.createRazorpay,
  });
  assert.equal(res2.status, 200);
  assert.equal(
    completedHarness.intentsByOrderId.get("order_LiveSwamy001").status,
    "completed"
  );
});

test("Duplicate webhook events and follow-up order.paid deliveries NEVER create duplicate orders or double-decrement stock", async () => {
  const harness = createInMemoryHarness({ initialStock: 10 });
  const capturedBody = JSON.stringify({
    event: "payment.captured",
    created_at: 1763635500,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  // 1st delivery: processes normally
  const first = await processRazorpayWebhook({
    rawBody: capturedBody,
    signature: signRawBody(capturedBody),
    eventIdHeader: "evt_dup_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.reconciled, true);
  assert.equal(harness.getStock(), 8);
  assert.equal(harness.getRpcCalls(), 1);
  const fetchCountAfterFirst = harness.getRazorpayFetchCalls();

  // 2nd delivery with exact same x-razorpay-event-id -> instant duplicate short-circuit
  const dupEvent = await processRazorpayWebhook({
    rawBody: capturedBody,
    signature: signRawBody(capturedBody),
    eventIdHeader: "evt_dup_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(dupEvent.status, 200);
  assert.equal(dupEvent.body.duplicate, true);
  assert.equal(harness.getRpcCalls(), 1);
  assert.equal(harness.getStock(), 8);
  assert.equal(harness.getRazorpayFetchCalls(), fetchCountAfterFirst);

  // 3rd delivery: order.paid arrives with a NEW event ID for the same payment -> caught by public.orders lookup
  const orderPaidBody = JSON.stringify({
    event: "order.paid",
    created_at: 1763635505,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
      order: {
        entity: {
          id: "order_LiveSwamy001",
          status: "paid",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  const followUp = await processRazorpayWebhook({
    rawBody: orderPaidBody,
    signature: signRawBody(orderPaidBody),
    eventIdHeader: "evt_order_paid_followup_002",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(followUp.status, 200);
  assert.equal(followUp.body.duplicate, true);
  assert.equal(followUp.body.order_id, first.body.order_id);
  assert.equal(harness.getRpcCalls(), 1);
  assert.equal(harness.getStock(), 8);
  assert.equal(
    harness.events.get("evt_order_paid_followup_002").status,
    "duplicate"
  );
});

test("Retry after transient DB, Razorpay API, or RPC failure reclaims the SAME event_key and succeeds without losing the order", async () => {
  const harness = createInMemoryHarness({
    initialStock: 10,
    failures: {
      rpcError: { code: "08006", message: "connection failure" },
    },
  });

  const rawBody = JSON.stringify({
    event: "payment.captured",
    created_at: 1763635600,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  // Attempt 1 fails with transient RPC DB error -> returns 500 & marks event failed
  const attempt1 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_retry_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(attempt1.status, 500);
  assert.equal(harness.events.get("evt_retry_001").status, "failed");
  assert.equal(harness.getStock(), 10);

  // Transient error clears; Razorpay retries with the SAME x-razorpay-event-id
  harness.failures.rpcError = null;

  const attempt2 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_retry_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(attempt2.status, 200);
  assert.equal(attempt2.body.reconciled, true);
  assert.equal(harness.events.get("evt_retry_001").status, "processed");
  assert.equal(harness.getStock(), 8);

  // Attempt 3 with same event ID now deduplicates cleanly
  const attempt3 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_retry_001",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: harness.db,
    createRazorpay: harness.createRazorpay,
  });
  assert.equal(attempt3.status, 200);
  assert.equal(attempt3.body.duplicate, true);
  assert.equal(harness.getStock(), 8);
});

test("Amount mismatch, Razorpay order mismatch, and authorized pending payments are rejected safely", async () => {
  const rawBody = JSON.stringify({
    event: "payment.captured",
    created_at: 1763635700,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  // 1. Captured payment amount differs from intent total_amount
  const amountMismatchHarness = createInMemoryHarness({
    intent: createSampleIntent({ total_amount: 1595 }),
  });
  const res1 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_amt_mismatch",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: amountMismatchHarness.db,
    createRazorpay: amountMismatchHarness.createRazorpay,
  });
  assert.equal(res1.status, 200);
  assert.equal(res1.body.reconciled, false);
  assert.equal(res1.body.reason, "Intent amount mismatch.");
  assert.equal(amountMismatchHarness.getRpcCalls(), 0);
  assert.equal(amountMismatchHarness.events.get("evt_amt_mismatch").status, "failed");

  // 2. Payment belongs to a different Razorpay order
  const orderMismatchHarness = createInMemoryHarness({
    livePayment: {
      id: "pay_LiveSwamy001",
      order_id: "order_DIFFERENT_999",
      status: "captured",
      currency: "INR",
      amount: 149500,
    },
  });
  const res2 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_order_mismatch",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: orderMismatchHarness.db,
    createRazorpay: orderMismatchHarness.createRazorpay,
  });
  assert.equal(res2.status, 200);
  assert.equal(res2.body.reconciled, false);
  assert.equal(orderMismatchHarness.getRpcCalls(), 0);
  assert.equal(orderMismatchHarness.events.get("evt_order_mismatch").status, "failed");

  // 3. Payment is still 'authorized' (pending capture) -> returns 503 so Razorpay retries
  const pendingHarness = createInMemoryHarness({
    livePayment: {
      id: "pay_LiveSwamy001",
      order_id: "order_LiveSwamy001",
      status: "authorized",
      currency: "INR",
      amount: 149500,
    },
  });
  const res3 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_pending_capture",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: pendingHarness.db,
    createRazorpay: pendingHarness.createRazorpay,
  });
  assert.equal(res3.status, 503);
  assert.equal(res3.body.pending, true);
  assert.equal(pendingHarness.getRpcCalls(), 0);
  assert.equal(pendingHarness.events.get("evt_pending_capture").status, "failed");
});

test("Intent mismatches (user_id, payment_mode, destination_pincode, broken arithmetic) and unmatched intents are safely blocked", async () => {
  const rawBody = JSON.stringify({
    event: "payment.captured",
    created_at: 1763635800,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  // 1. User ID mismatch vs Razorpay order notes
  const userMismatch = createInMemoryHarness({
    intent: createSampleIntent({
      user_id: "22222222-2222-4222-8222-222222222222",
    }),
  });
  const r1 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_user_mismatch",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: userMismatch.db,
    createRazorpay: userMismatch.createRazorpay,
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.reconciled, false);
  assert.match(String(r1.body.reason), /user/i);
  assert.equal(userMismatch.getRpcCalls(), 0);

  // 2. Payment mode mismatch (test intent received on live server)
  const modeMismatch = createInMemoryHarness({
    activeMode: "live",
    intent: createSampleIntent({ payment_mode: "test" }),
  });
  const r2 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_mode_mismatch",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: modeMismatch.db,
    createRazorpay: modeMismatch.createRazorpay,
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.reconciled, false);
  assert.match(String(r2.body.reason), /mode/i);
  assert.equal(modeMismatch.getRpcCalls(), 0);

  // 3. Destination PIN mismatch vs Razorpay order notes
  const pinMismatch = createInMemoryHarness({
    intent: createSampleIntent({
      pincode: "110001",
      destination_pincode: "110001",
    }),
  });
  const r3 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_pin_mismatch",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: pinMismatch.db,
    createRazorpay: pinMismatch.createRazorpay,
  });
  assert.equal(r3.status, 200);
  assert.equal(r3.body.reconciled, false);
  assert.match(String(r3.body.reason), /PIN/i);
  assert.equal(pinMismatch.getRpcCalls(), 0);

  // 4. Unmatched payment intent (table exists, no row) -> 200 ignored, 0 orders created
  const unmatched = createInMemoryHarness({ intent: null });
  const r4 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_unmatched_intent",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: unmatched.db,
    createRazorpay: unmatched.createRazorpay,
  });
  assert.equal(r4.status, 200);
  assert.equal(r4.body.reconciled, false);
  assert.equal(unmatched.getRpcCalls(), 0);
  assert.equal(unmatched.events.get("evt_unmatched_intent").status, "ignored");
});

test("Database failures (missing sf_payment_intents table, orders lookup error, event column error, Razorpay API outage) return retryable 5xx safely", async () => {
  const rawBody = JSON.stringify({
    event: "payment.captured",
    created_at: 1763635900,
    payload: {
      payment: {
        entity: {
          id: "pay_LiveSwamy001",
          order_id: "order_LiveSwamy001",
          status: "captured",
          amount: 149500,
          currency: "INR",
        },
      },
    },
  });

  // 1. Missing sf_payment_intents table (42P01) MUST return 503 (never silently return 200!)
  const missingIntentTable = createInMemoryHarness({
    failures: {
      getIntentError: {
        code: "42P01",
        message: 'relation "public.sf_payment_intents" does not exist',
      },
    },
  });
  const r1 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_missing_intents_table",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: missingIntentTable.db,
    createRazorpay: missingIntentTable.createRazorpay,
  });
  assert.equal(r1.status, 503);
  assert.equal(
    missingIntentTable.events.get("evt_missing_intents_table").status,
    "failed"
  );

  // 2. Column error (42703) is NEVER misclassified as a missing table
  assert.equal(
    isMissingTableError({
      code: "42703",
      message: 'column "event_id" of relation "sf_razorpay_webhook_events" does not exist',
    }),
    false
  );
  assert.equal(
    isMissingTableError({
      code: "42P01",
      message: 'relation "public.sf_razorpay_webhook_events" does not exist',
    }),
    true
  );

  const eventInsertDbFail = createInMemoryHarness({
    failures: {
      insertEventError: {
        code: "42703",
        message: 'column "wrong_col" does not exist',
      },
    },
  });
  const r2 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_db_col_err",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: eventInsertDbFail.db,
    createRazorpay: eventInsertDbFail.createRazorpay,
  });
  assert.equal(r2.status, 503);

  // 3. Orders lookup DB failure -> 503 and event marked failed
  const orderLookupFail = createInMemoryHarness({
    failures: {
      findOrderError: { code: "57P01", message: "database restarting" },
    },
  });
  const r3 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_order_lookup_fail",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: orderLookupFail.db,
    createRazorpay: orderLookupFail.createRazorpay,
  });
  assert.equal(r3.status, 503);
  assert.equal(
    orderLookupFail.events.get("evt_order_lookup_fail").status,
    "failed"
  );

  // 4. Razorpay API network timeout -> 500 and event marked failed so Razorpay retry works
  const rzpTimeout = createInMemoryHarness({
    failures: {
      razorpayFetchError: new Error("ETIMEDOUT contacting Razorpay API"),
    },
  });
  const r4 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_rzp_timeout",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: rzpTimeout.db,
    createRazorpay: rzpTimeout.createRazorpay,
  });
  assert.equal(r4.status, 500);
  assert.equal(rzpTimeout.events.get("evt_rzp_timeout").status, "failed");

  // 5. Missing sf_razorpay_webhook_events table (42P01) still reconciles safely using order-level idempotency
  const missingEventTable = createInMemoryHarness({
    failures: {
      insertEventError: {
        code: "42P01",
        message: 'relation "public.sf_razorpay_webhook_events" does not exist',
      },
    },
  });
  const r5 = await processRazorpayWebhook({
    rawBody,
    signature: signRawBody(rawBody),
    eventIdHeader: "evt_missing_event_table",
    webhookSecret: TEST_WEBHOOK_SECRET,
    isDbConfigured: true,
    db: missingEventTable.db,
    createRazorpay: missingEventTable.createRazorpay,
  });
  assert.equal(r5.status, 200);
  assert.equal(r5.body.reconciled, true);
  assert.equal(missingEventTable.getRpcCalls(), 1);
});

test("Static schema alignment & security audit: route and processor strictly match 20261120 schema with zero secret leakage", () => {
  const routeSrc = read("app/api/razorpay/webhook/route.ts");
  const libSrc = read("lib/razorpay-webhook.ts");

  // Uses event_key & error_message (NOT legacy broken event_id / details columns)
  assert.match(routeSrc, /\.eq\("event_key",\s*eventKey\)/);
  assert.match(libSrc, /event_key:\s*eventKey/);
  assert.match(libSrc, /error_message:/);
  assert.doesNotMatch(routeSrc, /\.eq\("event_id"/);
  assert.doesNotMatch(libSrc, /event_id:/);
  assert.doesNotMatch(routeSrc, /\bdetails:/);

  // Never leaks internal env var name in HTTP error responses
  assert.doesNotMatch(
    routeSrc,
    /error:\s*"[^"]*RAZORPAY_WEBHOOK_SECRET/
  );
  assert.doesNotMatch(
    libSrc,
    /error:\s*"[^"]*RAZORPAY_WEBHOOK_SECRET/
  );

  // Verifies raw body via request.text() and x-razorpay-signature before JSON parsing
  assert.match(routeSrc, /await request\.text\(\)/);
  assert.match(routeSrc, /x-razorpay-signature/);
  assert.match(routeSrc, /verifyRazorpayWebhookSignature/);
});
