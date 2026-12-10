import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

// Isolated mock-only Supabase env (zero live network or production access)
const MOCK_SUPABASE_ORIGIN = "https://mock-customer-privacy-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-isolated-service-role-key";
process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "false";

const IDS = {
  sellerA: "20000000-0000-4000-8000-000000000001",
  sellerB: "20000000-0000-4000-8000-000000000002",
  admin: "20000000-0000-4000-8000-000000000003",
  customer: "20000000-0000-4000-8000-000000000004",
  pendingApplicant: "20000000-0000-4000-8000-000000000005",
  correctionApplicant: "20000000-0000-4000-8000-000000000006",
  subA: "30000000-0000-4000-8000-000000000001",
  subB: "30000000-0000-4000-8000-000000000002",
  order1: "SF-ORD-99001",
  order2: "SF-ORD-99002",
  alertB: "40000000-0000-4000-8000-000000000002",
  docSellerB: "50000000-0000-4000-8000-000000000002",
  docPending: "50000000-0000-4000-8000-000000000005",
  docCorrection: "50000000-0000-4000-8000-000000000006",
  notifSellerA: "60000000-0000-4000-8000-000000000001",
  notifSellerB: "60000000-0000-4000-8000-000000000002",
};

const USERS_BY_TOKEN = new Map([
  ["tok-seller-a", { id: IDS.sellerA, email: "sellera@mock.invalid" }],
  ["tok-seller-b", { id: IDS.sellerB, email: "sellerb@mock.invalid" }],
  ["tok-admin", { id: IDS.admin, email: "admin@mock.invalid" }],
  ["tok-customer", { id: IDS.customer, email: "customer@mock.invalid" }],
  ["tok-pending", { id: IDS.pendingApplicant, email: "pending@mock.invalid" }],
  ["tok-correction", { id: IDS.correctionApplicant, email: "correction@mock.invalid" }],
]);

let mockProfiles = [];
let mockPartners = [];
let mockSuborders = [];
let mockOrders = [];
let mockShipments = [];
let mockAlerts = [];
let mockPartnerActivityLogs = [];
let mockAuditEvents = [];
let mockAdminNotifications = [];
let mockPartnerNotifications = [];
let mockPartnerDocuments = [];
let mockPrivacyIncidents = [];
let mockNotificationEvents = [];

