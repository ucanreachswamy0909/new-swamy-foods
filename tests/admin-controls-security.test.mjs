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
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    return nextResolve(specifier, context);
  },
});

// Configure strictly isolated mock-only Supabase credentials in this test process.
// Zero real credentials, zero production accounts, zero external network calls.
const MOCK_SUPABASE_ORIGIN = "https://mock-isolated-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-isolated-service-role-key";

const MOCK_USERS_BY_TOKEN = new Map([
  [
    "mock-customer-retail-token",
    {
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "customer.retail@mock.invalid",
      },
      profile: {
        user_id: "00000000-0000-4000-8000-000000000001",
        role: "retail",
        is_active: true,
        full_name: "Mock Retail Customer",
        business_name: null,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    },
  ],
  [
    "mock-customer-role-token",
    {
      user: {
        id: "00000000-0000-4000-8000-000000000002",
        email: "customer.direct@mock.invalid",
      },
      profile: {
        user_id: "00000000-0000-4000-8000-000000000002",
        role: "customer",
        is_active: true,
        full_name: "Mock Direct Customer",
        business_name: null,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    },
  ],
  [
    "mock-partner-token",
    {
      user: {
        id: "00000000-0000-4000-8000-000000000003",
        email: "partner.a@mock.invalid",
      },
      profile: {
        user_id: "00000000-0000-4000-8000-000000000003",
        role: "business_partner",
        is_active: true,
        full_name: "Mock Partner Owner",
        business_name: "Mock Heritage Kitchens",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    },
  ],
  [
    "mock-inactive-admin-token",
    {
      user: {
        id: "00000000-0000-4000-8000-000000000004",
        email: "inactive.admin@mock.invalid",
      },
      profile: {
        user_id: "00000000-0000-4000-8000-000000000004",
        role: "admin",
        is_active: false,
        full_name: "Mock Inactive Admin",
        business_name: null,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    },
  ],
  [
    "mock-active-admin-token",
    {
      user: {
        id: "00000000-0000-4000-8000-000000000005",
        email: "active.admin@mock.invalid",
      },
      profile: {
        user_id: "00000000-0000-4000-8000-000000000005",
        role: "admin",
        is_active: true,
        full_name: "Mock Active Admin",
        business_name: null,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    },
  ],
]);

const MOCK_PROFILES_BY_ID = new Map(
  Array.from(MOCK_USERS_BY_TOKEN.values()).map((entry) => [
    entry.profile.user_id,
    entry.profile,
  ])
);

const mockFeatureControlsStore = new Map();
const mockAuditEvents = [];
let mockFeatureControlWrites = 0;
let mockAuditEventWrites = 0;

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
    init.method || (typeof input === "object" && "method" in input ? input.method : "GET")
  ).toUpperCase();
  const headers =
    init.headers || (typeof input === "object" && "headers" in input ? input.headers : undefined);
  const accept = getHeader(headers, "accept");

  // 1. Mock Supabase Auth: GET /auth/v1/user
  if (url.pathname === "/auth/v1/user" && method === "GET") {
    const authHeader = getHeader(headers, "authorization");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const entry = MOCK_USERS_BY_TOKEN.get(token);
    if (!entry) {
      return jsonResponse(
        {
          code: 401,
          error_code: "bad_jwt",
          msg: "invalid JWT: unable to parse or verify signature",
        },
        401
      );
    }
    return jsonResponse(entry.user, 200);
  }

  // 2. Mock PostgREST: sf_profiles
  if (url.pathname === "/rest/v1/sf_profiles" && method === "GET") {
    const userIdFilter = url.searchParams.get("user_id") || "";
    const userId = userIdFilter.startsWith("eq.") ? userIdFilter.slice(3) : "";
    const profile = MOCK_PROFILES_BY_ID.get(userId) || null;
    if (accept.includes("application/vnd.pgrst.object+json")) {
      return profile ? jsonResponse(profile, 200) : jsonResponse(null, 200);
    }
    return jsonResponse(profile ? [profile] : [], 200);
  }

  // 3. Mock PostgREST: sf_feature_controls
  if (url.pathname === "/rest/v1/sf_feature_controls") {
    if (method === "GET") {
      return jsonResponse(Array.from(mockFeatureControlsStore.values()), 200);
    }
    if (method === "POST") {
      const rawBody = typeof init.body === "string" ? init.body : "";
      const parsed = rawBody ? JSON.parse(rawBody) : null;
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      const saved = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        mockFeatureControlWrites += 1;
        const stored = {
          control_key: row.control_key,
          category: row.category,
          label: row.label,
          description: row.description ?? "",
          is_enabled: Boolean(row.is_enabled),
          config_json: row.config_json ?? {},
          updated_by: row.updated_by ?? null,
          updated_by_email: row.updated_by_email ?? null,
          updated_at: row.updated_at ?? new Date().toISOString(),
        };
        mockFeatureControlsStore.set(stored.control_key, stored);
        saved.push(stored);
      }
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return jsonResponse(saved[0] ?? null, 201);
      }
      return jsonResponse(saved, 201);
    }
  }

  // 4. Mock PostgREST: sf_audit_events
  if (url.pathname === "/rest/v1/sf_audit_events") {
    if (method === "GET") {
      const eventTypeFilter = url.searchParams.get("event_type") || "";
      const expectedType = eventTypeFilter.startsWith("eq.")
        ? eventTypeFilter.slice(3)
        : null;
      const filtered = expectedType
        ? mockAuditEvents.filter((row) => row.event_type === expectedType)
        : [...mockAuditEvents];
      return jsonResponse([...filtered].reverse(), 200);
    }
    if (method === "POST") {
      const rawBody = typeof init.body === "string" ? init.body : "";
      const parsed = rawBody ? JSON.parse(rawBody) : null;
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      const saved = [];
      for (const row of rows) {
        mockAuditEventWrites += 1;
        const stored = {
          id: `mock-audit-${mockAuditEventWrites}`,
          user_id: row.user_id ?? null,
          event_type: row.event_type ?? "",
          route: row.route ?? "",
          details: row.details ?? {},
          created_at: new Date().toISOString(),
        };
        mockAuditEvents.push(stored);
        saved.push(stored);
      }
      return jsonResponse(saved, 201);
    }
  }

  return jsonResponse({ message: `Unhandled mock path: ${method} ${url.pathname}` }, 404);
};

