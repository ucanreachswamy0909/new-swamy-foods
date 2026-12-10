import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolveWithExtensions = (basePath) => {
      const candidates = [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}.mjs`,
        `${basePath}.js`,
        path.join(basePath, "index.ts"),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            url: pathToFileURL(candidate).href,
            shortCircuit: true,
          };
        }
      }
      return null;
    };

    if (specifier.startsWith("@/")) {
      const found = resolveWithExtensions(path.join(root, specifier.slice(2)));
      if (found) return found;
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const found = resolveWithExtensions(path.resolve(parentDir, specifier));
      if (found) return found;
    }
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    return nextResolve(specifier, context);
  },
});

const readProjectFile = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

// 100% isolated mock environment (ZERO live Supabase or live Shiprocket calls)
const MOCK_SUPABASE_ORIGIN = "https://mock-shiprocket-repair-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key-shiprocket-repair";
process.env.SHIPROCKET_EMAIL = "ops@swamyfoods.mock.invalid";
process.env.SHIPROCKET_PASSWORD = "mock-shiprocket-password";
process.env.SHIPROCKET_PICKUP_LOCATION = "Primary";
process.env.SHIPROCKET_WEBHOOK_TOKEN = "mock-webhook-secret-token-2026";
process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "false";

const INCIDENT_ORDER_ID = "b0ce67cb-0a0f-4e59-b124-45695ac4f676";
const INCIDENT_SHIPMENT_ID = "1792303853";
const INCIDENT_SR_ORDER_ID = "987654321";

const IDS = {
  admin: "11000000-0000-4000-8000-000000000001",
  sellerA: "11000000-0000-4000-8000-000000000002",
  sellerB: "11000000-0000-4000-8000-000000000003",
  customer: "11000000-0000-4000-8000-000000000004",
  orderNew: "22000000-0000-4000-8000-000000000010",
  orderMulti: "22000000-0000-4000-8000-000000000020",
  subA: "33000000-0000-4000-8000-00000000000a",
  subB: "33000000-0000-4000-8000-00000000000b",
};

const CUSTOMER_PII = {
  mobile: "9848012345",
  email: "swamy.customer@example.invalid",
  street: "Door 12-4-8, Madugula Main Road, Near Temple",
  razorpayOrderId: "order_RzpLiveIncident01",
  razorpayPaymentId: "pay_RzpLiveIncident01",
  razorpaySignature: "sig_RzpLiveIncident01",
};

const USERS_BY_TOKEN = new Map([
  ["tok-admin", { id: IDS.admin, email: "admin@swamyfoods.mock.invalid" }],
  ["tok-seller-a", { id: IDS.sellerA, email: "sellera@swamyfoods.mock.invalid" }],
  ["tok-seller-b", { id: IDS.sellerB, email: "sellerb@swamyfoods.mock.invalid" }],
  ["tok-customer", { id: IDS.customer, email: CUSTOMER_PII.email }],
]);

const MOCK_LABEL_URL =
  "https://kr-shipmultichannel.s3.ap-southeast-1.amazonaws.com/labels/mock-label.pdf";
const MOCK_MANIFEST_URL =
  "https://kr-shipmultichannel.s3.ap-southeast-1.amazonaws.com/manifests/mock-manifest.pdf";

let db = {};
let shiprocketCalls = [];
let mockConfig = {};

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resetFixture(overrides = {}) {
  shiprocketCalls = [];
  mockConfig = {
    sfShipmentsTableExists: true,
    ordersHasShippingDetailsColumn: true,
    sfWebhookEventsTableExists: true,
    forceShipmentsDuplicate23505: false,
    forceShipmentsSaveError: false,
    forceOrdersUpdateError: false,
    shiprocketCreateStatus: 200,
    shiprocketCreateErrorBody: null,
    shiprocketCreateDelayMs: 0,
    shiprocketTimeoutOnCreate: false,
    shiprocketManifestFail: false,
    externalOrdersByChannelId: {},
    externalShipmentsById: {},
    externalOrdersById: {},
    ...overrides,
  };

  db = {
    sf_profiles: [
      { id: IDS.admin, user_id: IDS.admin, role: "admin", is_active: true, full_name: "Swamy Admin" },
      { id: IDS.sellerA, user_id: IDS.sellerA, role: "business_partner", is_active: true, full_name: "Seller A" },
      { id: IDS.sellerB, user_id: IDS.sellerB, role: "business_partner", is_active: true, full_name: "Seller B" },
      { id: IDS.customer, user_id: IDS.customer, role: "customer", is_active: true, full_name: "swamy muchakarla" },
    ],
    sf_partners: [
      {
        id: "partner-a",
        user_id: IDS.sellerA,
        business_name: "Madugula Halwa House",
        status: "approved",
        allow_login: true,
        shiprocket_pickup_location: "SellerAPickup",
      },
      {
        id: "partner-b",
        user_id: IDS.sellerB,
        business_name: "Coastal Sweets Co",
        status: "approved",
        allow_login: true,
        shiprocket_pickup_location: "SellerBPickup",
      },
    ],
    orders: [
      {
        id: INCIDENT_ORDER_ID,
        user_id: IDS.customer,
        customer_name: "swamy muchakarla",
        customer_mobile: CUSTOMER_PII.mobile,
        customer_email: CUSTOMER_PII.email,
        customer_address: CUSTOMER_PII.street,
        customer_city: "Visakhapatnam",
        customer_state: "Andhra Pradesh",
        customer_pincode: "531026",
        destination_pincode: "531026",
        total_weight_grams: 500,
        subtotal_amount: 161.72,
        shipping_amount: 50,
        discount_amount: 0,
        total_amount: 211.72,
        payment_method: "razorpay",
        payment_status: "paid",
        order_status: "ready_to_ship",
        razorpay_order_id: CUSTOMER_PII.razorpayOrderId,
        razorpay_payment_id: CUSTOMER_PII.razorpayPaymentId,
        razorpay_signature: CUSTOMER_PII.razorpaySignature,
        items: [
          {
            id: "prod-1",
            name: "Traditional Madugula Halwa 500g",
            price: 161.72,
            quantity: 1,
            weight_grams: 500,
            sku: "SF-HALWA-500",
          },
        ],
        shipping_details: {
          dimensions: { lengthCm: 20, breadthCm: 15, heightCm: 10 },
          package_weight_grams: 500,
          package_length_cm: 20,
          package_breadth_cm: 15,
          package_height_cm: 10,
        },
        created_at: "2026-12-09T10:00:00.000Z",
      },
      {
        id: IDS.orderNew,
        user_id: IDS.customer,
        customer_name: "Swamy Customer",
        customer_mobile: CUSTOMER_PII.mobile,
        customer_email: CUSTOMER_PII.email,
        customer_address: CUSTOMER_PII.street,
        customer_city: "Visakhapatnam",
        customer_state: "Andhra Pradesh",
        customer_pincode: "531026",
        destination_pincode: "531026",
        total_weight_grams: 500,
        subtotal_amount: 350,
        shipping_amount: 50,
        discount_amount: 0,
        total_amount: 400,
        payment_method: "razorpay",
        payment_status: "paid",
        order_status: "confirmed",
        razorpay_order_id: "order_RzpNew01",
        razorpay_payment_id: "pay_RzpNew01",
        razorpay_signature: "sig_RzpNew01",
        items: [
          {
            id: "prod-2",
            name: "Cashew Madugula Halwa 500g",
            price: 350,
            quantity: 1,
            weight_grams: 500,
            sku: "SF-CASHEW-500",
          },
        ],
        shipping_details: {},
        created_at: "2026-12-10T08:00:00.000Z",
      },
      {
        id: IDS.orderMulti,
        user_id: IDS.customer,
        customer_name: "Multi Seller Customer",
        customer_mobile: CUSTOMER_PII.mobile,
        customer_email: CUSTOMER_PII.email,
        customer_address: CUSTOMER_PII.street,
        customer_city: "Visakhapatnam",
        customer_state: "Andhra Pradesh",
        customer_pincode: "531026",
        destination_pincode: "531026",
        total_weight_grams: 1000,
        subtotal_amount: 700,
        shipping_amount: 60,
        discount_amount: 0,
        total_amount: 760,
        payment_method: "razorpay",
        payment_status: "paid",
        order_status: "confirmed",
        razorpay_order_id: "order_RzpMulti01",
        razorpay_payment_id: "pay_RzpMulti01",
        items: [
          {
            id: "prod-a",
            name: "Seller A Halwa 500g",
            price: 350,
            quantity: 1,
            weight_grams: 500,
          },
          {
            id: "prod-b",
            name: "Seller B Putharekulu 500g",
            price: 350,
            quantity: 1,
            weight_grams: 500,
          },
        ],
        shipping_details: {},
        created_at: "2026-12-10T08:30:00.000Z",
      },
    ],
    sf_seller_suborders: [
      {
        id: IDS.subA,
        order_id: IDS.orderMulti,
        seller_key: "seller-a",
        seller_user_id: IDS.sellerA,
        seller_name: "Madugula Halwa House",
        items: [
          {
            id: "prod-a",
            name: "Seller A Halwa 500g",
            price: 350,
            quantity: 1,
            weight_grams: 500,
          },
        ],
        item_count: 1,
        total_weight_grams: 500,
        subtotal_amount: 350,
        allocated_shipping_amount: 30,
        seller_funded_discount: 0,
        platform_funded_discount: 0,
        payment_status: "paid",
        fulfillment_status: "confirmed",
        acceptance_status: "accepted",
        courier_name: null,
        awb_code: null,
        tracking_url: null,
        updated_at: "2026-12-10T08:30:00.000Z",
      },
      {
        id: IDS.subB,
        order_id: IDS.orderMulti,
        seller_key: "seller-b",
        seller_user_id: IDS.sellerB,
        seller_name: "Coastal Sweets Co",
        items: [
          {
            id: "prod-b",
            name: "Seller B Putharekulu 500g",
            price: 350,
            quantity: 1,
            weight_grams: 500,
          },
        ],
        item_count: 1,
        total_weight_grams: 500,
        subtotal_amount: 350,
        allocated_shipping_amount: 30,
        seller_funded_discount: 0,
        platform_funded_discount: 0,
        payment_status: "paid",
        fulfillment_status: "confirmed",
        acceptance_status: "accepted",
        courier_name: null,
        awb_code: null,
        tracking_url: null,
        updated_at: "2026-12-10T08:30:00.000Z",
      },
    ],
    sf_shipments: [],
    sf_shiprocket_webhook_events: [],
    sf_order_events: [],
    sf_audit_events: [],
    sf_feature_controls: [],
    sf_partner_activity_logs: [],
    sf_admin_notifications: [],
  };
}

function applyPostgrestFilters(rows, searchParams) {
  let out = [...rows];
  for (const [key, rawVal] of searchParams.entries()) {
    if (["select", "order", "limit", "offset"].includes(key)) continue;
    if (rawVal.startsWith("eq.")) {
      const target = rawVal.slice(3);
      out = out.filter((r) => String(r[key] ?? "") === target);
    } else if (rawVal.startsWith("is.")) {
      const target = rawVal.slice(3).toLowerCase();
      if (target === "null") {
        out = out.filter((r) => r[key] === null || r[key] === undefined);
      }
    } else if (rawVal.startsWith("in.(") && rawVal.endsWith(")")) {
      const vals = rawVal
        .slice(4, -1)
        .split(",")
        .map((s) => s.replace(/^"|"$/g, ""));
      out = out.filter((r) => vals.includes(String(r[key] ?? "")));
    }
  }
  const limit = Number(searchParams.get("limit") || 0);
  if (limit > 0) out = out.slice(0, limit);
  return out;
}

function projectOrderRow(row) {
  if (mockConfig.ordersHasShippingDetailsColumn) return { ...row };
  const copy = { ...row };
  delete copy.shipping_details;
  return copy;
}

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const urlStr = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(urlStr);
  const method = String(init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers || {});
  const rawBody = typeof init.body === "string" ? init.body : "";
  const parsedBody = rawBody ? JSON.parse(rawBody) : null;

  // 1. Mock Supabase Auth (`/auth/v1/user`)
  if (url.origin === MOCK_SUPABASE_ORIGIN && url.pathname.startsWith("/auth/v1/user")) {
    const authHeader = headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const user = USERS_BY_TOKEN.get(token);
    if (!user) return makeJsonResponse({ error: "Invalid token" }, 401);
    return makeJsonResponse(user, 200);
  }

  // 2. Mock Supabase PostgREST RPC (`/rest/v1/rpc/...`)
  if (url.origin === MOCK_SUPABASE_ORIGIN && url.pathname.startsWith("/rest/v1/rpc/")) {
    const fnName = url.pathname.replace("/rest/v1/rpc/", "");
    if (fnName === "sf_upsert_shipment_atomic") {
      if (!mockConfig.sfShipmentsTableExists) {
        return makeJsonResponse({ code: "PGRST205", message: "Could not find table sf_shipments" }, 404);
      }
      if (mockConfig.forceShipmentsDuplicate23505) {
        return makeJsonResponse({ code: "23505", message: "duplicate key value violates unique constraint" }, 409);
      }
      if (mockConfig.forceShipmentsSaveError) {
        return makeJsonResponse({ code: "XX000", message: "Simulated sf_shipments write failure" }, 500);
      }
      const p = parsedBody || {};
      const existingIdx = p.p_existing_row_id
        ? db.sf_shipments.findIndex((r) => r.id === p.p_existing_row_id)
        : db.sf_shipments.findIndex(
            (r) =>
              r.order_id === p.p_order_id &&
              (r.suborder_id || null) === (p.p_suborder_id || null) &&
              String(r.status || "").toLowerCase() !== "cancelled"
          );

      if (existingIdx >= 0 && !p.p_allow_update) {
        return makeJsonResponse({ code: "23505", message: "Active shipment already exists" }, 409);
      }

      const nowIso = new Date().toISOString();
      if (existingIdx >= 0) {
        const prev = db.sf_shipments[existingIdx];
        const updated = {
          ...prev,
          shiprocket_order_id: p.p_shiprocket_order_id ?? prev.shiprocket_order_id,
          shiprocket_shipment_id: p.p_shiprocket_shipment_id ?? prev.shiprocket_shipment_id,
          awb_code: p.p_awb_code ?? prev.awb_code,
          courier_name: p.p_courier_name ?? prev.courier_name,
          courier_company_id: p.p_courier_company_id ?? prev.courier_company_id,
          status: p.p_status ?? prev.status,
          current_tracking_status: p.p_current_tracking_status ?? prev.current_tracking_status,
          tracking_url: p.p_tracking_url ?? prev.tracking_url,
          pickup_scheduled_at: p.p_pickup_scheduled_at ?? prev.pickup_scheduled_at,
          pickup_token_number: p.p_pickup_token_number ?? prev.pickup_token_number,
          pickup_location: p.p_pickup_location ?? prev.pickup_location,
          package_weight_grams: p.p_package_weight_grams ?? prev.package_weight_grams,
          package_length_cm: p.p_package_length_cm ?? prev.package_length_cm,
          package_breadth_cm: p.p_package_breadth_cm ?? prev.package_breadth_cm,
          package_height_cm: p.p_package_height_cm ?? prev.package_height_cm,
          label_url: p.p_clear_label_url ? null : (p.p_label_url ?? prev.label_url),
          tracking_payload: p.p_tracking_payload ?? prev.tracking_payload,
          updated_at: nowIso,
        };
        db.sf_shipments[existingIdx] = updated;
        return makeJsonResponse(updated, 200);
      }

      const inserted = {
        id: `ship-row-${db.sf_shipments.length + 1}`,
        order_id: p.p_order_id,
        suborder_id: p.p_suborder_id ?? null,
        seller_user_id: p.p_seller_user_id ?? null,
        provider: p.p_provider || "shiprocket",
        shiprocket_order_id: p.p_shiprocket_order_id ?? null,
        shiprocket_shipment_id: p.p_shiprocket_shipment_id ?? null,
        awb_code: p.p_awb_code ?? null,
        courier_name: p.p_courier_name ?? null,
        courier_company_id: p.p_courier_company_id ?? null,
        status: p.p_status || "created",
        current_tracking_status: p.p_current_tracking_status ?? null,
        tracking_url: p.p_tracking_url ?? null,
        pickup_scheduled_at: p.p_pickup_scheduled_at ?? null,
        pickup_token_number: p.p_pickup_token_number ?? null,
        pickup_location: p.p_pickup_location ?? null,
        package_weight_grams: p.p_package_weight_grams ?? null,
        package_length_cm: p.p_package_length_cm ?? null,
        package_breadth_cm: p.p_package_breadth_cm ?? null,
        package_height_cm: p.p_package_height_cm ?? null,
        label_url: p.p_label_url ?? null,
        label_generated_at: p.p_label_generated_at ?? null,
        created_by_user_id: p.p_created_by_user_id ?? null,
        created_by_role: p.p_created_by_role ?? null,
        raw_create_response: p.p_raw_create_response ?? null,
        tracking_payload: p.p_tracking_payload ?? null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.sf_shipments.push(inserted);
      return makeJsonResponse(inserted, 200);
    }
    return makeJsonResponse({ code: "PGRST202", message: `RPC ${fnName} not found` }, 404);
  }

  // 3. Mock Supabase PostgREST Table Queries (`/rest/v1/<table>`)
  if (url.origin === MOCK_SUPABASE_ORIGIN && url.pathname.startsWith("/rest/v1/")) {
    const table = url.pathname.replace("/rest/v1/", "");
    const selectParam = url.searchParams.get("select") || "*";
    const accept = headers.get("accept") || "";
    const wantsSingle = accept.includes("application/vnd.pgrst.object+json");

    if (table === "sf_shipments" && !mockConfig.sfShipmentsTableExists) {
      return makeJsonResponse(
        { code: "PGRST205", message: "Could not find the table 'public.sf_shipments' in the schema cache" },
        404
      );
    }
    if (table === "sf_shiprocket_webhook_events" && !mockConfig.sfWebhookEventsTableExists) {
      return makeJsonResponse(
        { code: "PGRST205", message: "Could not find the table 'public.sf_shiprocket_webhook_events'" },
        404
      );
    }
    if (
      table === "orders" &&
      !mockConfig.ordersHasShippingDetailsColumn &&
      selectParam.includes("shipping_details")
    ) {
      return makeJsonResponse(
        { code: "42703", message: "column orders.shipping_details does not exist" },
        400
      );
    }

    const rows = db[table] || [];

    if (method === "GET") {
      let filtered = applyPostgrestFilters(rows, url.searchParams);
      if (table === "orders") filtered = filtered.map(projectOrderRow);
      if (wantsSingle) {
        if (filtered.length === 0) return makeJsonResponse(null, 200);
        return makeJsonResponse(filtered[0], 200);
      }
      return makeJsonResponse(filtered, 200);
    }

    if (method === "POST") {
      if (table === "sf_shiprocket_webhook_events") {
        const eventKey = parsedBody?.event_key;
        if (rows.some((r) => r.event_key === eventKey)) {
          return makeJsonResponse({ code: "23505", message: "duplicate webhook event_key" }, 409);
        }
      }
      if (table === "sf_shipments" && mockConfig.forceShipmentsDuplicate23505) {
        return makeJsonResponse({ code: "23505", message: "duplicate key value violates unique constraint" }, 409);
      }
      if (table === "sf_shipments" && mockConfig.forceShipmentsSaveError) {
        return makeJsonResponse({ code: "XX000", message: "Simulated sf_shipments insert failure" }, 500);
      }
      const items = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
      const inserted = items.map((item, idx) => ({
        id: item.id || `${table}-${rows.length + idx + 1}`,
        created_at: new Date().toISOString(),
        ...item,
      }));
      if (!db[table]) db[table] = [];
      db[table].push(...inserted);
      return makeJsonResponse(wantsSingle ? inserted[0] : inserted, 201);
    }

    if (method === "PATCH") {
      if (table === "orders") {
        if (mockConfig.forceOrdersUpdateError) {
          return makeJsonResponse(
            { code: "XX000", message: "Simulated orders update failure" },
            500
          );
        }
        if (
          !mockConfig.ordersHasShippingDetailsColumn &&
          parsedBody &&
          Object.prototype.hasOwnProperty.call(parsedBody, "shipping_details")
        ) {
          return makeJsonResponse(
            { code: "42703", message: "column orders.shipping_details does not exist" },
            400
          );
        }
      }
      const matched = applyPostgrestFilters(rows, url.searchParams);
      const updated = [];
      for (const m of matched) {
        Object.assign(m, parsedBody);
        updated.push(table === "orders" ? projectOrderRow(m) : { ...m });
      }
      if (wantsSingle) return makeJsonResponse(updated[0] || null, 200);
      return makeJsonResponse(updated, 200);
    }
  }

  // 4. Mock Shiprocket External API (`https://apiv2.shiprocket.in/...`)
  if (url.hostname === "apiv2.shiprocket.in") {
    shiprocketCalls.push({ method, pathname: url.pathname, search: url.search, body: parsedBody });

    if (url.pathname.endsWith("/auth/login")) {
      return makeJsonResponse({ token: "mock-sr-bearer-token-2026" }, 200);
    }

    if (method === "GET" && url.pathname === "/v1/external/orders") {
      const search = String(url.searchParams.get("search") || "").trim().toLowerCase();
      const allExternal = Object.values(mockConfig.externalOrdersByChannelId || {});
      const matched = allExternal.filter((entry) =>
        String(entry.channel_order_id || "").toLowerCase().includes(search)
      );
      return makeJsonResponse({ data: matched }, 200);
    }

    if (method === "GET" && url.pathname.startsWith("/v1/external/shipments/")) {
      const sid = decodeURIComponent(url.pathname.replace("/v1/external/shipments/", "").split("/")[0]);
      const rec = mockConfig.externalShipmentsById?.[sid];
      if (!rec) return makeJsonResponse({ message: "Shipment not found", status_code: 404 }, 404);
      return makeJsonResponse({ data: rec }, 200);
    }

    if (method === "GET" && url.pathname.startsWith("/v1/external/orders/show/")) {
      const oid = decodeURIComponent(url.pathname.replace("/v1/external/orders/show/", "").split("/")[0]);
      const rec = mockConfig.externalOrdersById?.[oid];
      if (!rec) return makeJsonResponse({ message: "Order not found", status_code: 404 }, 404);
      return makeJsonResponse({ data: rec }, 200);
    }

    if (method === "POST" && url.pathname.endsWith("/orders/create/adhoc")) {
      if (mockConfig.shiprocketCreateDelayMs > 0) {
        await new Promise((r) => setTimeout(r, mockConfig.shiprocketCreateDelayMs));
      }
      if (mockConfig.shiprocketTimeoutOnCreate) {
        const abortErr = new Error("The operation was aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      if (mockConfig.shiprocketCreateStatus !== 200) {
        return makeJsonResponse(
          mockConfig.shiprocketCreateErrorBody || { message: "Shiprocket create failed" },
          mockConfig.shiprocketCreateStatus
        );
      }
      const nextId = 800000 + shiprocketCalls.length;
      return makeJsonResponse(
        {
          order_id: nextId + 1000,
          shipment_id: nextId,
          status: "NEW",
          awb_code: "",
          courier_name: "",
        },
        200
      );
    }

    if (method === "POST" && url.pathname.endsWith("/courier/assign/awb")) {
      const sid = String(parsedBody?.shipment_id || "800001");
      return makeJsonResponse(
        {
          awb_assign_status: 1,
          response: {
            data: {
              awb_code: `AWB${sid}`,
              courier_name: "Delhivery Surface",
              courier_company_id: 43,
            },
          },
        },
        200
      );
    }

    if (method === "POST" && url.pathname.endsWith("/courier/generate/label")) {
      return makeJsonResponse({ label_created: 1, label_url: MOCK_LABEL_URL }, 200);
    }

    if (method === "POST" && url.pathname.endsWith("/manifests/generate")) {
      if (mockConfig.shiprocketManifestFail) {
        return makeJsonResponse(
          { status_code: 422, message: "Manifest cannot be generated yet for this courier" },
          422
        );
      }
      return makeJsonResponse(
        { status: 1, manifest_url: MOCK_MANIFEST_URL },
        200
      );
    }
  }

  throw new Error(`Unexpected live network request blocked by test harness: ${method} ${urlStr}`);
};

test.after(() => {
  globalThis.fetch = originalFetch;
});

const adminShipmentsRoute = await import("../app/api/admin/shipments/route.ts");
const partnerShipmentsRoute = await import("../app/api/partner/shipments/route.ts");
const webhookRoute = await import("../app/api/shipments/webhook/route.ts");
const shippingLib = await import("../lib/shipping.ts");

function makeAuthRequest(url, method, token, body) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

// =============================================================================
// 1. DATABASE SCHEMA PREFLIGHT (HEALTHY SCHEMA)
// =============================================================================
test("1. Schema preflight reports ready=true when sf_shipments and orders.shipping_details exist", async () => {
  resetFixture();

  const getRes = await adminShipmentsRoute.GET(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "GET", "tok-admin")
  );
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.success, true);
  assert.equal(getJson.migrationPending, false);
  assert.equal(getJson.schemaStatus.ready, true);
  assert.deepEqual(getJson.schemaStatus.missingItems, []);

  const postRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "preflight_schema",
    })
  );
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.success, true);
  assert.equal(postJson.schemaStatus.ready, true);
  assert.equal(postJson.schemaStatus.sfShipmentsTable, true);
  assert.equal(postJson.schemaStatus.ordersShippingDetailsColumn, true);
});

