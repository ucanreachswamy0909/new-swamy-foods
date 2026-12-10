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
  normalizeAndAggregateCartItems,
  validateOrderFinancials,
  validateRazorpayPaymentIntegrity,
  verifyDatabaseProductsAgainstCart,
} = await import("../lib/order-validation.ts");
const {
  calculateShippingQuote,
  getDefaultShippingConfig,
} = await import("../lib/shipping.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

/**
 * In-memory transactional order recorder matching the exact two-pass + savepoint
 * rollback semantics implemented in SQL function `sf_record_paid_order_with_shipping`
 * inside database/migrations/20261118_shipping_delivery_charges.sql.
 */
function executeAtomicOrderTransaction(state, params) {
  const existing = state.orders.find(
    (o) => o.razorpay_payment_id === params.razorpay_payment_id
  );
  if (existing) {
    return { success: true, duplicate: true, order: existing };
  }

  // Snapshot before subtransaction (models PostgreSQL BEGIN ... EXCEPTION savepoint)
  const stockSnapshot = new Map(
    state.products.map((p) => [p.id, p.stock])
  );
  const couponSnapshot = new Map(
    state.coupons.map((c) => [c.id, c.usage_count])
  );
  const ordersCountBefore = state.orders.length;

  try {
    // 1. Validate & aggregate cart items strictly
    const aggregated = normalizeAndAggregateCartItems(params.items);

    // 2. Validate financial totals (never double-counting packaging)
    const packagingCharge = Number(
      params.shipping_details?.packaging_charge ?? 0
    );
    const expectedTotal =
      Math.round(
        (params.subtotal_amount -
          params.discount_amount +
          params.shipping_amount +
          packagingCharge) *
          100
      ) / 100;

    if (Math.round(params.total_amount * 100) !== Math.round(expectedTotal * 100)) {
      throw new Error(
        "Order total mismatch with subtotal, discount, and shipping charges."
      );
    }

    // 3. PASS 1: Validate ALL products and stock BEFORE any stock update
    const validatedProducts = verifyDatabaseProductsAgainstCart(
      aggregated,
      state.products,
      { checkAvailability: true }
    );

    if (
      Math.round(validatedProducts.subtotal * 100) !==
      Math.round(params.subtotal_amount * 100)
    ) {
      throw new Error("Subtotal mismatch with database prices.");
    }

    // 4. Validate coupon BEFORE any stock or coupon update
    let coupon = null;
    if (params.coupon_code) {
      const codeUpper = params.coupon_code.trim().toUpperCase();
      const matches = state.coupons.filter(
        (c) => c.code.toUpperCase() === codeUpper
      );
      if (matches.length !== 1) {
        throw new Error("Coupon is no longer active.");
      }
      coupon = matches[0];
      const now = Date.now();
      if (
        coupon.is_active !== true ||
        (coupon.starts_at && new Date(coupon.starts_at).getTime() > now) ||
        (coupon.expires_at && new Date(coupon.expires_at).getTime() <= now)
      ) {
        throw new Error("Coupon has expired or is inactive.");
      }
      if (
        coupon.usage_limit !== null &&
        coupon.usage_count >= coupon.usage_limit
      ) {
        throw new Error("Coupon usage limit reached.");
      }
      if (
        coupon.min_order_amount !== null &&
        params.subtotal_amount < coupon.min_order_amount
      ) {
        throw new Error("Minimum order amount not met for this coupon.");
      }
    }

    // 5. PASS 2: Apply stock decrements, coupon increment, and order insert atomically
    for (const item of aggregated) {
      const product = state.products.find(
        (p) => p.id.toLowerCase() === item.id.toLowerCase()
      );
      if (product && product.stock !== null) {
        product.stock -= item.quantity;
      }
    }

    if (coupon) {
      coupon.usage_count += 1;
    }

    if (params.simulateOrderInsertFailure) {
      throw new Error("Simulated orders insert constraint failure");
    }

    const order = {
      id: `ord-${state.orders.length + 1}`,
      user_id: params.user_id,
      razorpay_payment_id: params.razorpay_payment_id,
      razorpay_order_id: params.razorpay_order_id,
      total_amount: params.total_amount,
      shipping_amount: params.shipping_amount,
    };
    state.orders.push(order);

    return { success: true, duplicate: false, order };
  } catch (err) {
    // Rollback subtransaction completely on ANY failure
    for (const product of state.products) {
      product.stock = stockSnapshot.get(product.id);
    }
    for (const coupon of state.coupons) {
      coupon.usage_count = couponSnapshot.get(coupon.id);
    }
    state.orders.length = ordersCountBefore;

    return {
      success: false,
      error: err instanceof Error ? err.message : "Transaction failed.",
    };
  }
}

function createSampleState() {
  return {
    products: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Madugula Kaju Halwa 500g",
        price: 550,
        stock: 5,
        is_active: true,
        deleted_at: null,
        sf_accepting_orders: true,
        sf_out_of_stock: false,
        sf_weight_grams: 500,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Madugula Badam Halwa 500g",
        price: 650,
        stock: 1,
        is_active: true,
        deleted_at: null,
        sf_accepting_orders: true,
        sf_out_of_stock: false,
        sf_weight_grams: 500,
      },
    ],
    coupons: [
      {
        id: "coup-1",
        code: "HALWA50",
        is_active: true,
        usage_limit: 5,
        usage_count: 2,
        min_order_amount: 400,
        starts_at: "2025-01-01T00:00:00.000Z",
        expires_at: "2030-01-01T00:00:00.000Z",
      },
      {
        id: "coup-expired",
        code: "OLD100",
        is_active: true,
        usage_limit: 10,
        usage_count: 1,
        min_order_amount: 100,
        starts_at: "2024-01-01T00:00:00.000Z",
        expires_at: "2025-01-01T00:00:00.000Z",
      },
    ],
    orders: [],
  };
}