// Dynamically import the real Next.js route handler and feature-controls module
// AFTER mock env & fetch isolation are active.
const { GET, PATCH } = await import("../app/api/admin/controls/route.ts");
const {
  FEATURE_CONTROL_DEFINITIONS,
  clearFeatureControlsCache,
} = await import("../lib/feature-controls.ts");

const EXPECTED_PUBLIC_KEYS = FEATURE_CONTROL_DEFINITIONS.filter(
  (def) => def.public_exposed === true
).map((def) => def.control_key);

const EXPECTED_INTERNAL_KEYS = FEATURE_CONTROL_DEFINITIONS.filter(
  (def) => !def.public_exposed
).map((def) => def.control_key);

function resetMockState() {
  mockFeatureControlsStore.clear();
  mockAuditEvents.length = 0;
  mockFeatureControlWrites = 0;
  mockAuditEventWrites = 0;
  clearFeatureControlsCache();
}

function makeRequest(url, options = {}) {
  return new Request(url, options);
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("1. Unauthenticated GET /api/admin/controls?public=1 returns HTTP 200 with ONLY the 23 public-safe boolean flags", async () => {
  resetMockState();

  assert.equal(FEATURE_CONTROL_DEFINITIONS.length, 46);
  assert.equal(EXPECTED_PUBLIC_KEYS.length, 23);
  assert.equal(EXPECTED_INTERNAL_KEYS.length, 23);

  const res = await GET(makeRequest("http://localhost:3000/api/admin/controls?public=1"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");

  const body = await res.json();
  assert.equal(body.success, true);
  assert.deepEqual(Object.keys(body).sort(), ["flags", "success"]);

  const returnedKeys = Object.keys(body.flags);
  assert.equal(returnedKeys.length, 23);
  assert.deepEqual([...returnedKeys].sort(), [...EXPECTED_PUBLIC_KEYS].sort());

  // Every returned value must be strictly boolean (no secrets, emails, config_json, or metadata)
  for (const key of returnedKeys) {
    assert.equal(typeof body.flags[key], "boolean", `Flag ${key} must be boolean`);
  }

  // None of the 23 internal Admin-only controls may be present
  for (const internalKey of EXPECTED_INTERNAL_KEYS) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(body.flags, internalKey),
      false,
      `Internal Admin control ${internalKey} must not be exposed on ?public=1`
    );
  }
});

test("2. Unauthenticated GET internal Admin controls (no param, ?public=true bypass, forged token) returns HTTP 401", async () => {
  resetMockState();

  const resNoParam = await GET(makeRequest("http://localhost:3000/api/admin/controls"));
  assert.equal(resNoParam.status, 401);
  const bodyNoParam = await resNoParam.json();
  assert.equal(bodyNoParam.success, false);
  assert.equal(bodyNoParam.controls, undefined);
  assert.equal(bodyNoParam.auditLogs, undefined);

  const resPublicTrue = await GET(
    makeRequest("http://localhost:3000/api/admin/controls?public=true")
  );
  assert.equal(resPublicTrue.status, 401);
  const bodyPublicTrue = await resPublicTrue.json();
  assert.equal(bodyPublicTrue.success, false);

  const resForged = await GET(
    makeRequest("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer forged-invalid-jwt-token" },
    })
  );
  assert.equal(resForged.status, 401);
  const bodyForged = await resForged.json();
  assert.equal(bodyForged.success, false);
  assert.equal(bodyForged.error, "Invalid or expired login");
});