// =============================================================================
// 2. MISSING sf_shipments TABLE DETECTION & STRICT PREFLIGHT BLOCK
// =============================================================================
test("2. Missing public.sf_shipments table is detected cleanly and blocked before Shiprocket on strict preflight", async () => {
  resetFixture({ sfShipmentsTableExists: false, ordersHasShippingDetailsColumn: true });

  const getRes = await adminShipmentsRoute.GET(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "GET", "tok-admin")
  );
  const getJson = await getRes.json();
  assert.equal(getRes.status, 200);
  assert.equal(getJson.migrationPending, true);
  assert.equal(getJson.schemaStatus.sfShipmentsTable, false);
  assert.equal(getJson.schemaStatus.ordersShippingDetailsColumn, true);
  assert.equal(getJson.schemaStatus.ready, false);
  assert.ok(getJson.schemaStatus.missingItems.includes("public.sf_shipments table"));

  const createRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
      require_full_schema: true,
    })
  );
  assert.equal(createRes.status, 503);
  const createJson = await createRes.json();
  assert.equal(createJson.error_code, "DATABASE_MIGRATION_REQUIRED");
  assert.equal(createJson.migrationPending, true);
  assert.equal(shiprocketCalls.length, 0, "Zero Shiprocket calls allowed when schema is incomplete");
});

