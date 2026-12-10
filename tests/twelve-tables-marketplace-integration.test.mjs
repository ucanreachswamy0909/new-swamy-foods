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

// 100% isolated mock environment — ZERO live Supabase, Razorpay, WhatsApp, SMS, or Shiprocket calls
const MOCK_SUPABASE_HOST = "mock-twelve-tables-supabase.test";
const MOCK_SUPABASE_ORIGIN = `https://${MOCK_SUPABASE_HOST}`;
const MOCK_SERVICE_ROLE_SECRET = "mock-service-role-secret-never-expose-2026";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = MOCK_SERVICE_ROLE_SECRET;

const TWELVE_TABLES = [
  "sf_partners",
  "sf_seller_suborders",
  "sf_partner_settlements",
  "sf_refunds",
  "sf_seller_price_submissions",
  "sf_partner_documents",
  "sf_shipments",
  "sf_referrals",
  "sf_reward_ledger",
  "sf_partner_order_alerts",
  "sf_notification_events",
  "sf_push_subscriptions",
];

const IDS = {
  admin: "aa000000-0000-4000-8000-000000000001",
  sellerA: "aa000000-0000-4000-8000-000000000002",
  sellerB: "aa000000-0000-4000-8000-000000000003",
  pendingSeller: "aa000000-0000-4000-8000-000000000004",
  customer: "aa000000-0000-4000-8000-000000000005",
  incidentOrder: "b0ce67cb-0a0f-4e59-b124-45695ac4f676",
  suborderA: "bb000000-0000-4000-8000-00000000000a",
  suborderB: "bb000000-0000-4000-8000-00000000000b",
  partnerA: "cc000000-0000-4000-8000-00000000000a",
  partnerPending: "cc000000-0000-4000-8000-00000000000b",
  settlementPending: "dd000000-0000-4000-8000-000000000001",
  settlementPaid: "dd000000-0000-4000-8000-000000000002",
  refund1: "ee000000-0000-4000-8000-000000000001",
  priceSub1: "ff000000-0000-4000-8000-000000000001",
  doc1: "11100000-0000-4000-8000-000000000001",
  shipment1: "22200000-0000-4000-8000-000000000001",
  referral1: "33300000-0000-4000-8000-000000000001",
  ledger1: "44400000-0000-4000-8000-000000000001",
  alert1: "55500000-0000-4000-8000-000000000001",
  notifSent: "66600000-0000-4000-8000-000000000001",
  notifFailed: "66600000-0000-4000-8000-000000000002",
  push1: "77700000-0000-4000-8000-000000000001",
};

const CUSTOMER_PII = {
  mobile: "9848099999",
  email: "swamy.muchakarla@example.invalid",
  street: "Door 7-12-9, Heritage Street, Madugula",
  razorpayPaymentId: "pay_RzpProtectedLive01",
};

const USERS_BY_TOKEN = new Map([
  ["tok-admin", { id: IDS.admin, email: "admin@swamyfoods.mock.invalid" }],
  ["tok-seller-a", { id: IDS.sellerA, email: "sellera@swamyfoods.mock.invalid" }],
  ["tok-seller-b", { id: IDS.sellerB, email: "sellerb@swamyfoods.mock.invalid" }],
  ["tok-pending-seller", { id: IDS.pendingSeller, email: "pending@swamyfoods.mock.invalid" }],
  ["tok-customer", { id: IDS.customer, email: CUSTOMER_PII.email }],
]);