test("3. Unauthenticated feature update attempts (no token, ?public=1 bypass, forged token) return HTTP 401 with zero writes", async () => {
  resetMockState();

  const attempts = [
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ control_key: "marketplace_enabled", is_enabled: false }),
    }),
    makeRequest("http://localhost:3000/api/admin/controls?public=1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ control_key: "coupons_enabled", is_enabled: false }),
    }),
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer forged-admin-token",
      },
      body: JSON.stringify({ control_key: "partner_auto_approval_enabled", is_enabled: true }),
    }),
  ];

  for (const req of attempts) {
    const res = await PATCH(req);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.success, false);
  }

  assert.equal(mockFeatureControlWrites, 0);
  assert.equal(mockAuditEventWrites, 0);
});

test("4. Customer role (retail & customer) feature update and internal GET attempts return HTTP 403 with zero writes", async () => {
  resetMockState();

  for (const token of ["mock-customer-retail-token", "mock-customer-role-token"]) {
    // Customer cannot read internal Admin controls
    const getRes = await GET(
      makeRequest("http://localhost:3000/api/admin/controls", {
        headers: { Authorization: `Bearer ${token}` },
      })
    );
    assert.equal(getRes.status, 403);
    const getBody = await getRes.json();
    assert.equal(getBody.success, false);
    assert.equal(getBody.error, "Admin permission required");

    // Customer cannot modify a public or internal Admin control
    const patchRes = await PATCH(
      makeRequest("http://localhost:3000/api/admin/controls", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          updates: [
            { control_key: "coupons_enabled", is_enabled: false },
            { control_key: "refund_automation_enabled", is_enabled: false },
          ],
        }),
      })
    );
    assert.equal(patchRes.status, 403);
    const patchBody = await patchRes.json();
    assert.equal(patchBody.success, false);
    assert.equal(patchBody.error, "Admin permission required");
  }

  assert.equal(mockFeatureControlWrites, 0);
  assert.equal(mockAuditEventWrites, 0);
});

test("5. Business Partner role (and inactive Admin) feature update and internal GET attempts return HTTP 403 with zero writes", async () => {
  resetMockState();

  // Business Partner denied on GET internal controls
  const partnerGetRes = await GET(
    makeRequest("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer mock-partner-token" },
    })
  );
  assert.equal(partnerGetRes.status, 403);
  const partnerGetBody = await partnerGetRes.json();
  assert.equal(partnerGetBody.success, false);
  assert.equal(partnerGetBody.error, "Admin permission required");

  // Business Partner denied on PATCH (including partner-related controls)
  const partnerPatchRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-partner-token",
      },
      body: JSON.stringify({
        updates: [
          { control_key: "partner_product_sales_enabled", is_enabled: true },
          { control_key: "partner_auto_approval_enabled", is_enabled: true },
          { control_key: "platform_commission_enabled", is_enabled: false },
        ],
      }),
    })
  );
  assert.equal(partnerPatchRes.status, 403);
  const partnerPatchBody = await partnerPatchRes.json();
  assert.equal(partnerPatchBody.success, false);
  assert.equal(partnerPatchBody.error, "Admin permission required");

  // Inactive Admin also strictly denied with HTTP 403
  const inactiveAdminPatchRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-inactive-admin-token",
      },
      body: JSON.stringify({ control_key: "marketplace_enabled", is_enabled: false }),
    })
  );
  assert.equal(inactiveAdminPatchRes.status, 403);
  const inactiveAdminBody = await inactiveAdminPatchRes.json();
  assert.equal(inactiveAdminBody.success, false);
  assert.equal(inactiveAdminBody.error, "Admin profile not found or inactive");

  assert.equal(mockFeatureControlWrites, 0);
  assert.equal(mockAuditEventWrites, 0);
});

