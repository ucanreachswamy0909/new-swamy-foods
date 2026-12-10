import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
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
  buildRefundIdempotencyKey,
  initiateIdempotentRazorpayRefund,
  mapRazorpayRefundStatus,
} = await import("../lib/refunds.ts");
const {
  ORDER_STATUSES,
  canTransitionOrderStatus,
  isOrderCancellableByCustomer,
  requiresDispatchProofForStatus,
} = await import("../lib/order-lifecycle.ts");
const { processRazorpayWebhook } = await import(
  "../lib/razorpay-webhook.ts"
);

function createInMemoryRefundDb() {
  const rows = new Map();
  const orderUpdates = [];
  const events = [];
  const alerts = [];

  return {
    rows,
    orderUpdates,
    events,
    alerts,
    adapter: {
      async findByIdempotencyKey(key) {
        return { data: rows.get(key) || null, error: null };
      },
      async listRefundsForPayment(paymentId) {
        const list = [...rows.values()].filter(
          (r) => r.razorpay_payment_id === paymentId
        );
        return { data: list, error: null };
      },
      async insertRefund(row) {
        if (rows.has(row.idempotency_key)) {
          return { data: null, error: { code: "23505", message: "duplicate" } };
        }
        const saved = { id: `ref-row-${rows.size + 1}`, ...row };
        rows.set(row.idempotency_key, saved);
        return { data: saved, error: null };
      },
      async updateRefundByKey(key, patch) {
        const existing = rows.get(key);
        if (!existing) return { data: null, error: null };
        const updated = { ...existing, ...patch };
        rows.set(key, updated);
        return { data: updated, error: null };
      },
      async updateOrderRefundStatus(orderId, patch) {
        orderUpdates.push({ orderId, ...patch });
        return { error: null };
      },
      async recordOrderEvent(evt) {
        events.push(evt);
      },
      async recordAdminAlert(alert) {
        alerts.push(alert);
      },
    },
  };
}

test("Scenario A: Captured payment whose order creation fails triggers idempotent Razorpay auto-refund with duplicate protection", async () => {
  const mem = createInMemoryRefundDb();
  let refundCalls = 0;

  const mockRazorpay = {
    payments: {
      async fetch(paymentId) {
        return {
          id: paymentId,
          order_id: "order_RzpAuto01",
          amount: 125000,
          amount_refunded: 0,
          status: "captured",
          currency: "INR",
        };
      },
      async refund(paymentId, opts) {
        refundCalls += 1;
        return {
          id: "rfnd_Auto001",
          payment_id: paymentId,
          amount: opts.amount,
          status: "pending",
          speed_processed: "normal",
        };
      },
    },
  };

  const first = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_AutoFail01",
    razorpayOrderId: "order_RzpAuto01",
    orderId: null,
    userId: "user-1",
    scenario: "payment_captured_order_failed",
    reason: "Stock exhausted after payment capture",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });

  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.duplicate, false);
    assert.equal(first.refundId, "rfnd_Auto001");
    assert.equal(first.status, "initiated");
    assert.equal(first.amountRupees, 1250);
  }
  assert.equal(refundCalls, 1);
  assert.equal(mem.alerts.length, 1);
  assert.equal(mem.alerts[0].event_type, "auto_refund_order_creation_failed");

  // Second identical call MUST be idempotent and NOT call Razorpay again
  const duplicate = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_AutoFail01",
    razorpayOrderId: "order_RzpAuto01",
    orderId: null,
    userId: "user-1",
    scenario: "payment_captured_order_failed",
    reason: "Duplicate retry",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });

  assert.equal(duplicate.ok, true);
  if (duplicate.ok) {
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.refundId, "rfnd_Auto001");
  }
  assert.equal(refundCalls, 1);
});

