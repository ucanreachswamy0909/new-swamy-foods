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

// Isolated mock-only env (ZERO live Supabase or Shiprocket calls)
const MOCK_SUPABASE_ORIGIN = "https://mock-seller-shiprocket-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key-seller-shipments";
process.env.SHIPROCKET_EMAIL = "ops@swamyfoods.mock.invalid";
process.env.SHIPROCKET_PASSWORD = "mock-shiprocket-password";
process.env.SHIPROCKET_PICKUP_LOCATION = "Primary";
process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "false";

const IDS = {
  admin: "10000000-0000-4000-8000-000000000001",
  sellerA: "10000000-0000-4000-8000-000000000002",
  sellerB: "10000000-0000-4000-8000-000000000003",
  customer: "10000000-0000-4000-8000-000000000004",
  sellerUnregistered: "10000000-0000-4000-8000-000000000005",
  sellerPending: "10000000-0000-4000-8000-000000000006",
  orderAdmin: "SF-ORD-1001",
  orderMulti: "SF-ORD-2002",
  subA: "20000000-0000-4000-8000-00000000000a",
  subB: "20000000-0000-4000-8000-00000000000b",
};

const CUSTOMER_PII = {
  mobile: "9876543210",
  email: "secret.customer@example.invalid",
  street: "Flat 402, Secret Lane, Madugula Main Road",
  razorpayOrderId: "order_RzpSecret12345",
  razorpayPaymentId: "pay_RzpSecret67890",
  razorpaySignature: "sig_RzpSecretABCDE",
};

const USERS_BY_TOKEN = new Map([
  ["tok-admin", { id: IDS.admin, email: "admin@swamyfoods.mock.invalid" }],
  ["tok-seller-a", { id: IDS.sellerA, email: "sellera@swamyfoods.mock.invalid" }],
  ["tok-seller-b", { id: IDS.sellerB, email: "sellerb@swamyfoods.mock.invalid" }],
  ["tok-customer", { id: IDS.customer, email: CUSTOMER_PII.email }],
  ["tok-seller-unregistered", { id: IDS.sellerUnregistered, email: "orphan.seller@swamyfoods.mock.invalid" }],
  ["tok-seller-pending", { id: IDS.sellerPending, email: "pending.seller@swamyfoods.mock.invalid" }],
]);

const LABEL_URL_ADMIN = "https://kr-shipmultichannel.s3.ap-southeast-1.amazonaws.com/labels/admin-1001.pdf";
const LABEL_URL_SELLER_A = "https://kr-shipmultichannel.s3.ap-southeast-1.amazonaws.com/labels/seller-a-2002.pdf";
const LABEL_URL_SELLER_B = "https://kr-shipmultichannel.s3.ap-southeast-1.amazonaws.com/labels/seller-b-2002.pdf";
const MOCK_PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "utf8");

let db = {};
let shiprocketCalls = [];
let rpcCalls = [];
let shiprocketConfig = {
  rejectPrimaryPickupOnce: false,
  sfShipmentsMissing: false,
  rpcMissing: false,
  forceRpcDuplicate23505: false,
  oversizedLabelPdf: false,
  spoofedPdfBytes: false,
  piiTrackingScans: false,
  nextShipmentSeq: 5000,
  failAuthStatus: null,
  customAdhocResponse: null,
  failOrderLoadDb: false,
  failOrderUpdateDb: false,
  timeoutAdhoc: false,
  expireTokenOnce: false,
  reconcileShipmentsById: {},
  reconcileOrdersById: {},
};

function resetState(opts = {}) {
  shiprocketCalls = [];
  rpcCalls = [];
  shiprocketConfig = {
    rejectPrimaryPickupOnce: Boolean(opts.rejectPrimaryPickupOnce),
    sfShipmentsMissing: Boolean(opts.sfShipmentsMissing),
    rpcMissing: Boolean(opts.rpcMissing),
    forceRpcDuplicate23505: Boolean(opts.forceRpcDuplicate23505),
    oversizedLabelPdf: Boolean(opts.oversizedLabelPdf),
    spoofedPdfBytes: Boolean(opts.spoofedPdfBytes),
    piiTrackingScans: Boolean(opts.piiTrackingScans),
    nextShipmentSeq: 5000,
    failAuthStatus: opts.failAuthStatus ?? null,
    customAdhocResponse: opts.customAdhocResponse ?? null,
    failOrderLoadDb: Boolean(opts.failOrderLoadDb),
    failOrderUpdateDb: Boolean(opts.failOrderUpdateDb),
    timeoutAdhoc: Boolean(opts.timeoutAdhoc),
    expireTokenOnce: Boolean(opts.expireTokenOnce),
    reconcileShipmentsById: opts.reconcileShipmentsById ?? {},
    reconcileOrdersById: opts.reconcileOrdersById ?? {},
  };

  db = {
    sf_profiles: [
      { user_id: IDS.admin, role: "admin", is_active: true, full_name: "Swamy Admin" },
      { user_id: IDS.sellerA, role: "business_partner", is_active: true, full_name: "Seller Alpha" },
      { user_id: IDS.sellerB, role: "business_partner", is_active: true, full_name: "Seller Beta" },
      { user_id: IDS.customer, role: "retail", is_active: true, full_name: "Lakshmi Customer" },
      { user_id: IDS.sellerUnregistered, role: "business_partner", is_active: true, full_name: "Unregistered Seller" },
      { user_id: IDS.sellerPending, role: "business_partner", is_active: true, full_name: "Pending Seller" },
    ],
    sf_partners: [
      {
        id: "partner-a",
        user_id: IDS.sellerA,
        business_name: "Madugula Halwa House",
        status: "approved",
        allow_login: true,
        is_active: true,
        shiprocket_pickup_location: "SellerAlphaWarehouse",
      },
      {
        id: "partner-b",
        user_id: IDS.sellerB,
        business_name: "Vizag Sweets Co",
        status: "approved",
        allow_login: true,
        is_active: true,
        shiprocket_pickup_location: "SellerBetaWarehouse",
      },
      {
        id: "partner-pending",
        user_id: IDS.sellerPending,
        business_name: "Unapproved Kitchen",
        status: "pending",
        allow_login: true,
        is_active: true,
        shiprocket_pickup_location: "PendingHub",
      },
    ],
    orders: [
      {
        id: IDS.orderAdmin,
        user_id: IDS.customer,
        customer_name: "Lakshmi Devi",
        customer_mobile: `+91 ${CUSTOMER_PII.mobile}`,
        customer_email: CUSTOMER_PII.email,
        customer_address: CUSTOMER_PII.street,
        customer_city: "Visakhapatnam",
        customer_state: "Andhra Pradesh",
        customer_pincode: "530016",
        destination_pincode: "530016",
        items: [
          {
            product_id: "prod-halwa-250",
            name: "Madugula Normal Halwa — 250g",
            price: 150,
            quantity: 1,
            weight_grams: 250,
          },
        ],
        subtotal_amount: 150,
        shipping_amount: 60,
        discount_amount: 0,
        total_amount: 210,
        total_weight_grams: 350,
        payment_status: "paid",
        order_status: "ready_to_ship",
        razorpay_order_id: CUSTOMER_PII.razorpayOrderId,
        razorpay_payment_id: CUSTOMER_PII.razorpayPaymentId,
        razorpay_signature: CUSTOMER_PII.razorpaySignature,
        shipping_details: {
          zone_name: "Andhra Pradesh",
        },
        created_at: "2026-12-08T08:00:00.000Z",
      },
      {
        id: IDS.orderMulti,
        user_id: IDS.customer,
        customer_name: "Lakshmi Devi",
        customer_mobile: CUSTOMER_PII.mobile,
        customer_email: CUSTOMER_PII.email,
        customer_address: CUSTOMER_PII.street,
        customer_city: "Hyderabad",
        customer_state: "Telangana",
        customer_pincode: "500081",
        destination_pincode: "500081",
        items: [
          {
            product_id: "prod-a-1",
            name: "Madugula Dry Fruit Halwa 500g",
            price: 380,
            quantity: 1,
            weight_grams: 500,
          },
          {
            product_id: "prod-b-1",
            name: "Kaju Pootharekulu Box 250g",
            price: 290,
            quantity: 2,
            weight_grams: 250,
          },
        ],
        subtotal_amount: 960,
        shipping_amount: 80,
        discount_amount: 0,
        total_amount: 1040,
        total_weight_grams: 1200,
        payment_status: "paid",
        order_status: "ready_to_ship",
        razorpay_order_id: CUSTOMER_PII.razorpayOrderId,
        razorpay_payment_id: CUSTOMER_PII.razorpayPaymentId,
        razorpay_signature: CUSTOMER_PII.razorpaySignature,
        shipping_details: {
          zone_name: "Telangana",
        },
        created_at: "2026-12-08T09:00:00.000Z",
      },
    ],
    sf_seller_suborders: [
      {
        id: IDS.subA,
        order_id: IDS.orderMulti,
        seller_user_id: IDS.sellerA,
        seller_name: "Madugula Halwa House",
        items: [
          {
            product_id: "prod-a-1",
            name: "Madugula Dry Fruit Halwa 500g",
            price: 380,
            quantity: 1,
            weight_grams: 500,
          },
        ],
        item_count: 1,
        subtotal_amount: 380,
        allocated_shipping_amount: 40,
        commission_rate_pct: 10,
        commission_amount: 38,
        net_seller_payable: 342,
        payment_status: "paid",
        fulfillment_status: "ready_to_ship",
        acceptance_status: "accepted",
        courier_name: null,
        awb_code: null,
        tracking_url: null,
        created_at: "2026-12-08T09:01:00.000Z",
      },
      {
        id: IDS.subB,
        order_id: IDS.orderMulti,
        seller_user_id: IDS.sellerB,
        seller_name: "Vizag Sweets Co",
        items: [
          {
            product_id: "prod-b-1",
            name: "Kaju Pootharekulu Box 250g",
            price: 290,
            quantity: 2,
            weight_grams: 250,
          },
        ],
        item_count: 2,
        subtotal_amount: 580,
        allocated_shipping_amount: 40,
        commission_rate_pct: 10,
        commission_amount: 58,
        net_seller_payable: 522,
        payment_status: "paid",
        fulfillment_status: "ready_to_ship",
        acceptance_status: "accepted",
        courier_name: null,
        awb_code: null,
        tracking_url: null,
        created_at: "2026-12-08T09:01:00.000Z",
      },
    ],
    sf_shipments: [],
    sf_partner_activity_logs: [],
    sf_admin_notifications: [],
    sf_audit_events: [],
    sf_partner_settlements: [],
    sf_refunds: [],
    products: [],
    sf_commission_rules: [],
    sf_site_settings: [],
  };
}

function applyPostgrestFilters(rows, searchParams) {
  let out = [...rows];
  for (const [key, val] of searchParams.entries()) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(key)) continue;
    if (val.startsWith("eq.")) {
      const target = val.slice(3);
      out = out.filter((r) => String(r[key]) === target);
    } else if (val.startsWith("neq.")) {
      const target = val.slice(4);
      out = out.filter((r) => String(r[key]) !== target);
    } else if (val.startsWith("in.(") && val.endsWith(")")) {
      const list = val
        .slice(4, -1)
        .split(",")
        .map((s) => s.replace(/^"|"$/g, ""));
      out = out.filter((r) => list.includes(String(r[key])));
    } else if (val === "is.null") {
      out = out.filter((r) => r[key] === null || r[key] === undefined);
    } else if (val === "not.is.null") {
      out = out.filter((r) => r[key] !== null && r[key] !== undefined);
    }
  }
  const orderParam = searchParams.get("order");
  if (orderParam) {
    const [col, dir] = orderParam.split(".");
    const desc = dir === "desc";
    out.sort((a, b) => {
      const av = String(a[col] ?? "");
      const bv = String(b[col] ?? "");
      return desc ? bv.localeCompare(av) : av.localeCompare(bv);
    });
  }
  const offset = Number(searchParams.get("offset") || 0);
  const limit = searchParams.get("limit") ? Number(searchParams.get("limit")) : null;
  if (offset > 0) out = out.slice(offset);
  if (limit !== null && Number.isFinite(limit)) out = out.slice(0, limit);
  return out;
}