// =============================================================================
// 3. MISSING orders.shipping_details COLUMN & BOTH MISSING BLOCK
// =============================================================================
test("3. Missing public.orders.shipping_details (and both missing) blocked cleanly with zero Shiprocket calls", async () => {
  resetFixture({ sfShipmentsTableExists: true, ordersHasShippingDetailsColumn: false });

  const preRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "preflight_schema",
    })
  );
  const preJson = await preRes.json();
  assert.equal(preJson.schemaStatus.sfShipmentsTable, true);
  assert.equal(preJson.schemaStatus.ordersShippingDetailsColumn, false);
  assert.equal(preJson.schemaStatus.ready, false);
  assert.ok(preJson.schemaStatus.missingItems.includes("public.orders.shipping_details column"));

  const strictRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
      require_full_schema: true,
    })
  );
  assert.equal(strictRes.status, 503);
  assert.equal(shiprocketCalls.length, 0);

  // When BOTH are missing (exact production incident state), create is blocked unconditionally
  resetFixture({ sfShipmentsTableExists: false, ordersHasShippingDetailsColumn: false });
  const bothMissingRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: INCIDENT_ORDER_ID,
    })
  );
  assert.equal(bothMissingRes.status, 503);
  const bothMissingJson = await bothMissingRes.json();
  assert.equal(bothMissingJson.error_code, "DATABASE_MIGRATION_REQUIRED");
  assert.match(bothMissingJson.error, /public\.sf_shipments table/i);
  assert.match(bothMissingJson.error, /public\.orders\.shipping_details column/i);
  assert.equal(shiprocketCalls.length, 0);
});