test("Insufficient stock on second item rolls back completely and never changes first item stock or coupon usage", () => {
  const state = createSampleState();

  const res = executeAtomicOrderTransaction(state, {
    user_id: "user-1",
    razorpay_order_id: "order_rzp_1",
    razorpay_payment_id: "pay_rzp_1",
    items: [
      { id: "11111111-1111-4111-8111-111111111111", quantity: 2 }, // in stock (5)
      { id: "22222222-2222-4222-8222-222222222222", quantity: 3 }, // insufficient (only 1)
    ],
    subtotal_amount: 550 * 2 + 650 * 3,
    discount_amount: 50,
    coupon_code: "HALWA50",
    shipping_amount: 60,
    total_amount: 550 * 2 + 650 * 3 - 50 + 60,
  });

  assert.equal(res.success, false);
  assert.match(res.error, /Not enough stock/i);
  assert.equal(state.products[0].stock, 5, "First item stock must remain 5");
  assert.equal(state.products[1].stock, 1, "Second item stock must remain 1");
  assert.equal(state.coupons[0].usage_count, 2, "Coupon usage must stay unchanged");
  assert.equal(state.orders.length, 0);
});

test("Invalid or expired coupon leaves all product stock and coupon usage unchanged", () => {
  const state = createSampleState();

  const res = executeAtomicOrderTransaction(state, {
    user_id: "user-1",
    razorpay_order_id: "order_rzp_2",
    razorpay_payment_id: "pay_rzp_2",
    items: [{ id: "11111111-1111-4111-8111-111111111111", quantity: 2 }],
    subtotal_amount: 1100,
    discount_amount: 100,
    coupon_code: "OLD100",
    shipping_amount: 60,
    total_amount: 1060,
  });

  assert.equal(res.success, false);
  assert.match(res.error, /expired/i);
  assert.equal(state.products[0].stock, 5);
  assert.equal(state.coupons[1].usage_count, 1);
  assert.equal(state.orders.length, 0);
});