function projectSelect(rows, selectParam) {
  if (!selectParam || selectParam === "*") return rows.map((r) => ({ ...r }));
  const cols = selectParam
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return rows.map((r) => {
    const obj = {};
    for (const c of cols) {
      if (c in r) obj[c] = r[c];
    }
    return obj;
  });
}

function makeJsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

// Install global fetch mock BEFORE dynamically importing routes
globalThis.fetch = async (input, init = {}) => {
  const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers || {});
  const url = new URL(urlStr);

  // 1. Mock Supabase Auth (/auth/v1/user)
  if (url.origin === MOCK_SUPABASE_ORIGIN && url.pathname.startsWith("/auth/v1/user")) {
    const authHeader = headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const user = USERS_BY_TOKEN.get(token);
    if (!user) return makeJsonResponse({ error: "Invalid token" }, 401);
    return makeJsonResponse(user, 200);
  }

  // 2. Mock Supabase PostgREST RPC (/rest/v1/rpc/<fn>)
  if (url.origin === MOCK_SUPABASE_ORIGIN && url.pathname.startsWith("/rest/v1/rpc/")) {
    const fnName = url.pathname.replace("/rest/v1/rpc/", "").split("/")[0];
    const rawBody = typeof init.body === "string" ? init.body : "";
    const args = rawBody ? JSON.parse(rawBody) : {};
    rpcCalls.push({ fnName, args });

    if (fnName === "sf_upsert_shipment_atomic") {
      if (shiprocketConfig.sfShipmentsMissing) {
        return makeJsonResponse(
          {
            code: "42P01",
            message: "relation \"public.sf_shipments\" does not exist",
          },
          404
        );
      }
      if (shiprocketConfig.rpcMissing) {
        return makeJsonResponse(
          {
            code: "PGRST202",
            message: "Could not find the function public.sf_upsert_shipment_atomic in the schema cache",
          },
          404
        );
      }
      if (shiprocketConfig.forceRpcDuplicate23505) {
        return makeJsonResponse(
          {
            code: "23505",
            message: "Active shipment already exists for this order/suborder scope.",
          },
          409
        );
      }

      if (!db.sf_shipments) db.sf_shipments = [];
      const orderId = String(args.p_order_id || "");
      const suborderId = args.p_suborder_id || null;
      const sellerUserId = suborderId ? args.p_seller_user_id || null : null;
      const allowUpdate = args.p_allow_update !== false;
      const status = String(args.p_status || "created").trim().toLowerCase();
      const nowIso = new Date().toISOString();

      const existingIdx = db.sf_shipments.findIndex((r) => {
        const isCancelled = String(r.status || "").trim().toLowerCase() === "cancelled";
        if (isCancelled) return false;
        if (suborderId) {
          return String(r.suborder_id || "") === String(suborderId);
        }
        return String(r.order_id || "") === orderId && !r.suborder_id;
      });

      if (existingIdx >= 0) {
        if (!allowUpdate) {
          return makeJsonResponse(
            {
              code: "23505",
              message: "Active shipment already exists for this order/suborder scope.",
            },
            409
          );
        }
        const cur = db.sf_shipments[existingIdx];
        const updated = {
          ...cur,
          provider: args.p_provider || cur.provider || "shiprocket",
          shiprocket_order_id: args.p_shiprocket_order_id ?? cur.shiprocket_order_id ?? null,
          shiprocket_shipment_id: args.p_shiprocket_shipment_id ?? cur.shiprocket_shipment_id ?? null,
          awb_code: args.p_awb_code ?? cur.awb_code ?? null,
          courier_name: args.p_courier_name ?? cur.courier_name ?? null,
          courier_company_id: args.p_courier_company_id ?? cur.courier_company_id ?? null,
          status,
          current_tracking_status: args.p_current_tracking_status ?? cur.current_tracking_status ?? null,
          tracking_url: args.p_tracking_url ?? cur.tracking_url ?? null,
          pickup_scheduled_at: args.p_pickup_scheduled_at ?? cur.pickup_scheduled_at ?? null,
          pickup_token_number: args.p_pickup_token_number ?? cur.pickup_token_number ?? null,
          pickup_location: args.p_pickup_location ?? cur.pickup_location ?? null,
          package_weight_grams: args.p_package_weight_grams ?? cur.package_weight_grams ?? null,
          package_length_cm: args.p_package_length_cm ?? cur.package_length_cm ?? null,
          package_breadth_cm: args.p_package_breadth_cm ?? cur.package_breadth_cm ?? null,
          package_height_cm: args.p_package_height_cm ?? cur.package_height_cm ?? null,
          label_url: args.p_clear_label_url ? null : (args.p_label_url ?? cur.label_url ?? null),
          label_generated_at: args.p_clear_label_url ? null : (args.p_label_generated_at ?? cur.label_generated_at ?? null),
          raw_create_response: args.p_raw_create_response ?? cur.raw_create_response ?? null,
          tracking_payload: args.p_tracking_payload ?? cur.tracking_payload ?? null,
          last_tracked_at: args.p_last_tracked_at ?? cur.last_tracked_at ?? null,
          updated_at: nowIso,
        };
        db.sf_shipments[existingIdx] = updated;
        return makeJsonResponse(updated, 200);
      }

      const inserted = {
        id: `row-sf_shipments-${db.sf_shipments.length + 1}`,
        order_id: orderId,
        suborder_id: suborderId,
        seller_user_id: sellerUserId,
        provider: args.p_provider || "shiprocket",
        shiprocket_order_id: args.p_shiprocket_order_id ?? null,
        shiprocket_shipment_id: args.p_shiprocket_shipment_id ?? null,
        awb_code: args.p_awb_code ?? null,
        courier_name: args.p_courier_name ?? null,
        courier_company_id: args.p_courier_company_id ?? null,
        status,
        current_tracking_status: args.p_current_tracking_status ?? null,
        tracking_url: args.p_tracking_url ?? null,
        pickup_scheduled_at: args.p_pickup_scheduled_at ?? null,
        pickup_token_number: args.p_pickup_token_number ?? null,
        pickup_location: args.p_pickup_location ?? null,
        package_weight_grams: args.p_package_weight_grams ?? null,
        package_length_cm: args.p_package_length_cm ?? null,
        package_breadth_cm: args.p_package_breadth_cm ?? null,
        package_height_cm: args.p_package_height_cm ?? null,
        label_url: args.p_clear_label_url ? null : (args.p_label_url ?? null),
        label_generated_at: args.p_clear_label_url ? null : (args.p_label_generated_at ?? null),
        created_by_user_id: args.p_created_by_user_id ?? null,
        created_by_role: args.p_created_by_role ?? null,
        raw_create_response: args.p_raw_create_response ?? null,
        tracking_payload: args.p_tracking_payload ?? null,
        last_tracked_at: args.p_last_tracked_at ?? null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.sf_shipments.push(inserted);
      return makeJsonResponse(inserted, 200);
    }

    return makeJsonResponse(
      { code: "PGRST202", message: `Unknown RPC ${fnName}` },
      404
    );
  }

  // 2b. Mock Supabase PostgREST (/rest/v1/<table>)
  if (url.origin === MOCK_SUPABASE_ORIGIN && url.pathname.startsWith("/rest/v1/")) {
    const table = url.pathname.replace("/rest/v1/", "").split("/")[0];

    if (table === "sf_shipments" && shiprocketConfig.sfShipmentsMissing) {
      return makeJsonResponse(
        {
          code: "PGRST205",
          message: "Could not find the table 'public.sf_shipments' in the schema cache",
        },
        404
      );
    }

    if (table === "orders" && method === "GET" && shiprocketConfig.failOrderLoadDb) {
      return makeJsonResponse(
        {
          code: "XX000",
          message: "Simulated Supabase connection failure during order lookup",
        },
        500
      );
    }

    if (table === "orders" && method === "PATCH" && shiprocketConfig.failOrderUpdateDb) {
      return makeJsonResponse(
        {
          code: "XX000",
          message: "Simulated Supabase write failure during order update",
        },
        500
      );
    }

    if (!db[table]) db[table] = [];
    const accept = headers.get("accept") || "";
    const prefer = headers.get("prefer") || "";
    const wantsSingle = accept.includes("application/vnd.pgrst.object+json");
    const selectParam = url.searchParams.get("select") || "*";

    if (method === "GET") {
      const matched = applyPostgrestFilters(db[table], url.searchParams);
      const projected = projectSelect(matched, selectParam);
      if (wantsSingle) {
        if (projected.length === 0) {
          return makeJsonResponse(
            { code: "PGRST116", message: "The result contains 0 rows" },
            406
          );
        }
        return makeJsonResponse(projected[0], 200);
      }
      return makeJsonResponse(projected, 200, {
        "Content-Range": `0-${Math.max(0, projected.length - 1)}/${projected.length}`,
      });
    }

    const rawBody = typeof init.body === "string" ? init.body : "";
    const parsedBody = rawBody ? JSON.parse(rawBody) : null;

    if (method === "POST") {
      const items = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
      const inserted = [];
      for (const item of items) {
        const record = {
          id: item.id || `row-${table}-${db[table].length + 1}`,
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        };
        if (prefer.includes("resolution=merge-duplicates")) {
          const onConflict = url.searchParams.get("on_conflict") || "id";
          const idx = db[table].findIndex((r) => String(r[onConflict]) === String(record[onConflict]));
          if (idx >= 0) {
            db[table][idx] = { ...db[table][idx], ...record };
            inserted.push(db[table][idx]);
            continue;
          }
        }
        db[table].push(record);
        inserted.push(record);
      }
      return makeJsonResponse(wantsSingle ? inserted[0] : inserted, 201);
    }

    if (method === "PATCH") {
      const matched = applyPostgrestFilters(db[table], url.searchParams);
      const updated = [];
      for (const row of matched) {
        Object.assign(row, parsedBody);
        updated.push({ ...row });
      }
      return makeJsonResponse(wantsSingle ? updated[0] || null : updated, 200);
    }

    if (method === "DELETE") {
      const matched = new Set(applyPostgrestFilters(db[table], url.searchParams));
      db[table] = db[table].filter((r) => !matched.has(r));
      return makeJsonResponse([], 200);
    }
  }

  // 3. Mock Shiprocket API
  if (url.hostname === "apiv2.shiprocket.in") {
    const rawBody = typeof init.body === "string" ? init.body : "";
    const parsedBody = rawBody ? JSON.parse(rawBody) : null;
    shiprocketCalls.push({ method, pathname: url.pathname, body: parsedBody });

    if (url.pathname.endsWith("/auth/login")) {
      if (shiprocketConfig.failAuthStatus) {
        return makeJsonResponse(
          { message: "Invalid credentials", status_code: shiprocketConfig.failAuthStatus },
          shiprocketConfig.failAuthStatus
        );
      }
      return makeJsonResponse({ token: "mock-shiprocket-jwt-token" }, 200);
    }

    if (url.pathname.endsWith("/settings/company/pickup")) {
      return makeJsonResponse(
        {
          data: {
            shipping_address: [
              {
                pickup_location: "MadugulaMainHub",
                is_primary_location: 1,
                status: 1,
                pin_code: "531027",
              },
              {
                pickup_location: "SellerAlphaWarehouse",
                is_primary_location: 0,
                status: 1,
                pin_code: "530016",
              },
            ],
          },
        },
        200
      );
    }

    if (url.pathname.endsWith("/orders/create/adhoc")) {
      if (shiprocketConfig.timeoutAdhoc) {
        const abortErr = new Error("The operation was aborted due to timeout");
        abortErr.name = "TimeoutError";
        throw abortErr;
      }
      if (shiprocketConfig.expireTokenOnce) {
        shiprocketConfig.expireTokenOnce = false;
        return makeJsonResponse(
          { message: "Token has expired", status_code: 401 },
          401
        );
      }
      if (shiprocketConfig.customAdhocResponse) {
        const custom =
          typeof shiprocketConfig.customAdhocResponse === "function"
            ? shiprocketConfig.customAdhocResponse(parsedBody)
            : shiprocketConfig.customAdhocResponse;
        if (custom) {
          return makeJsonResponse(custom.body, custom.status ?? 422);
        }
      }
      if (
        shiprocketConfig.rejectPrimaryPickupOnce &&
        parsedBody?.pickup_location === "Primary"
      ) {
        shiprocketConfig.rejectPrimaryPickupOnce = false;
        return makeJsonResponse(
          {
            message: "Oops! Invalid Data.",
            status_code: 422,
            errors: {
              pickup_location: ["Wrong Pickup location entered. Please choose one from your saved locations."],
            },
          },
          422
        );
      }
      shiprocketConfig.nextShipmentSeq += 1;
      const seq = shiprocketConfig.nextShipmentSeq;
      return makeJsonResponse(
        {
          order_id: seq * 10,
          shipment_id: seq,
          status: "NEW",
          status_code: 1,
        },
        200
      );
    }

    if (url.pathname.endsWith("/courier/assign/awb")) {
      const shipmentId = String(parsedBody?.shipment_id || "");
      return makeJsonResponse(
        {
          awb_assign_status: 1,
          response: {
            data: {
              awb_code: `AWB${shipmentId}`,
              courier_name: "Delhivery Surface",
              courier_company_id: 43,
            },
          },
        },
        200
      );
    }

    if (url.pathname.endsWith("/courier/generate/label")) {
      const shipId = Number(parsedBody?.shipment_id?.[0] || 0);
      const labelUrl =
        shipId === 5001
          ? LABEL_URL_ADMIN
          : shipId === 5002
            ? LABEL_URL_SELLER_A
            : LABEL_URL_SELLER_B;
      return makeJsonResponse(
        {
          label_created: 1,
          label_url: labelUrl,
        },
        200
      );
    }

    if (url.pathname.endsWith("/orders/cancel") || url.pathname.endsWith("/orders/cancel/shipment/awbs")) {
      return makeJsonResponse({ status_code: 200, message: "Cancelled successfully" }, 200);
    }

    if (url.pathname.endsWith("/courier/generate/pickup")) {
      return makeJsonResponse(
        {
          pickup_status: 1,
          response: {
            pickup_scheduled_date: "2026-12-09 14:00:00",
            pickup_token_number: "PKP-TOKEN-99",
          },
        },
        200
      );
    }

    if (url.pathname.includes("/courier/track/awb/")) {
      return makeJsonResponse(
        {
          tracking_data: {
            shipment_track: [
              {
                current_status: shiprocketConfig.piiTrackingScans
                  ? `Called ${CUSTOMER_PII.mobile} - Out for delivery`
                  : "PICKUP SCHEDULED",
                courier_name: "Delhivery Surface",
                etd: "2026-12-11",
              },
            ],
            shipment_track_activities: [
              {
                date: "2026-12-08 12:30:00",
                activity: shiprocketConfig.piiTrackingScans
                  ? `Attempted delivery; called ${CUSTOMER_PII.mobile} and emailed ${CUSTOMER_PII.email}`
                  : "Manifested at origin hub",
                location: "Visakhapatnam",
              },
            ],
            track_url: "https://shiprocket.co/tracking/AWB5001",
          },
        },
        200
      );
    }

    // Read-only reconciliation GET endpoints (never create shipments)
    if (method === "GET" && url.pathname.startsWith("/v1/external/shipments/")) {
      const sid = decodeURIComponent(url.pathname.replace("/v1/external/shipments/", "").split("/")[0]);
      const rec = shiprocketConfig.reconcileShipmentsById?.[sid];
      if (!rec) {
        return makeJsonResponse({ message: "Shipment not found", status_code: 404 }, 404);
      }
      return makeJsonResponse({ data: rec }, 200);
    }

    if (method === "GET" && url.pathname.startsWith("/v1/external/orders/show/")) {
      const oid = decodeURIComponent(url.pathname.replace("/v1/external/orders/show/", "").split("/")[0]);
      const rec = shiprocketConfig.reconcileOrdersById?.[oid];
      if (!rec) {
        return makeJsonResponse({ message: "Order not found", status_code: 404 }, 404);
      }
      return makeJsonResponse({ data: rec }, 200);
    }

    if (method === "GET" && url.pathname === "/v1/external/orders") {
      const search = String(url.searchParams.get("search") || "").trim().toLowerCase();
      const allOrders = Object.values(shiprocketConfig.reconcileOrdersById || {});
      const matched = allOrders.filter((entry) =>
        String(entry.channel_order_id || "").toLowerCase().includes(search)
      );
      return makeJsonResponse({ data: matched }, 200);
    }
  }

  // 4. Mock Shipping Label PDF Download from allowlisted S3 host
  if (
    urlStr === LABEL_URL_ADMIN ||
    urlStr === LABEL_URL_SELLER_A ||
    urlStr === LABEL_URL_SELLER_B
  ) {
    if (shiprocketConfig.oversizedLabelPdf) {
      return new Response(MOCK_PDF_BYTES, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(15 * 1024 * 1024),
        },
      });
    }
    if (shiprocketConfig.spoofedPdfBytes) {
      return new Response("<html><body>Not a PDF</body></html>", {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
        },
      });
    }
    return new Response(MOCK_PDF_BYTES, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
      },
    });
  }

  throw new Error(`Unexpected external fetch in test: ${method} ${urlStr}`);
};

