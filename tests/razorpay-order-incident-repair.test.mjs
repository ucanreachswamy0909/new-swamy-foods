import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const candidates = [
        path.join(root, rel),
        path.join(root, `${rel}.ts`),
        path.join(root, `${rel}.tsx`),
        path.join(root, `${rel}.mjs`),
        path.join(root, `${rel}.js`),
        path.join(root, rel, "index.ts"),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            url: pathToFileURL(candidate).href,
            shortCircuit: true,
          };
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://") &&
      !path.extname(specifier)
    ) {
      const baseDir = path.dirname(fileURLToPath(context.parentURL));
      const candidates = [
        path.resolve(baseDir, `${specifier}.ts`),
        path.resolve(baseDir, `${specifier}.tsx`),
        path.resolve(baseDir, specifier, "index.ts"),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            url: pathToFileURL(candidate).href,
            shortCircuit: true,
          };
        }
      }
    }
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    return nextResolve(specifier, context);
  },
});

// Strictly isolated mock environment — zero live credentials, zero real payments or refunds.
const MOCK_SUPABASE_ORIGIN = "https://mock-order-repair-supabase.test";
const MOCK_RZP_KEY_ID = "rzp_test_mock_incident_key";
const MOCK_RZP_KEY_SECRET = "mock_razorpay_secret_for_isolated_tests";

process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-isolated-service-role-key";
process.env.RAZORPAY_MODE = "test";
process.env.RAZORPAY_TEST_KEY_ID = MOCK_RZP_KEY_ID;
process.env.RAZORPAY_TEST_KEY_SECRET = MOCK_RZP_KEY_SECRET;
process.env.RAZORPAY_KEY_ID = MOCK_RZP_KEY_ID;
process.env.RAZORPAY_KEY_SECRET = MOCK_RZP_KEY_SECRET;

const USER_ID = "20000000-0000-4000-8000-000000000001";
const PRODUCT_ID = "30000000-0000-4000-8000-000000000250";
const VALID_TOKEN = "mock-verified-customer-token";

function signRazorpay(orderId, paymentId) {
  return crypto
    .createHmac("sha256", MOCK_RZP_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getHeader(headers, name) {
  if (!headers) return "";
  if (headers instanceof Headers) return headers.get(name) || "";
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? String(found[1]) : "";
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name.toLowerCase()) return String(v);
  }
  return "";
}

// Configurable per-test mock backend state
let state = null;
function resetState(overrides = {}) {
  state = {
    shippingRpcInstalled: true,
    ordersHasShippingColumns: true,
    productPrice: 200,
    productStock: 10,
    activeOffers: [],
    coupons: [],
    razorpayOrders: new Map(),
    razorpayPayments: new Map(),
    savedOrders: new Map(),
    paymentIntents: new Map(),
    rpcCalls: [],
    refundApiCalls: 0,
    orderUpdates: [],
    ...overrides,
  };
}