function seedMockState() {
  mockProfiles = [
    { user_id: IDS.sellerA, role: "business_partner", is_active: true, full_name: "Seller A", business_name: "Godavari Sweets" },
    { user_id: IDS.sellerB, role: "business_partner", is_active: true, full_name: "Seller B", business_name: "Andhra Pickles Co" },
    { user_id: IDS.admin, role: "admin", is_active: true, full_name: "Swamy Admin", business_name: "SWAMY FOODS" },
    { user_id: IDS.customer, role: "retail", is_active: true, full_name: "Ramesh Kumar", business_name: null },
    { user_id: IDS.pendingApplicant, role: "business_partner", is_active: false, full_name: "Pending Applicant", business_name: "Konaseema Treats" },
    { user_id: IDS.correctionApplicant, role: "business_partner", is_active: false, full_name: "Correction Applicant", business_name: "Vizag Spices" },
  ];
  mockPartners = [
    {
      id: "partner-rec-a",
      user_id: IDS.sellerA,
      business_name: "Godavari Sweets",
      owner_name: "Seller A",
      status: "approved",
      allow_login: true,
      allow_document_submission: true,
      allow_product_sales: true,
      allow_product_submission: true,
      verification_details: { data_protection_accepted: true, data_protection_policy_version: "SF-CDP-2026-v1.0" },
      data_protection_policy_version: "SF-CDP-2026-v1.0",
      data_protection_accepted_at: "2026-12-06T00:00:00.000Z",
      created_at: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "partner-rec-b",
      user_id: IDS.sellerB,
      business_name: "Andhra Pickles Co",
      owner_name: "Seller B",
      status: "approved",
      allow_login: true,
      allow_document_submission: true,
      allow_product_sales: true,
      allow_product_submission: true,
      verification_details: {},
      data_protection_policy_version: null,
      data_protection_accepted_at: null,
      created_at: "2026-12-02T00:00:00.000Z",
    },
    {
      id: "partner-rec-pending",
      user_id: IDS.pendingApplicant,
      business_name: "Konaseema Treats",
      owner_name: "Pending Applicant",
      status: "pending_approval",
      allow_login: false,
      allow_document_submission: true,
      allow_product_sales: false,
      allow_product_submission: false,
      verification_details: { data_protection_accepted: true, data_protection_policy_version: "SF-CDP-2026-v1.0" },
      data_protection_policy_version: "SF-CDP-2026-v1.0",
      data_protection_accepted_at: "2026-12-05T00:00:00.000Z",
      created_at: "2026-12-05T00:00:00.000Z",
    },
    {
      id: "partner-rec-correction",
      user_id: IDS.correctionApplicant,
      business_name: "Vizag Spices",
      owner_name: "Correction Applicant",
      status: "correction_required",
      allow_login: false,
      allow_document_submission: true,
      allow_product_sales: false,
      allow_product_submission: false,
      verification_details: { data_protection_accepted: true, data_protection_policy_version: "SF-CDP-2026-v1.0" },
      data_protection_policy_version: "SF-CDP-2026-v1.0",
      data_protection_accepted_at: "2026-12-05T00:00:00.000Z",
      created_at: "2026-12-05T00:00:00.000Z",
    },
  ];
  mockOrders = [
    {
      id: IDS.order1,
      user_id: IDS.customer,
      customer_name: "Ramesh Kumar Reddy",
      customer_mobile: "9876543210",
      email: "ramesh.private@mock.invalid",
      address: "House 14-2-99, Secret Lane, Madhapur",
      city: "Hyderabad",
      state: "Telangana",
      pincode: "500081",
      razorpay_order_id: "order_secret_rzp_1",
      razorpay_payment_id: "pay_secret_rzp_1",
      created_at: "2026-12-06T01:00:00.000Z",
    },
    {
      id: IDS.order2,
      user_id: IDS.customer,
      customer_name: "Lakshmi Devi",
      customer_mobile: "9123456789",
      email: "lakshmi.private@mock.invalid",
      address: "Plot 88, Jubilee Hills",
      city: "Hyderabad",
      state: "Telangana",
      pincode: "500033",
      razorpay_order_id: "order_secret_rzp_2",
      razorpay_payment_id: "pay_secret_rzp_2",
      created_at: "2026-12-06T02:00:00.000Z",
    },
  ];
  mockSuborders = [
    {
      id: IDS.subA,
      order_id: IDS.order1,
      seller_user_id: IDS.sellerA,
      seller_name: "Godavari Sweets",
      items: [
        {
          product_id: "prod-halwa-1",
          name: "Madugula Special Halwa",
          variant_label: "500g Tin",
          weight_grams: 500,
          packaging_type: "Food-grade tin",
          quantity: 2,
          unit_price: 450,
          line_subtotal: 900,
        },
      ],
      item_count: 2,
      subtotal_amount: 900,
      allocated_shipping_amount: 60,
      commission_rate_pct: 12,
      commission_amount: 108,
      platform_margin_amount: 0,
      pricing_model: "commission",
      commission_rule_label: "Standard 12%",
      net_seller_payable: 792,
      payment_status: "paid",
      fulfillment_status: "pending_acceptance",
      acceptance_status: "pending_acceptance",
      courier_name: null,
      awb_code: null,
      tracking_url: null,
      partner_notes: null,
      settlement_status: "pending",
      created_at: "2026-12-06T01:01:00.000Z",
      updated_at: "2026-12-06T01:01:00.000Z",
    },
    {
      id: IDS.subB,
      order_id: IDS.order2,
      seller_user_id: IDS.sellerB,
      seller_name: "Andhra Pickles Co",
      items: [
        {
          product_id: "prod-pickle-1",
          name: "Avakaya Mango Pickle",
          variant_label: "1kg Jar",
          weight_grams: 1000,
          quantity: 1,
          unit_price: 620,
          line_subtotal: 620,
        },
      ],
      item_count: 1,
      subtotal_amount: 620,
      allocated_shipping_amount: 50,
      commission_rate_pct: 12,
      commission_amount: 74.4,
      platform_margin_amount: 0,
      pricing_model: "commission",
      net_seller_payable: 545.6,
      payment_status: "paid",
      fulfillment_status: "confirmed",
      acceptance_status: "accepted",
      courier_name: null,
      awb_code: null,
      tracking_url: null,
      partner_notes: null,
      settlement_status: "pending",
      created_at: "2026-12-06T02:01:00.000Z",
      updated_at: "2026-12-06T02:01:00.000Z",
    },
  ];
  mockShipments = [];
  mockAlerts = [
    {
      id: IDS.alertB,
      order_id: IDS.order2,
      suborder_id: IDS.subB,
      recipient_user_id: IDS.sellerB,
      recipient_role: "partner",
      alert_type: "new_order",
      status: "pending",
      title: "New Order #SF-ORD-99",
      safe_summary: "You received a new paid order (1 item) awaiting acceptance.",
      target_url: "/partner",
      item_count: 1,
      subtotal_amount: 620,
      reminder_count: 0,
      created_at: "2026-12-06T02:01:00.000Z",
    },
  ];
  mockPartnerActivityLogs = [];
  mockAuditEvents = [];
  mockAdminNotifications = [];
  mockPartnerNotifications = [
    {
      id: IDS.notifSellerA,
      partner_user_id: IDS.sellerA,
      category: "order_update",
      title: "New order assigned",
      message: "Order #SF-ORD-99001 assigned for packing.",
      action_url: "/partner",
      is_read: false,
      read_at: null,
      created_at: "2026-12-06T01:02:00.000Z",
    },
    {
      id: IDS.notifSellerB,
      partner_user_id: IDS.sellerB,
      category: "order_update",
      title: "Order status update",
      message: "Order #SF-ORD-99002 confirmed.",
      action_url: "/partner",
      is_read: false,
      read_at: null,
      created_at: "2026-12-06T02:02:00.000Z",
    },
  ];
  mockPartnerDocuments = [
    {
      id: IDS.docSellerB,
      partner_id: "partner-rec-b",
      partner_user_id: IDS.sellerB,
      document_type: "pan_card",
      is_mandatory: true,
      storage_bucket: "partner-kyc-documents",
      storage_path: `${IDS.sellerB}/pan_card_existing.pdf`,
      original_filename: "pan_seller_b.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 120,
      masked_reference: "XXXXXX1234",
      verification_status: "uploaded",
      created_at: "2026-12-02T00:00:00.000Z",
      updated_at: "2026-12-02T00:00:00.000Z",
    },
    {
      id: IDS.docPending,
      partner_id: "partner-rec-pending",
      partner_user_id: IDS.pendingApplicant,
      document_type: "shop_licence",
      is_mandatory: true,
      storage_bucket: "partner-kyc-documents",
      storage_path: `${IDS.pendingApplicant}/shop_licence_existing.pdf`,
      original_filename: "shop_pending.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 120,
      masked_reference: "XXXX9999",
      verification_status: "uploaded",
      created_at: "2026-12-05T00:00:00.000Z",
      updated_at: "2026-12-05T00:00:00.000Z",
    },
    {
      id: IDS.docCorrection,
      partner_id: "partner-rec-correction",
      partner_user_id: IDS.correctionApplicant,
      document_type: "pan_card",
      is_mandatory: true,
      storage_bucket: "partner-kyc-documents",
      storage_path: `${IDS.correctionApplicant}/pan_card_existing.pdf`,
      original_filename: "pan_correction.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 120,
      masked_reference: "XXXXXX5678",
      verification_status: "rejected",
      created_at: "2026-12-05T00:00:00.000Z",
      updated_at: "2026-12-05T00:00:00.000Z",
    },
  ];
  mockPrivacyIncidents = [];
  mockNotificationEvents = [];
}

function parseFilterMatch(row, key, rawVal) {
  if (rawVal.startsWith("eq.")) {
    return String(row[key] ?? "") === rawVal.slice(3);
  }
  if (rawVal.startsWith("in.(") && rawVal.endsWith(")")) {
    const allowed = rawVal
      .slice(4, -1)
      .split(",")
      .map((v) => v.replace(/^"|"$/g, ""));
    return allowed.includes(String(row[key] ?? ""));
  }
  return true;
}