const { POST: adminShipmentsPost, GET: adminShipmentsGet } = await import(
  "@/app/api/admin/shipments/route"
);
const { POST: partnerShipmentsPost, GET: partnerShipmentsGet } = await import(
  "@/app/api/partner/shipments/route"
);
const { GET: partnerOrdersGet, PATCH: partnerOrdersPatch } = await import(
  "@/app/api/partner/orders/route"
);
const { GET: labelProxyGet } = await import("@/app/api/shipments/label/route");
const { GET: ordersGet, PATCH: ordersPatch } = await import("@/app/api/orders/route");
const { GET: orderTrackGet } = await import("@/app/api/orders/track/route");
const { GET: partnerDashboardGet } = await import("@/app/api/partner/dashboard/route");
const { findForbiddenSellerPayloadKeys } = await import("@/lib/customer-privacy");
const { resetShipmentInFlightLocksForTests } = await import("@/lib/shipment-fulfillment");
const { clearShiprocketTokenCache } = await import("@/lib/shiprocket");

function req(urlPath, { method = "GET", token = null, body = null } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(`http://localhost:3000${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

function assertZeroCustomerPiiInPayload(payload, label) {
  const forbidden = findForbiddenSellerPayloadKeys(payload);
  assert.deepEqual(
    forbidden,
    [],
    `${label}: found forbidden customer/private keys: ${forbidden.join(", ")}`
  );
  const serialized = JSON.stringify(payload);
  assert.equal(
    serialized.includes(CUSTOMER_PII.mobile),
    false,
    `${label}: customer mobile number leaked in seller response`
  );
  assert.equal(
    serialized.includes(CUSTOMER_PII.email),
    false,
    `${label}: customer email leaked in seller response`
  );
  assert.equal(
    serialized.includes(CUSTOMER_PII.street),
    false,
    `${label}: customer street address leaked in seller response`
  );
  assert.equal(
    serialized.includes(CUSTOMER_PII.razorpayPaymentId),
    false,
    `${label}: Razorpay payment ID leaked in seller response`
  );
  assert.equal(
    serialized.includes(CUSTOMER_PII.razorpayOrderId),
    false,
    `${label}: Razorpay order ID leaked in seller response`
  );
}

// ============================================================================
// SCENARIO A — Admin creates shipment successfully (incl. real orders columns
// & pickup location auto-recovery on "Primary" mismatch)
// ============================================================================
test("Scenario A: Admin creates shipment on real-schema order with pickup auto-recovery, exact subtotal/shipping split, AWB & label", async () => {
  resetState({ rejectPrimaryPickupOnce: true });
  resetShipmentInFlightLocksForTests();

  const res = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        auto_assign_awb_and_label: true,
      },
    })
  );
  const json = await res.json();

  assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${JSON.stringify(json)}`);
  assert.equal(json.success, true);
  assert.equal(json.shipment.shiprocket_shipment_id, "5001");
  assert.equal(json.shipment.awb_code, "AWB5001");
  assert.equal(json.shipment.courier_name, "Delhivery Surface");
  assert.equal(json.shipment.label_available, true);
  assert.equal(json.shipment.pickup_location, "MadugulaMainHub");

  // Verify Shiprocket received real customer_address/city/state/pincode, normalized 10-digit phone,
  // subtotal=150 (NOT 210), shipping_charges=60, and recovered pickup location
  const adhocCalls = shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc"));
  assert.equal(adhocCalls.length, 2, "Expected 1 initial Primary attempt + 1 auto-recovered pickup attempt");
  const finalPayload = adhocCalls[1].body;
  assert.equal(finalPayload.billing_address, CUSTOMER_PII.street);
  assert.equal(finalPayload.billing_city, "Visakhapatnam");
  assert.equal(finalPayload.billing_state, "Andhra Pradesh");
  assert.equal(finalPayload.billing_pincode, "530016");
  assert.equal(finalPayload.billing_phone, CUSTOMER_PII.mobile);
  assert.equal(finalPayload.sub_total, 150);
  assert.equal(finalPayload.shipping_charges, 60);
  assert.equal(finalPayload.pickup_location, "MadugulaMainHub");
});

// ============================================================================
// SCENARIO B & I — Seller creates shipment for own eligible order & persists
// AWB, courier, label, and live tracking
// ============================================================================
test("Scenarios B & I: Seller A creates shipment for own suborder; AWB, courier, label & live tracking stored accurately", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();
  // Advance sequence so Seller A gets 5002 -> LABEL_URL_SELLER_A
  shiprocketConfig.nextShipmentSeq = 5001;

  const createRes = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: {
        suborder_id: IDS.subA,
        action: "create_shipment",
        weight_grams: 650,
        length_cm: 22,
        breadth_cm: 16,
        height_cm: 11,
      },
    })
  );
  const createJson = await createRes.json();

  assert.equal(createRes.status, 200, `Expected 200, got ${createRes.status}: ${JSON.stringify(createJson)}`);
  assert.equal(createJson.success, true);
  assert.equal(createJson.shipment.suborder_id, IDS.subA);
  assert.equal(createJson.shipment.order_id, IDS.orderMulti);
  assert.equal(createJson.shipment.shiprocket_shipment_id, "5002");
  assert.equal(createJson.shipment.awb_code, "AWB5002");
  assert.equal(createJson.shipment.courier_name, "Delhivery Surface");
  assert.equal(createJson.shipment.label_available, true);
  assert.equal(createJson.shipment.package_weight_grams, 650);
  assertZeroCustomerPiiInPayload(createJson, "POST /api/partner/shipments (create_shipment)");

  // Verify Shiprocket was called strictly with Seller A's own item (380) and Seller A's pickup location
  const adhoc = shiprocketCalls.find((c) => c.pathname.endsWith("/orders/create/adhoc"));
  assert.ok(adhoc, "Expected Shiprocket /orders/create/adhoc call");
  assert.equal(adhoc.body.pickup_location, "SellerAlphaWarehouse");
  assert.equal(adhoc.body.order_items.length, 1);
  assert.equal(adhoc.body.order_items[0].name, "Madugula Dry Fruit Halwa 500g");
  assert.equal(adhoc.body.sub_total, 380);
  assert.equal(adhoc.body.weight, 0.65);

  // Verify DB persistence across sf_shipments, sf_seller_suborders, and orders.shipping_details.seller_shipments
  assert.equal(db.sf_shipments.length, 1);
  assert.equal(db.sf_shipments[0].awb_code, "AWB5002");
  assert.equal(db.sf_shipments[0].label_url, LABEL_URL_SELLER_A);
  assert.equal(db.sf_shipments[0].seller_user_id, IDS.sellerA);
  assert.equal(db.sf_seller_suborders[0].awb_code, "AWB5002");
  assert.equal(db.sf_seller_suborders[0].courier_name, "Delhivery Surface");
  assert.equal(
    db.orders[1].shipping_details.seller_shipments[IDS.subA].label_url,
    LABEL_URL_SELLER_A
  );

  // Sync live tracking as Seller A
  const trackRes = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "sync_tracking" },
    })
  );
  const trackJson = await trackRes.json();
  assert.equal(trackRes.status, 200);
  assert.equal(trackJson.success, true);
  assert.equal(trackJson.shipment.current_tracking_status, "PICKUP SCHEDULED");
  assertZeroCustomerPiiInPayload(trackJson, "POST /api/partner/shipments (sync_tracking)");
});