// =============================================================================
// 4. VALID SHIPMENT CREATION + DUAL PERSISTENCE + MANIFEST GENERATION
// =============================================================================
test("4. Valid shipment creation persists to BOTH sf_shipments and orders.shipping_details and generates manifest", async () => {
  resetFixture();

  const createRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
      weight_grams: 500,
      length_cm: 20,
      breadth_cm: 15,
      height_cm: 10,
      auto_assign_awb_and_label: true,
    })
  );
  assert.equal(createRes.status, 200);
  const createJson = await createRes.json();
  assert.equal(createJson.success, true);
  assert.equal(createJson.persistedToShipmentsTable, true);
  assert.equal(createJson.orderStatus, "ready_to_ship", "Must NOT mark order shipped on create");
  assert.equal(db.sf_shipments.length, 1);

  const savedOrder = db.orders.find((o) => o.id === IDS.orderNew);
  assert.equal(savedOrder.shipping_details.shiprocket_shipment_id, createJson.shipment.shiprocket_shipment_id);
  assert.equal(savedOrder.shipping_details.awb_code, createJson.shipment.awb_code);
  assert.equal(savedOrder.razorpay_payment_id, "pay_RzpNew01", "Razorpay payment ID must be untouched");
  assert.equal(savedOrder.payment_status, "paid");

  // Manifest generation succeeds and persists manifest_url
  const manifestRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "generate_manifest",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(manifestRes.status, 200);
  const manifestJson = await manifestRes.json();
  assert.equal(manifestJson.success, true);
  assert.equal(manifestJson.manifestUrl, MOCK_MANIFEST_URL);
  assert.equal(savedOrder.shipping_details.manifest_url, MOCK_MANIFEST_URL);

  // Manifest failure returns clean structured error without corrupting DB
  mockConfig.shiprocketManifestFail = true;
  const manifestFailRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "generate_manifest",
      order_id: IDS.orderNew,
      force_regenerate: true,
    })
  );
  assert.equal(manifestFailRes.status, 422);
  const manifestFailJson = await manifestFailRes.json();
  assert.equal(manifestFailJson.success, false);
  assert.equal(manifestFailJson.error_code, "SHIPROCKET_VALIDATION_FAILED");
});