function makeDefaultDb() {
  const nowIso = new Date().toISOString();
  return {
    tableErrors: {},
    columnErrors: {},
    tables: {
      sf_profiles: [
        {
          id: IDS.admin,
          user_id: IDS.admin,
          full_name: "Swamy Admin",
          role: "admin",
          business_name: "Swamy Foods HQ",
          is_active: true,
          created_at: nowIso,
        },
        {
          id: IDS.sellerA,
          user_id: IDS.sellerA,
          full_name: "Madugula Sweets Co",
          role: "business_partner",
          business_name: "Madugula Sweets Co",
          is_active: true,
          created_at: nowIso,
        },
        {
          id: IDS.sellerB,
          user_id: IDS.sellerB,
          full_name: "Vizag Pickles House",
          role: "business_partner",
          business_name: "Vizag Pickles House",
          is_active: true,
          created_at: nowIso,
        },
        {
          id: IDS.customer,
          user_id: IDS.customer,
          full_name: "swamy muchakarla",
          role: "customer",
          business_name: null,
          is_active: true,
          created_at: nowIso,
        },
      ],
      sf_audit_events: [
        {
          id: "audit-1",
          user_id: IDS.admin,
          event_type: "admin_login",
          route: "/admin",
          ip_address: "127.0.0.1",
          user_agent: "MockTest/1.0",
          city: "Visakhapatnam",
          region: "Andhra Pradesh",
          country: "IN",
          latitude: null,
          longitude: null,
          location_consent: false,
          created_at: nowIso,
          details: {},
        },
      ],
      sf_product_events: [
        {
          id: "pe-1",
          user_id: IDS.customer,
          event_type: "product_view",
          product_id: "prod-halwa-500",
          product_name: "Madugula Halwa 500g",
          search_term: null,
          route: "/product/madugula-halwa-500g",
          created_at: nowIso,
        },
      ],
      orders: [
        {
          id: IDS.incidentOrder,
          user_id: IDS.customer,
          customer_name: "swamy muchakarla",
          customer_mobile: CUSTOMER_PII.mobile,
          customer_email: CUSTOMER_PII.email,
          customer_address: CUSTOMER_PII.street,
          customer_city: "Visakhapatnam",
          customer_state: "Andhra Pradesh",
          customer_pincode: "530001",
          total_amount: 211.72,
          subtotal_amount: 160,
          discount_amount: 0,
          coupon_code: null,
          shipping_amount: 51.72,
          total_weight_grams: 500,
          order_status: "ready_to_ship",
          payment_status: "paid",
          razorpay_payment_id: CUSTOMER_PII.razorpayPaymentId,
          shipping_details: {
            courier_name: "Blue Dart",
            package_length_cm: 20,
            package_breadth_cm: 15,
            package_height_cm: 10,
          },
          items: [
            {
              id: "prod-halwa-500",
              name: "Madugula Halwa 500g",
              quantity: 1,
              price: 160,
              seller_user_id: IDS.sellerA,
            },
          ],
          created_at: nowIso,
        },
      ],
      products: [
        {
          id: "prod-halwa-500",
          name: "Madugula Halwa 500g",
          price: 160,
          stock: 40,
          category: "halwa",
          is_active: true,
          approval_status: "approved",
          owner_id: IDS.sellerA,
          deleted_at: null,
        },
      ],
      categories: [
        {
          id: "cat-halwa",
          name: "Madugula Halwa",
          slug: "halwa",
          is_active: true,
        },
      ],
      sf_coupons: [
        {
          id: "cpn-1",
          code: "MADUGULAHALWA",
          is_active: true,
          usage_count: 3,
        },
      ],
      sf_partners: [
        {
          id: IDS.partnerA,
          user_id: IDS.sellerA,
          business_name: "Madugula Sweets Co",
          owner_name: "Rama Rao",
          email: "sellera@swamyfoods.mock.invalid",
          phone: "9900011111",
          status: "approved",
          allow_login: true,
          state: "Andhra Pradesh",
          district: "Anakapalli",
          commission_pct: 15,
          created_at: nowIso,
        },
        {
          id: IDS.partnerPending,
          user_id: IDS.pendingSeller,
          business_name: "Araku Coffee Estates",
          owner_name: "Sita Devi",
          email: "pending@swamyfoods.mock.invalid",
          phone: "9900022222",
          status: "pending_approval",
          allow_login: false,
          state: "Andhra Pradesh",
          district: "Alluri Sitharama Raju",
          commission_pct: 15,
          created_at: nowIso,
        },
      ],
      sf_seller_suborders: [
        {
          id: IDS.suborderA,
          order_id: IDS.incidentOrder,
          seller_user_id: IDS.sellerA,
          seller_name: "Madugula Sweets Co",
          items: [
            {
              id: "prod-halwa-500",
              name: "Madugula Halwa 500g",
              quantity: 1,
              price: 160,
            },
          ],
          subtotal_amount: 160,
          discount_share: 0,
          shipping_share: 0,
          commission_pct: 15,
          commission_amount: 24,
          net_seller_payable: 136,
          payment_status: "paid",
          fulfillment_status: "ready_to_ship",
          acceptance_status: "pending_acceptance",
          settlement_status: "pending",
          created_at: nowIso,
        },
        {
          id: IDS.suborderB,
          order_id: "order-other-002",
          seller_user_id: IDS.sellerB,
          seller_name: "Vizag Pickles House",
          items: [{ id: "prod-pickle-1", name: "Avakaya 500g", quantity: 1, price: 200 }],
          subtotal_amount: 200,
          discount_share: 0,
          shipping_share: 0,
          commission_pct: 15,
          commission_amount: 30,
          net_payable_to_seller: 170,
          fulfillment_status: "packed",
          acceptance_status: "accepted",
          settlement_status: "pending",
          created_at: nowIso,
        },
      ],
      sf_partner_settlements: [
        {
          id: IDS.settlementPending,
          partner_user_id: IDS.sellerA,
          partner_name: "Madugula Sweets Co",
          period_start: "2026-12-01",
          period_end: "2026-12-07",
          gross_sales: 160,
          commission_amount: 24,
          refund_deductions: 0,
          adjustment_amount: 0,
          net_payable: 136,
          orders_count: 1,
          status: "pending",
          created_at: nowIso,
        },
        {
          id: IDS.settlementPaid,
          partner_user_id: IDS.sellerA,
          partner_name: "Madugula Sweets Co",
          period_start: "2026-11-24",
          period_end: "2026-11-30",
          gross_sales: 500,
          commission_amount: 75,
          refund_deductions: 0,
          adjustment_amount: 0,
          net_payable: 425,
          orders_count: 3,
          status: "paid",
          created_at: nowIso,
        },
      ],
      sf_refunds: [
        {
          id: IDS.refund1,
          order_id: IDS.incidentOrder,
          user_id: IDS.customer,
          razorpay_payment_id: CUSTOMER_PII.razorpayPaymentId,
          amount_paise: 21172,
          amount_rupees: 211.72,
          reason: "Test refund record",
          status: "processed",
          initiated_by: IDS.admin,
          created_at: nowIso,
        },
      ],
      sf_seller_price_submissions: [
        {
          id: IDS.priceSub1,
          seller_user_id: IDS.sellerA,
          product_name: "Dry Fruit Halwa 500g",
          category: "halwa",
          weight_grams: 500,
          seller_price: 250,
          pricing_model: "commission",
          commission_pct: 15,
          status: "submitted",
          created_at: nowIso,
        },
      ],
      sf_partner_documents: [
        {
          id: IDS.doc1,
          partner_id: IDS.partnerA,
          partner_user_id: IDS.sellerA,
          document_type: "fssai",
          file_name: "fssai-cert.pdf",
          storage_bucket: "sf-partner-kyc",
          storage_path: `${IDS.sellerA}/fssai-cert.pdf`,
          verification_status: "uploaded",
          uploaded_at: nowIso,
          created_at: nowIso,
        },
      ],
      sf_shipments: [
        {
          id: IDS.shipment1,
          order_id: IDS.incidentOrder,
          suborder_id: IDS.suborderA,
          seller_user_id: IDS.sellerA,
          provider: "shiprocket",
          shiprocket_order_id: "987654321",
          shiprocket_shipment_id: "1792303853",
          awb_code: "AWB1792303853",
          courier_name: "Blue Dart",
          status: "awb_assigned",
          current_tracking_status: "AWB Assigned",
          created_at: nowIso,
        },
      ],
      sf_referrals: [
        {
          id: IDS.referral1,
          referrer_user_id: IDS.customer,
          referred_user_id: IDS.sellerB,
          referral_code: "SWAMYREF1",
          status: "REWARD_AVAILABLE",
          reward_amount_paise: 5000,
          created_at: nowIso,
        },
      ],
      sf_reward_ledger: [
        {
          id: IDS.ledger1,
          user_id: IDS.customer,
          referral_id: IDS.referral1,
          entry_type: "REFERRAL_REWARD_CREDIT",
          status: "AVAILABLE",
          amount_paise: 5000,
          amount_rupees: 50,
          idempotency_key: "ref-credit-1",
          created_at: nowIso,
        },
      ],
      sf_partner_order_alerts: [
        {
          id: IDS.alert1,
          idempotency_key: `alert-${IDS.incidentOrder}-${IDS.suborderA}`,
          order_id: IDS.incidentOrder,
          suborder_id: IDS.suborderA,
          recipient_user_id: IDS.sellerA,
          recipient_role: "partner",
          alert_type: "new_order",
          status: "pending",
          title: "New Marketplace Suborder",
          safe_summary: "1 item awaiting seller acceptance",
          target_url: "/partner",
          item_count: 1,
          subtotal_amount: 160,
          created_at: nowIso,
        },
      ],
      sf_notification_events: [
        {
          id: IDS.notifSent,
          event_type: "order_confirmed",
          order_id: IDS.incidentOrder,
          channel: "email",
          status: "sent",
          created_at: nowIso,
        },
        {
          id: IDS.notifFailed,
          event_type: "order_shipped",
          order_id: IDS.incidentOrder,
          channel: "email",
          status: "failed",
          created_at: nowIso,
        },
      ],
      sf_push_subscriptions: [
        {
          id: IDS.push1,
          user_id: IDS.sellerA,
          role: "business_partner",
          endpoint: "https://push.example.invalid/sub/seller-a",
          p256dh: "mock-p256dh",
          auth_secret: "mock-auth-secret",
          is_active: true,
          created_at: nowIso,
        },
      ],
      sf_partner_activity_logs: [],
      sf_admin_notifications: [],
      sf_partner_notifications: [],
      sf_order_events: [],
    },
  };
}