// Intercept Razorpay SDK HTTPS calls (axios / https) OR fetch calls cleanly
// Wait: Razorpay Node SDK uses axios/https, so let's verify what transport razorpay uses
// and also test via both direct logic & real HTTP fetch interception.
const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const urlStr =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;

  if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
    throw new Error(`Blocked unexpected network call during test: ${urlStr}`);
  }

  const url = new URL(urlStr);
  const method = String(
    init.method ||
      (typeof input === "object" && "method" in input ? input.method : "GET")
  ).toUpperCase();
  const headers =
    init.headers ||
    (typeof input === "object" && "headers" in input ? input.headers : undefined);
  const accept = getHeader(headers, "accept");

  // Auth: GET /auth/v1/user
  if (url.pathname === "/auth/v1/user" && method === "GET") {
    const authHeader = getHeader(headers, "authorization");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (token !== VALID_TOKEN) {
      return jsonResponse({ code: 401, msg: "invalid JWT" }, 401);
    }
    return jsonResponse({ id: USER_ID, email: "customer@mock.invalid" }, 200);
  }

  // Table: products
  if (url.pathname === "/rest/v1/products" && method === "GET") {
    return jsonResponse(
      [
        {
          id: PRODUCT_ID,
          name: "Madugula Kaju Halwa – 250g",
          price: state.productPrice,
          stock: state.productStock,
          is_active: true,
          category: "madugula-halwa",
          owner_id: null,
          sf_halwa_type: "kaju",
          sf_accepting_orders: true,
          sf_out_of_stock: false,
          image_url: "/madugula-halwa-original.png",
          deleted_at: null,
          sf_weight_grams: 250,
          sf_packaging: "box",
          sf_length_cm: null,
          sf_breadth_cm: null,
          sf_height_cm: null,
          bulk_price_slabs: [],
        },
      ],
      200
    );
  }

  // Table: orders
  if (url.pathname === "/rest/v1/orders") {
    if (method === "GET") {
      const payParam = url.searchParams.get("razorpay_payment_id") || "";
      const payId = payParam.startsWith("eq.") ? payParam.slice(3) : "";
      const found = state.savedOrders.get(payId) || null;
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return found ? jsonResponse(found, 200) : jsonResponse(null, 200);
      }
      return jsonResponse(found ? [found] : [], 200);
    }
    if (method === "PATCH") {
      const idParam = url.searchParams.get("id") || "";
      const orderId = idParam.startsWith("eq.") ? idParam.slice(3) : "";
      const patch = JSON.parse(typeof init.body === "string" ? init.body : "{}");
      state.orderUpdates.push({ orderId, patch });

      if (
        !state.ordersHasShippingColumns &&
        Object.prototype.hasOwnProperty.call(patch, "shipping_amount")
      ) {
        return jsonResponse(
          {
            code: "PGRST204",
            message:
              "Could not find the 'shipping_amount' column of 'orders' in the schema cache",
          },
          400
        );
      }

      let updated = null;
      for (const [payKey, ord] of state.savedOrders.entries()) {
        if (String(ord.id) === String(orderId)) {
          updated = { ...ord, ...patch };
          state.savedOrders.set(payKey, updated);
          break;
        }
      }
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return jsonResponse(updated, 200);
      }
      return jsonResponse(updated ? [updated] : [], 200);
    }
  }

  // Table: sf_offers
  if (url.pathname === "/rest/v1/sf_offers" && method === "GET") {
    return jsonResponse(state.activeOffers, 200);
  }

  // Table: sf_coupons
  if (url.pathname === "/rest/v1/sf_coupons" && method === "GET") {
    const codeParam = url.searchParams.get("code") || "";
    let allowedCodes = null;
    if (codeParam.startsWith("in.(") && codeParam.endsWith(")")) {
      allowedCodes = codeParam
        .slice(4, -1)
        .split(",")
        .map((s) => s.replace(/^"|"$/g, "").trim().toUpperCase())
        .filter(Boolean);
    } else if (codeParam.startsWith("ilike.")) {
      allowedCodes = [codeParam.slice(6).toUpperCase()];
    } else if (codeParam.startsWith("eq.")) {
      allowedCodes = [codeParam.slice(3).toUpperCase()];
    }
    const filtered = allowedCodes
      ? state.coupons.filter((c) =>
          allowedCodes.includes(String(c.code || "").toUpperCase())
        )
      : state.coupons;
    return jsonResponse(filtered, 200);
  }

  // Table: sf_feature_controls
  if (url.pathname === "/rest/v1/sf_feature_controls" && method === "GET") {
    return jsonResponse([], 200);
  }

  // Table: sf_shipping_settings / zones / slabs
  if (
    url.pathname === "/rest/v1/sf_shipping_settings" ||
    url.pathname === "/rest/v1/sf_shipping_zones" ||
    url.pathname === "/rest/v1/sf_shipping_rate_slabs"
  ) {
    return jsonResponse(
      { code: "PGRST205", message: "Could not find the table in schema cache" },
      404
    );
  }

  // Table: sf_payment_intents
  if (url.pathname === "/rest/v1/sf_payment_intents") {
    if (method === "GET") {
      if (!state.shippingRpcInstalled) {
        return jsonResponse(
          { code: "PGRST205", message: "Could not find the table public.sf_payment_intents" },
          404
        );
      }
      const rzpOrderParam = url.searchParams.get("razorpay_order_id") || "";
      const rzpOrderId = rzpOrderParam.startsWith("eq.") ? rzpOrderParam.slice(3) : "";
      const row = state.paymentIntents.get(rzpOrderId) || null;
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return row ? jsonResponse(row, 200) : jsonResponse(null, 200);
      }
      return jsonResponse(row ? [row] : [], 200);
    }
    return jsonResponse([], 200);
  }

  // RPC: sf_record_paid_order_with_shipping
  if (url.pathname === "/rest/v1/rpc/sf_record_paid_order_with_shipping" && method === "POST") {
    const params = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    state.rpcCalls.push({ rpc: "sf_record_paid_order_with_shipping", params });

    if (!state.shippingRpcInstalled) {
      return jsonResponse(
        {
          code: "PGRST202",
          message:
            "Could not find the function public.sf_record_paid_order_with_shipping in the schema cache",
        },
        404
      );
    }

    const expected =
      Math.round(
        (Number(params.p_subtotal_amount) -
          Number(params.p_discount_amount || 0) +
          Number(params.p_shipping_amount || 0) +
          Number(params.p_shipping_details?.packaging_charge || 0)) *
          100
      ) / 100;

    if (Math.round(Number(params.p_total_amount) * 100) !== Math.round(expected * 100)) {
      return jsonResponse(
        {
          success: false,
          error: "Order total mismatch with subtotal, discount, and shipping charges.",
        },
        200
      );
    }

    state.productStock -= 1;
    const order = {
      id: "order-shipping-rpc-1",
      user_id: params.p_user_id,
      subtotal_amount: params.p_subtotal_amount,
      discount_amount: params.p_discount_amount,
      shipping_amount: params.p_shipping_amount,
      total_amount: params.p_total_amount,
      razorpay_order_id: params.p_razorpay_order_id,
      razorpay_payment_id: params.p_razorpay_payment_id,
      payment_status: "paid",
      order_status: "confirmed",
    };
    state.savedOrders.set(params.p_razorpay_payment_id, order);
    return jsonResponse({ success: true, duplicate: false, order }, 200);
  }

  // RPC: legacy pre-shipping sf_record_paid_order_and_decrement_stock
  // Simulates the EXACT production DB behavior observed in pay_U4D0vyXOSzEmt5:
  // requires p_total_amount === p_subtotal_amount - p_discount_amount!
  if (
    url.pathname === "/rest/v1/rpc/sf_record_paid_order_and_decrement_stock" &&
    method === "POST"
  ) {
    const params = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    state.rpcCalls.push({ rpc: "sf_record_paid_order_and_decrement_stock", params });

    const legacyExpected =
      Math.round(
        (Number(params.p_subtotal_amount) - Number(params.p_discount_amount || 0)) * 100
      ) / 100;

    if (Math.round(Number(params.p_total_amount) * 100) !== Math.round(legacyExpected * 100)) {
      return jsonResponse(
        {
          success: false,
          error: "Discount or final payment amount does not match.",
        },
        200
      );
    }

    state.productStock -= 1;
    const order = {
      id: "order-legacy-rpc-1",
      user_id: params.p_user_id,
      subtotal_amount: params.p_subtotal_amount,
      discount_amount: params.p_discount_amount,
      total_amount: params.p_total_amount,
      razorpay_order_id: params.p_razorpay_order_id,
      razorpay_payment_id: params.p_razorpay_payment_id,
      payment_status: "paid",
      order_status: "confirmed",
    };
    state.savedOrders.set(params.p_razorpay_payment_id, order);
    return jsonResponse({ success: true, duplicate: false, order }, 200);
  }

  // Non-blocking secondary tables (categories, commission settings, suborders, events, notifications, audit)
  if (method === "GET") {
    return jsonResponse([], 200);
  }
  return jsonResponse([], 201);
};