test("6. Authorized Active Admin GET & PATCH updates all 46 controls in isolated mock store with audit logging and preserves public/internal isolation", async () => {
  resetMockState();

  // Admin GET returns all 46 controls
  const initialGetRes = await GET(
    makeRequest("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer mock-active-admin-token" },
    })
  );
  assert.equal(initialGetRes.status, 200);
  const initialGetBody = await initialGetRes.json();
  assert.equal(initialGetBody.success, true);
  assert.equal(initialGetBody.controls.length, 46);
  assert.equal(Object.keys(initialGetBody.controlMap).length, 46);

  // Admin PATCH updates one public control + one internal control
  const patchRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({
        updates: [
          { control_key: "partner_product_sales_enabled", is_enabled: true },
          { control_key: "refund_automation_enabled", is_enabled: false },
        ],
      }),
    })
  );
  assert.equal(patchRes.status, 200);
  const patchBody = await patchRes.json();
  assert.equal(patchBody.success, true);
  assert.equal(patchBody.updated.length, 2);
  assert.equal(patchBody.controlMap.partner_product_sales_enabled, true);
  assert.equal(patchBody.controlMap.refund_automation_enabled, false);
  assert.equal(mockFeatureControlWrites, 2);
  assert.equal(mockAuditEventWrites, 2);

  // Public GET reflects the updated public control but still hides the updated internal control
  const publicAfterRes = await GET(
    makeRequest("http://localhost:3000/api/admin/controls?public=1")
  );
  assert.equal(publicAfterRes.status, 200);
  const publicAfterBody = await publicAfterRes.json();
  assert.equal(Object.keys(publicAfterBody.flags).length, 23);
  assert.equal(publicAfterBody.flags.partner_product_sales_enabled, true);
  assert.equal(
    Object.prototype.hasOwnProperty.call(publicAfterBody.flags, "refund_automation_enabled"),
    false
  );

  // Admin GET returns projected audit trail from sf_audit_events
  const adminAfterRes = await GET(
    makeRequest("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer mock-active-admin-token" },
    })
  );
  assert.equal(adminAfterRes.status, 200);
  const adminAfterBody = await adminAfterRes.json();
  assert.equal(adminAfterBody.auditLogs.length, 2);
  assert.equal(adminAfterBody.auditLogs[0].actor_email, "active.admin@mock.invalid");
  assert.equal(adminAfterBody.auditLogs[0].action, "feature_control_updated");

  // Batch update all 46 controls cleanly in isolated mock storage
  const all46Updates = FEATURE_CONTROL_DEFINITIONS.map((def) => ({
    control_key: def.control_key,
    is_enabled: !def.default_enabled,
  }));
  const batchAllRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({ updates: all46Updates }),
    })
  );
  assert.equal(batchAllRes.status, 200);
  const batchAllBody = await batchAllRes.json();
  assert.equal(batchAllBody.success, true);
  assert.equal(batchAllBody.updated.length, 46);
  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    assert.equal(batchAllBody.controlMap[def.control_key], !def.default_enabled);
  }
});

test("7. Unknown feature flag and invalid payload update attempts return HTTP 400 with zero writes", async () => {
  resetMockState();

  // Unknown single feature flag
  const unknownSingleRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({
        control_key: "unknown_feature_flag_xyz",
        is_enabled: true,
      }),
    })
  );
  assert.equal(unknownSingleRes.status, 400);
  const unknownSingleBody = await unknownSingleRes.json();
  assert.equal(unknownSingleBody.success, false);
  assert.match(unknownSingleBody.error, /Invalid control key: unknown_feature_flag_xyz/);

  // Empty control_key
  const emptyKeyRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({ control_key: "", is_enabled: true }),
    })
  );
  assert.equal(emptyKeyRes.status, 400);

  // Batch mixing valid + unknown control must reject atomically BEFORE any DB write
  const mixedBatchRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({
        updates: [
          { control_key: "coupons_enabled", is_enabled: false },
          { control_key: "fake_internal_toggle", is_enabled: true },
        ],
      }),
    })
  );
  assert.equal(mixedBatchRes.status, 400);
  const mixedBatchBody = await mixedBatchRes.json();
  assert.match(mixedBatchBody.error, /Invalid control key: fake_internal_toggle/);

  // Non-boolean is_enabled in batch
  const nonBooleanRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({
        updates: [{ control_key: "coupons_enabled", is_enabled: "yes" }],
      }),
    })
  );
  assert.equal(nonBooleanRes.status, 400);
  const nonBooleanBody = await nonBooleanRes.json();
  assert.match(nonBooleanBody.error, /requires a boolean is_enabled value/);

  // Oversized batch (>50)
  const oversizedRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: JSON.stringify({
        updates: Array.from({ length: 51 }, () => ({
          control_key: "coupons_enabled",
          is_enabled: true,
        })),
      }),
    })
  );
  assert.equal(oversizedRes.status, 400);

  // Invalid JSON body
  const malformedRes = await PATCH(
    makeRequest("http://localhost:3000/api/admin/controls", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-active-admin-token",
      },
      body: "{not-valid-json",
    })
  );
  assert.equal(malformedRes.status, 400);

  assert.equal(mockFeatureControlWrites, 0);
  assert.equal(mockAuditEventWrites, 0);
});