// ============================================================================
// SCENARIO C — Seller attempts to create shipment for another seller's order -> 403
// ============================================================================
test("Scenario C: Seller B attempting to create shipment for Seller A's suborder is rejected with 403 + security audit", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  const res = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-b",
      body: {
        suborder_id: IDS.subA,
        action: "create_shipment",
      },
    })
  );
  const json = await res.json();

  assert.equal(res.status, 403);
  assert.equal(json.success, false);
  assert.equal(shiprocketCalls.length, 0, "Must NEVER call Shiprocket on unauthorized seller request");
  assert.ok(
    db.sf_admin_notifications.some((n) => n.category === "security_event"),
    "Expected admin security notification on cross-seller attempt"
  );
});

// ============================================================================
// SCENARIO D — Seller API responses contain ZERO customer phone, email, address,
// or Razorpay private IDs
// ============================================================================
test("Scenario D: All Seller APIs (orders, shipments GET/POST) strip customer mobile, email, street address & Razorpay IDs", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();
  shiprocketConfig.nextShipmentSeq = 5001;

  await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );

  const ordersRes = await partnerOrdersGet(
    req("/api/partner/orders", { method: "GET", token: "tok-seller-a" })
  );
  const ordersJson = await ordersRes.json();
  assert.equal(ordersRes.status, 200);
  assert.equal(ordersJson.suborders.length, 1);
  assert.equal(ordersJson.suborders[0].id, IDS.subA);
  assert.equal(ordersJson.suborders[0].delivery.city, "Hyderabad");
  assert.equal(ordersJson.suborders[0].delivery.pincode, "500081");
  assert.equal(ordersJson.suborders[0].shipment.awb_code, "AWB5002");
  assert.equal(ordersJson.suborders[0].shipment.label_available, true);
  assertZeroCustomerPiiInPayload(ordersJson, "GET /api/partner/orders");

  const shipRes = await partnerShipmentsGet(
    req("/api/partner/shipments", { method: "GET", token: "tok-seller-a" })
  );
  const shipJson = await shipRes.json();
  assert.equal(shipRes.status, 200);
  assert.equal(shipJson.shipments.length, 1);
  assertZeroCustomerPiiInPayload(shipJson, "GET /api/partner/shipments");
});

// ============================================================================
// SCENARIO E — Seller cannot retrieve customer phone/email through other APIs
// ============================================================================
test("Scenario E: Seller is blocked from Admin Orders, Admin Shipments, Customer Track API, and receives zero PII in Partner Dashboard", async () => {
  resetState();

  const adminOrdersAttempt = await ordersGet(
    req("/api/orders?scope=admin", { method: "GET", token: "tok-seller-a" })
  );
  assert.equal(adminOrdersAttempt.status, 403);

  const adminShipmentsAttempt = await adminShipmentsGet(
    req("/api/admin/shipments", { method: "GET", token: "tok-seller-a" })
  );
  assert.equal(adminShipmentsAttempt.status, 403);

  const trackAttempt = await orderTrackGet(
    req(`/api/orders/track?orderId=${encodeURIComponent(IDS.orderMulti)}`, {
      method: "GET",
      token: "tok-seller-a",
    })
  );
  assert.equal(trackAttempt.status, 403);

  const dashRes = await partnerDashboardGet(
    req("/api/partner/dashboard", { method: "GET", token: "tok-seller-a" })
  );
  const dashJson = await dashRes.json();
  assert.equal(dashRes.status, 200);
  // Check dashboard summary & analytics contain zero forbidden customer keys
  const dashWithoutOwnPartner = { ...dashJson };
  delete dashWithoutOwnPartner.partner;
  assertZeroCustomerPiiInPayload(dashWithoutOwnPartner, "GET /api/partner/dashboard");
  // Also assert the entire raw response never contains customer PII or customer user_id
  const rawDash = JSON.stringify(dashJson);
  assert.equal(rawDash.includes(CUSTOMER_PII.mobile), false);
  assert.equal(rawDash.includes(CUSTOMER_PII.email), false);
  assert.equal(rawDash.includes(CUSTOMER_PII.street), false);
  assert.equal(rawDash.includes(IDS.customer), false);
});

// ============================================================================
// SCENARIOS F & G — Authorized seller downloads ONLY own label; unrelated
// seller rejected with HTTP 403; Admin downloads any label
// ============================================================================
test("Scenarios F & G: Label proxy authorizes owning Seller & Admin, rejects unrelated Seller with 403", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();
  shiprocketConfig.nextShipmentSeq = 5001;

  await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );

  // F: Seller A downloads own shipping label PDF
  const sellerALabelRes = await labelProxyGet(
    req(`/api/shipments/label?suborderId=${encodeURIComponent(IDS.subA)}&disposition=attachment`, {
      method: "GET",
      token: "tok-seller-a",
    })
  );
  assert.equal(sellerALabelRes.status, 200);
  assert.equal(sellerALabelRes.headers.get("content-type"), "application/pdf");
  const pdfBuf = Buffer.from(await sellerALabelRes.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 5).toString("utf8"), "%PDF-");

  // F (Admin): Admin can also download Seller A's label
  const adminLabelRes = await labelProxyGet(
    req(`/api/shipments/label?suborderId=${encodeURIComponent(IDS.subA)}&disposition=inline`, {
      method: "GET",
      token: "tok-admin",
    })
  );
  assert.equal(adminLabelRes.status, 200);
  assert.ok(adminLabelRes.headers.get("content-disposition")?.startsWith("inline;"));

  // G: Unrelated Seller B tries to download Seller A's label -> HTTP 403
  const sellerBSubAttempt = await labelProxyGet(
    req(`/api/shipments/label?suborderId=${encodeURIComponent(IDS.subA)}`, {
      method: "GET",
      token: "tok-seller-b",
    })
  );
  assert.equal(sellerBSubAttempt.status, 403);

  // G (Order-level attempt on unrelated order): Seller B tries to access Admin/other orderId -> HTTP 403
  const sellerBUnrelatedOrderAttempt = await labelProxyGet(
    req(`/api/shipments/label?orderId=${encodeURIComponent(IDS.orderAdmin)}`, {
      method: "GET",
      token: "tok-seller-b",
    })
  );
  assert.equal(sellerBUnrelatedOrderAttempt.status, 403);

  // G (Shared multi-seller order): Seller B passing parent orderId cannot obtain Seller A's label (must never return 200)
  const sellerBSharedOrderAttempt = await labelProxyGet(
    req(`/api/shipments/label?orderId=${encodeURIComponent(IDS.orderMulti)}`, {
      method: "GET",
      token: "tok-seller-b",
    })
  );
  assert.notEqual(sellerBSharedOrderAttempt.status, 200);
});

// ============================================================================
// SCENARIO H — Duplicate shipment prevention (including missing sf_shipments
// fallback) + Multi-seller independent shipments without collision
// ============================================================================
test("Scenario H: Duplicate shipment requests never create duplicate Shiprocket orders; multi-seller orders isolate shipments cleanly", async () => {
  // Part 1: Multi-seller isolation + Seller duplicate block
  resetState();
  resetShipmentInFlightLocksForTests();
  shiprocketConfig.nextShipmentSeq = 5001;

  const firstA = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  assert.equal(firstA.status, 200);
  const callsAfterFirstA = shiprocketCalls.filter((c) =>
    c.pathname.endsWith("/orders/create/adhoc")
  ).length;
  assert.equal(callsAfterFirstA, 1);

  // Repeat request for Seller A must return alreadyCreated=true with ZERO new Shiprocket calls
  const dupA = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  const dupAJson = await dupA.json();
  assert.equal(dupA.status, 200);
  assert.equal(dupAJson.alreadyCreated, true);
  assert.equal(
    shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc")).length,
    1,
    "Duplicate seller request must NOT invoke Shiprocket again"
  );

  // Seller B on the SAME parent order creates their own independent shipment cleanly
  const firstB = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-b",
      body: { suborder_id: IDS.subB, action: "create_shipment" },
    })
  );
  const firstBJson = await firstB.json();
  assert.equal(firstB.status, 200);
  assert.equal(firstBJson.shipment.shiprocket_shipment_id, "5003");
  assert.notEqual(
    firstBJson.shipment.shiprocket_shipment_id,
    dupAJson.shipment.shiprocket_shipment_id
  );
  assert.equal(
    shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc")).length,
    2
  );

  // Part 2: Admin duplicate prevention even when sf_shipments table is NOT installed
  resetState({ sfShipmentsMissing: true });
  resetShipmentInFlightLocksForTests();

  const adminFirst = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  assert.equal(adminFirst.status, 200);
  assert.equal(
    shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc")).length,
    1
  );

  const adminDup = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const adminDupJson = await adminDup.json();
  assert.equal(adminDup.status, 200);
  assert.equal(adminDupJson.alreadyCreated, true);
  assert.equal(
    shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc")).length,
    1,
    "Duplicate admin request must NOT invoke Shiprocket again even when sf_shipments table is missing"
  );
});

// ============================================================================
// SCENARIO J — Existing customer orders & Razorpay payment records remain intact;
// order_status is NEVER marked shipped merely on shipment creation
// ============================================================================
test("Scenario J: Razorpay payment records & order totals stay intact and order is NOT marked shipped on shipment creation", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  const orderBefore = structuredClone(db.orders[0]);

  const res = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        auto_assign_awb_and_label: true,
      },
    })
  );
  assert.equal(res.status, 200);

  const orderAfter = db.orders[0];
  assert.equal(orderAfter.razorpay_order_id, orderBefore.razorpay_order_id);
  assert.equal(orderAfter.razorpay_payment_id, orderBefore.razorpay_payment_id);
  assert.equal(orderAfter.razorpay_signature, orderBefore.razorpay_signature);
  assert.equal(orderAfter.payment_status, "paid");
  assert.equal(orderAfter.total_amount, orderBefore.total_amount);
  assert.notEqual(
    orderAfter.order_status,
    "shipped",
    "order_status must NEVER be marked shipped merely because a shipment was created"
  );
  assert.equal(orderAfter.order_status, "ready_to_ship");

  // Also check Seller UI source has zero tel: or wa.me direct customer contact links
  const partnerPageSrc = readProjectFile("app/partner/page.tsx");
  assert.equal(partnerPageSrc.includes("tel:"), false, "Seller UI must not contain tel: links");
  assert.equal(partnerPageSrc.includes("wa.me"), false, "Seller UI must not contain wa.me links");
  assert.equal(
    partnerPageSrc.includes("customer_mobile"),
    false,
    "Seller UI must not reference customer_mobile"
  );
  assert.equal(
    partnerPageSrc.includes("customer_email"),
    false,
    "Seller UI must not reference customer_email"
  );
});