// Mock Razorpay SDK prototype methods cleanly so zero real Razorpay API requests occur
const RazorpayModule = await import("razorpay");
const RazorpayCtor = RazorpayModule.default || RazorpayModule;
const origOrdersFetch = RazorpayCtor.prototype;
void origOrdersFetch;

// Patch Razorpay API by wrapping `lib/razorpay.ts`'s underlying client via module-level mock:
// Since Razorpay creates instances with `.payments.fetch` and `.orders.fetch` on `this`,
// we mock the prototype's `api` request method used by Razorpay SDK.
const rzpSample = new RazorpayCtor({
  key_id: MOCK_RZP_KEY_ID,
  key_secret: MOCK_RZP_KEY_SECRET,
});
const ApiProto = Object.getPrototypeOf(rzpSample.api);
const originalApiGet = ApiProto.get;
const originalApiPost = ApiProto.post;

ApiProto.get = async function mockedRazorpayGet(params) {
  const url = String(params?.url || "");
  if (url.startsWith("/payments/")) {
    const pid = url.slice("/payments/".length);
    const payment = state.razorpayPayments.get(pid);
    if (!payment) throw new Error(`Mock payment not found: ${pid}`);
    return payment;
  }
  if (url.startsWith("/orders/")) {
    const oid = url.slice("/orders/".length);
    const order = state.razorpayOrders.get(oid);
    if (!order) throw new Error(`Mock order not found: ${oid}`);
    return order;
  }
  throw new Error(`Unexpected Razorpay GET: ${url}`);
};