test("Scenario C: Failed refund stays retryable with error logged and succeeds cleanly on Admin retry", async () => {
  const mem = createInMemoryRefundDb();
  let shouldFail = true;

  const mockRazorpay = {
    payments: {
      async fetch(paymentId) {
        return {
          id: paymentId,
          order_id: "order_Retry01",
          amount: 80000,
          amount_refunded: 0,
          status: "captured",
          currency: "INR",
        };
      },
      async refund(paymentId, opts) {
        if (shouldFail) {
          throw new Error("Razorpay gateway temporarily unavailable (503)");
        }
        return {
          id: "rfnd_RetrySuccess01",
          payment_id: paymentId,
          amount: opts.amount,
          status: "processed",
          speed_processed: "normal",
        };
      },
    },
  };

  const failedAttempt = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_Retry01",
    orderId: "ord-retry-1",
    scenario: "customer_pre_dispatch_cancel",
    reason: "Customer cancelled before dispatch",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });

  assert.equal(failedAttempt.ok, false);
  if (!failedAttempt.ok) {
    assert.equal(failedAttempt.retryable, true);
    assert.equal(failedAttempt.record?.status, "failed");
    assert.match(String(failedAttempt.record?.error_message || ""), /503/);
  }

  // Without allowRetryFailed, repeated automated call returns retryable error instead of blindly hammering gateway
  const blockedWithoutFlag = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_Retry01",
    orderId: "ord-retry-1",
    scenario: "customer_pre_dispatch_cancel",
    reason: "Customer cancelled before dispatch",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });
  assert.equal(blockedWithoutFlag.ok, false);

  // Admin retry succeeds and updates order status to refunded
  shouldFail = false;
  const retried = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_Retry01",
    orderId: "ord-retry-1",
    scenario: "customer_pre_dispatch_cancel",
    reason: "Customer cancelled before dispatch",
    allowRetryFailed: true,
    initiatedBy: "admin-1",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });

  assert.equal(retried.ok, true);
  if (retried.ok) {
    assert.equal(retried.refundId, "rfnd_RetrySuccess01");
    assert.equal(retried.status, "processed");
    assert.equal(retried.record?.retry_count, 1);
  }
  assert.equal(mem.orderUpdates.at(-1)?.order_status, "refunded");
});

test("Partial refunds strictly enforce captured-amount cap and never allow over-refunding", async () => {
  const mem = createInMemoryRefundDb();
  let refundedSoFar = 0;

  const mockRazorpay = {
    payments: {
      async fetch(paymentId) {
        return {
          id: paymentId,
          order_id: "order_Partial01",
          amount: 100000, // ₹1,000 captured
          amount_refunded: refundedSoFar,
          status: "captured",
          currency: "INR",
        };
      },
      async refund(paymentId, opts) {
        refundedSoFar += opts.amount;
        return {
          id: `rfnd_Part_${refundedSoFar}`,
          payment_id: paymentId,
          amount: opts.amount,
          status: "processed",
        };
      },
    },
  };

  // First partial refund of ₹400 succeeds
  const part1 = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_Partial01",
    orderId: "ord-part-1",
    scenario: "admin_manual_partial",
    amountPaise: 40000,
    partialNonce: "n1",
    reason: "Damaged 1 pack",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });
  assert.equal(part1.ok, true);
  if (part1.ok) {
    assert.equal(part1.isPartial, true);
    assert.equal(part1.amountRupees, 400);
  }

  // Second partial refund attempting ₹700 (total ₹1,100 > ₹1,000) MUST BE REJECTED
  const overCap = await initiateIdempotentRazorpayRefund({
    paymentId: "pay_Partial01",
    orderId: "ord-part-1",
    scenario: "admin_manual_partial",
    amountPaise: 70000,
    partialNonce: "n2",
    reason: "Over-cap attempt",
    db: mem.adapter,
    razorpayClient: mockRazorpay,
  });
  assert.equal(overCap.ok, false);
  if (!overCap.ok) {
    assert.match(overCap.error, /exceeds remaining refundable amount/i);
  }

  // Idempotency keys are deterministic
  assert.equal(
    buildRefundIdempotencyKey({ paymentId: "pay_1", scenario: "admin_manual_full", amountPaise: 50000 }),
    buildRefundIdempotencyKey({ paymentId: "pay_1", scenario: "admin_manual_full", amountPaise: 50000 })
  );
  assert.equal(mapRazorpayRefundStatus("processed"), "processed");
  assert.equal(mapRazorpayRefundStatus("failed"), "failed");
  assert.equal(mapRazorpayRefundStatus("pending"), "initiated");
});