function getTableStore(table) {
  switch (table) {
    case "sf_profiles": return mockProfiles;
    case "sf_partners": return mockPartners;
    case "sf_seller_suborders": return mockSuborders;
    case "orders": return mockOrders;
    case "sf_shipments": return mockShipments;
    case "sf_partner_order_alerts": return mockAlerts;
    case "sf_partner_activity_logs": return mockPartnerActivityLogs;
    case "sf_audit_events": return mockAuditEvents;
    case "sf_admin_notifications": return mockAdminNotifications;
    case "sf_partner_notifications": return mockPartnerNotifications;
    case "sf_partner_documents": return mockPartnerDocuments;
    case "sf_partner_privacy_incidents": return mockPrivacyIncidents;
    case "sf_notification_events": return mockNotificationEvents;
    case "sf_feature_controls": return [];
    default: return [];
  }
}

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const urlStr = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
    throw new Error(`Unexpected external fetch in unit test: ${urlStr}`);
  }
  const url = new URL(urlStr);
  const method = String(init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers || {});

  // Supabase Auth getUser endpoint
  if (url.pathname === "/auth/v1/user") {
    const authHeader = headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const user = USERS_BY_TOKEN.get(token);
    if (!user) {
      return new Response(JSON.stringify({ message: "Invalid JWT" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(user), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Supabase PostgREST mock
  if (url.pathname.startsWith("/rest/v1/")) {
    const table = url.pathname.replace("/rest/v1/", "");
    const store = getTableStore(table);
    const accept = headers.get("accept") || "";
    const wantSingle = accept.includes("vnd.pgrst.object+json");

    if (method === "GET") {
      let rows = store.filter((row) => {
        for (const [k, v] of url.searchParams.entries()) {
          if (["select", "order", "limit", "offset"].includes(k)) continue;
          if (!parseFilterMatch(row, k, v)) return false;
        }
        return true;
      });

      const rangeHeader = headers.get("range");
      if (rangeHeader && rangeHeader.includes("-")) {
        const [startStr, endStr] = rangeHeader.split("-");
        const start = Number(startStr) || 0;
        const end = Number(endStr) || rows.length;
        rows = rows.slice(start, end + 1);
      }

      if (wantSingle) {
        if (rows.length === 0) {
          return new Response(null, { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify(rows[0]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "POST") {
      const payload = init.body ? JSON.parse(String(init.body)) : {};
      const items = Array.isArray(payload) ? payload : [payload];
      const inserted = items.map((item) => {
        const rec = {
          id: item.id || crypto.randomUUID(),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        };
        store.push(rec);
        return rec;
      });
      return new Response(JSON.stringify(wantSingle ? inserted[0] : inserted), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "PATCH") {
      const patch = init.body ? JSON.parse(String(init.body)) : {};
      const matched = [];
      for (const row of store) {
        let ok = true;
        for (const [k, v] of url.searchParams.entries()) {
          if (["select", "order", "limit", "offset"].includes(k)) continue;
          if (!parseFilterMatch(row, k, v)) {
            ok = false;
            break;
          }
        }
        if (ok) {
          Object.assign(row, patch);
          matched.push(row);
        }
      }
      return new Response(JSON.stringify(wantSingle ? matched[0] ?? null : matched), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (method === "DELETE") {
      const removed = [];
      for (let i = store.length - 1; i >= 0; i -= 1) {
        const row = store[i];
        let ok = true;
        for (const [k, v] of url.searchParams.entries()) {
          if (["select", "order", "limit", "offset"].includes(k)) continue;
          if (!parseFilterMatch(row, k, v)) {
            ok = false;
            break;
          }
        }
        if (ok) {
          removed.push(row);
          store.splice(i, 1);
        }
      }
      return new Response(JSON.stringify(removed), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  // Supabase Storage mock for partner KYC documents (buckets, uploads, signed URLs, deletes)
  if (url.pathname.startsWith("/storage/v1/")) {
    if (url.pathname === "/storage/v1/bucket" && method === "GET") {
      return new Response(
        JSON.stringify([{ id: "partner-kyc-documents", name: "partner-kyc-documents", public: false }]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.pathname.startsWith("/storage/v1/bucket/") && method === "GET") {
      return new Response(
        JSON.stringify({ id: "partner-kyc-documents", name: "partner-kyc-documents", public: false }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.pathname.startsWith("/storage/v1/object/sign/") && method === "POST") {
      return new Response(
        JSON.stringify({ signedURL: "/object/sign/partner-kyc-documents/mock-signed?token=mock" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.pathname.startsWith("/storage/v1/object/")) {
      return new Response(
        JSON.stringify({ Key: url.pathname.replace("/storage/v1/object/", ""), Id: "mock-obj" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  }

  return new Response(JSON.stringify({ error: "Not mocked" }), { status: 404 });
};

test.after(() => {
  globalThis.fetch = originalFetch;
});

const {
  GET: getPartnerOrders,
  PATCH: patchPartnerOrders,
  POST: postPartnerOrders,
  DELETE: deletePartnerOrders,
} = await import("../app/api/partner/orders/route.ts");
const { PATCH: patchPartnerAlerts } = await import("../app/api/partner/alerts/route.ts");
const {
  GET: getPartnerNotifications,
  PATCH: patchPartnerNotifications,
} = await import("../app/api/partner/notifications/route.ts");
const {
  GET: getPartnerDocuments,
  POST: postPartnerDocuments,
  DELETE: deletePartnerDocuments,
} = await import("../app/api/partner/documents/route.ts");
const {
  GET: getAdminSecurity,
  POST: postAdminSecurity,
} = await import("../app/api/admin/security/route.ts");
const { GET: getAdminShipments } = await import("../app/api/admin/shipments/route.ts");
const { clearFeatureControlsCache } = await import("../lib/feature-controls.ts");
const { resetRateLimitStore } = await import("../lib/rate-limit.ts");
const {
  buildSellerPackingSlip,
  findForbiddenSellerPayloadKeys,
  maskCustomerNameForSeller,
  maskPhoneForInternalLog,
  parseSellerOrdersPagination,
  serializeSellerDeliverySummary,
  serializeSellerSuborder,
  SELLER_PROTECTED_CONTACT_NOTICE,
} = await import("../lib/customer-privacy.ts");
const { buildNewOrderAlertDrafts } = await import("../lib/partner-order-alerts.ts");
const { dispatchNotification } = await import("../lib/notifications.ts");

function resetAll() {
  seedMockState();
  clearFeatureControlsCache();
  resetRateLimitStore();
  process.env.SELLER_SELF_SHIP_TRANSITION_ENABLED = "false";
}

function makeReq(urlPath, { method = "GET", token = null, body = null } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(`http://localhost:3000${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

// =============================================================================
// 1. Seller A cannot read Seller B orders
// =============================================================================
test("Scenario 1: Seller A receives strictly Seller A suborders and never Seller B orders", async () => {
  resetAll();
  const res = await getPartnerOrders(makeReq("/api/partner/orders", { token: "tok-seller-a" }));
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.suborders.length, 1);
  assert.equal(json.suborders[0].id, IDS.subA);
  assert.equal(json.suborders[0].order_id, IDS.order1);
  assert.ok(
    !JSON.stringify(json).includes(IDS.subB) && !JSON.stringify(json).includes(IDS.order2),
    "Seller B suborder or order ID must never appear in Seller A response"
  );
});

// =============================================================================
// 2. No full customer phone in seller APIs
// =============================================================================
test("Scenario 2: Zero customer mobile numbers in GET /api/partner/orders and allowlist serializer", async () => {
  resetAll();
  const res = await getPartnerOrders(makeReq("/api/partner/orders", { token: "tok-seller-a" }));
  const json = await res.json();
  const rawJson = JSON.stringify(json);

  assert.equal(rawJson.includes("9876543210"), false, "Full customer mobile must never appear");
  assert.equal(rawJson.includes("9123456789"), false, "Other customer mobile must never appear");
  assert.equal(json.suborders[0].delivery.protected_contact, SELLER_PROTECTED_CONTACT_NOTICE);
  assert.equal(json.suborders[0].delivery.recipient_label, "Ramesh R.");
  assert.equal(json.suborders[0].delivery.transition_dispatch_address, null);
  assert.equal(rawJson.includes("Secret Lane"), false, "Street address hidden in platform-managed mode");
  assert.deepEqual(findForbiddenSellerPayloadKeys(json.suborders), []);
});

// =============================================================================
// 3. No customer email in seller APIs
// =============================================================================
test("Scenario 3: Zero customer email, user_id, or Razorpay payment IDs in seller APIs", async () => {
  resetAll();
  const res = await getPartnerOrders(makeReq("/api/partner/orders", { token: "tok-seller-a" }));
  const json = await res.json();
  const rawJson = JSON.stringify(json);

  assert.equal(rawJson.includes("ramesh.private@mock.invalid"), false);
  assert.equal(rawJson.includes(IDS.customer), false);
  assert.equal(rawJson.includes("order_secret_rzp_1"), false);
  assert.equal(rawJson.includes("pay_secret_rzp_1"), false);

  // Verify dashboard route code (excluding comments) also never queries customer_name or customer_mobile
  const dashboardSrcNoComments = readProjectFile("app/api/partner/dashboard/route.ts")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.equal(dashboardSrcNoComments.includes("customer_name"), false);
  assert.equal(dashboardSrcNoComments.includes("customer_mobile"), false);
});

// =============================================================================
// 4. No unauthorized profile/address access (RLS & SQL hardening verification)
// =============================================================================
test("Scenario 4: Candidate SQL enforces owner-only RLS on sf_profiles, addresses, orders and admin-only on sf_audit_events", () => {
  const candidateSql = readProjectFile(
    "database/migrations/20261207_marketplace_customer_data_protection_candidate.sql"
  );
  const auditSql = readProjectFile(
    "database/migrations/20261207_customer_privacy_rls_audit_readonly.sql"
  );

  assert.match(candidateSql, /ALTER TABLE public\.sf_profiles ENABLE ROW LEVEL SECURITY/);
  assert.match(candidateSql, /CREATE POLICY sf_profiles_self_select_only/);
  assert.match(candidateSql, /ALTER TABLE public\.addresses ENABLE ROW LEVEL SECURITY/);
  assert.match(candidateSql, /CREATE POLICY sf_addresses_owner_select/);
  assert.match(candidateSql, /ALTER TABLE public\.orders ENABLE ROW LEVEL SECURITY/);
  assert.match(candidateSql, /CREATE POLICY sf_orders_customer_owner_select/);
  assert.match(candidateSql, /ALTER TABLE public\.sf_audit_events ENABLE ROW LEVEL SECURITY/);
  assert.match(candidateSql, /CREATE POLICY sf_audit_events_admin_select_only/);
  // Honest schema boundary: never assumes unverified public.profiles columns
  assert.equal(/CREATE POLICY[^\n]*ON public\.profiles\b/i.test(candidateSql), false);
  // Read-only audit SQL must contain zero DDL/DML
  assert.equal(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE)\b/i.test(auditSql.replace(/--.*$/gm, "")), false);
});

// =============================================================================
// 5. No unauthorized invoice, label, or shipping document access
// =============================================================================
test("Scenario 5: Seller cannot access Admin Shiprocket shipments or Admin Security endpoints (403)", async () => {
  resetAll();
  const shipRes = await getAdminShipments(
    makeReq("/api/admin/shipments", { token: "tok-seller-a" })
  );
  assert.equal(shipRes.status, 403);

  const secRes = await getAdminSecurity(
    makeReq("/api/admin/security", { token: "tok-seller-a" })
  );
  assert.equal(secRes.status, 403);

  // Invoice barcode route enforces signed token or verified owner/admin check
  const invoiceRoute = readProjectFile("app/api/invoice/barcode/route.ts");
  assert.match(invoiceRoute, /getVerifiedUser|verifyInvoiceToken|requireAdmin/);
});

// =============================================================================
// 6. Direct Supabase queries cannot bypass restrictions
// =============================================================================
test("Scenario 6: Zero client-side direct Supabase queries on customer PII tables & strict RLS grants", () => {
  // Confirm browser code never queries orders, profiles, sf_profiles, addresses, sf_audit_events directly
  const filesToScan = [
    "app/partner/page.tsx",
    "app/partner-register/page.tsx",
    "components/partner/PartnerOrderAlertBar.tsx",
    "components/admin/AdminSecurityCentrePanel.tsx",
  ];
  for (const rel of filesToScan) {
    const src = readProjectFile(rel);
    assert.equal(src.includes('.from("orders")'), false, `${rel} must not query orders directly`);
    assert.equal(src.includes('.from("addresses")'), false, `${rel} must not query addresses directly`);
    assert.equal(src.includes('.from("sf_profiles")'), false, `${rel} must not query sf_profiles directly`);
    assert.equal(src.includes("SUPABASE_SERVICE_ROLE_KEY"), false, `${rel} must never reference service_role`);
  }

  const candidateSql = readProjectFile(
    "database/migrations/20261207_marketplace_customer_data_protection_candidate.sql"
  );
  assert.match(candidateSql, /REVOKE ALL ON TABLE public\.orders FROM PUBLIC, anon, authenticated/);
  assert.match(candidateSql, /REVOKE ALL ON TABLE public\.addresses FROM PUBLIC, anon, authenticated/);
  assert.match(candidateSql, /REVOKE ALL ON TABLE public\.sf_audit_events FROM PUBLIC, anon, authenticated/);
  assert.match(candidateSql, /SET search_path = public, pg_temp/);
});

// =============================================================================
// 7. IDOR and manipulated order IDs are rejected & logged
// =============================================================================
test("Scenario 7: Cross-seller IDOR PATCH on orders and alerts returns 403 and logs security audit + admin alert", async () => {
  resetAll();
  const res = await patchPartnerOrders(
    makeReq("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subB, action: "accept" },
    })
  );
  assert.equal(res.status, 403);
  assert.ok(
    mockPartnerActivityLogs.some(
      (log) => log.event_type === "partner_unauthorized_order_access" && log.entity_id === IDS.subB
    ),
    "Cross-seller IDOR must be logged to sf_partner_activity_logs"
  );
  assert.ok(
    mockAdminNotifications.some(
      (n) => n.category === "security_event" && n.severity === "critical"
    ),
    "Cross-seller IDOR must trigger a critical admin security alert"
  );

  // Cross-seller alert IDOR also rejected with 403
  const alertRes = await patchPartnerAlerts(
    makeReq("/api/partner/alerts", {
      method: "PATCH",
      token: "tok-seller-a",
      body: { alert_id: IDS.alertB, action: "mark_viewed" },
    })
  );
  assert.equal(alertRes.status, 403);

  // Disallowed methods rejected with 405
  assert.equal((await postPartnerOrders()).status, 405);
  assert.equal((await deletePartnerOrders()).status, 405);
});

// =============================================================================
// 8. Bulk requests are limited and logged
// =============================================================================
test("Scenario 8: Bulk pagination probes are clamped to max 50 and logged as suspicious bulk access", async () => {
  resetAll();
  const parsed = parseSellerOrdersPagination(new URLSearchParams("limit=9999&offset=0"));
  assert.equal(parsed.limit, 50);
  assert.equal(parsed.suspiciousBulkProbe, true);

  const res = await getPartnerOrders(
    makeReq("/api/partner/orders?limit=500&offset=0", { token: "tok-seller-a" })
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.pagination.limit, 50);
  assert.ok(
    mockPartnerActivityLogs.some((l) => l.event_type === "partner_suspicious_bulk_access"),
    "Suspicious bulk limit probe must be logged"
  );
});

// =============================================================================
// 9. Admin retains legitimate access (Security Centre + proportionate enforcement)
// =============================================================================
test("Scenario 9: Verified Admin retains access to Security Centre and can execute proportionate enforcement", async () => {
  resetAll();
  // Trigger a couple of events first
  await getPartnerOrders(makeReq("/api/partner/orders", { token: "tok-seller-a" }));
  await patchPartnerOrders(
    makeReq("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subB, action: "accept" },
    })
  );

  const secRes = await getAdminSecurity(makeReq("/api/admin/security", { token: "tok-admin" }));
  assert.equal(secRes.status, 200);
  const secJson = await secRes.json();
  assert.equal(secJson.success, true);
  assert.equal(secJson.summary.orderAccessEventsCount, 1);
  assert.equal(secJson.summary.unauthorizedAccessCount, 1);
  assert.equal(secJson.summary.agreementAcceptedCount, 3);
  assert.equal(secJson.summary.agreementPendingCount, 1);

  // Admin issues formal warning (keeps seller active)
  const warnRes = await postAdminSecurity(
    makeReq("/api/admin/security", {
      method: "POST",
      token: "tok-admin",
      body: {
        partner_user_id: IDS.sellerB,
        action: "warning",
        reason: "Reported customer outreach inquiry — first formal warning issued.",
        evidence_summary: "Support ticket #T-104",
      },
    })
  );
  assert.equal(warnRes.status, 201);
  const warnJson = await warnRes.json();
  assert.equal(warnJson.accountRestricted, false);
  assert.equal(mockPartners.find((p) => p.user_id === IDS.sellerB).allow_login, true);

  // Admin suspends seller upon escalated evidence (disables login & sales)
  const suspRes = await postAdminSecurity(
    makeReq("/api/admin/security", {
      method: "POST",
      token: "tok-admin",
      body: {
        partner_user_id: IDS.sellerB,
        action: "suspension",
        reason: "Confirmed off-platform solicitation after prior warning.",
        evidence_summary: "Verified screenshot + repeated 403 logs",
      },
    })
  );
  assert.equal(suspRes.status, 201);
  const suspJson = await suspRes.json();
  assert.equal(suspJson.accountRestricted, true);
  assert.equal(mockPartners.find((p) => p.user_id === IDS.sellerB).allow_login, false);
  assert.equal(mockPartners.find((p) => p.user_id === IDS.sellerB).allow_product_sales, false);
  assert.equal(mockProfiles.find((p) => p.user_id === IDS.sellerB).is_active, false);
});

// =============================================================================
// 10-14. Core Marketplace Compatibility Checks (Checkout, Razorpay, Shiprocket, Tracking, Refunds/Support)
// =============================================================================
test("Scenarios 10-14: Checkout, Razorpay webhooks, Shiprocket, Order Tracking, Smart Reorder, Refunds & Support routes remain intact", () => {
  const ordersRoute = readProjectFile("app/api/orders/route.ts");
  assert.match(ordersRoute, /export async function POST/);
  assert.match(ordersRoute, /export async function GET/);

  const razorpayWebhook = readProjectFile("app/api/razorpay/webhook/route.ts");
  assert.match(razorpayWebhook, /verifyRazorpayWebhookSignature/);
  assert.match(razorpayWebhook, /x-razorpay-signature/i);
  const razorpayLib = readProjectFile("lib/razorpay.ts");
  assert.match(razorpayLib, /createHmac\("sha256"/);
  assert.match(razorpayLib, /timingSafeEqual/);

  const shiprocketLib = readProjectFile("lib/shiprocket.ts");
  assert.match(shiprocketLib, /createShiprocketOrder/);
  assert.match(shiprocketLib, /trackShiprocketAwb/);
  assert.equal(shiprocketLib.includes("NEXT_PUBLIC_SHIPROCKET"), false);

  const trackRoute = readProjectFile("app/api/orders/track/route.ts");
  assert.match(trackRoute, /export async function GET/);

  const reorderRoute = readProjectFile("app/api/account/reorder/route.ts");
  assert.match(reorderRoute, /export async function POST/);

  const supportRoute = readProjectFile("app/api/support/tickets/route.ts");
  assert.match(supportRoute, /export async function POST/);

  const refundsRoute = readProjectFile("app/api/admin/refunds/route.ts");
  assert.match(refundsRoute, /requireAdmin/);
});

// =============================================================================
// 15. Seller fulfilment workflows still work (including self-ship transition mode)
// =============================================================================
test("Scenario 15: Seller accept -> prepare -> ready_to_ship -> shipped workflow works & transition mode auto-redacts after dispatch", async () => {
  resetAll();

  // Accept own suborder
  const acceptRes = await patchPartnerOrders(
    makeReq("/api/partner/orders", {
      method: "PATCH",
      token: "tok-seller-a",
      body: { suborder_id: IDS.subA, action: "accept" },
    })
  );
  assert.equal(acceptRes.status, 200);
  const acceptJson = await acceptRes.json();
  assert.equal(acceptJson.suborder.fulfillment_status, "accepted");
  assert.deepEqual(findForbiddenSellerPayloadKeys(acceptJson.suborder), []);

  // Verify self-ship transition mode shows address ONLY while active unshipped and auto-redacts when shipped
  const activeDelivery = serializeSellerDeliverySummary({
    parentOrder: mockOrders[0],
    fulfillmentStatus: "accepted",
    platformShipment: null,
    selfShipTransitionEnabled: true,
  });
  assert.equal(activeDelivery.fulfillment_mode, "self_ship_transition");
  assert.equal(activeDelivery.address_visibility, "active_fulfillment_only");
  assert.equal(activeDelivery.transition_dispatch_address, "House 14-2-99, Secret Lane, Madhapur");
  assert.equal(activeDelivery.protected_contact, SELLER_PROTECTED_CONTACT_NOTICE);

  const shippedDelivery = serializeSellerDeliverySummary({
    parentOrder: mockOrders[0],
    fulfillmentStatus: "shipped",
    platformShipment: null,
    selfShipTransitionEnabled: true,
  });
  assert.equal(shippedDelivery.address_visibility, "zone_only");
  assert.equal(shippedDelivery.transition_dispatch_address, null);

  // Even in transition mode, if Shiprocket platform shipment exists, street address is hidden
  const platformManagedDelivery = serializeSellerDeliverySummary({
    parentOrder: mockOrders[0],
    fulfillmentStatus: "accepted",
    platformShipment: { shiprocket_shipment_id: 881234, courier_name: "Delhivery", awb_code: "AWB123", status: "created" },
    selfShipTransitionEnabled: true,
  });
  assert.equal(platformManagedDelivery.fulfillment_mode, "platform_managed");
  assert.equal(platformManagedDelivery.transition_dispatch_address, null);
});

// =============================================================================
// 16. No customer PII in seller notifications or realtime events
// =============================================================================
test("Scenario 16: Seller order alerts and notification event logs contain zero raw customer phone/email/address", async () => {
  resetAll();
  const drafts = buildNewOrderAlertDrafts({
    orderId: IDS.order1,
    suborders: [
      {
        id: IDS.subA,
        seller_user_id: IDS.sellerA,
        seller_name: "Godavari Sweets",
        is_first_party: false,
        item_count: 2,
        subtotal_amount: 900,
      },
    ],
  });
  const partnerAlert = drafts.find((d) => d.recipient_role === "partner");
  assert.ok(partnerAlert);
  const serializedAlert = JSON.stringify(partnerAlert);
  assert.equal(serializedAlert.includes("9876543210"), false);
  assert.equal(serializedAlert.includes("Secret Lane"), false);
  assert.equal(serializedAlert.includes("ramesh.private@mock.invalid"), false);

  // Internal notification event log masks phone numbers before writing to sf_notification_events
  assert.equal(maskPhoneForInternalLog("+91 98765 43210"), "********3210");
  await dispatchNotification({
    eventType: "order_confirmed",
    orderId: IDS.order1,
    userId: IDS.customer,
    recipientPhone: "9876543210",
    subject: "Order Confirmed",
    bodyText: "Thank you for ordering with SWAMY FOODS.",
  });
  assert.equal(mockNotificationEvents.length, 1);
  assert.equal(mockNotificationEvents[0].recipient, "******3210");
  assert.equal(String(mockNotificationEvents[0].recipient).includes("9876543210"), false);
});

// =============================================================================
// 17. No customer PII in seller packing slips or downloadable documents
// =============================================================================
test("Scenario 17: Seller packing slip includes items/variants/weights/qty/instructions and ZERO customer phone or email", () => {
  const delivery = serializeSellerDeliverySummary({
    parentOrder: mockOrders[0],
    fulfillmentStatus: "accepted",
    platformShipment: null,
    selfShipTransitionEnabled: false,
  });
  const sub = serializeSellerSuborder(mockSuborders[0], delivery);
  const slip = buildSellerPackingSlip(sub);
  const slipJson = JSON.stringify(slip);

  assert.equal(slip.brand_name, "SWAMY FOODS");
  assert.equal(slip.order_reference, IDS.order1);
  assert.equal(slip.total_units, 2);
  assert.equal(slip.items[0].name, "Madugula Special Halwa");
  assert.match(slip.items[0].variant_or_weight, /500g/);
  assert.equal(slipJson.includes("9876543210"), false);
  assert.equal(slipJson.includes("ramesh.private@mock.invalid"), false);
  assert.equal(slipJson.includes("Secret Lane"), false);
  assert.equal(maskCustomerNameForSeller("Ramesh Kumar Reddy"), "Ramesh R.");
});

// =============================================================================
// 18. Seller rate limits and security audit alerts work
// =============================================================================
test("Scenario 18: Exceeding per-seller order API rate limit returns HTTP 429 and alerts Admin Security Centre", async () => {
  resetAll();
  let lastStatus = 200;
  for (let i = 0; i < 31; i += 1) {
    const res = await getPartnerOrders(
      makeReq("/api/partner/orders", { token: "tok-seller-a" })
    );
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429, "31st request within 5 min window must be rate limited with HTTP 429");
  assert.ok(
    mockPartnerActivityLogs.some(
      (l) => l.event_type === "partner_suspicious_bulk_access" && l.details?.reason === "rate_limit_exceeded"
    )
  );
  assert.ok(
    mockAdminNotifications.some(
      (n) => n.category === "security_event" && n.title.includes("Rate-Limited")
    )
  );
});

// =============================================================================
// 19. Existing 20261206 reviewed SQL files remain 100% unmodified (SHA-256 lock)
// =============================================================================
test("Scenario 19: Existing 20261206 consolidated and reviewed candidate SQL files are untouched (SHA-256 verified)", () => {
  const hashFile = (rel) =>
    crypto.createHash("sha256").update(fs.readFileSync(path.join(root, rel))).digest("hex");

  assert.equal(
    hashFile("database/migrations/20261206_ultimate_admin_control_center_consolidated.sql"),
    "42d904a564d4a606da9dfab5b33b34d02ed530b1a2af9adcfea57ed3c071c81a"
  );
  assert.equal(
    hashFile("database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql"),
    "b03950a582419fe986c5eec7adc5d4133f79ede219be731d155afd17a29a520d"
  );
});

// =============================================================================
// 20. Seller Customer Data Protection Agreement acceptance is enforced & recorded
// =============================================================================
test("Scenario 20: Seller registration enforces & records versioned Customer Data Protection Agreement (SF-CDP-2026-v1.0)", () => {
  const regRoute = readProjectFile("app/api/partner/register/route.ts");
  assert.match(regRoute, /SELLER_DATA_PROTECTION_POLICY_VERSION/);
  assert.match(regRoute, /data_protection_accepted/);
  assert.match(regRoute, /data_protection_policy_version/);
  assert.match(regRoute, /partner_data_policy_accepted/);

  const regPage = readProjectFile("app/partner-register/page.tsx");
  assert.match(regPage, /SELLER_DATA_PROTECTION_POLICY_VERSION/);
  assert.match(regPage, /SELLER_DATA_PROTECTION_POLICY_CLAUSES/);
  assert.match(regPage, /data_protection_accepted:\s*dataProtectionConsent/);

  const adminPanel = readProjectFile("components/admin/AdminSecurityCentrePanel.tsx");
  assert.match(adminPanel, /\/api\/admin\/security/);
  assert.match(adminPanel, /warning/);
  assert.match(adminPanel, /suspension/);
  assert.match(adminPanel, /termination/);
});

// =============================================================================
// 21. Pre-Staging Blocker Fix #1: Candidate SQL has ZERO authenticated SELECT
//     grants on server-only tables while keeping service_role + RLS defense-in-depth
// =============================================================================
test("Regression 21: 20261207 candidate SQL revokes authenticated grants on all 8 server-only tables and never re-grants SELECT", () => {
  const candidateSql = readProjectFile(
    "database/migrations/20261207_marketplace_customer_data_protection_candidate.sql"
  );
  const sqlNoComments = candidateSql.replace(/--.*$/gm, "");

  const serverOnlyTables = [
    "orders",
    "addresses",
    "sf_audit_events",
    "sf_refunds",
    "sf_shipments",
    "sf_notification_events",
    "sf_partner_activity_logs",
    "sf_partner_privacy_incidents",
  ];

  for (const tbl of serverOnlyTables) {
    const grantAuthRegex = new RegExp(
      `GRANT\\s+[^;\\n]*ON\\s+(?:TABLE\\s+)?public\\.${tbl}\\b[^;\\n]*TO\\s+[^;\\n]*authenticated`,
      "i"
    );
    assert.equal(
      grantAuthRegex.test(sqlNoComments),
      false,
      `Candidate SQL must NEVER grant authenticated access on server-only table public.${tbl}`
    );
  }

  // Also ensure the FOREACH loop over sf_refunds/sf_shipments/sf_notification_events/sf_partner_activity_logs
  // does not execute any dynamic GRANT ... TO authenticated
  assert.equal(
    /GRANT\s+SELECT\s+ON\s+TABLE\s+public\.%I\s+TO\s+authenticated/i.test(sqlNoComments),
    false,
    "Dynamic table hardening loop must never grant SELECT to authenticated"
  );

  // Confirm service_role grants and defense-in-depth RLS policies remain intact
  assert.match(sqlNoComments, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.orders TO service_role/i);
  assert.match(sqlNoComments, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.sf_partner_privacy_incidents TO service_role/i);
  assert.match(sqlNoComments, /CREATE POLICY sf_orders_customer_owner_select/i);
  assert.match(sqlNoComments, /CREATE POLICY sf_partner_privacy_incidents_admin_all/i);
  // sf_profiles non-recursive self-read policy remains intact for RLS subqueries
  assert.match(sqlNoComments, /CREATE POLICY sf_profiles_self_select_only/i);
});

// =============================================================================
// 22. Pre-Staging Blocker Fix #2: Suspended seller blocked (403) across
//     notifications & documents APIs, Admin sets allow_document_submission=false,
//     and pending_approval / correction_required KYC workflows remain intact
// =============================================================================
function makeKycUploadRequest(token, docType = "aadhaar_card") {
  const form = new FormData();
  // Genuine PDF magic bytes (%PDF-1.4) + safe content
  const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n"));
  const file = new File([pdfBytes], "kyc-sample.pdf", { type: "application/pdf" });
  form.append("document_type", docType);
  form.append("file", file);
  return new Request("http://localhost:3000/api/partner/documents", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
}

test("Regression 22: Admin suspension disables allow_document_submission and blocks suspended seller on notifications (GET/PATCH) and documents (GET signed URL/POST/DELETE)", async () => {
  resetAll();

  // Baseline: approved active Seller A retains full normal notifications access
  const activeNotifGet = await getPartnerNotifications(
    makeReq("/api/partner/notifications", { token: "tok-seller-a" })
  );
  assert.equal(activeNotifGet.status, 200);
  const activeNotifPatch = await patchPartnerNotifications(
    makeReq("/api/partner/notifications", {
      method: "PATCH",
      token: "tok-seller-a",
      body: { id: IDS.notifSellerA },
    })
  );
  assert.equal(activeNotifPatch.status, 200);

  // Admin warning keeps Seller B active (including allow_document_submission)
  const warnRes = await postAdminSecurity(
    makeReq("/api/admin/security", {
      method: "POST",
      token: "tok-admin",
      body: {
        partner_user_id: IDS.sellerB,
        action: "warning",
        reason: "First formal privacy compliance reminder logged.",
      },
    })
  );
  assert.equal(warnRes.status, 201);
  assert.equal(mockPartners.find((p) => p.user_id === IDS.sellerB).allow_document_submission, true);

  // Admin suspends Seller B -> MUST disable allow_login, allow_document_submission, allow_product_sales, allow_product_submission, and sf_profiles.is_active
  const suspRes = await postAdminSecurity(
    makeReq("/api/admin/security", {
      method: "POST",
      token: "tok-admin",
      body: {
        partner_user_id: IDS.sellerB,
        action: "suspension",
        reason: "Confirmed off-platform solicitation violation after prior warning.",
      },
    })
  );
  assert.equal(suspRes.status, 201);
  const sellerBRec = mockPartners.find((p) => p.user_id === IDS.sellerB);
  assert.equal(sellerBRec.status, "suspended");
  assert.equal(sellerBRec.allow_login, false);
  assert.equal(sellerBRec.allow_document_submission, false);
  assert.equal(sellerBRec.allow_product_sales, false);
  assert.equal(sellerBRec.allow_product_submission, false);
  assert.equal(mockProfiles.find((p) => p.user_id === IDS.sellerB).is_active, false);

  // 1. Suspended seller GET notifications -> 403
  const suspNotifGet = await getPartnerNotifications(
    makeReq("/api/partner/notifications", { token: "tok-seller-b" })
  );
  assert.equal(suspNotifGet.status, 403);

  // 2. Suspended seller PATCH notifications -> 403
  const suspNotifPatch = await patchPartnerNotifications(
    makeReq("/api/partner/notifications", {
      method: "PATCH",
      token: "tok-seller-b",
      body: { id: IDS.notifSellerB },
    })
  );
  assert.equal(suspNotifPatch.status, 403);

  // 3. Suspended seller POST documents -> 403
  const suspDocPost = await postPartnerDocuments(makeKycUploadRequest("tok-seller-b", "aadhaar_card"));
  assert.equal(suspDocPost.status, 403);

  // 4. Suspended seller DELETE documents -> 403
  const suspDocDelete = await deletePartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docSellerB}`, {
      method: "DELETE",
      token: "tok-seller-b",
    })
  );
  assert.equal(suspDocDelete.status, 403);

  // 5. Suspended seller GET signed URL download -> 403
  const suspDocDownload = await getPartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docSellerB}&mode=download`, {
      token: "tok-seller-b",
    })
  );
  assert.equal(suspDocDownload.status, 403);

  // 6. Admin access remains fully functional
  const adminSecRes = await getAdminSecurity(makeReq("/api/admin/security", { token: "tok-admin" }));
  assert.equal(adminSecRes.status, 200);
  const adminNotifRes = await getPartnerNotifications(
    makeReq("/api/partner/notifications", { token: "tok-admin" })
  );
  assert.equal(adminNotifRes.status, 200);
});

test("Regression 23: Pending approval and correction_required applicants retain permitted KYC document upload, preview, and unverified delete workflows", async () => {
  resetAll();

  // Pending approval applicant (sf_profiles.is_active=false, allow_document_submission=true)
  const pendingUpload = await postPartnerDocuments(makeKycUploadRequest("tok-pending", "aadhaar_card"));
  assert.equal(pendingUpload.status, 201);

  const pendingPreview = await getPartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docPending}`, { token: "tok-pending" })
  );
  assert.equal(pendingPreview.status, 200);
  const pendingPreviewJson = await pendingPreview.json();
  assert.ok(pendingPreviewJson.signedUrl);

  const pendingDelete = await deletePartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docPending}`, {
      method: "DELETE",
      token: "tok-pending",
    })
  );
  assert.equal(pendingDelete.status, 200);

  // Correction required applicant retains full KYC correction upload, preview, and unverified delete
  const correctionUpload = await postPartnerDocuments(
    makeKycUploadRequest("tok-correction", "aadhaar_card")
  );
  assert.equal(correctionUpload.status, 201);

  const correctionPreview = await getPartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docCorrection}`, { token: "tok-correction" })
  );
  assert.equal(correctionPreview.status, 200);

  const correctionDelete = await deletePartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docCorrection}`, {
      method: "DELETE",
      token: "tok-correction",
    })
  );
  assert.equal(correctionDelete.status, 200);

  // Cross-partner document ownership check remains strictly enforced (403)
  const crossOwnerPreview = await getPartnerDocuments(
    makeReq(`/api/partner/documents?document_id=${IDS.docSellerB}`, { token: "tok-pending" })
  );
  assert.equal(crossOwnerPreview.status, 403);
});