ApiProto.post = async function mockedRazorpayPost(params) {
  const url = String(params?.url || "");
  if (url.includes("/refund")) {
    state.refundApiCalls += 1;
    return { id: `rfnd_mock_${state.refundApiCalls}`, status: "processed" };
  }
  throw new Error(`Unexpected Razorpay POST: ${url}`);
};

const { POST } = await import("../app/api/orders/route.ts");
const { POST: POST_RAZORPAY_ORDER } = await import(
  "../app/api/razorpay/order/route.ts"
);
const { clearFeatureControlsCache } = await import("../lib/feature-controls.ts");

function buildIncidentPayment(overrides = {}) {
  const orderId = overrides.orderId || "order_incident_27572";
  const paymentId = overrides.paymentId || "pay_incident_27572";
  const subtotal = overrides.subtotal ?? 200;
  const discount = overrides.discount ?? 0;
  const shipping = overrides.shipping ?? 75.72;
  const total = Math.round((subtotal - discount + shipping) * 100) / 100;
  const amountPaise = Math.round(total * 100);

  state.razorpayOrders.set(orderId, {
    id: orderId,
    amount: amountPaise,
    currency: overrides.currency || "INR",
    status: "paid",
    notes: {
      user_id: USER_ID,
      payment_mode: "test",
      subtotal: String(subtotal),
      discount: String(discount),
      coupon_code: overrides.couponCode || "",
      shipping_amount: String(shipping),
      base_shipping_amount: String(shipping),
      packaging_charge: "0",
      packaging_type: "standard",
      cod_charge: "0",
      destination_pincode: "531027",
      rate_source: "verified_courier_api",
      courier_name: "Delhivery Surface",
    },
  });

  state.razorpayPayments.set(paymentId, {
    id: paymentId,
    order_id: orderId,
    amount: overrides.paidAmountPaise ?? amountPaise,
    currency: overrides.paymentCurrency || "INR",
    status: overrides.paymentStatus || "captured",
  });

  if (state.shippingRpcInstalled) {
    state.paymentIntents.set(orderId, {
      user_id: USER_ID,
      destination_pincode: "531027",
      subtotal_amount: subtotal,
      discount_amount: discount,
      shipping_amount: shipping,
      packaging_charge: 0,
      total_amount: total,
      shipping_details: {
        rate_source: "verified_courier_api",
        courier_name: "Delhivery Surface",
      },
    });
  }

  return {
    orderId,
    paymentId,
    signature: overrides.signature || signRazorpay(orderId, paymentId),
    body: {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: overrides.signature || signRazorpay(orderId, paymentId),
      customer_name: "Test Customer",
      customer_mobile: "9876543210",
      address: "Main Road, Madugula",
      city: "Visakhapatnam",
      state: "Andhra Pradesh",
      pincode: "531027",
      packaging_type: "standard",
      items: [{ id: PRODUCT_ID, quantity: 1 }],
    },
  };
}