// =============================================================================
// 5. EXISTING SHIPMENT DETECTION BEFORE CREATE (PREVENTS DUPLICATE FOR 1792303853)
// =============================================================================
test("5. Pre-create Shiprocket lookup detects existing shipment 1792303853 and links without creating duplicate", async () => {
  resetFixture({
    externalOrdersByChannelId: {
      [`SF-${INCIDENT_ORDER_ID}`]: {
        id: INCIDENT_SR_ORDER_ID,
        channel_order_id: `SF-${INCIDENT_ORDER_ID}`,
        status: "NEW",
        customer_pincode: "531026",
        customer_name: "swamy muchakarla",
        shipments: [
          {
            id: INCIDENT_SHIPMENT_ID,
            awb: "",
            courier: "",
            status: "NEW",
            weight: 0.5,
            dimensions: "20x15x10",
          },
        ],
      },
    },
  });

  const res = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: INCIDENT_ORDER_ID,
      weight_grams: 500,
      length_cm: 20,
      breadth_cm: 15,
      height_cm: 10,
    })
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.alreadyCreated, true);
  assert.equal(json.recoveredExisting, true);
  assert.equal(json.shipment.shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
  assert.equal(json.orderStatus, "ready_to_ship");

  const adhocCreates = shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc"));
  assert.equal(adhocCreates.length, 0, "MUST NEVER call POST /orders/create/adhoc when shipment exists externally");
  assert.equal(db.sf_shipments.length, 1);
  assert.equal(db.sf_shipments[0].shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
});