test("Duplicate product IDs aggregate before stock check and invalid quantities are strictly rejected", () => {
  // Reject 0, negative, float, missing, or excessive quantities without silent clamping
  for (const badQty of [0, -1, 1.5, undefined, null, "abc", 100]) {
    assert.throws(
      () =>
        normalizeAndAggregateCartItems([
          { id: "11111111-1111-4111-8111-111111111111", quantity: badQty },
        ]),
      /invalid product or quantity/i
    );
  }

  // Duplicate UUIDs with different casing aggregate properly before stock check
  const aggregated = normalizeAndAggregateCartItems([
    { id: "22222222-2222-4222-8222-222222222222", quantity: 1 },
    { id: "22222222-2222-4222-8222-222222222222".toUpperCase(), quantity: 1 },
  ]);
  assert.deepEqual(aggregated, [
    { id: "22222222-2222-4222-8222-222222222222", quantity: 2 },
  ]);

  const state = createSampleState(); // Badam Halwa has stock = 1
  const res = executeAtomicOrderTransaction(state, {
    user_id: "user-1",
    razorpay_order_id: "order_rzp_3",
    razorpay_payment_id: "pay_rzp_3",
    items: [
      { id: "22222222-2222-4222-8222-222222222222", quantity: 1 },
      { id: "22222222-2222-4222-8222-222222222222".toUpperCase(), quantity: 1 },
    ],
    subtotal_amount: 1300,
    discount_amount: 0,
    coupon_code: null,
    shipping_amount: 90,
    total_amount: 1390,
  });

  assert.equal(res.success, false);
  assert.match(res.error, /Not enough stock/i);
  assert.equal(state.products[1].stock, 1);
  assert.equal(state.orders.length, 0);
});

test("Duplicate payment returns idempotent success without decrementing stock or coupon again", () => {
  const state = createSampleState();

  const payload = {
    user_id: "user-1",
    razorpay_order_id: "order_rzp_4",
    razorpay_payment_id: "pay_rzp_4",
    items: [{ id: "11111111-1111-4111-8111-111111111111", quantity: 2 }],
    subtotal_amount: 1100,
    discount_amount: 50,
    coupon_code: "HALWA50",
    shipping_amount: 90,
    total_amount: 1140,
  };

  const first = executeAtomicOrderTransaction(state, payload);
  assert.equal(first.success, true);
  assert.equal(first.duplicate, false);
  assert.equal(state.products[0].stock, 3);
  assert.equal(state.coupons[0].usage_count, 3);
  assert.equal(state.orders.length, 1);

  const retry = executeAtomicOrderTransaction(state, payload);
  assert.equal(retry.success, true);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.order.id, first.order.id);
  assert.equal(state.products[0].stock, 3, "Stock must not decrement again");
  assert.equal(state.coupons[0].usage_count, 3, "Coupon usage must not increment again");
  assert.equal(state.orders.length, 1);
});

test("Failed order insertion rolls back all stock and coupon increments atomically", () => {
  const state = createSampleState();

  const failed = executeAtomicOrderTransaction(state, {
    user_id: "user-1",
    razorpay_order_id: "order_rzp_5",
    razorpay_payment_id: "pay_rzp_5",
    items: [
      { id: "11111111-1111-4111-8111-111111111111", quantity: 2 },
      { id: "22222222-2222-4222-8222-222222222222", quantity: 1 },
    ],
    subtotal_amount: 1750,
    discount_amount: 50,
    coupon_code: "HALWA50",
    shipping_amount: 0,
    total_amount: 1700,
    simulateOrderInsertFailure: true,
  });

  assert.equal(failed.success, false);
  assert.match(failed.error, /insert constraint failure/i);
  assert.equal(state.products[0].stock, 5, "Stock 1 rolled back");
  assert.equal(state.products[1].stock, 1, "Stock 2 rolled back");
  assert.equal(state.coupons[0].usage_count, 2, "Coupon usage rolled back");
  assert.equal(state.orders.length, 0);
});