function makeOrderRequest(body, token = VALID_TOKEN) {
  return new Request("http://localhost:3000/api/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
}

test.after(() => {
  globalThis.fetch = originalFetch;
  ApiProto.get = originalApiGet;
  ApiProto.post = originalApiPost;
});

test("1. Live incident ₹275.72 (₹200 + ₹75.72 Shiprocket) succeeds with shipping-aware RPC and zero refund", async () => {
  resetState({ shippingRpcInstalled: true });
  clearFeatureControlsCache();

  const fixture = buildIncidentPayment();
  const res = await POST(makeOrderRequest(fixture.body));
  assert.equal(res.status, 200);

  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.duplicate, false);
  assert.equal(json.order.total_amount, 275.72);
  assert.equal(json.order.shipping_amount, 75.72);
  assert.equal(json.order.subtotal_amount, 200);
  assert.equal(state.productStock, 9);
  assert.equal(state.refundApiCalls, 0);
  assert.equal(state.rpcCalls.length, 1);
  assert.equal(state.rpcCalls[0].rpc, "sf_record_paid_order_with_shipping");
  assert.equal(state.rpcCalls[0].params.p_total_amount, 275.72);
});

test("2. Exact production incident regression (legacy pre-shipping RPC only): ₹275.72 order succeeds without mismatch or auto-refund", async () => {
  resetState({ shippingRpcInstalled: false, ordersHasShippingColumns: true });
  clearFeatureControlsCache();

  const fixture = buildIncidentPayment({
    orderId: "order_U4D0vyXOSzEmt5_sim",
    paymentId: "pay_U4D0vyXOSzEmt5_sim",
    subtotal: 200,
    discount: 0,
    shipping: 75.72,
  });

  const res = await POST(makeOrderRequest(fixture.body));
  assert.equal(res.status, 200);

  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.duplicate, false);
  assert.equal(json.order.total_amount, 275.72);
  assert.equal(json.order.shipping_amount, 75.72);
  assert.equal(state.productStock, 9);
  assert.equal(state.refundApiCalls, 0, "Must NOT trigger auto-refund on valid ₹275.72 paid order");

  // Confirm primary shipping RPC was attempted first, then legacy RPC received product net total (₹200)
  assert.equal(state.rpcCalls.length, 2);
  assert.equal(state.rpcCalls[0].rpc, "sf_record_paid_order_with_shipping");
  assert.equal(state.rpcCalls[1].rpc, "sf_record_paid_order_and_decrement_stock");
  assert.equal(state.rpcCalls[1].params.p_total_amount, 200);
  assert.equal(state.rpcCalls[1].params.p_subtotal_amount, 200);
  assert.equal(state.rpcCalls[1].params.p_discount_amount, 0);
});