// =============================================================================
// 6. DUPLICATE SHIPMENT PREVENTION (LOCAL CHECK + DB 23505)
// =============================================================================
test("6. Duplicate shipment prevention blocks repeat local creates and surfaces DB 23505 as HTTP 409", async () => {
  resetFixture();

  const first = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(first.status, 200);
  const callsAfterFirst = shiprocketCalls.length;

  const second = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(second.status, 200);
  const secondJson = await second.json();
  assert.equal(secondJson.alreadyCreated, true);
  assert.equal(shiprocketCalls.length, callsAfterFirst, "Local duplicate must make 0 external Shiprocket calls");

  // DB unique constraint (23505) returns 409
  resetFixture({ forceShipmentsDuplicate23505: true });
  const dupDbRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(dupDbRes.status, 409);
  const dupDbJson = await dupDbRes.json();
  assert.equal(dupDbJson.error_code, "SHIPMENT_ALREADY_EXISTS");
});

// =============================================================================
// 7. SHIPROCKET API FAILURES (422 VALIDATION, 502 SERVER, TIMEOUT)
// =============================================================================
test("7. Shiprocket API failures (422, 502, timeout) return structured errors without corrupting DB", async () => {
  resetFixture({
    shiprocketCreateStatus: 422,
    shiprocketCreateErrorBody: {
      message: "Wrong pickup location entered.",
      errors: { pickup_location: ["Pickup location 'Primary' not verified"] },
    },
  });
  const res422 = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(res422.status, 422);
  const json422 = await res422.json();
  assert.equal(json422.success, false);
  assert.equal(db.sf_shipments.length, 0);

  resetFixture({
    shiprocketCreateStatus: 502,
    shiprocketCreateErrorBody: { message: "Shiprocket gateway unavailable" },
  });
  const res502 = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(res502.status, 502);
  assert.equal(db.sf_shipments.length, 0);

  resetFixture({ shiprocketTimeoutOnCreate: true });
  const resTimeout = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(resTimeout.status, 504);
  const jsonTimeout = await resTimeout.json();
  assert.equal(jsonTimeout.error_code, "SHIPROCKET_NETWORK_TIMEOUT");
  assert.equal(db.sf_shipments.length, 0);
});

// =============================================================================
// 8. DATABASE PERSISTENCE FAILURE AFTER SHIPROCKET ACCEPTANCE
// =============================================================================
test("8. Database persistence failure after Shiprocket create returns shipmentId and reconcileHint", async () => {
  resetFixture({ forceOrdersUpdateError: true });

  const orderFailRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(orderFailRes.status, 500);
  const orderFailJson = await orderFailRes.json();
  assert.equal(orderFailJson.error_code, "DATABASE_ORDER_UPDATE_FAILED");
  assert.ok(orderFailJson.shipmentId);
  assert.ok(orderFailJson.shiprocketOrderId);
  assert.equal(orderFailJson.reconcileHint?.action, "reconcile_shipment");
  assert.equal(orderFailJson.reconcileHint?.shipment_id, orderFailJson.shipmentId);

  resetFixture({ forceShipmentsSaveError: true });
  const shipFailRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: IDS.orderNew,
    })
  );
  assert.equal(shipFailRes.status, 500);
  const shipFailJson = await shipFailRes.json();
  assert.equal(shipFailJson.error_code, "DATABASE_SHIPMENT_SAVE_FAILED");
  assert.ok(shipFailJson.shipmentId);
  assert.equal(shipFailJson.reconcileHint?.action, "reconcile_shipment");
});

// =============================================================================
// 9. SHIPMENT RECONCILIATION FOR INCIDENT ORDER b0ce67cb... / SHIPMENT 1792303853
// =============================================================================
test("9. Safe reconciliation (dry-run + commit + AWB guard + idempotency) for incident shipment 1792303853", async () => {
  resetFixture({
    externalShipmentsById: {
      [INCIDENT_SHIPMENT_ID]: {
        id: INCIDENT_SHIPMENT_ID,
        order_id: INCIDENT_SR_ORDER_ID,
        channel_order_id: `SF-${INCIDENT_ORDER_ID}`,
        awb: "",
        courier: "",
        // Even if Shiprocket raw status looks shipped, missing AWB MUST NOT mark order shipped!
        status: "SHIPPED",
        weight: 0.5,
        dimensions: "20x15x10",
        customer_pincode: "531026",
      },
    },
  });

  // Step A: Dry Run makes ZERO DB mutations and ZERO create calls
  const dryRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "reconcile_shipment",
      order_id: INCIDENT_ORDER_ID,
      shipment_id: INCIDENT_SHIPMENT_ID,
      dry_run: true,
    })
  );
  assert.equal(dryRes.status, 200);
  const dryJson = await dryRes.json();
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.verified, true);
  assert.equal(dryJson.matchedBy, "channel_order_id_and_pincode");
  assert.equal(db.sf_shipments.length, 0, "Dry run must NOT write to sf_shipments");

  // Step B: Commit links shipment to BOTH sf_shipments and orders.shipping_details
  const commitRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "reconcile_shipment",
      order_id: INCIDENT_ORDER_ID,
      shipment_id: INCIDENT_SHIPMENT_ID,
      dry_run: false,
    })
  );
  assert.equal(commitRes.status, 200);
  const commitJson = await commitRes.json();
  assert.equal(commitJson.reconciled, true);
  assert.equal(commitJson.shipment.shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
  assert.equal(
    commitJson.orderStatus,
    "ready_to_ship",
    "Order must NEVER be marked shipped without a valid AWB"
  );
  assert.equal(db.sf_shipments.length, 1);

  const incidentOrder = db.orders.find((o) => o.id === INCIDENT_ORDER_ID);
  assert.equal(incidentOrder.shipping_details.shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
  assert.equal(incidentOrder.razorpay_payment_id, CUSTOMER_PII.razorpayPaymentId);
  assert.equal(incidentOrder.payment_status, "paid");

  // Step C: Idempotent repeat makes 0 new Shiprocket calls
  const callsBeforeRepeat = shiprocketCalls.length;
  const repeatRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "reconcile_shipment",
      order_id: INCIDENT_ORDER_ID,
      shipment_id: INCIDENT_SHIPMENT_ID,
      dry_run: false,
    })
  );
  assert.equal(repeatRes.status, 200);
  const repeatJson = await repeatRes.json();
  assert.equal(repeatJson.alreadyLinked, true);
  assert.equal(shiprocketCalls.length, callsBeforeRepeat);
});

