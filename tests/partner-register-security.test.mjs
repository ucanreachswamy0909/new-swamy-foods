import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Resolve `@/*` path aliases directly to local workspace TypeScript modules
// so the real route handler, server auth, and feature control modules execute unmodified.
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
      context.parentURL?.startsWith("file://")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.mjs`,
        `${base}.js`,
        path.join(base, "index.ts"),
      ]) {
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

// Configure strictly isolated mock-only Supabase credentials in this test process.
// Zero real credentials, zero production accounts, zero external network calls.
const MOCK_SUPABASE_ORIGIN = "https://mock-partner-register-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-isolated-service-role-key";

const USER_IDS = {
  eligibleCustomer: "10000000-0000-4000-8000-000000000001",
  eligibleCustomerTwo: "10000000-0000-4000-8000-000000000002",
  inactiveCustomer: "10000000-0000-4000-8000-000000000003",
  existingAdmin: "10000000-0000-4000-8000-000000000004",
  existingActivePartner: "10000000-0000-4000-8000-000000000005",
  existingPendingPartner: "10000000-0000-4000-8000-000000000006",
  newUserNoProfile: "10000000-0000-4000-8000-000000000007",
};

const MOCK_AUTH_USERS_BY_TOKEN = new Map([
  [
    "token-eligible-customer",
    { id: USER_IDS.eligibleCustomer, email: "customer1@mock.invalid" },
  ],
  [
    "token-eligible-customer-2",
    { id: USER_IDS.eligibleCustomerTwo, email: "customer2@mock.invalid" },
  ],
  [
    "token-inactive-customer",
    { id: USER_IDS.inactiveCustomer, email: "inactive@mock.invalid" },
  ],
  [
    "token-existing-admin",
    { id: USER_IDS.existingAdmin, email: "admin@mock.invalid" },
  ],
  [
    "token-existing-active-partner",
    { id: USER_IDS.existingActivePartner, email: "partner.active@mock.invalid" },
  ],
  [
    "token-existing-pending-partner",
    { id: USER_IDS.existingPendingPartner, email: "partner.pending@mock.invalid" },
  ],
  [
    "token-new-user-no-profile",
    { id: USER_IDS.newUserNoProfile, email: "newuser@mock.invalid" },
  ],
]);

let mockProfiles = new Map();
let mockPartners = new Map();
let mockFeatureControls = new Map();
let mockAuditEvents = [];
let mockPartnerWrites = 0;
let mockProfileWrites = 0;
let mockPartnerSeq = 0;

function seedInitialMockState() {
  mockPartnerWrites = 0;
  mockProfileWrites = 0;
  mockPartnerSeq = 0;
  mockAuditEvents = [];
  mockFeatureControls = new Map();

  mockProfiles = new Map([
    [
      USER_IDS.eligibleCustomer,
      {
        user_id: USER_IDS.eligibleCustomer,
        role: "retail",
        is_active: true,
        full_name: "Eligible Customer One",
        business_name: null,
      },
    ],
    [
      USER_IDS.eligibleCustomerTwo,
      {
        user_id: USER_IDS.eligibleCustomerTwo,
        role: "customer",
        is_active: true,
        full_name: "Eligible Customer Two",
        business_name: null,
      },
    ],
    [
      USER_IDS.inactiveCustomer,
      {
        user_id: USER_IDS.inactiveCustomer,
        role: "retail",
        is_active: false,
        full_name: "Suspended Customer",
        business_name: null,
      },
    ],
    [
      USER_IDS.existingAdmin,
      {
        user_id: USER_IDS.existingAdmin,
        role: "admin",
        is_active: true,
        full_name: "Primary Admin",
        business_name: "SWAMY FOODS",
      },
    ],
    [
      USER_IDS.existingActivePartner,
      {
        user_id: USER_IDS.existingActivePartner,
        role: "business_partner",
        is_active: true,
        full_name: "Existing Active Partner",
        business_name: "Godavari Sweets",
      },
    ],
    [
      USER_IDS.existingPendingPartner,
      {
        user_id: USER_IDS.existingPendingPartner,
        role: "business_partner",
        is_active: false,
        full_name: "Existing Pending Partner",
        business_name: "Konaseema Pickles",
      },
    ],
  ]);

  mockPartners = new Map([
    [
      USER_IDS.existingActivePartner,
      {
        id: "partner-row-existing-active",
        user_id: USER_IDS.existingActivePartner,
        business_name: "Godavari Sweets",
        owner_name: "Existing Active Partner",
        status: "approved",
        allow_login: true,
        allow_product_submission: true,
        allow_product_sales: true,
        allow_settlements: true,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
  ]);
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

function parseEqParam(param) {
  if (!param) return null;
  return param.startsWith("eq.") ? param.slice(3) : null;
}

function parseInParam(param) {
  if (!param || !param.startsWith("in.(") || !param.endsWith(")")) return null;
  return param
    .slice(4, -1)
    .split(",")
    .map((s) => s.trim().replace(/^"|"$/g, ""));
}

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const urlStr =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;

  if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
    throw new Error(
      `Blocked unexpected external network request during isolated test: ${urlStr}`
    );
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

  // 1. Mock Supabase Auth: GET /auth/v1/user
  if (url.pathname === "/auth/v1/user" && method === "GET") {
    const authHeader = getHeader(headers, "authorization");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const user = MOCK_AUTH_USERS_BY_TOKEN.get(token);
    if (!user) {
      return jsonResponse(
        {
          code: 401,
          error_code: "bad_jwt",
          msg: "invalid JWT: unable to parse or verify signature",
        },
        401
      );
    }
    return jsonResponse(user, 200);
  }

  // 2. Mock PostgREST: sf_feature_controls
  if (url.pathname === "/rest/v1/sf_feature_controls" && method === "GET") {
    return jsonResponse(Array.from(mockFeatureControls.values()), 200);
  }

  // 3. Mock PostgREST: sf_profiles
  if (url.pathname === "/rest/v1/sf_profiles") {
    if (method === "GET") {
      const userId = parseEqParam(url.searchParams.get("user_id"));
      const profile = userId ? mockProfiles.get(userId) || null : null;
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return profile ? jsonResponse(profile, 200) : jsonResponse(null, 200);
      }
      return jsonResponse(profile ? [profile] : [], 200);
    }

    if (method === "PATCH") {
      const userId = parseEqParam(url.searchParams.get("user_id"));
      const allowedRoles = parseInParam(url.searchParams.get("role"));
      const rawBody = typeof init.body === "string" ? init.body : "{}";
      const patch = JSON.parse(rawBody);
      const existing = userId ? mockProfiles.get(userId) : null;

      if (!existing) {
        return jsonResponse([], 200);
      }
      if (allowedRoles && !allowedRoles.includes(existing.role)) {
        return jsonResponse([], 200);
      }

      mockProfileWrites += 1;
      const updated = { ...existing, ...patch };
      mockProfiles.set(userId, updated);
      return jsonResponse([updated], 200);
    }

    if (method === "POST") {
      const rawBody = typeof init.body === "string" ? init.body : "{}";
      const parsed = JSON.parse(rawBody);
      const row = Array.isArray(parsed) ? parsed[0] : parsed;
      if (mockProfiles.has(row.user_id)) {
        return jsonResponse(
          {
            code: "23505",
            message: "duplicate key value violates unique constraint sf_profiles_pkey",
          },
          409
        );
      }
      mockProfileWrites += 1;
      mockProfiles.set(row.user_id, { ...row });
      return jsonResponse([row], 201);
    }
  }

  // 4. Mock PostgREST: sf_partners
  if (url.pathname === "/rest/v1/sf_partners") {
    if (method === "GET") {
      const userId = parseEqParam(url.searchParams.get("user_id"));
      const partner = userId ? mockPartners.get(userId) || null : null;
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return partner ? jsonResponse(partner, 200) : jsonResponse(null, 200);
      }
      return jsonResponse(partner ? [partner] : [], 200);
    }

    if (method === "POST") {
      const rawBody = typeof init.body === "string" ? init.body : "{}";
      const parsed = JSON.parse(rawBody);
      const row = Array.isArray(parsed) ? parsed[0] : parsed;
      if (mockPartners.has(row.user_id)) {
        return jsonResponse(
          {
            code: "23505",
            message: "duplicate key value violates unique constraint sf_partners_user_id_key",
          },
          409
        );
      }
      mockPartnerWrites += 1;
      mockPartnerSeq += 1;
      const saved = {
        id: `mock-partner-${mockPartnerSeq}`,
        created_at: new Date().toISOString(),
        ...row,
      };
      mockPartners.set(row.user_id, saved);
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return jsonResponse(saved, 201);
      }
      return jsonResponse([saved], 201);
    }
  }

  // 5. Mock PostgREST: sf_audit_events
  if (url.pathname === "/rest/v1/sf_audit_events" && method === "POST") {
    const rawBody = typeof init.body === "string" ? init.body : "{}";
    const parsed = JSON.parse(rawBody);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of rows) {
      mockAuditEvents.push({ ...row });
    }
    return jsonResponse(rows, 201);
  }

  return jsonResponse({ message: `Unhandled mock path: ${method} ${url.pathname}` }, 404);
};

// Dynamically import the real Next.js route handler AFTER mock env & fetch isolation are active.
const { POST } = await import("../app/api/partner/register/route.ts");
const { clearFeatureControlsCache } = await import("../lib/feature-controls.ts");

function resetAll() {
  seedInitialMockState();
  clearFeatureControlsCache();
}

function validPayload(overrides = {}) {
  return {
    business_name: "Madugula Heritage Kitchens",
    owner_name: "Lakshmi Narayana",
    mobile: "9876543210",
    email: "kitchen@mock.invalid",
    address: "Main Road, Madugula",
    state: "Andhra Pradesh",
    district: "Anakapalli",
    pincode: "531027",
    food_type: "Madugula Halwa & Traditional Sweets",
    description: "Traditional wood-fired wheat milk halwa crafted in pure desi ghee.",
    fssai: "10126001000999",
    ...overrides,
  };
}

let testIpCounter = 1;
function makeRegisterRequest(body, token = null) {
  testIpCounter += 1;
  const headers = {
    "Content-Type": "application/json",
    "x-forwarded-for": `10.0.0.${testIpCounter}`,
  };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  return new Request("http://localhost:3000/api/partner/register", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("1. Missing Bearer token returns HTTP 401 with zero database writes", async () => {
  resetAll();

  const res = await POST(
    makeRegisterRequest(validPayload({ user_id: USER_IDS.existingAdmin }), null)
  );
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("cache-control"), "no-store");

  const json = await res.json();
  assert.equal(json.success, false);
  assert.equal(mockPartnerWrites, 0);
  assert.equal(mockProfileWrites, 0);
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).role, "admin");
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).is_active, true);
});

test("2. Invalid or expired Bearer token returns HTTP 401 with zero database writes", async () => {
  resetAll();

  const res = await POST(
    makeRegisterRequest(validPayload(), "forged-or-expired-jwt-token")
  );
  assert.equal(res.status, 401);

  const json = await res.json();
  assert.equal(json.success, false);
  assert.equal(json.error, "Invalid or expired login");
  assert.equal(mockPartnerWrites, 0);
  assert.equal(mockProfileWrites, 0);
});

test("3. Valid Bearer token registers eligible user under verified auth.user.id in pending_approval status (HTTP 201)", async () => {
  resetAll();

  const res = await POST(
    makeRegisterRequest(validPayload(), "token-eligible-customer")
  );
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("cache-control"), "no-store");

  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.partner.status, "pending_approval");
  assert.equal(json.partner.business_name, "Madugula Heritage Kitchens");

  // Strictly derived from verified auth.user.id with all partner permissions OFF until Admin approves
  const savedPartner = mockPartners.get(USER_IDS.eligibleCustomer);
  assert.ok(savedPartner, "sf_partners record must be created under verified user_id");
  assert.equal(savedPartner.user_id, USER_IDS.eligibleCustomer);
  assert.equal(savedPartner.status, "pending_approval");
  assert.equal(savedPartner.allow_login, false);
  assert.equal(savedPartner.allow_product_submission, false);
  assert.equal(savedPartner.allow_product_sales, false);
  assert.equal(savedPartner.allow_settlements, false);

  // Only verified user's sf_profiles row transitions to inactive business_partner pending Admin approval
  const updatedProfile = mockProfiles.get(USER_IDS.eligibleCustomer);
  assert.equal(updatedProfile.role, "business_partner");
  assert.equal(updatedProfile.is_active, false);
  assert.equal(updatedProfile.business_name, "Madugula Heritage Kitchens");

  // Other profiles (including Admin) remain completely untouched
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).role, "admin");
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).is_active, true);
  assert.equal(mockPartnerWrites, 1);
  assert.equal(mockProfileWrites, 1);

  // Audit event uses real public.sf_audit_events columns
  assert.equal(mockAuditEvents.length, 1);
  assert.equal(mockAuditEvents[0].user_id, USER_IDS.eligibleCustomer);
  assert.equal(mockAuditEvents[0].event_type, "partner_application_submitted");
  assert.equal(mockAuditEvents[0].route, "/api/partner/register");
});

test("4. Forged body.user_id targeting Admin or another Customer returns HTTP 403 with zero writes", async () => {
  resetAll();

  // Attempt A: Authenticated customer sends Admin's UUID in body.user_id
  const attackAdminRes = await POST(
    makeRegisterRequest(
      validPayload({ user_id: USER_IDS.existingAdmin }),
      "token-eligible-customer"
    )
  );
  assert.equal(attackAdminRes.status, 403);
  const attackAdminJson = await attackAdminRes.json();
  assert.equal(attackAdminJson.success, false);
  assert.match(attackAdminJson.error, /another account/i);

  // Attempt B: Authenticated customer sends another Customer's UUID in body.user_id
  const attackPeerRes = await POST(
    makeRegisterRequest(
      validPayload({ user_id: USER_IDS.eligibleCustomerTwo }),
      "token-eligible-customer"
    )
  );
  assert.equal(attackPeerRes.status, 403);

  // Zero writes to sf_partners or sf_profiles; Admin and peer Customer untouched
  assert.equal(mockPartnerWrites, 0);
  assert.equal(mockProfileWrites, 0);
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).role, "admin");
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).is_active, true);
  assert.equal(mockProfiles.get(USER_IDS.eligibleCustomerTwo).role, "customer");
  assert.equal(mockProfiles.get(USER_IDS.eligibleCustomerTwo).is_active, true);
  assert.equal(mockPartners.has(USER_IDS.existingAdmin), false);
  assert.equal(mockPartners.has(USER_IDS.eligibleCustomerTwo), false);
});

test("5. Duplicate registration returns HTTP 409 Conflict and preserves existing record untouched", async () => {
  resetAll();

  // First valid registration succeeds (201)
  const firstRes = await POST(
    makeRegisterRequest(validPayload(), "token-eligible-customer-2")
  );
  assert.equal(firstRes.status, 201);
  assert.equal(mockPartnerWrites, 1);

  // Second registration by the same authenticated user must fail with HTTP 409
  const duplicateRes = await POST(
    makeRegisterRequest(
      validPayload({ business_name: "Overwrite Attempt Business" }),
      "token-eligible-customer-2"
    )
  );
  assert.equal(duplicateRes.status, 409);
  const duplicateJson = await duplicateRes.json();
  assert.equal(duplicateJson.success, false);

  // Original record remains completely intact (no second write)
  assert.equal(mockPartnerWrites, 1);
  assert.equal(
    mockPartners.get(USER_IDS.eligibleCustomerTwo).business_name,
    "Madugula Heritage Kitchens"
  );
});

test("6. Existing Admin account is blocked with HTTP 403 and Admin role/status remain untouched", async () => {
  resetAll();

  const res = await POST(
    makeRegisterRequest(validPayload(), "token-existing-admin")
  );
  assert.equal(res.status, 403);

  const json = await res.json();
  assert.equal(json.success, false);
  assert.match(json.error, /Administrator accounts cannot register/i);

  assert.equal(mockPartnerWrites, 0);
  assert.equal(mockProfileWrites, 0);
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).role, "admin");
  assert.equal(mockProfiles.get(USER_IDS.existingAdmin).is_active, true);
  assert.equal(mockPartners.has(USER_IDS.existingAdmin), false);
});

test("7. Existing Business Partner accounts (active and pending) return HTTP 409 with zero overwrites", async () => {
  resetAll();

  // Active Business Partner
  const activeRes = await POST(
    makeRegisterRequest(
      validPayload({ business_name: "Hijacked Partner Name" }),
      "token-existing-active-partner"
    )
  );
  assert.equal(activeRes.status, 409);
  const activeJson = await activeRes.json();
  assert.equal(activeJson.success, false);

  // Pending Business Partner
  const pendingRes = await POST(
    makeRegisterRequest(validPayload(), "token-existing-pending-partner")
  );
  assert.equal(pendingRes.status, 409);
  const pendingJson = await pendingRes.json();
  assert.equal(pendingJson.success, false);

  // Zero writes; existing partner records remain untouched
  assert.equal(mockPartnerWrites, 0);
  assert.equal(mockProfileWrites, 0);
  assert.equal(mockPartners.get(USER_IDS.existingActivePartner).business_name, "Godavari Sweets");
  assert.equal(mockPartners.get(USER_IDS.existingActivePartner).status, "approved");
  assert.equal(mockProfiles.get(USER_IDS.existingActivePartner).is_active, true);
});

test("8. Invalid input validation returns HTTP 400 and inactive customer account returns HTTP 403", async () => {
  resetAll();

  // Invalid PIN code -> 400
  const badPinRes = await POST(
    makeRegisterRequest(
      validPayload({ pincode: "1234" }),
      "token-eligible-customer"
    )
  );
  assert.equal(badPinRes.status, 400);

  // Malformed JSON -> 400
  const badJsonRes = await POST(
    makeRegisterRequest("{not-valid-json", "token-eligible-customer")
  );
  assert.equal(badJsonRes.status, 400);

  // Inactive customer account -> 403
  const inactiveRes = await POST(
    makeRegisterRequest(validPayload(), "token-inactive-customer")
  );
  assert.equal(inactiveRes.status, 403);

  // Brand-new authenticated user without sf_profiles row yet -> 201 (inserts inactive business_partner profile)
  const newUserRes = await POST(
    makeRegisterRequest(validPayload(), "token-new-user-no-profile")
  );
  assert.equal(newUserRes.status, 201);
  assert.equal(mockProfiles.get(USER_IDS.newUserNoProfile).role, "business_partner");
  assert.equal(mockProfiles.get(USER_IDS.newUserNoProfile).is_active, false);
});

test("9. Caller compatibility check: app/partner-register/page.tsx sends Bearer token and never sends user_id in body", () => {
  const pageSource = fs.readFileSync(
    path.join(root, "app/partner-register/page.tsx"),
    "utf8"
  );
  assert.match(pageSource, /Authorization:\s*`Bearer \$\{accessToken\}`/);
  assert.doesNotMatch(pageSource, /user_id\s*:/);
});