test("3. Legacy DB without shipping columns on orders still reconciles orders.total_amount to ₹275.72", async () => {
  resetState({ shippingRpcInstalled: false, ordersHasShippingColumns: false });
  clearFeatureControlsCache();

  const fixture = buildIncidentPayment({
    orderId: "order_legacy_no_ship_cols",
    paymentId: "pay_legacy_no_ship_cols",
  });

  const res = await POST(makeOrderRequest(fixture.body));
  assert.equal(res.status, 200);

  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.order.total_amount, 275.72);
  assert.equal(state.refundApiCalls, 0);
  assert.equal(state.orderUpdates.length, 2);
  assert.deepEqual(state.orderUpdates[1].patch, { total_amount: 275.72 });
});

test("4. Duplicate payment submission is idempotent and does not decrement stock twice", async () => {
  resetState({ shippingRpcInstalled: true });
  clearFeatureControlsCache();

  const fixture = buildIncidentPayment({
    orderId: "order_dup_check",
    paymentId: "pay_dup_check",
  });

  const first = await POST(makeOrderRequest(fixture.body));
  assert.equal(first.status, 200);
  assert.equal(state.productStock, 9);

  const second = await POST(makeOrderRequest(fixture.body));
  assert.equal(second.status, 200);
  const secondJson = await second.json();
  assert.equal(secondJson.success, true);
  assert.equal(secondJson.duplicate, true);
  assert.equal(state.productStock, 9, "Stock must NOT be decremented a second time");
  assert.equal(state.rpcCalls.length, 1);
});

test("5. Invalid Razorpay signature and tampered currency/amount are rejected before any RPC or refund", async () => {
  resetState({ shippingRpcInstalled: true });
  clearFeatureControlsCache();

  const badSig = buildIncidentPayment({
    orderId: "order_bad_sig",
    paymentId: "pay_bad_sig",
    signature: "0".repeat(64),
  });
  const sigRes = await POST(makeOrderRequest(badSig.body));
  assert.equal(sigRes.status, 400);
  assert.equal(state.rpcCalls.length, 0);
  assert.equal(state.refundApiCalls, 0);

  const badCurrency = buildIncidentPayment({
    orderId: "order_bad_curr",
    paymentId: "pay_bad_curr",
    paymentCurrency: "USD",
  });
  const currRes = await POST(makeOrderRequest(badCurrency.body));
  assert.equal(currRes.status, 400);
  assert.equal(state.rpcCalls.length, 0);
  assert.equal(state.refundApiCalls, 0);
});

test("6. Active promotional offer (sf_offers) without coupon code is verified consistently and succeeds", async () => {
  resetState({
    shippingRpcInstalled: true,
    activeOffers: [
      {
        id: "offer-festival-10",
        title: "Festival ₹20 Off",
        is_active: true,
        priority: 1,
        scope: "cart",
        discount_type: "fixed",
        discount_value: 20,
        min_order_amount: 100,
        max_discount: 20,
        starts_at: null,
        expires_at: null,
      },
    ],
  });
  clearFeatureControlsCache();

  const fixture = buildIncidentPayment({
    orderId: "order_offer_only",
    paymentId: "pay_offer_only",
    subtotal: 200,
    discount: 20,
    shipping: 75.72,
    couponCode: "",
  });

  const res = await POST(makeOrderRequest(fixture.body));
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.order.total_amount, 255.72);
  assert.equal(json.order.discount_amount, 20);
  assert.equal(state.refundApiCalls, 0);
});

test("7. Repair SQL migration 20261127 is transactional, idempotent, preserves legacy RPCs, and enforces service_role execute", () => {
  const sql = fs.readFileSync(
    path.join(root, "database/migrations/20261127_repair_paid_order_shipping_rpc.sql"),
    "utf8"
  );
  assert.match(sql, /\bBEGIN;/);
  assert.match(sql, /\bCOMMIT;/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.sf_record_paid_order_with_shipping/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.sf_record_paid_order_with_shipping[\s\S]*FROM PUBLIC, anon, authenticated;/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.sf_record_paid_order_with_shipping[\s\S]*TO service_role;/i);
  assert.doesNotMatch(sql, /DROP FUNCTION/i);
  assert.doesNotMatch(sql, /DROP TABLE/i);
  assert.doesNotMatch(sql, /TRUNCATE/i);
});