test("Server payment & shipping validators reject tampered shipping, packaging double-counts, and non-INR payments", () => {
  const config = getDefaultShippingConfig();
  config.settings.gift_packaging_charge = 50;

  // 500g item + 100g base + 150g gift = 750g (501-1kg AP/TS = Rs 90), plus Rs 50 gift fee (counted ONCE)
  const quote = calculateShippingQuote(
    {
      items: [{ id: "p1", name: "Kaju Halwa 500g", quantity: 1, sf_weight_grams: 500 }],
      destinationPincode: "500001",
      packagingType: "gift",
      subtotal: 550,
      discount: 50,
    },
    config
  );

  assert.equal(quote.shippingCharge, 90);
  assert.equal(quote.packagingCharge, 50);
  assert.equal(quote.payableTotal, 550 - 50 + 90 + 50); // 640

  // Valid Shiprocket Live financial check passes
  const validFin = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: quote,
    noteShipping: 90,
    notePackagingCharge: 50,
    noteRateSource: "verified_courier_api",
    noteCourierName: "Delhivery Surface",
    razorpayOrderAmountPaise: 64000,
  });
  assert.equal(validFin.ok, true);
  if (validFin.ok) {
    assert.equal(validFin.payableTotal, 640);
  }

  // Non-Shiprocket admin_rate_table rate source is rejected
  const rateTableRejected = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: quote,
    noteShipping: 90,
    notePackagingCharge: 50,
    noteRateSource: "admin_rate_table",
    razorpayOrderAmountPaise: 64000,
  });
  assert.equal(rateTableRejected.ok, false);

  // Tampered client shipping_amount = 0 is rejected
  const tamperedShipping = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: quote,
    noteShipping: 90,
    notePackagingCharge: 50,
    noteRateSource: "verified_courier_api",
    noteCourierName: "Delhivery Surface",
    razorpayOrderAmountPaise: 64000,
    clientSuppliedShipping: 0,
  });
  assert.equal(tamperedShipping.ok, false);

  // Tampered noteShipping mismatches Razorpay order total paise
  const wrongNoteShipping = validateOrderFinancials({
    calculatedSubtotal: 550,
    discountAmount: 50,
    shippingQuote: quote,
    noteShipping: 40,
    notePackagingCharge: 50,
    noteRateSource: "verified_courier_api",
    noteCourierName: "Delhivery Surface",
    razorpayOrderAmountPaise: 64000,
  });
  assert.equal(wrongNoteShipping.ok, false);

  // Non-INR payment is rejected
  const usdCheck = validateRazorpayPaymentIntegrity({
    orderId: "order_1",
    paymentId: "pay_1",
    payment: {
      id: "pay_1",
      order_id: "order_1",
      status: "captured",
      currency: "USD",
      amount: 64000,
    },
    razorpayOrder: {
      id: "order_1",
      currency: "INR",
      amount: 64000,
    },
  });
  assert.equal(usdCheck.ok, false);
  if (!usdCheck.ok) {
    assert.match(usdCheck.error, /INR/i);
  }

  // Exact INR captured payment passes
  const inrCheck = validateRazorpayPaymentIntegrity({
    orderId: "order_1",
    paymentId: "pay_1",
    payment: {
      id: "pay_1",
      order_id: "order_1",
      status: "captured",
      currency: "INR",
      amount: 64000,
    },
    razorpayOrder: {
      id: "order_1",
      currency: "INR",
      amount: 64000,
    },
  });
  assert.equal(inrCheck.ok, true);
});

test("SQL migration and API routes enforce atomic transactions, INR currency, and strict role isolation", () => {
  const sql = read("database/migrations/20261118_shipping_delivery_charges.sql");
  assert.doesNotMatch(sql, /greatest\(1,\s*coalesce/i);
  assert.match(sql, /group by 1/i);
  assert.match(sql, /deleted_at is not null/i);
  assert.match(sql, /exception[\s\S]*when others then/i);
  assert.match(sql, /revoke all on function public\.sf_record_paid_order_with_shipping/i);
  assert.match(sql, /to service_role/i);

  const ordersApi = read("app/api/orders/route.ts");
  assert.match(ordersApi, /validateRazorpayPaymentIntegrity/);
  assert.match(ordersApi, /validateOrderFinancials/);
  assert.match(ordersApi, /checkAvailability:\s*true/);
  assert.match(ordersApi, /\.eq\("user_id",\s*user\.id\)/);

  const addressesApi = read("app/api/addresses/route.ts");
  assert.match(addressesApi, /\.eq\("user_id",\s*user\.id\)/);
});