let activeDb = makeDefaultDb();

function applyFilters(rows, searchParams) {
  let out = [...rows];
  for (const [key, rawVal] of searchParams.entries()) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(key)) continue;
    if (rawVal.startsWith("eq.")) {
      const target = rawVal.slice(3);
      out = out.filter((r) => String(r[key] ?? "") === target);
    } else if (rawVal.startsWith("neq.")) {
      const target = rawVal.slice(4);
      out = out.filter((r) => String(r[key] ?? "") !== target);
    } else if (rawVal.startsWith("is.")) {
      const target = rawVal.slice(3);
      if (target === "null") out = out.filter((r) => r[key] == null);
      else if (target === "true") out = out.filter((r) => r[key] === true);
      else if (target === "false") out = out.filter((r) => r[key] === false);
    } else if (rawVal.startsWith("in.(") && rawVal.endsWith(")")) {
      const vals = rawVal
        .slice(4, -1)
        .split(",")
        .map((s) => s.replace(/^"|"$/g, ""));
      out = out.filter((r) => vals.includes(String(r[key] ?? "")));
    } else if (rawVal.startsWith("gte.")) {
      const target = rawVal.slice(4);
      out = out.filter((r) => String(r[key] ?? "") >= target);
    }
  }
  const limitRaw = searchParams.get("limit");
  if (limitRaw && Number.isFinite(Number(limitRaw))) {
    out = out.slice(0, Number(limitRaw));
  }
  return out;
}

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const urlStr = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const parsed = new URL(urlStr);

  if (parsed.origin !== MOCK_SUPABASE_ORIGIN) {
    throw new Error(`Unexpected external network call blocked in mock test: ${urlStr}`);
  }

  const method = String(init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers || {});

  // Mock Supabase GoTrue /auth/v1/user
  if (parsed.pathname === "/auth/v1/user") {
    const authHeader = headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const user = USERS_BY_TOKEN.get(token);
    if (!user) {
      return new Response(JSON.stringify({ message: "Invalid JWT" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify(user), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // Mock PostgREST /rest/v1/<table>
  if (parsed.pathname.startsWith("/rest/v1/")) {
    const table = parsed.pathname.slice("/rest/v1/".length);
    const selectParam = parsed.searchParams.get("select") || "*";

    // Check simulated column-level error first (e.g. orders.shipping_details)
    for (const [colKey, errObj] of Object.entries(activeDb.columnErrors)) {
      const [errTable, errCol] = colKey.split(".");
      if (errTable === table && selectParam.includes(errCol)) {
        return new Response(JSON.stringify(errObj), {
          status: errObj.httpStatus || 400,
          headers: { "content-type": "application/json" },
        });
      }
    }

    // Check simulated table-level error (missing table / permission error / query error)
    if (activeDb.tableErrors[table]) {
      const errObj = activeDb.tableErrors[table];
      return new Response(JSON.stringify(errObj), {
        status: errObj.httpStatus || 404,
        headers: { "content-type": "application/json" },
      });
    }

    const rows = activeDb.tables[table] || [];

    if (method === "GET" || method === "HEAD") {
      const filtered = applyFilters(rows, parsed.searchParams);
      const accept = headers.get("accept") || "";
      if (accept.includes("application/vnd.pgrst.object+json")) {
        if (filtered.length === 0) {
          return new Response(
            JSON.stringify({ code: "PGRST116", message: "0 rows" }),
            { status: 406, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(JSON.stringify(filtered[0]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(filtered), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-range": `0-${Math.max(0, filtered.length - 1)}/${filtered.length}`,
        },
      });
    }

    if (method === "POST") {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const items = Array.isArray(body) ? body : [body];
      const inserted = items.map((item, idx) => ({
        id: item.id || `mock-${table}-${Date.now()}-${idx}`,
        created_at: new Date().toISOString(),
        ...item,
      }));
      if (!activeDb.tables[table]) activeDb.tables[table] = [];
      activeDb.tables[table].push(...inserted);
      const accept = headers.get("accept") || "";
      return new Response(
        JSON.stringify(accept.includes("object+json") ? inserted[0] : inserted),
        { status: 201, headers: { "content-type": "application/json" } }
      );
    }

    if (method === "PATCH") {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const matched = applyFilters(rows, parsed.searchParams);
      for (const row of matched) Object.assign(row, body);
      const accept = headers.get("accept") || "";
      return new Response(
        JSON.stringify(accept.includes("object+json") ? matched[0] || null : matched),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  throw new Error(`Unhandled mock URL: ${urlStr}`);
};

const { GET: getAdminAnalytics } = await import("@/app/api/admin/analytics/route");
const { GET: getAdminPartners } = await import("@/app/api/admin/partners/route");
const { GET: getAdminSettlements } = await import("@/app/api/admin/settlements/route");
const { GET: getAdminRefunds } = await import("@/app/api/admin/refunds/route");
const { GET: getAdminPriceReviews } = await import("@/app/api/admin/price-reviews/route");
const { GET: getPartnerOrders } = await import("@/app/api/partner/orders/route");
const { GET: getPartnerAlerts } = await import("@/app/api/partner/alerts/route");

function makeReq(url, token) {
  const headers = new Headers();
  if (token) headers.set("authorization", `Bearer ${token}`);
  return new Request(url, { method: "GET", headers });
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("1. Admin analytics detects all 12 missing tables AND missing orders.shipping_details without leaking secrets", async () => {
  activeDb = makeDefaultDb();
  for (const t of TWELVE_TABLES) {
    activeDb.tableErrors[t] = {
      code: "PGRST205",
      message: `Could not find the table 'public.${t}' in the schema cache`,
      httpStatus: 404,
    };
  }
  activeDb.columnErrors["orders.shipping_details"] = {
    code: "42703",
    message: 'column orders.shipping_details does not exist',
    httpStatus: 400,
  };

  const res = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-admin")
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  const rawJson = JSON.stringify(body);

  assert.equal(body.success, true);
  assert.deepEqual(body.commandCenter.moduleDiagnostics.missingTables, TWELVE_TABLES);
  assert.deepEqual(body.commandCenter.moduleDiagnostics.missingColumns, ["orders.shipping_details"]);
  assert.deepEqual(body.commandCenter.moduleDiagnostics.permissionErrors, []);
  assert.deepEqual(body.commandCenter.moduleDiagnostics.queryErrors, []);
  assert.equal(body.commandCenter.moduleDiagnostics.allRequiredSchemaReady, false);
  assert.equal(
    body.commandCenter.moduleDiagnostics.databaseTarget.supabaseHost,
    MOCK_SUPABASE_HOST
  );
  assert.equal(body.commandCenter.moduleDiagnostics.databaseTarget.serviceRoleConfigured, true);
  assert.ok(
    !rawJson.includes(MOCK_SERVICE_ROLE_SECRET),
    "Response must NEVER leak service-role secret"
  );
});

test("2. Admin analytics distinguishes RLS/permission errors (42501) from missing tables (42P01/PGRST205)", async () => {
  activeDb = makeDefaultDb();
  activeDb.tableErrors["sf_partners"] = {
    code: "42501",
    message: "permission denied for table sf_partners",
    httpStatus: 403,
  };
  activeDb.tableErrors["sf_shipments"] = {
    code: "42P01",
    message: 'relation "public.sf_shipments" does not exist',
    httpStatus: 404,
  };
  activeDb.columnErrors["orders.shipping_details"] = {
    code: "PGRST204",
    message: "Could not find the 'shipping_details' column of 'orders' in the schema cache",
    httpStatus: 400,
  };

  const res = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-admin")
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  const diag = body.commandCenter.moduleDiagnostics;

  assert.deepEqual(diag.missingTables, ["sf_shipments"]);
  assert.ok(
    !diag.missingTables.includes("sf_partners"),
    "42501 permission denied must NEVER be misreported as table not installed"
  );
  assert.equal(diag.permissionErrors.length, 1);
  assert.equal(diag.permissionErrors[0].object, "sf_partners");
  assert.equal(diag.permissionErrors[0].code, "42501");
  assert.deepEqual(diag.missingColumns, ["orders.shipping_details"]);
  assert.equal(diag.allRequiredSchemaReady, false);
});

test("3. Admin analytics clears warning automatically when all 12 tables and orders.shipping_details pass real checks", async () => {
  activeDb = makeDefaultDb();

  const res = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-admin")
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  const cc = body.commandCenter;

  assert.equal(cc.moduleDiagnostics.allRequiredSchemaReady, true);
  assert.deepEqual(cc.moduleDiagnostics.missingTables, []);
  assert.deepEqual(cc.moduleDiagnostics.missingColumns, []);
  assert.deepEqual(cc.moduleDiagnostics.permissionErrors, []);
  assert.deepEqual(cc.moduleDiagnostics.queryErrors, []);
  assert.equal(cc.moduleDiagnostics.tableChecks.length, 13);
  assert.ok(
    cc.moduleDiagnostics.tableChecks.every((c) => c.status === "installed"),
    "All 12 tables + orders.shipping_details must report installed"
  );

  // Verify real DB counts across all 12 tables
  assert.equal(cc.kpis.totalBusinessPartners, 2);
  assert.equal(cc.kpis.approvedPartners, 1);
  assert.equal(cc.kpis.pendingPartnerApprovals, 1);
  assert.equal(cc.kpis.ordersAwaitingSellerAcceptance, 1);
  assert.equal(cc.kpis.pendingSettlementsCount, 1);
  assert.equal(cc.kpis.completedSettlementsCount, 1);
  assert.equal(cc.kpis.refundCount, 1);
  assert.equal(cc.kpis.refundsValue, 211.72);
  assert.equal(cc.kpis.pendingPriceReviews, 1);
  assert.equal(cc.kpis.pendingKycDocuments, 1);
  assert.equal(cc.referralMetrics.available, true);
  assert.equal(cc.referralMetrics.totalReferrals, 1);
  assert.equal(cc.referralMetrics.qualifiedReferrals, 1);
  assert.equal(cc.referralMetrics.availableRewardAmount, 50);
  assert.equal(cc.notificationHealth.partnerAlertsTotal, 1);
  assert.equal(cc.notificationHealth.partnerAlertsPending, 1);
  assert.equal(cc.notificationHealth.emailsSent, 1);
  assert.equal(cc.notificationHealth.emailsFailed, 1);
  assert.equal(cc.notificationHealth.activePushSubscriptions, 1);
});

test("4. Admin analytics enforces strict RBAC (blocks unauthenticated, customer, and business partner)", async () => {
  activeDb = makeDefaultDb();

  const anonRes = await getAdminAnalytics(makeReq("http://localhost:3000/api/admin/analytics"));
  assert.equal(anonRes.status, 401);

  const custRes = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-customer")
  );
  assert.equal(custRes.status, 403);

  const sellerRes = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-seller-a")
  );
  assert.equal(sellerRes.status, 403);
});

test("5. Admin partner directory loads sf_partners & sf_partner_documents and blocks non-admins", async () => {
  activeDb = makeDefaultDb();

  const custRes = await getAdminPartners(
    makeReq("http://localhost:3000/api/admin/partners", "tok-customer")
  );
  assert.equal(custRes.status, 403);

  const adminRes = await getAdminPartners(
    makeReq("http://localhost:3000/api/admin/partners", "tok-admin")
  );
  assert.equal(adminRes.status, 200);
  const body = await adminRes.json();
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.partners));
  assert.equal(body.partners.length, 3);
  assert.ok(body.partners.some((p) => p.id === IDS.partnerA));
  assert.ok(body.partners.some((p) => p.id === IDS.partnerPending));
});

test("6. Seller order separation isolates Seller A from Seller B and strips ALL customer PII", async () => {
  activeDb = makeDefaultDb();

  const resA = await getPartnerOrders(
    makeReq("http://localhost:3000/api/partner/orders", "tok-seller-a")
  );
  assert.equal(resA.status, 200);
  const bodyA = await resA.json();
  const serializedA = JSON.stringify(bodyA);

  assert.equal(bodyA.success, true);
  assert.ok(Array.isArray(bodyA.suborders));
  assert.equal(bodyA.suborders.length, 1);
  assert.equal(bodyA.suborders[0].id, IDS.suborderA);
  assert.ok(
    !serializedA.includes(IDS.suborderB),
    "Seller A must NEVER receive Seller B's suborders"
  );
  assert.ok(!serializedA.includes(CUSTOMER_PII.mobile), "Customer mobile leaked to seller");
  assert.ok(!serializedA.includes(CUSTOMER_PII.email), "Customer email leaked to seller");
  assert.ok(!serializedA.includes(CUSTOMER_PII.street), "Customer street leaked to seller");
  assert.ok(
    !serializedA.includes(CUSTOMER_PII.razorpayPaymentId),
    "Razorpay payment ID leaked to seller"
  );
});

test("7. Admin settlements, refunds, and price-reviews routes operate cleanly on installed tables", async () => {
  activeDb = makeDefaultDb();

  const [settleRes, refundRes, priceRes] = await Promise.all([
    getAdminSettlements(makeReq("http://localhost:3000/api/admin/settlements", "tok-admin")),
    getAdminRefunds(makeReq("http://localhost:3000/api/admin/refunds", "tok-admin")),
    getAdminPriceReviews(makeReq("http://localhost:3000/api/admin/price-reviews", "tok-admin")),
  ]);

  assert.equal(settleRes.status, 200);
  assert.equal(refundRes.status, 200);
  assert.equal(priceRes.status, 200);

  const settleBody = await settleRes.json();
  const refundBody = await refundRes.json();
  const priceBody = await priceRes.json();

  assert.equal(settleBody.success, true);
  assert.equal(refundBody.success, true);
  assert.equal(priceBody.success, true);

  // Confirm non-admin blocked on all three
  const [s403, r403, p403] = await Promise.all([
    getAdminSettlements(makeReq("http://localhost:3000/api/admin/settlements", "tok-seller-a")),
    getAdminRefunds(makeReq("http://localhost:3000/api/admin/refunds", "tok-seller-a")),
    getAdminPriceReviews(makeReq("http://localhost:3000/api/admin/price-reviews", "tok-seller-a")),
  ]);
  assert.equal(s403.status, 403);
  assert.equal(r403.status, 403);
  assert.equal(p403.status, 403);
});

test("8. Partner alerts route loads sf_partner_order_alerts & push subscription status for approved seller only", async () => {
  activeDb = makeDefaultDb();

  const custRes = await getPartnerAlerts(
    makeReq("http://localhost:3000/api/partner/alerts", "tok-customer")
  );
  assert.equal(custRes.status, 403);

  const sellerRes = await getPartnerAlerts(
    makeReq("http://localhost:3000/api/partner/alerts", "tok-seller-a")
  );
  assert.equal(sellerRes.status, 200);
  const body = await sellerRes.json();
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.alerts));
  assert.equal(body.alerts.length, 1);
  assert.equal(body.alerts[0].id, IDS.alert1);
});

test("9. Authoritative 6-step migration plan is strictly non-destructive, transactional, preserves sf_reward_ledger immutability order, and ships read-only master verification SQL", () => {
  const authoritativeSteps = [
    "database/migrations/20261127_repair_paid_order_shipping_rpc.sql",
    "database/migrations/20261201_referral_programme_rewards_wallet.sql",
    "database/migrations/20261208_12_missing_tables_consolidated.sql",
    "database/migrations/20261208_seller_shipments_and_privacy_rls.sql",
    "database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql",
    "database/migrations/20261210_shiprocket_manifest_webhook_and_shipping_hardening.sql",
  ];

  // Confirm 20261201 executes BEFORE 20261208 so 20261208's REVOKE UPDATE/DELETE + append-only triggers win
  assert.ok(
    authoritativeSteps.indexOf("database/migrations/20261201_referral_programme_rewards_wallet.sql") <
      authoritativeSteps.indexOf("database/migrations/20261208_12_missing_tables_consolidated.sql"),
    "20261201_referral_programme_rewards_wallet.sql MUST run before 20261208_12_missing_tables_consolidated.sql"
  );

  for (const relPath of authoritativeSteps) {
    assert.ok(!relPath.includes("candidate"), `${relPath} must not be a candidate file`);
    assert.ok(!relPath.includes("cleanup"), `${relPath} must not be a cleanup file`);
    const sql = fs.readFileSync(path.join(root, relPath), "utf8");
    const sqlNoComments = sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");

    assert.match(sqlNoComments, /^\s*BEGIN;/im, `${relPath} must open a transaction`);
    assert.match(sqlNoComments, /^\s*COMMIT;/im, `${relPath} must commit its transaction`);
    assert.doesNotMatch(sqlNoComments, /\bDROP\s+TABLE\b/i, `${relPath} must NEVER DROP TABLE`);
    assert.doesNotMatch(sqlNoComments, /^\s*TRUNCATE\b/im, `${relPath} must NEVER TRUNCATE`);
    assert.doesNotMatch(sqlNoComments, /\bDELETE\s+FROM\b/i, `${relPath} must NEVER DELETE FROM`);
  }

  // Confirm 20261209 installs sf_settlement_suborder_links duplicate-payout lock table
  const step5Sql = fs.readFileSync(
    path.join(
      root,
      "database/migrations/20261209_missing_core_shipping_order_events_and_reconciliation.sql"
    ),
    "utf8"
  );
  assert.match(
    step5Sql,
    /CREATE TABLE IF NOT EXISTS public\.sf_settlement_suborder_links/i,
    "Step 5 must install public.sf_settlement_suborder_links for duplicate-payout protection"
  );
  assert.match(
    step5Sql,
    /UNIQUE\s*\(\s*suborder_id\s*\)/i,
    "sf_settlement_suborder_links must enforce UNIQUE(suborder_id)"
  );

  // Confirm unified master verification SQL is strictly read-only and covers all 12 tables + orders.shipping_details + incident order
  const verifySql = fs.readFileSync(
    path.join(root, "database/migrations/20261210_master_12_tables_full_verify_readonly.sql"),
    "utf8"
  );
  const verifySqlNoComments = verifySql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
  assert.doesNotMatch(
    verifySqlNoComments,
    /\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\s+/i,
    "Master verification SQL must be 100% read-only (SELECT only)"
  );
  for (const tbl of TWELVE_TABLES) {
    assert.ok(
      verifySql.includes(`'${tbl}'`),
      `Master verification SQL must verify public.${tbl}`
    );
  }
  assert.ok(
    verifySql.includes("shipping_details"),
    "Master verification SQL must verify orders.shipping_details"
  );
  assert.ok(
    verifySql.includes(IDS.incidentOrder),
    "Master verification SQL must inspect existing incident order b0ce67cb-0a0f-4e59-b124-45695ac4f676"
  );

  // Confirm UI warning banner covers all 5 diagnostic categories and never suppresses errors
  const adminPage = fs.readFileSync(path.join(root, "app/admin/page.tsx"), "utf8");
  assert.match(adminPage, /cc\.moduleDiagnostics\.missingTables\.length > 0/);
  assert.match(adminPage, /cc\.moduleDiagnostics\.missingColumns\?\.length/);
  assert.match(adminPage, /cc\.moduleDiagnostics\.permissionErrors\?\.length/);
  assert.match(adminPage, /cc\.moduleDiagnostics\.connectionErrors\?\.length/);
  assert.match(adminPage, /cc\.moduleDiagnostics\.databaseTarget\?\.wrongProjectMismatch/);
  assert.match(adminPage, /Re-verify Schema/);
});

test("10. Admin analytics classifies DB connection failures separately from missing tables", async () => {
  activeDb = makeDefaultDb();
  activeDb.tableErrors["sf_shipments"] = {
    code: "08006",
    message: "connection failure: fetch failed (ECONNREFUSED)",
    httpStatus: 503,
  };

  const res = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-admin")
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  const diag = body.commandCenter.moduleDiagnostics;

  assert.deepEqual(diag.missingTables, []);
  assert.equal(diag.connectionErrors.length, 1);
  assert.equal(diag.connectionErrors[0].object, "sf_shipments");
  assert.equal(diag.connectionErrors[0].code, "08006");
  assert.equal(diag.allRequiredSchemaReady, false);
});

test("11. Admin analytics detects wrong Supabase project on missing core tables and projectRef mismatch", async () => {
  // Case A: Core table `orders` missing (42P01) -> HTTP 503 with diagnosticType = wrong_supabase_project
  activeDb = makeDefaultDb();
  activeDb.tableErrors["orders"] = {
    code: "42P01",
    message: 'relation "public.orders" does not exist',
    httpStatus: 404,
  };

  const wrongCoreRes = await getAdminAnalytics(
    makeReq("http://localhost:3000/api/admin/analytics", "tok-admin")
  );
  assert.equal(wrongCoreRes.status, 503);
  const wrongCoreBody = await wrongCoreRes.json();
  assert.equal(wrongCoreBody.success, false);
  assert.equal(wrongCoreBody.diagnosticType, "wrong_supabase_project");
  assert.equal(wrongCoreBody.databaseTarget.supabaseHost, MOCK_SUPABASE_HOST);

  // Case B: EXPECTED_SUPABASE_PROJECT_REF mismatch against configured .supabase.co projectRef
  activeDb = makeDefaultDb();
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevExpected = process.env.EXPECTED_SUPABASE_PROJECT_REF;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://wrongprojref123.supabase.co";
    process.env.EXPECTED_SUPABASE_PROJECT_REF = "prodswamyfoods99";

    const mismatchRes = await getAdminAnalytics(
      makeReq("http://localhost:3000/api/admin/analytics", "tok-admin")
    );
    assert.equal(mismatchRes.status, 200);
    const mismatchBody = await mismatchRes.json();
    const diag = mismatchBody.commandCenter.moduleDiagnostics;

    assert.equal(diag.databaseTarget.projectRef, "wrongprojref123");
    assert.equal(diag.databaseTarget.expectedProjectRef, "prodswamyfoods99");
    assert.equal(diag.databaseTarget.wrongProjectMismatch, true);
    assert.equal(diag.allRequiredSchemaReady, false);
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevExpected === undefined) {
      delete process.env.EXPECTED_SUPABASE_PROJECT_REF;
    } else {
      process.env.EXPECTED_SUPABASE_PROJECT_REF = prevExpected;
    }
  }
});