test("8. Customer optional coupon policy: no-coupon checkout keeps discount = ₹0 even when active coupons and offers exist", async () => {
  resetState({
    shippingRpcInstalled: true,
    activeOffers: [
      {
        id: "offer-optional-1",
        title: "Festival ₹25 Off",
        is_active: true,
        priority: 1,
        scope: "storewide",
        discount_type: "fixed",
        discount_value: 25,
        min_order_amount: 100,
        max_discount: 25,
        starts_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2027-12-31T00:00:00.000Z",
      },
    ],
    coupons: [
      {
        id: "cpn-save20",
        code: "SAVE20",
        display_name: "SAVE20",
        discount_type: "fixed",
        discount_value: 20,
        min_order_amount: 100,
        max_discount: 20,
        usage_limit: 100,
        usage_count: 0,
        is_active: true,
        starts_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2027-12-31T00:00:00.000Z",
      },
    ],
  });
  clearFeatureControlsCache();

  // validate_coupon with empty code must NOT auto-apply any coupon or promotional offer
  const validateRes = await POST_RAZORPAY_ORDER(
    new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${VALID_TOKEN}`,
      },
      body: JSON.stringify({
        action: "validate_coupon",
        couponCode: "",
        items: [{ id: PRODUCT_ID, quantity: 1 }],
      }),
    })
  );
  assert.equal(validateRes.status, 200);
  const validateJson = await validateRes.json();
  assert.equal(validateJson.success, true);
  assert.equal(validateJson.discount, 0);
  assert.equal(validateJson.couponCode, null);

  // Paid no-coupon order (₹200 + ₹75.72 = ₹275.72, discount = ₹0) must succeed without mismatch or auto-refund
  const fixture = buildIncidentPayment({
    orderId: "order_no_coupon_optional",
    paymentId: "pay_no_coupon_optional",
    subtotal: 200,
    discount: 0,
    shipping: 75.72,
    couponCode: "",
  });
  const orderRes = await POST(makeOrderRequest(fixture.body));
  assert.equal(orderRes.status, 200);
  const orderJson = await orderRes.json();
  assert.equal(orderJson.success, true);
  assert.equal(orderJson.order.discount_amount, 0);
  assert.equal(orderJson.order.total_amount, 275.72);
  assert.equal(state.refundApiCalls, 0);
});

test("9. Valid optional coupon (SAVE20) validates server-side and saves ₹255.72 order on BOTH shipping RPC and legacy RPC fallback", async () => {
  const validCoupon = {
    id: "cpn-save20",
    code: "SAVE20",
    display_name: "SAVE20",
    discount_type: "fixed",
    discount_value: 20,
    min_order_amount: 100,
    max_discount: 20,
    usage_limit: 100,
    usage_count: 0,
    is_active: true,
    starts_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2027-12-31T00:00:00.000Z",
  };

  // A) Shipping-aware RPC path
  resetState({ shippingRpcInstalled: true, coupons: [validCoupon] });
  clearFeatureControlsCache();

  const valRes = await POST_RAZORPAY_ORDER(
    new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${VALID_TOKEN}`,
      },
      body: JSON.stringify({
        action: "validate_coupon",
        couponCode: "SAVE20",
        items: [{ id: PRODUCT_ID, quantity: 1 }],
      }),
    })
  );
  assert.equal(valRes.status, 200);
  const valJson = await valRes.json();
  assert.equal(valJson.success, true);
  assert.equal(valJson.discount, 20);
  assert.equal(valJson.couponCode, "SAVE20");

  const fixtureShipping = buildIncidentPayment({
    orderId: "order_coupon_ship_rpc",
    paymentId: "pay_coupon_ship_rpc",
    subtotal: 200,
    discount: 20,
    shipping: 75.72,
    couponCode: "SAVE20",
  });
  const resShip = await POST(makeOrderRequest(fixtureShipping.body));
  assert.equal(resShip.status, 200);
  const jsonShip = await resShip.json();
  assert.equal(jsonShip.success, true);
  assert.equal(jsonShip.order.discount_amount, 20);
  assert.equal(jsonShip.order.total_amount, 255.72);
  assert.equal(state.refundApiCalls, 0);

  // B) Legacy pre-shipping RPC fallback path with valid coupon + shipping
  resetState({ shippingRpcInstalled: false, coupons: [validCoupon] });
  clearFeatureControlsCache();

  const fixtureLegacy = buildIncidentPayment({
    orderId: "order_coupon_legacy_rpc",
    paymentId: "pay_coupon_legacy_rpc",
    subtotal: 200,
    discount: 20,
    shipping: 75.72,
    couponCode: "SAVE20",
  });
  const resLegacy = await POST(makeOrderRequest(fixtureLegacy.body));
  assert.equal(resLegacy.status, 200);
  const jsonLegacy = await resLegacy.json();
  assert.equal(jsonLegacy.success, true);
  assert.equal(jsonLegacy.order.discount_amount, 20);
  assert.equal(jsonLegacy.order.total_amount, 255.72);
  assert.equal(state.refundApiCalls, 0);
  assert.equal(state.rpcCalls[1].params.p_total_amount, 180); // 200 - 20 passed to legacy RPC
});