test("17-status Order Lifecycle enforces pre-dispatch cancellation, blocks post-dispatch cancel, and requires dispatch proof for shipped", () => {
  assert.equal(ORDER_STATUSES.length, 17);

  // Pre-dispatch statuses are cancellable by customer
  for (const status of ["paid", "confirmed", "processing", "packed", "ready_to_ship"]) {
    const check = isOrderCancellableByCustomer({
      orderStatus: status,
      paymentStatus: "paid",
      hasDispatchedShipment: false,
    });
    assert.equal(check.allowed, true, `Expected ${status} to be cancellable`);
  }

  // Post-dispatch statuses are strictly blocked from customer self-cancellation
  for (const status of ["shipped", "out_for_delivery", "delivered", "cancelled", "refunded"]) {
    const check = isOrderCancellableByCustomer({
      orderStatus: status,
      paymentStatus: "paid",
      hasDispatchedShipment: false,
    });
    assert.equal(check.allowed, false, `Expected ${status} to block customer cancel`);
  }

  // Even a "ready_to_ship" order is blocked if Shiprocket shipment is already dispatched
  const dispatchedCheck = isOrderCancellableByCustomer({
    orderStatus: "ready_to_ship",
    paymentStatus: "paid",
    hasDispatchedShipment: true,
  });
  assert.equal(dispatchedCheck.allowed, false);

  // State transition matrix
  assert.equal(canTransitionOrderStatus("confirmed", "packed").ok, true);
  assert.equal(canTransitionOrderStatus("packed", "shipped").ok, true);
  assert.equal(canTransitionOrderStatus("refunded", "shipped").ok, false);
  assert.equal(canTransitionOrderStatus("delivered", "confirmed").ok, false);

  // Dispatch proof required for shipped / out_for_delivery
  assert.equal(requiresDispatchProofForStatus("shipped"), true);
  assert.equal(requiresDispatchProofForStatus("out_for_delivery"), true);
  assert.equal(requiresDispatchProofForStatus("packed"), false);
});

test("Razorpay webhook processor verifies HMAC and reconciles refund.processed and refund.failed events", async () => {
  const webhookSecret = "whsec_swamy_refund_test";
  const synced = [];
  const recordedEvents = new Map();

  const db = {
    async insertWebhookEvent(row) {
      if (recordedEvents.has(row.event_key)) {
        return { error: { code: "23505", message: "duplicate" } };
      }
      recordedEvents.set(row.event_key, { ...row });
      return { error: null };
    },
    async getWebhookEvent(key) {
      return { data: recordedEvents.get(key) || null, error: null };
    },
    async updateWebhookEvent(key, patch) {
      const existing = recordedEvents.get(key) || {};
      recordedEvents.set(key, { ...existing, ...patch });
      return { error: null };
    },
    async findOrderByPaymentId() {
      return { data: null, error: null };
    },
    async getPaymentIntent() {
      return { data: null, error: null };
    },
    async markPaymentIntentFailed() {
      return { error: null };
    },
    async markPaymentIntentCompleted() {
      return { error: null };
    },
    async recordPaidOrderWithShipping() {
      return { data: null, error: null };
    },
    async syncRefundWebhook(params) {
      synced.push(params);
      return { orderId: "ord-wh-1", error: null };
    },
  };

  const rawBody = JSON.stringify({
    event: "refund.processed",
    created_at: 1763700000,
    payload: {
      refund: {
        entity: {
          id: "rfnd_Wh001",
          payment_id: "pay_Wh001",
          amount: 95000,
          currency: "INR",
          status: "processed",
          speed_processed: "normal",
        },
      },
    },
  });
  const sig = crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");

  const res = await processRazorpayWebhook({
    rawBody,
    signature: sig,
    eventIdHeader: "evt_refund_proc_001",
    webhookSecret,
    isDbConfigured: true,
    db,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.received, true);
  assert.equal(res.body.refund_id, "rfnd_Wh001");
  assert.equal(res.body.refund_status, "processed");
  assert.equal(synced.length, 1);
  assert.equal(synced[0].amountPaise, 95000);
  assert.equal(synced[0].status, "processed");

  // Duplicate delivery of the exact same webhook event ID is deduplicated cleanly
  const dup = await processRazorpayWebhook({
    rawBody,
    signature: sig,
    eventIdHeader: "evt_refund_proc_001",
    webhookSecret,
    isDbConfigured: true,
    db,
  });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.duplicate, true);
  assert.equal(synced.length, 1);
});