// =============================================================================
// 10. CONCURRENT SHIPMENT CREATION LOCK
// =============================================================================
test("10. Concurrent shipment creation triggers 409 SHIPMENT_IN_FLIGHT and allows only 1 Shiprocket create", async () => {
  resetFixture({ shiprocketCreateDelayMs: 60 });

  const [resA, resB] = await Promise.all([
    adminShipmentsRoute.POST(
      makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
        action: "create_shipment",
        order_id: IDS.orderNew,
      })
    ),
    adminShipmentsRoute.POST(
      makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
        action: "create_shipment",
        order_id: IDS.orderNew,
      })
    ),
  ]);

  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  const conflictRes = resA.status === 409 ? resA : resB;
  const conflictJson = await conflictRes.json();
  assert.equal(conflictJson.error_code, "SHIPMENT_IN_FLIGHT");

  const adhocCreates = shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc"));
  assert.equal(adhocCreates.length, 1);
});

// =============================================================================
// 11. ADMIN PERMISSIONS ENFORCEMENT
// =============================================================================
test("11. Admin shipment endpoints reject unauthenticated (401) and non-admin (403) callers", async () => {
  resetFixture();

  const noAuth = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", null, {
      action: "preflight_schema",
    })
  );
  assert.equal(noAuth.status, 401);

  const custRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-customer", {
      action: "preflight_schema",
    })
  );
  assert.equal(custRes.status, 403);

  const sellerRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-seller-a", {
      action: "reconcile_shipment",
      order_id: INCIDENT_ORDER_ID,
      shipment_id: INCIDENT_SHIPMENT_ID,
    })
  );
  assert.equal(sellerRes.status, 403);
  assert.equal(shiprocketCalls.length, 0);
});

// =============================================================================
// 12. SELLER ISOLATION & ZERO CUSTOMER PII LEAKAGE
// =============================================================================
test("12. Seller isolation blocks cross-seller access (403) and seller recovery leaks zero customer PII", async () => {
  resetFixture();

  // Seller A cannot touch Seller B's suborder
  const crossRes = await partnerShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/partner/shipments", "POST", "tok-seller-a", {
      action: "create_shipment",
      suborder_id: IDS.subB,
    })
  );
  assert.equal(crossRes.status, 403);
  assert.equal(shiprocketCalls.length, 0);

  // Seller A creates shipment for own suborder -> zero customer PII in response
  const ownRes = await partnerShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/partner/shipments", "POST", "tok-seller-a", {
      action: "create_shipment",
      suborder_id: IDS.subA,
      weight_grams: 500,
      length_cm: 20,
      breadth_cm: 15,
      height_cm: 10,
    })
  );
  assert.equal(ownRes.status, 200);
  const rawText = await ownRes.text();
  assert.ok(!rawText.includes(CUSTOMER_PII.mobile), "Must NEVER leak customer mobile to seller");
  assert.ok(!rawText.includes(CUSTOMER_PII.email), "Must NEVER leak customer email to seller");
  assert.ok(!rawText.includes(CUSTOMER_PII.street), "Must NEVER leak customer street address to seller");
  assert.ok(!rawText.includes("pay_RzpMulti01"), "Must NEVER leak Razorpay payment ID to seller");
});

// =============================================================================
// 13. TRACKING WEBHOOK SECURITY, RETRY DEDUPLICATION, AND STATUS SAFETY
// =============================================================================
test("13. Shiprocket tracking webhook enforces auth, deduplicates retries, guards AWB, and never regresses delivered", async () => {
  resetFixture();
  webhookRoute.resetShiprocketWebhookDedupForTests();

  // Seed active shipment with AWB for incident order
  db.sf_shipments.push({
    id: "ship-wh-1",
    order_id: INCIDENT_ORDER_ID,
    suborder_id: null,
    seller_user_id: null,
    shiprocket_order_id: INCIDENT_SR_ORDER_ID,
    shiprocket_shipment_id: INCIDENT_SHIPMENT_ID,
    awb_code: "AWB1792303853",
    courier_name: "Delhivery Surface",
    status: "awb_assigned",
    current_tracking_status: "AWB Assigned",
    tracking_payload: {},
    updated_at: "2026-12-10T09:00:00.000Z",
  });

  // A. Invalid webhook token rejected with 401
  const badAuth = await webhookRoute.POST(
    new Request("https://swamyfoods.test/api/shipments/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": "wrong-token" },
      body: JSON.stringify({ awb: "AWB1792303853", current_status: "IN TRANSIT" }),
    })
  );
  assert.equal(badAuth.status, 401);

  // B. Valid tracking update advances status to shipped
  const whPayload = {
    awb: "AWB1792303853",
    shipment_id: INCIDENT_SHIPMENT_ID,
    order_id: INCIDENT_SR_ORDER_ID,
    courier_name: "Delhivery Surface",
    current_status: "IN TRANSIT",
    current_timestamp: "2026-12-10 11:30:00",
    scans: [{ date: "2026-12-10 11:30:00", activity: "Dispatched from Vizag Hub" }],
  };
  const firstWh = await webhookRoute.POST(
    new Request("https://swamyfoods.test/api/shipments/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.SHIPROCKET_WEBHOOK_TOKEN,
      },
      body: JSON.stringify(whPayload),
    })
  );
  assert.equal(firstWh.status, 200);
  const firstWhJson = await firstWh.json();
  assert.notEqual(firstWhJson.duplicate, true);
  assert.equal(firstWhJson.shipmentStatus, "shipped");
  assert.equal(db.orders.find((o) => o.id === INCIDENT_ORDER_ID).order_status, "shipped");

  // C. Exact webhook retry is safely deduplicated (200 { duplicate: true })
  const retryWh = await webhookRoute.POST(
    new Request("https://swamyfoods.test/api/shipments/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.SHIPROCKET_WEBHOOK_TOKEN,
      },
      body: JSON.stringify(whPayload),
    })
  );
  assert.equal(retryWh.status, 200);
  const retryWhJson = await retryWh.json();
  assert.equal(retryWhJson.duplicate, true);

  // D. Delivered order NEVER regresses on out-of-order delayed webhook
  const deliveredWh = await webhookRoute.POST(
    new Request("https://swamyfoods.test/api/shipments/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.SHIPROCKET_WEBHOOK_TOKEN,
      },
      body: JSON.stringify({
        awb: "AWB1792303853",
        shipment_id: INCIDENT_SHIPMENT_ID,
        current_status: "DELIVERED",
        current_timestamp: "2026-12-11 16:00:00",
      }),
    })
  );
  assert.equal(deliveredWh.status, 200);
  assert.equal(db.orders.find((o) => o.id === INCIDENT_ORDER_ID).order_status, "delivered");

  const staleOutOfOrderWh = await webhookRoute.POST(
    new Request("https://swamyfoods.test/api/shipments/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.SHIPROCKET_WEBHOOK_TOKEN,
      },
      body: JSON.stringify({
        awb: "AWB1792303853",
        shipment_id: INCIDENT_SHIPMENT_ID,
        current_status: "IN TRANSIT",
        current_timestamp: "2026-12-10 15:00:00",
      }),
    })
  );
  assert.equal(staleOutOfOrderWh.status, 200);
  assert.equal(
    db.orders.find((o) => o.id === INCIDENT_ORDER_ID).order_status,
    "delivered",
    "Delivered order must NEVER regress to shipped"
  );

  // E. Webhook without AWB NEVER marks an order shipped
  db.sf_shipments.push({
    id: "ship-wh-no-awb",
    order_id: IDS.orderNew,
    shiprocket_shipment_id: "777001",
    awb_code: null,
    courier_name: null,
    status: "created",
    tracking_payload: {},
  });
  const noAwbWh = await webhookRoute.POST(
    new Request("https://swamyfoods.test/api/shipments/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.SHIPROCKET_WEBHOOK_TOKEN,
      },
      body: JSON.stringify({
        shipment_id: "777001",
        current_status: "IN TRANSIT",
        current_timestamp: "2026-12-10 12:00:00",
      }),
    })
  );
  assert.equal(noAwbWh.status, 200);
  assert.notEqual(
    db.orders.find((o) => o.id === IDS.orderNew).order_status,
    "shipped",
    "Order must NEVER be marked shipped without valid AWB"
  );
});