// ============================================================================
// SCENARIO K — Affected UUID Order Payload Normalization
// (No trailing hyphen in order_id, YYYY-MM-DD HH:mm date, city <= 30 chars,
// state abbreviation normalized, unique SKUs on multi-variant items,
// multi-line address cleaned, total_discount < sub_total)
// ============================================================================
test("Scenario K: Affected UUID order b0ce67cb-0a0f-4e59-b124-45695ac4f676 builds a clean Shiprocket payload without invalid fields", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();
  clearShiprocketTokenCache();

  const uuidOrderId = "b0ce67cb-0a0f-4e59-b124-45695ac4f676";
  db.orders.push({
    id: uuidOrderId,
    user_id: IDS.customer,
    customer_name: "Venkata Rao",
    customer_mobile: "+91 98765-43210",
    customer_email: "bad-email-without-tld@",
    customer_address: "Door No 12-4-56\nNear Main Temple\tMadugula",
    customer_city: "Visakhapatnam Metropolitan Region Urban",
    customer_state: "AP",
    customer_pincode: "530016",
    destination_pincode: "530016",
    items: [
      {
        product_id: "prod-halwa-normal",
        name: "Madugula Normal Halwa — 250g",
        price: 150,
        quantity: 1,
        weight_grams: 250,
      },
      {
        product_id: "prod-halwa-normal",
        name: "Madugula Normal Halwa — 500g",
        price: 290,
        quantity: 1,
        weight_grams: 500,
      },
    ],
    subtotal_amount: 440,
    shipping_amount: 65,
    discount_amount: 999, // Edge case: discount >= subtotal must be clamped < sub_total
    total_amount: 505,
    total_weight_grams: 0, // Missing weight -> must auto-derive 750g + 100g = 850g
    payment_status: "paid",
    order_status: "ready_to_ship",
    shipping_details: {},
    created_at: "2026-12-08T08:45:00.000Z",
  });

  const res = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: uuidOrderId,
        action: "create_shipment",
      },
    })
  );
  const json = await res.json();

  assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${JSON.stringify(json)}`);
  assert.equal(json.success, true);

  const adhoc = shiprocketCalls.find((c) => c.pathname.endsWith("/orders/create/adhoc"));
  assert.ok(adhoc, "Expected Shiprocket /orders/create/adhoc call");
  const p = adhoc.body;

  assert.equal(p.order_id, `SF-${uuidOrderId}`);
  assert.equal(p.order_id.endsWith("-"), false, "order_id must never end with a trailing hyphen");
  assert.equal(p.order_date, "2026-12-08 08:45");
  assert.equal(p.billing_customer_name, "Venkata");
  assert.equal(p.billing_last_name, "Rao");
  assert.equal(p.billing_address, "Door No 12-4-56 Near Main Temple Madugula");
  assert.ok(p.billing_city.length <= 30, "billing_city must be <= 30 characters for Shiprocket");
  assert.equal(p.billing_state, "Andhra Pradesh");
  assert.equal(p.billing_pincode, "530016");
  assert.equal(p.billing_phone, "9876543210");
  assert.equal(p.billing_email, "orders@swamyfoods.co.in");
  assert.equal(p.weight, 0.85, "Missing order weight must auto-derive 750g items + 100g pack = 0.85 kg");
  assert.equal(p.sub_total, 440);
  assert.ok(p.total_discount < p.sub_total, "total_discount must be strictly less than sub_total");
  assert.equal(p.order_items.length, 2);
  assert.notEqual(
    p.order_items[0].sku,
    p.order_items[1].sku,
    "Duplicate product_id line items must receive unique SKUs"
  );
  assert.equal(
    p.order_items[0].name.includes("—"),
    false,
    "Em-dash should be normalized to clean ASCII hyphen"
  );
});

// ============================================================================
// SCENARIO L — Missing PIN code & Invalid Phone return precise validation errors
// ============================================================================
test("Scenario L: Missing PIN code and invalid phone number return structured field validation errors", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  // 1. Missing PIN code
  db.orders[0].customer_pincode = "";
  db.orders[0].destination_pincode = "";

  const pinRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const pinJson = await pinRes.json();
  assert.equal(pinRes.status, 400);
  assert.equal(pinJson.success, false);
  assert.equal(pinJson.category, "validation");
  assert.equal(pinJson.error_code, "VALIDATION_INVALID_PINCODE");
  assert.equal(pinJson.field, "pincode");
  assert.match(pinJson.error, /PIN code/i);
  assert.equal(shiprocketCalls.length, 0, "Must not call Shiprocket when PIN code is missing");

  // 2. Invalid phone number (starts with 1 / wrong format)
  resetState();
  resetShipmentInFlightLocksForTests();
  db.orders[0].customer_mobile = "12345";

  const phoneRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const phoneJson = await phoneRes.json();
  assert.equal(phoneRes.status, 400);
  assert.equal(phoneJson.success, false);
  assert.equal(phoneJson.category, "validation");
  assert.equal(phoneJson.error_code, "VALIDATION_INVALID_PHONE");
  assert.equal(phoneJson.field, "phone");
  assert.match(phoneJson.error, /mobile number/i);
  assert.equal(shiprocketCalls.length, 0, "Must not call Shiprocket when phone is invalid");
});

// ============================================================================
// SCENARIO M — Missing weight auto-derived; explicit invalid weight rejected
// ============================================================================
test("Scenario M: Missing weight is auto-derived from item name/weight; explicit invalid weight returns structured validation error", async () => {
  // Part 1: Missing total_weight_grams + missing item weight_grams -> parsed from "250g" + 100g packaging = 350g (0.35 kg)
  resetState();
  resetShipmentInFlightLocksForTests();
  db.orders[0].total_weight_grams = null;
  db.orders[0].items = [
    {
      product_id: "prod-halwa-250",
      name: "Madugula Normal Halwa — 250g",
      price: 150,
      quantity: 1,
    },
  ];

  const okRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const okJson = await okRes.json();
  assert.equal(okRes.status, 200);
  assert.equal(okJson.shipment.package_weight_grams, 350);

  // Part 2: Explicit invalid weight (0g) -> structured validation error on field "weight"
  resetState();
  resetShipmentInFlightLocksForTests();
  const badRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        weight_grams: 0,
      },
    })
  );
  const badJson = await badRes.json();
  assert.equal(badRes.status, 400);
  assert.equal(badJson.category, "validation");
  assert.equal(badJson.error_code, "VALIDATION_INVALID_WEIGHT");
  assert.equal(badJson.field, "weight");
  assert.equal(shiprocketCalls.length, 0);
});

// ============================================================================
// SCENARIO N — Invalid Shiprocket credentials return explicit authentication error
// ============================================================================
test("Scenario N: Invalid Shiprocket credentials return category=authentication and error_code=SHIPROCKET_AUTH_FAILED", async () => {
  resetState({ failAuthStatus: 401 });
  resetShipmentInFlightLocksForTests();
  clearShiprocketTokenCache();

  const res = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const json = await res.json();

  assert.equal(res.status, 502);
  assert.equal(json.success, false);
  assert.equal(json.category, "authentication");
  assert.equal(json.error_code, "SHIPROCKET_AUTH_FAILED");
  assert.equal(json.error.includes("Oops! Invalid Data"), false);
  assert.match(json.error, /authentication failed/i);
});

// ============================================================================
// SCENARIO O — Shiprocket "Oops! Invalid Data." (HTTP 422 & HTTP 200 logical 422)
// is parsed into exact failing fields (never bare "Oops! Invalid Data.")
// ============================================================================
test("Scenario O: Shiprocket 'Oops! Invalid Data.' errors expose exact failing field(s) and auto-recover HTTP 200 pickup errors", async () => {
  // Part 1: HTTP 422 with nested errors object -> parsed with exact field_errors
  resetState({
    customAdhocResponse: {
      status: 422,
      body: {
        message: "Oops! Invalid Data.",
        status_code: 422,
        errors: {
          billing_city: { 0: "The billing city may not be greater than 30 characters." },
          order_items: ["Duplicate SKU found in order items."],
        },
      },
    },
  });
  resetShipmentInFlightLocksForTests();
  clearShiprocketTokenCache();

  const res = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const json = await res.json();

  assert.equal(res.status, 422);
  assert.equal(json.success, false);
  assert.equal(json.category, "validation");
  assert.equal(json.error_code, "SHIPROCKET_VALIDATION_FAILED");
  assert.equal(json.field, "billing_city");
  assert.deepEqual(json.field_errors.billing_city, [
    "The billing city may not be greater than 30 characters.",
  ]);
  assert.match(json.error, /billing_city/i);
  assert.notEqual(json.error.trim(), "Oops! Invalid Data.");

  // Part 2: HTTP 200 logical 422 pickup error on default "Primary" matches the explicit primary active hub
  let logicalPickupRejectedOnce = false;
  resetState({
    customAdhocResponse: (body) => {
      if (!logicalPickupRejectedOnce && body?.pickup_location === "Primary") {
        logicalPickupRejectedOnce = true;
        return {
          status: 200,
          body: {
            message: "Oops! Invalid Data.",
            status_code: 422,
            errors: {
              pickup_location: ["Wrong Pickup location entered."],
            },
          },
        };
      }
      return null;
    },
  });
  resetShipmentInFlightLocksForTests();

  const recoveredRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const recoveredJson = await recoveredRes.json();
  assert.equal(recoveredRes.status, 200);
  assert.equal(recoveredJson.success, true);
  assert.equal(recoveredJson.shipment.pickup_location, "MadugulaMainHub");

  // Part 3: HTTP 200 logical 422 non-pickup field error is surfaced with exact field_errors
  resetState({
    customAdhocResponse: {
      status: 200,
      body: {
        message: "Oops! Invalid Data.",
        status_code: 422,
        errors: {
          billing_pincode: ["Delivery pincode is not serviceable."],
        },
      },
    },
  });
  resetShipmentInFlightLocksForTests();

  const logicalFieldRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const logicalFieldJson = await logicalFieldRes.json();
  assert.equal(logicalFieldRes.status, 422);
  assert.equal(logicalFieldJson.category, "validation");
  assert.equal(logicalFieldJson.error_code, "SHIPROCKET_VALIDATION_FAILED");
  assert.equal(logicalFieldJson.field, "billing_pincode");
  assert.deepEqual(logicalFieldJson.field_errors.billing_pincode, [
    "Delivery pincode is not serviceable.",
  ]);
});

// ============================================================================
// SCENARIO P — Seller error responses NEVER leak customer phone, email, or address
// even when Shiprocket echoes customer PII inside a 422 validation error
// ============================================================================
test("Scenario P: Seller Shiprocket error responses redact customer mobile, email, and billing address fields", async () => {
  resetState({
    customAdhocResponse: {
      status: 422,
      body: {
        message: "Oops! Invalid Data.",
        status_code: 422,
        errors: {
          billing_phone: [`Phone ${CUSTOMER_PII.mobile} rejected by courier`],
          billing_email: [`Email ${CUSTOMER_PII.email} invalid`],
        },
      },
    },
  });
  resetShipmentInFlightLocksForTests();
  clearShiprocketTokenCache();

  const res = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  const json = await res.json();

  assert.equal(res.status, 422);
  assert.equal(json.success, false);
  assert.equal(json.category, "validation");
  assert.equal(json.error_code, "SHIPROCKET_VALIDATION_FAILED");
  assert.equal(json.field, "delivery_details");
  assertZeroCustomerPiiInPayload(json, "POST /api/partner/shipments (Shiprocket 422 PII redaction)");
});

// ============================================================================
// SCENARIO Q — Invalid package dimensions return structured 400 validation errors
// ============================================================================
test("Scenario Q: Invalid package dimensions (0 cm or >200 cm) return structured validation errors", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  const zeroLenRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        length_cm: 0,
      },
    })
  );
  const zeroLenJson = await zeroLenRes.json();
  assert.equal(zeroLenRes.status, 400);
  assert.equal(zeroLenJson.category, "validation");
  assert.equal(zeroLenJson.error_code, "VALIDATION_INVALID_DIMENSIONS");
  assert.equal(zeroLenJson.field, "length");
  assert.equal(shiprocketCalls.length, 0);

  const oversizedRes = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: {
        suborder_id: IDS.subA,
        action: "create_shipment",
        breadth_cm: 250,
      },
    })
  );
  const oversizedJson = await oversizedRes.json();
  assert.equal(oversizedRes.status, 400);
  assert.equal(oversizedJson.category, "validation");
  assert.equal(oversizedJson.error_code, "VALIDATION_INVALID_DIMENSIONS");
  assert.equal(oversizedJson.field, "breadth");
  assertZeroCustomerPiiInPayload(oversizedJson, "POST /api/partner/shipments (invalid dimensions)");
});

// ============================================================================
// SCENARIO R — Expired Shiprocket token auto-refreshes and retries cleanly;
// persistent 401 returns authentication failure
// ============================================================================
test("Scenario R: Expired Shiprocket bearer token refreshes automatically on 401 and succeeds; persistent 401 fails with SHIPROCKET_AUTH_FAILED", async () => {
  resetState({ expireTokenOnce: true });
  resetShipmentInFlightLocksForTests();
  clearShiprocketTokenCache();

  const okRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const okJson = await okRes.json();
  assert.equal(okRes.status, 200, `Expected 200 after token refresh, got ${okRes.status}: ${JSON.stringify(okJson)}`);
  assert.equal(okJson.success, true);
  const loginCalls = shiprocketCalls.filter((c) => c.pathname.endsWith("/auth/login"));
  assert.equal(loginCalls.length, 2, "Expected initial login + 1 automatic token refresh login");

  // Persistent 401 when refresh also fails
  resetState({
    customAdhocResponse: {
      status: 401,
      body: { message: "Token expired", status_code: 401 },
    },
  });
  resetShipmentInFlightLocksForTests();
  clearShiprocketTokenCache();

  const failRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const failJson = await failRes.json();
  assert.equal(failRes.status, 502);
  assert.equal(failJson.category, "authentication");
  assert.equal(failJson.error_code, "SHIPROCKET_AUTH_FAILED");
});

// ============================================================================
// SCENARIO S — Strict pickup location matching: NEVER silently select an
// unrelated pickup location; case-insensitive exact match works
// ============================================================================
test("Scenario S: Explicit pickup location mismatch returns SHIPROCKET_PICKUP_LOCATION_MISMATCH (never silently swaps to another hub); case-insensitive active nickname matches", async () => {
  // Part 1: Explicit wrong custom pickup location must FAIL cleanly, NOT swap to MadugulaMainHub
  resetState({
    customAdhocResponse: (body) => {
      if (body?.pickup_location === "WrongWarehouse") {
        return {
          status: 422,
          body: {
            message: "Oops! Invalid Data.",
            status_code: 422,
            errors: {
              pickup_location: ["Wrong Pickup location entered."],
            },
          },
        };
      }
      return null;
    },
  });
  resetShipmentInFlightLocksForTests();

  const mismatchRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        pickup_location: "WrongWarehouse",
      },
    })
  );
  const mismatchJson = await mismatchRes.json();
  assert.equal(mismatchRes.status, 422);
  assert.equal(mismatchJson.success, false);
  assert.equal(mismatchJson.category, "pickup_location");
  assert.equal(mismatchJson.error_code, "SHIPROCKET_PICKUP_LOCATION_MISMATCH");
  assert.equal(mismatchJson.field, "pickup_location");
  assert.match(mismatchJson.error, /MadugulaMainHub/);
  assert.equal(
    shiprocketCalls.filter((c) => c.pathname.endsWith("/orders/create/adhoc")).length,
    1,
    "Must NOT silently retry with an unrelated pickup location"
  );

  // Part 2: Case-insensitive match against active nickname ("madugulamainhub" -> "MadugulaMainHub") succeeds
  resetState({
    customAdhocResponse: (body) => {
      if (body?.pickup_location === "madugulamainhub") {
        return {
          status: 422,
          body: {
            message: "Oops! Invalid Data.",
            status_code: 422,
            errors: {
              pickup_location: ["Wrong Pickup location entered."],
            },
          },
        };
      }
      return null;
    },
  });
  resetShipmentInFlightLocksForTests();

  const caseMatchRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        pickup_location: "madugulamainhub",
      },
    })
  );
  const caseMatchJson = await caseMatchRes.json();
  assert.equal(caseMatchRes.status, 200);
  assert.equal(caseMatchJson.success, true);
  assert.equal(caseMatchJson.shipment.pickup_location, "MadugulaMainHub");
});

// ============================================================================
// SCENARIO T — Unauthenticated (401) & wrong-role (403) requests rejected across
// Admin shipments, Seller shipments, and Label proxy
// ============================================================================
test("Scenario T: Unauthenticated requests return 401 and wrong-role customer requests return 403 across all shipment endpoints", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  const unauthAdmin = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  assert.equal(unauthAdmin.status, 401);

  const unauthSeller = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  assert.equal(unauthSeller.status, 401);

  const unauthLabel = await labelProxyGet(
    req(`/api/shipments/label?orderId=${encodeURIComponent(IDS.orderAdmin)}`)
  );
  assert.equal(unauthLabel.status, 401);

  const customerAdmin = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-customer",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  assert.equal(customerAdmin.status, 403);

  const customerSeller = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-customer",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  assert.equal(customerSeller.status, 403);

  const customerLabel = await labelProxyGet(
    req(`/api/shipments/label?orderId=${encodeURIComponent(IDS.orderAdmin)}`, {
      token: "tok-customer",
    })
  );
  assert.equal(customerLabel.status, 403);
  assert.equal(shiprocketCalls.length, 0);
});

// ============================================================================
// SCENARIO U — Supabase database read & write errors return structured 500
// category=database responses (and zero PII for sellers)
// ============================================================================
test("Scenario U: Supabase DB read and write failures return structured category=database 500 errors", async () => {
  // Part 1: Admin order load DB failure
  resetState({ failOrderLoadDb: true });
  resetShipmentInFlightLocksForTests();

  const loadFailAdmin = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const loadFailAdminJson = await loadFailAdmin.json();
  assert.equal(loadFailAdmin.status, 500);
  assert.equal(loadFailAdminJson.category, "database");
  assert.equal(loadFailAdminJson.error_code, "DATABASE_ORDER_LOAD_FAILED");
  assert.equal(shiprocketCalls.length, 0);

  // Part 2: Seller order save DB failure after Shiprocket creates shipment
  resetState({ failOrderUpdateDb: true });
  resetShipmentInFlightLocksForTests();

  const saveFailSeller = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  const saveFailSellerJson = await saveFailSeller.json();
  assert.equal(saveFailSeller.status, 500);
  assert.equal(saveFailSellerJson.category, "database");
  assert.equal(saveFailSellerJson.error_code, "DATABASE_ORDER_UPDATE_FAILED");
  assert.ok(saveFailSellerJson.shipmentId, "Must return Shiprocket shipmentId for support reconciliation");
  assertZeroCustomerPiiInPayload(saveFailSellerJson, "POST /api/partner/shipments (DB write error)");
});

// ============================================================================
// SCENARIO V — Network timeout on Shiprocket returns 504 network_timeout
// ============================================================================
test("Scenario V: Shiprocket network timeout returns HTTP 504 with category=network_timeout and SHIPROCKET_NETWORK_TIMEOUT", async () => {
  resetState({ timeoutAdhoc: true });
  resetShipmentInFlightLocksForTests();

  const res = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const json = await res.json();
  assert.equal(res.status, 504);
  assert.equal(json.success, false);
  assert.equal(json.category, "network_timeout");
  assert.equal(json.error_code, "SHIPROCKET_NETWORK_TIMEOUT");
});

// ============================================================================
// SCENARIO W — Explicit AWB assignment & Admin PATCH /api/orders shipped guard
// ============================================================================
test("Scenario W: Admin cannot mark order shipped without active AWB; explicit assign_awb persists AWB and unlocks shipped status", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  // 1. Attempt to mark ready_to_ship order as shipped with NO shipment/AWB -> rejected 400
  const blockedNoAwb = await ordersPatch(
    req("/api/orders", {
      method: "PATCH",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, order_status: "shipped" },
    })
  );
  const blockedNoAwbJson = await blockedNoAwb.json();
  assert.equal(blockedNoAwb.status, 400);
  assert.equal(blockedNoAwbJson.success, false);
  assert.match(blockedNoAwbJson.error, /AWB/i);

  // 2. Cancelled shipment with an old AWB must ALSO be rejected
  db.sf_shipments.push({
    id: "ship-cancelled-1",
    order_id: IDS.orderAdmin,
    shiprocket_shipment_id: "4999",
    awb_code: "AWB_OLD_CANCELLED",
    courier_name: "Old Courier",
    status: "cancelled",
  });
  const blockedCancelled = await ordersPatch(
    req("/api/orders", {
      method: "PATCH",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, order_status: "shipped" },
    })
  );
  assert.equal(blockedCancelled.status, 400);

  // 3. Create shipment WITHOUT auto AWB, then explicitly call assign_awb
  db.sf_shipments = [];
  const createdNoAwb = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        auto_assign_awb_and_label: false,
      },
    })
  );
  const createdNoAwbJson = await createdNoAwb.json();
  assert.equal(createdNoAwb.status, 200);
  assert.equal(createdNoAwbJson.shipment.awb_code, null);

  const assignAwbRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "assign_awb" },
    })
  );
  const assignAwbJson = await assignAwbRes.json();
  assert.equal(assignAwbRes.status, 200);
  assert.equal(assignAwbJson.success, true);
  assert.equal(assignAwbJson.shipment.awb_code, "AWB5001");
  assert.equal(assignAwbJson.shipment.courier_name, "Delhivery Surface");

  // 4. Now PATCH /api/orders -> shipped succeeds because active AWB exists in DB!
  const allowedShipped = await ordersPatch(
    req("/api/orders", {
      method: "PATCH",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, order_status: "shipped" },
    })
  );
  const allowedShippedJson = await allowedShipped.json();
  assert.equal(allowedShipped.status, 200);
  assert.equal(allowedShippedJson.success, true);
  assert.equal(db.orders[0].order_status, "shipped");
});

// ============================================================================
// SCENARIO X — Atomic RPC Upsert + Cancel + Recreate Preserving History +
// Multi-row Order Tracking (No .maybeSingle() PGRST116 or 42P10)
// ============================================================================
test("Scenario X: Admin creates, updates, cancels, and recreates whole-order shipment via atomic RPC while preserving cancelled history & tracking", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  // 1. Create initial whole-order shipment via atomic RPC
  const create1 = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        auto_assign_awb_and_label: true,
      },
    })
  );
  const c1Json = await create1.json();
  assert.equal(create1.status, 200);
  assert.equal(c1Json.shipment.shiprocket_shipment_id, "5001");
  assert.equal(db.sf_shipments.length, 1);
  assert.ok(
    rpcCalls.some((c) => c.fnName === "sf_upsert_shipment_atomic"),
    "Must invoke atomic sf_upsert_shipment_atomic RPC"
  );

  // 2. Cancel the first shipment (updates active row to status='cancelled' and clears label_url)
  const cancelRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "cancel_shipment",
        reason: "Customer requested courier change",
      },
    })
  );
  const cancelJson = await cancelRes.json();
  assert.equal(cancelRes.status, 200, `Cancel failed: ${JSON.stringify(cancelJson)}`);
  assert.equal(db.sf_shipments[0].status, "cancelled");
  assert.equal(db.sf_shipments[0].label_url, null);

  // 3. Recreate a NEW shipment for the same order -> must preserve cancelled row AND insert fresh active row
  const create2 = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "create_shipment",
        auto_assign_awb_and_label: true,
      },
    })
  );
  const c2Json = await create2.json();
  assert.equal(create2.status, 200, `Recreate failed: ${JSON.stringify(c2Json)}`);
  assert.equal(c2Json.shipment.shiprocket_shipment_id, "5002");
  assert.equal(db.sf_shipments.length, 2, "Cancelled history row must be preserved alongside new active row");
  assert.equal(db.sf_shipments[0].status, "cancelled");
  assert.equal(db.sf_shipments[1].status, "awb_assigned");

  // 4. Update the active recreated row via schedule_pickup (must work without .maybeSingle() PGRST116)
  const pickupRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        order_id: IDS.orderAdmin,
        action: "schedule_pickup",
      },
    })
  );
  const pickupJson = await pickupRes.json();
  assert.equal(pickupRes.status, 200, `Schedule pickup failed: ${JSON.stringify(pickupJson)}`);
  assert.equal(db.sf_shipments[1].status, "pickup_scheduled");

  // 5. Customer order tracking API works cleanly with 2 rows (1 cancelled + 1 active) and picks active row
  const trackRes = await orderTrackGet(
    req(`/api/orders/track?orderId=${encodeURIComponent(IDS.orderAdmin)}`, {
      method: "GET",
      token: "tok-customer",
    })
  );
  const trackJson = await trackRes.json();
  assert.equal(trackRes.status, 200);
  assert.equal(trackJson.shipment.awb_code, "AWB5002");
  assert.equal(trackJson.shipments.length, 1);
});

// ============================================================================
// SCENARIO Y — PostgreSQL 23505 Concurrent Duplicate Rejection (409) &
// Pre-Migration RPC Missing Fallback (PGRST202 without onConflict: order_id)
// ============================================================================
test("Scenario Y: Concurrent 23505 unique violation returns HTTP 409 duplicate; missing RPC falls back cleanly without onConflict", async () => {
  // Part 1: Admin 23505 concurrent duplicate violation -> HTTP 409
  resetState({ forceRpcDuplicate23505: true });
  resetShipmentInFlightLocksForTests();

  const dupAdmin = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const dupAdminJson = await dupAdmin.json();
  assert.equal(dupAdmin.status, 409);
  assert.equal(dupAdminJson.category, "duplicate");
  assert.equal(dupAdminJson.error_code, "SHIPMENT_ALREADY_EXISTS");

  // Part 2: Seller 23505 concurrent duplicate violation -> HTTP 409 + zero PII
  const dupSeller = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  const dupSellerJson = await dupSeller.json();
  assert.equal(dupSeller.status, 409);
  assert.equal(dupSellerJson.category, "duplicate");
  assert.equal(dupSellerJson.error_code, "SHIPMENT_ALREADY_EXISTS");
  assertZeroCustomerPiiInPayload(dupSellerJson, "POST /api/partner/shipments (23505 duplicate)");

  // Part 3: Pre-migration fallback when RPC returns PGRST202 works seamlessly for both Admin & Seller
  resetState({ rpcMissing: true });
  resetShipmentInFlightLocksForTests();

  const fbAdmin = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  assert.equal(fbAdmin.status, 200);
  assert.equal(db.sf_shipments.length, 1);
});

// ============================================================================
// SCENARIO Z — Seller PATCH /api/partner/orders AWB Security:
// Blocks arbitrary fake AWBs & cancelled Shiprocket shipments; allows verified
// Shiprocket AWBs and explicitly authorized manual self-ship mode
// ============================================================================
test("Scenario Z: Seller PATCH blocks fake/cancelled AWBs in platform mode, accepts verified Shiprocket AWB, and preserves authorized manual self-ship mode", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();
  process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "false";

  // 1. Fake manual AWB in platform-managed mode -> BLOCKED 400
  const fakeAwbRes = await partnerOrdersPatch(
    req("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: {
        suborder_id: IDS.subA,
        fulfillment_status: "shipped",
        awb_code: "FAKE-MANUAL-AWB-999",
        courier_name: "Fake Courier",
      },
    })
  );
  const fakeAwbJson = await fakeAwbRes.json();
  assert.equal(fakeAwbRes.status, 400);
  assert.equal(fakeAwbJson.error_code, "VERIFIED_SHIPROCKET_AWB_REQUIRED");

  // 2. Cancelled Shiprocket shipment in DB MUST NOT count as valid proof -> BLOCKED 400
  db.sf_shipments.push({
    id: "ship-subA-cancelled",
    order_id: IDS.orderMulti,
    suborder_id: IDS.subA,
    seller_user_id: IDS.sellerA,
    shiprocket_shipment_id: "4888",
    awb_code: "AWB4888",
    courier_name: "Delhivery Surface",
    status: "cancelled",
    created_at: "2026-12-08T09:10:00.000Z",
    updated_at: "2026-12-08T09:11:00.000Z",
  });
  const cancelledProofRes = await partnerOrdersPatch(
    req("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: {
        suborder_id: IDS.subA,
        fulfillment_status: "shipped",
        awb_code: "AWB4888",
      },
    })
  );
  const cancelledProofJson = await cancelledProofRes.json();
  assert.equal(cancelledProofRes.status, 400);
  assert.equal(cancelledProofJson.error_code, "VERIFIED_SHIPROCKET_AWB_REQUIRED");
  assert.match(cancelledProofJson.error, /cancelled/i);

  // 3. Create real active Shiprocket shipment for Seller A -> mismatched AWB rejected, verified AWB succeeds
  shiprocketConfig.nextShipmentSeq = 5001;
  const createdA = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  assert.equal(createdA.status, 200);

  const mismatchAwbRes = await partnerOrdersPatch(
    req("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: {
        suborder_id: IDS.subA,
        fulfillment_status: "shipped",
        awb_code: "WRONG-AWB-123",
      },
    })
  );
  const mismatchAwbJson = await mismatchAwbRes.json();
  assert.equal(mismatchAwbRes.status, 400);
  assert.equal(mismatchAwbJson.error_code, "AWB_MISMATCH");

  const validShipRes = await partnerOrdersPatch(
    req("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: {
        suborder_id: IDS.subA,
        fulfillment_status: "shipped",
      },
    })
  );
  const validShipJson = await validShipRes.json();
  assert.equal(validShipRes.status, 200, `Expected 200, got ${validShipRes.status}: ${JSON.stringify(validShipJson)}`);
  assert.equal(validShipJson.suborder.fulfillment_status, "shipped");
  assert.equal(validShipJson.suborder.awb_code, "AWB5002");

  // 4. Explicit manual self-ship mode (when SELLER_SELF_SHIP_TRANSITION_ENABLED=true & no active Shiprocket shipment)
  process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "true";
  try {
    // Missing courier_name rejected cleanly
    const missingCourier = await partnerOrdersPatch(
      req("/api/partner/orders", {
        method: "PATCH",
        token: "tok-seller-b",
        body: {
          suborder_id: IDS.subB,
          fulfillment_status: "shipped",
          awb_code: "DTDC12345678",
        },
      })
    );
    assert.equal(missingCourier.status, 400);

    // Valid manual courier + AWB succeeds cleanly!
    const validManual = await partnerOrdersPatch(
      req("/api/partner/orders", {
        method: "PATCH",
        token: "tok-seller-b",
        body: {
          suborder_id: IDS.subB,
          fulfillment_status: "shipped",
          awb_code: "DTDC12345678",
          courier_name: "DTDC Express",
        },
      })
    );
    const validManualJson = await validManual.json();
    assert.equal(validManual.status, 200, `Manual self-ship failed: ${JSON.stringify(validManualJson)}`);
    assert.equal(validManualJson.suborder.fulfillment_status, "shipped");
    assert.equal(validManualJson.suborder.awb_code, "DTDC12345678");
    assert.equal(validManualJson.suborder.courier_name, "DTDC Express");
  } finally {
    process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "false";
  }
});

// ============================================================================
// SCENARIO AA — Missing sf_partners Record & Pending Seller Strictly Rejected
// Across ALL Seller Routes (403)
// ============================================================================
test("Scenario AA: Business partner with missing sf_partners row OR unapproved status is rejected (403) across orders, shipments, and label proxy", async () => {
  resetState();
  resetShipmentInFlightLocksForTests();

  for (const tok of ["tok-seller-unregistered", "tok-seller-pending"]) {
    const ordRes = await partnerOrdersGet(
      req("/api/partner/orders", { method: "GET", token: tok })
    );
    assert.equal(ordRes.status, 403, `${tok} must be blocked from GET /api/partner/orders`);

    const shipGetRes = await partnerShipmentsGet(
      req("/api/partner/shipments", { method: "GET", token: tok })
    );
    assert.equal(shipGetRes.status, 403, `${tok} must be blocked from GET /api/partner/shipments`);

    const shipPostRes = await partnerShipmentsPost(
      req("/api/partner/shipments", {
        method: "POST",
        token: tok,
        body: { suborder_id: IDS.subA, action: "create_shipment" },
      })
    );
    assert.equal(shipPostRes.status, 403, `${tok} must be blocked from POST /api/partner/shipments`);

    const labelRes = await labelProxyGet(
      req(`/api/shipments/label?suborderId=${encodeURIComponent(IDS.subA)}`, {
        method: "GET",
        token: tok,
      })
    );
    assert.equal(labelRes.status, 403, `${tok} must be blocked from GET /api/shipments/label`);
  }
  assert.equal(shiprocketCalls.length, 0);
});

// ============================================================================
// SCENARIO AB — Label PDF Size/Magic Hardening & Seller Tracking PII Scrubbing
// ============================================================================
test("Scenario AB: Label proxy rejects oversized (>10MB) & spoofed non-PDF files; seller tracking scrubs customer PII from courier scan remarks", async () => {
  // Part 1: Oversized label PDF -> 502
  resetState({ oversizedLabelPdf: true });
  resetShipmentInFlightLocksForTests();
  shiprocketConfig.nextShipmentSeq = 5001;

  await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );

  const oversizedRes = await labelProxyGet(
    req(`/api/shipments/label?suborderId=${encodeURIComponent(IDS.subA)}`, {
      method: "GET",
      token: "tok-seller-a",
    })
  );
  assert.equal(oversizedRes.status, 502);
  const oversizedJson = await oversizedRes.json();
  assert.match(oversizedJson.error, /10 MB/i);

  // Part 2: Spoofed HTML with Content-Type: application/pdf -> rejected 502
  shiprocketConfig.oversizedLabelPdf = false;
  shiprocketConfig.spoofedPdfBytes = true;
  const spoofedRes = await labelProxyGet(
    req(`/api/shipments/label?suborderId=${encodeURIComponent(IDS.subA)}`, {
      method: "GET",
      token: "tok-seller-a",
    })
  );
  assert.equal(spoofedRes.status, 502);

  // Part 3: Courier tracking scan embedding customer mobile + email is scrubbed before returning to seller
  shiprocketConfig.spoofedPdfBytes = false;
  shiprocketConfig.piiTrackingScans = true;
  const trackRes = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "sync_tracking" },
    })
  );
  const trackJson = await trackRes.json();
  assert.equal(trackRes.status, 200);
  assertZeroCustomerPiiInPayload(trackJson, "POST /api/partner/shipments (PII tracking scan)");
  assert.match(trackJson.tracking.scans[0].activity, /\[protected\]/);
});

// ============================================================================
// SCENARIO AC — SQL Migration & Verification Script Structural Integrity Checks
// ============================================================================
test("Scenario AC: SQL migration fixes status column mismatch, adds FKs/trigger/atomic RPC/strict RLS, and verify SQL is strictly SELECT-only", () => {
  const migrationSql = readProjectFile(
    "database/migrations/20261208_seller_shipments_and_privacy_rls.sql"
  );
  const verifySql = readProjectFile(
    "database/migrations/20261208_seller_shipments_and_privacy_rls_verify.sql"
  );

  // 1. Partial unique indexes MUST use `status`, NEVER `shipment_status`
  assert.match(
    migrationSql,
    /idx_sf_shipments_unique_whole_order[\s\S]*?WHERE\s+suborder_id\s+IS\s+NULL[\s\S]*?LOWER\(status\)/i,
    "Whole-order partial unique index must filter on sf_shipments.status"
  );
  assert.match(
    migrationSql,
    /idx_sf_shipments_unique_suborder[\s\S]*?WHERE\s+suborder_id\s+IS\s+NOT\s+NULL[\s\S]*?LOWER\(status\)/i,
    "Suborder partial unique index must filter on sf_shipments.status"
  );
  assert.equal(
    /LOWER\(shipment_status\)/i.test(migrationSql),
    false,
    "Migration must NEVER reference non-existent sf_shipments.shipment_status in index predicates"
  );

  // 2. Foreign keys, scope CHECK constraint, trigger, and atomic RPC exist
  assert.match(migrationSql, /fk_sf_shipments_suborder_id/);
  assert.match(migrationSql, /fk_sf_shipments_seller_user_id/);
  assert.match(migrationSql, /chk_sf_shipments_scope_consistency/);
  assert.match(migrationSql, /trg_sf_shipments_enforce_integrity/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.sf_upsert_shipment_atomic/);
  assert.match(migrationSql, /pg_advisory_xact_lock/);

  // 3. No weakened seller policy or authenticated grant on sf_seller_suborders / orders / sf_shipments
  assert.equal(
    migrationSql.includes("sf_seller_suborders_seller_read_own"),
    false,
    "Weakened sf_seller_suborders_seller_read_own policy must not be created"
  );
  assert.equal(
    /GRANT\s+SELECT\s+ON\s+TABLE\s+public\.sf_seller_suborders\s+TO\s+authenticated/i.test(
      migrationSql
    ),
    false,
    "Must NOT grant direct authenticated SELECT on sf_seller_suborders"
  );
  assert.match(
    migrationSql,
    /REVOKE ALL ON TABLE public\.sf_shipments FROM PUBLIC, anon, authenticated/i
  );
  assert.match(
    migrationSql,
    /REVOKE ALL ON TABLE public\.sf_seller_suborders FROM PUBLIC, anon, authenticated/i
  );
  assert.match(
    migrationSql,
    /REVOKE ALL ON TABLE public\.orders FROM PUBLIC, anon, authenticated/i
  );

  // 4. Verification SQL is strictly SELECT-only (strip comments first)
  const verifyNoComments = verifySql
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE)\b/i.test(
      verifyNoComments
    ),
    false,
    "Verification SQL must be strictly SELECT-only"
  );
});

// ============================================================================
// SCENARIO AD — 20261209 Gap-Closure Migration & Verify SQL Integrity Checks
// ============================================================================
test("Scenario AD: 20261209 gap-closure migration is strictly additive, idempotent, zero-USING(true), and verify SQL is SELECT-only", () => {
  const migrationSql = readProjectFile(
    "database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql"
  );
  const verifySql = readProjectFile(
    "database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation_verify.sql"
  );

  const migNoComments = migrationSql
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  // 1. Atomic transaction wrapper & ZERO destructive DDL/DML
  assert.match(migNoComments, /\bBEGIN\s*;/i);
  assert.match(migNoComments, /\bCOMMIT\s*;/i);
  assert.equal(/\bDROP\s+TABLE\b/i.test(migNoComments), false, "Must NEVER drop tables");
  assert.equal(/\bTRUNCATE\b/i.test(migNoComments), false, "Must NEVER truncate tables");
  assert.equal(/\bDELETE\s+FROM\b/i.test(migNoComments), false, "Must NEVER delete rows");

  // 2. Zero permissive USING (true) / WITH CHECK (true) policies
  assert.equal(/USING\s*\(\s*true\s*\)/i.test(migNoComments), false, "Must NEVER create USING (true) policies");
  assert.equal(/WITH\s+CHECK\s*\(\s*true\s*\)/i.test(migNoComments), false, "Must NEVER create WITH CHECK (true) policies");

  // 3. Required schema objects & reconciliation uniqueness index
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS shipping_details JSONB/i);
  assert.match(migrationSql, /idx_sf_shipments_shiprocket_shipment_id_active/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_order_events/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_store_settings/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_shipping_zones/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_shipping_rate_slabs/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_customer_addresses/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_offers/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_coupon_redemptions/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_coupon_events/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_commission_settings/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_partner_activity_logs/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_admin_notifications/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.sf_partner_notifications/i);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.sf_cancel_order_and_restore_stock/i);

  // 4. Verify SQL is strictly SELECT-only
  const verifyNoComments = verifySql
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE)\b/i.test(
      verifyNoComments
    ),
    false,
    "20261209 verification SQL must be strictly SELECT-only"
  );
});

// ============================================================================
// SCENARIO AE — Fail-Fast Persistence Preflight Prevents Orphaned Shipments
// When BOTH sf_shipments AND orders.shipping_details Are Missing
// ============================================================================
test("Scenario AE: Admin and Seller shipment creation fail fast with HTTP 503 DATABASE_MIGRATION_REQUIRED before calling Shiprocket when persistence schema is missing", async () => {
  resetState({ sfShipmentsMissing: true });
  resetShipmentInFlightLocksForTests();

  // Simulate live DB where public.orders does NOT have shipping_details column yet
  delete db.orders[0].shipping_details;
  delete db.orders[1].shipping_details;

  const adminRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: { order_id: IDS.orderAdmin, action: "create_shipment" },
    })
  );
  const adminJson = await adminRes.json();
  assert.equal(adminRes.status, 503);
  assert.equal(adminJson.success, false);
  assert.equal(adminJson.error_code, "DATABASE_MIGRATION_REQUIRED");
  assert.equal(adminJson.migrationPending, true);
  assert.equal(
    shiprocketCalls.length,
    0,
    "Admin route MUST NOT call Shiprocket when neither sf_shipments nor orders.shipping_details exists"
  );

  const sellerRes = await partnerShipmentsPost(
    req("/api/partner/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "create_shipment" },
    })
  );
  const sellerJson = await sellerRes.json();
  assert.equal(sellerRes.status, 503);
  assert.equal(sellerJson.success, false);
  assert.equal(sellerJson.error_code, "DATABASE_MIGRATION_REQUIRED");
  assert.equal(sellerJson.migrationPending, true);
  assertZeroCustomerPiiInPayload(sellerJson, "POST /api/partner/shipments (DATABASE_MIGRATION_REQUIRED)");
  assert.equal(
    shiprocketCalls.length,
    0,
    "Seller route MUST NOT call Shiprocket when neither sf_shipments nor orders.shipping_details exists"
  );
});

// ============================================================================
// SCENARIO AF — Safe Read-Only Incident Reconciliation (Order b0ce67cb... /
// Shipment 1792303853): Dry-Run Preview, Commit Link, Data Preservation & Idempotency
// ============================================================================
test("Scenario AF: Admin reconcile_shipment uses strictly GET calls (zero POST create), verifies ownership, supports dry-run, preserves payment data, and is idempotent", async () => {
  const INCIDENT_ORDER_ID = "b0ce67cb-0a0f-4e59-b124-45695ac4f676";
  const INCIDENT_SHIPMENT_ID = "1792303853";
  const INCIDENT_SR_ORDER_ID = "987654321";

  resetState({
    reconcileShipmentsById: {
      [INCIDENT_SHIPMENT_ID]: {
        id: 1792303853,
        order_id: 987654321,
        status: "NEW",
        awb: "",
        courier: "",
        weight: 0.35,
        dimensions: "18x14x8",
      },
    },
    reconcileOrdersById: {
      [INCIDENT_SR_ORDER_ID]: {
        id: 987654321,
        channel_order_id: `SF-${INCIDENT_ORDER_ID}`,
        customer_pincode: "530016",
        customer_name: "Lakshmi Devi",
        pickup_location: "MadugulaMainHub",
        status: "NEW",
        shipments: [
          {
            id: 1792303853,
            order_id: 987654321,
            status: "NEW",
            awb: "",
            courier: "",
            weight: 0.35,
            dimensions: "18x14x8",
          },
        ],
      },
    },
  });
  resetShipmentInFlightLocksForTests();

  // Seed exact incident order in mock DB (after migrations applied)
  db.orders.push({
    ...db.orders[0],
    id: INCIDENT_ORDER_ID,
    payment_status: "paid",
    order_status: "ready_to_ship",
    razorpay_order_id: "order_IncidentRzp001",
    razorpay_payment_id: "pay_IncidentRzp001",
    shipping_details: {},
  });

  // 1. Dry-run preview: strictly GET against Shiprocket, ZERO DB mutations
  const dryRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        action: "reconcile_shipment",
        order_id: INCIDENT_ORDER_ID,
        shipment_id: INCIDENT_SHIPMENT_ID,
        dry_run: true,
      },
    })
  );
  const dryJson = await dryRes.json();
  assert.equal(dryRes.status, 200, `Dry-run failed: ${JSON.stringify(dryJson)}`);
  assert.equal(dryJson.success, true);
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.verified, true);
  assert.equal(dryJson.matchedBy, "channel_order_id_and_pincode");
  assert.equal(dryJson.snapshot.shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
  assert.equal(dryJson.snapshot.shiprocket_order_id, INCIDENT_SR_ORDER_ID);
  assert.equal(db.sf_shipments.length, 0, "Dry-run MUST NOT insert into sf_shipments");
  assert.equal(
    shiprocketCalls.some((c) => c.pathname.includes("/orders/create")),
    false,
    "Reconciliation MUST NEVER call Shiprocket create shipment endpoint"
  );

  // 2. Commit link (dry_run: false): links existing shipment, preserves payment & customer fields
  const commitRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        action: "reconcile_shipment",
        order_id: INCIDENT_ORDER_ID,
        shipment_id: INCIDENT_SHIPMENT_ID,
        dry_run: false,
      },
    })
  );
  const commitJson = await commitRes.json();
  assert.equal(commitRes.status, 200, `Commit reconcile failed: ${JSON.stringify(commitJson)}`);
  assert.equal(commitJson.success, true);
  assert.equal(commitJson.reconciled, true);
  assert.equal(commitJson.dryRun, false);
  assert.equal(commitJson.shipment.shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
  assert.equal(commitJson.shipment.shiprocket_order_id, INCIDENT_SR_ORDER_ID);
  assert.equal(db.sf_shipments.length, 1);
  assert.equal(db.sf_shipments[0].order_id, INCIDENT_ORDER_ID);
  assert.equal(db.sf_shipments[0].shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);

  // Verify order payment & customer fields were strictly preserved
  const linkedOrder = db.orders.find((o) => o.id === INCIDENT_ORDER_ID);
  assert.equal(linkedOrder.payment_status, "paid");
  assert.equal(linkedOrder.razorpay_payment_id, "pay_IncidentRzp001");
  assert.equal(linkedOrder.razorpay_order_id, "order_IncidentRzp001");
  assert.equal(linkedOrder.shipping_details.shiprocket_shipment_id, INCIDENT_SHIPMENT_ID);
  assert.equal(
    shiprocketCalls.some((c) => c.pathname.includes("/orders/create")),
    false,
    "Commit reconciliation MUST NEVER create a duplicate Shiprocket shipment"
  );

  // 3. Re-running reconcile_shipment is strictly idempotent (alreadyLinked: true)
  const callsBeforeRepeat = shiprocketCalls.length;
  const repeatRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        action: "reconcile_shipment",
        order_id: INCIDENT_ORDER_ID,
        shipment_id: INCIDENT_SHIPMENT_ID,
      },
    })
  );
  const repeatJson = await repeatRes.json();
  assert.equal(repeatRes.status, 200);
  assert.equal(repeatJson.alreadyLinked, true);
  assert.equal(shiprocketCalls.length, callsBeforeRepeat, "Idempotent repeat must not even call Shiprocket");
  assert.equal(db.sf_shipments.length, 1);
});

// ============================================================================
// SCENARIO AG — Reconciliation Safety Guards (Mismatch, Cross-Order Conflict, Auth)
// ============================================================================
test("Scenario AG: Reconciliation rejects mismatched channel_order_id/PIN, blocks cross-order shipment conflicts, and requires Admin auth", async () => {
  const SHIPMENT_ID = "1792303853";
  const SR_ORDER_ID = "987654321";

  // 1. Channel order ID belongs to a DIFFERENT order -> HTTP 409 RECONCILIATION_ORDER_MISMATCH
  resetState({
    reconcileShipmentsById: {
      [SHIPMENT_ID]: { id: 1792303853, order_id: 987654321, status: "NEW" },
    },
    reconcileOrdersById: {
      [SR_ORDER_ID]: {
        id: 987654321,
        channel_order_id: "SF-DIFFERENT-ORDER-999",
        customer_pincode: "530016",
        status: "NEW",
        shipments: [{ id: 1792303853, order_id: 987654321, status: "NEW" }],
      },
    },
  });
  resetShipmentInFlightLocksForTests();

  const mismatchRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        action: "reconcile_shipment",
        order_id: IDS.orderAdmin,
        shipment_id: SHIPMENT_ID,
      },
    })
  );
  const mismatchJson = await mismatchRes.json();
  assert.equal(mismatchRes.status, 409);
  assert.equal(mismatchJson.error_code, "RECONCILIATION_ORDER_MISMATCH");
  assert.equal(db.sf_shipments.length, 0);

  // 2. PIN code mismatch -> HTTP 409 RECONCILIATION_ORDER_MISMATCH
  shiprocketConfig.reconcileOrdersById[SR_ORDER_ID] = {
    id: 987654321,
    channel_order_id: `SF-${IDS.orderAdmin}`,
    customer_pincode: "110001", // Order expects 530016
    status: "NEW",
    shipments: [{ id: 1792303853, order_id: 987654321, status: "NEW" }],
  };
  const pinMismatchRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        action: "reconcile_shipment",
        order_id: IDS.orderAdmin,
        shipment_id: SHIPMENT_ID,
      },
    })
  );
  const pinMismatchJson = await pinMismatchRes.json();
  assert.equal(pinMismatchRes.status, 409);
  assert.equal(pinMismatchJson.error_code, "RECONCILIATION_ORDER_MISMATCH");
  assert.equal(db.sf_shipments.length, 0);

  // 3. Cross-order conflict (shipment already linked to another active order) -> HTTP 409 RECONCILIATION_SHIPMENT_CONFLICT
  shiprocketConfig.reconcileOrdersById[SR_ORDER_ID].customer_pincode = "530016";
  db.sf_shipments.push({
    id: "ship-foreign-1",
    order_id: IDS.orderMulti,
    shiprocket_shipment_id: SHIPMENT_ID,
    status: "created",
  });
  const conflictRes = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-admin",
      body: {
        action: "reconcile_shipment",
        order_id: IDS.orderAdmin,
        shipment_id: SHIPMENT_ID,
      },
    })
  );
  const conflictJson = await conflictRes.json();
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictJson.error_code, "RECONCILIATION_SHIPMENT_CONFLICT");
  assert.equal(db.sf_shipments.length, 1);

  // 4. Non-admin seller cannot invoke reconcile_shipment on Admin endpoint -> HTTP 403
  const callsBeforeUnauth = shiprocketCalls.length;
  const sellerAttempt = await adminShipmentsPost(
    req("/api/admin/shipments", {
      method: "POST",
      token: "tok-seller-a",
      body: {
        action: "reconcile_shipment",
        order_id: IDS.orderAdmin,
        shipment_id: SHIPMENT_ID,
      },
    })
  );
  assert.equal(sellerAttempt.status, 403);
  assert.equal(shiprocketCalls.length, callsBeforeUnauth);
});