test("10. Invalid or expired coupon returns clear error without blocking normal no-coupon checkout", async () => {
  resetState({
    shippingRpcInstalled: true,
    coupons: [
      {
        id: "cpn-expired",
        code: "EXPIRED10",
        display_name: "EXPIRED10",
        discount_type: "percentage",
        discount_value: 10,
        min_order_amount: 0,
        max_discount: null,
        usage_limit: 100,
        usage_count: 0,
        is_active: true,
        starts_at: "2025-01-01T00:00:00.000Z",
        expires_at: "2025-12-31T00:00:00.000Z",
      },
    ],
  });
  clearFeatureControlsCache();

  // Invalid code -> clear 400 error
  const invalidRes = await POST_RAZORPAY_ORDER(
    new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${VALID_TOKEN}`,
      },
      body: JSON.stringify({
        action: "validate_coupon",
        couponCode: "DOESNOTEXIST",
        items: [{ id: PRODUCT_ID, quantity: 1 }],
      }),
    })
  );
  assert.equal(invalidRes.status, 400);
  const invalidJson = await invalidRes.json();
  assert.equal(invalidJson.success, false);
  assert.match(invalidJson.error, /invalid coupon/i);

  // Expired code -> clear 400 error
  const expiredRes = await POST_RAZORPAY_ORDER(
    new Request("http://localhost:3000/api/razorpay/order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${VALID_TOKEN}`,
      },
      body: JSON.stringify({
        action: "validate_coupon",
        couponCode: "EXPIRED10",
        items: [{ id: PRODUCT_ID, quantity: 1 }],
      }),
    })
  );
  assert.equal(expiredRes.status, 400);
  const expiredJson = await expiredRes.json();
  assert.equal(expiredJson.success, false);
  assert.match(expiredJson.error, /expired/i);

  // Customer proceeds cleanly with normal no-coupon checkout (₹200 + ₹75.72 = ₹275.72)
  const fixture = buildIncidentPayment({
    orderId: "order_after_invalid_coupon",
    paymentId: "pay_after_invalid_coupon",
    subtotal: 200,
    discount: 0,
    shipping: 75.72,
    couponCode: "",
  });
  const orderRes = await POST(makeOrderRequest(fixture.body));
  assert.equal(orderRes.status, 200);
  const orderJson = await orderRes.json();
  assert.equal(orderJson.success, true);
  assert.equal(orderJson.order.total_amount, 275.72);
  assert.equal(state.refundApiCalls, 0);
});