// =============================================================================
// 14. EXISTING PAID ORDER COMPATIBILITY (EXACT INCIDENT ORDER SHAPE)
// =============================================================================
test("14. Existing paid order b0ce67cb-0a0f-4e59-b124-45695ac4f676 (₹211.72, 500g, 20x15x10cm) works seamlessly", async () => {
  resetFixture();

  const createRes = await adminShipmentsRoute.POST(
    makeAuthRequest("https://swamyfoods.test/api/admin/shipments", "POST", "tok-admin", {
      action: "create_shipment",
      order_id: INCIDENT_ORDER_ID,
      weight_grams: 500,
      length_cm: 20,
      breadth_cm: 15,
      height_cm: 10,
    })
  );
  assert.equal(createRes.status, 200);
  const json = await createRes.json();
  assert.equal(json.success, true);
  assert.equal(json.shipment.package_weight_grams, 500);
  assert.equal(json.shipment.package_length_cm, 20);
  assert.equal(json.shipment.package_breadth_cm, 15);
  assert.equal(json.shipment.package_height_cm, 10);

  const order = db.orders.find((o) => o.id === INCIDENT_ORDER_ID);
  assert.equal(order.total_amount, 211.72);
  assert.equal(order.customer_name, "swamy muchakarla");
  assert.equal(order.payment_status, "paid");
  assert.equal(order.razorpay_order_id, CUSTOMER_PII.razorpayOrderId);
  assert.equal(order.razorpay_payment_id, CUSTOMER_PII.razorpayPaymentId);
  assert.equal(order.order_status, "ready_to_ship");
});

// =============================================================================
// 15. NORMAL CHECKOUT SHIPPING COMPATIBILITY & SAFE SQL MIGRATION AUDIT
// =============================================================================
test("15. Normal checkout shipping calculation and Step 5 SQL repair/verify migrations pass safety audit", async () => {
  // Normal checkout shipping quote remains 100% functional
  const quote = shippingLib.calculateShippingQuote(
    {
      destinationPincode: "531026",
      subtotal: 161.72,
      items: [
        {
          name: "Traditional Madugula Halwa 500g",
          price: 161.72,
          quantity: 1,
          weight_grams: 500,
        },
      ],
    },
    shippingLib.getDefaultShippingConfig()
  );
  assert.ok(quote && typeof quote === "object");
  assert.equal(quote.serviceable, true);
  assert.ok(Number.isFinite(Number(quote.shippingCharge)));
  assert.ok(Number(quote.totalWeightGrams) >= 500);

  // Verify Step 5 SQL repair migration is non-destructive, transactional, and schema-reloading
  const repairSql = readProjectFile(
    "database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening.sql"
  );
  const repairSqlNoComments = repairSql.replace(/--.*$/gm, "");
  assert.match(repairSqlNoComments, /\bBEGIN;/i);
  assert.match(repairSqlNoComments, /\bCOMMIT;/i);
  assert.match(repairSqlNoComments, /NOTIFY pgrst,\s*'reload schema'/i);
  assert.match(repairSqlNoComments, /sf_shiprocket_webhook_events/i);
  assert.match(repairSqlNoComments, /ENABLE ROW LEVEL SECURITY/i);
  assert.doesNotMatch(repairSqlNoComments, /\bDROP\s+TABLE\b/i, "No DROP TABLE allowed");
  assert.doesNotMatch(repairSqlNoComments, /\bDROP\s+COLUMN\b/i, "No DROP COLUMN allowed");
  assert.doesNotMatch(repairSqlNoComments, /\bTRUNCATE\b/i, "No TRUNCATE allowed");
  assert.doesNotMatch(repairSqlNoComments, /\bDELETE\s+FROM\b/i, "No DELETE FROM allowed");
  assert.doesNotMatch(repairSqlNoComments, /USING\s*\(\s*true\s*\)/i, "No permissive USING (true) RLS policy allowed");

  // Verify Step 6 SQL verification script is 100% read-only
  const verifySql = readProjectFile(
    "database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening_verify.sql"
  );
  const verifySqlNoComments = verifySql.replace(/--.*$/gm, "");
  assert.match(verifySqlNoComments, /b0ce67cb-0a0f-4e59-b124-45695ac4f676/i);
  assert.doesNotMatch(
    verifySqlNoComments,
    /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE)\b/i,
    "Verification SQL must be strictly read-only"
  );
});
