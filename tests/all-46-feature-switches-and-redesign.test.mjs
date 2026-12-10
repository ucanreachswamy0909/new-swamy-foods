import test from "node:test";
import assert from "node:assert/strict";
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
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    return nextResolve(specifier, context);
  },
});

const MOCK_ORIGIN = "https://mock-46-switches-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-46-switches-service-role";

const USERS = new Map([
  [
    "admin-jwt",
    {
      user: { id: "20000000-0000-4000-8000-000000000001", email: "superadmin@swamy.invalid" },
      profile: {
        user_id: "20000000-0000-4000-8000-000000000001",
        role: "admin",
        is_active: true,
        full_name: "Super Admin",
      },
    },
  ],
  [
    "customer-jwt",
    {
      user: { id: "20000000-0000-4000-8000-000000000002", email: "buyer@swamy.invalid" },
      profile: {
        user_id: "20000000-0000-4000-8000-000000000002",
        role: "customer",
        is_active: true,
        full_name: "Customer",
      },
    },
  ],
  [
    "partner-jwt",
    {
      user: { id: "20000000-0000-4000-8000-000000000003", email: "partner@swamy.invalid" },
      profile: {
        user_id: "20000000-0000-4000-8000-000000000003",
        role: "business_partner",
        is_active: true,
        full_name: "Partner",
      },
    },
  ],
]);

const PROFILES = new Map(
  Array.from(USERS.values()).map((u) => [u.profile.user_id, u.profile])
);

let simulateMissingFeatureControlsTable = false;
const primaryStore = new Map();
const auditStore = [];
let auditCounter = 0;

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

  if (!urlStr.startsWith(MOCK_ORIGIN)) {
    throw new Error(`Blocked unexpected network call: ${urlStr}`);
  }

  const url = new URL(urlStr);
  const method = String(
    init.method || (typeof input === "object" && "method" in input ? input.method : "GET")
  ).toUpperCase();
  const headers =
    init.headers || (typeof input === "object" && "headers" in input ? input.headers : undefined);
  const accept = getHeader(headers, "accept");

  if (url.pathname === "/auth/v1/user" && method === "GET") {
    const auth = getHeader(headers, "authorization");
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const entry = USERS.get(token);
    if (!entry) return jsonResponse({ code: 401, msg: "invalid JWT" }, 401);
    return jsonResponse(entry.user, 200);
  }

  if (url.pathname === "/rest/v1/sf_profiles" && method === "GET") {
    const filter = url.searchParams.get("user_id") || "";
    const uid = filter.startsWith("eq.") ? filter.slice(3) : "";
    const profile = PROFILES.get(uid) || null;
    if (accept.includes("application/vnd.pgrst.object+json")) {
      return jsonResponse(profile, 200);
    }
    return jsonResponse(profile ? [profile] : [], 200);
  }

  if (url.pathname === "/rest/v1/sf_feature_controls") {
    if (simulateMissingFeatureControlsTable) {
      return jsonResponse(
        {
          code: "PGRST205",
          message: "Could not find the table 'public.sf_feature_controls' in the schema cache",
        },
        404
      );
    }
    if (method === "GET") {
      return jsonResponse(Array.from(primaryStore.values()), 200);
    }
    if (method === "POST") {
      const parsed = init.body ? JSON.parse(String(init.body)) : [];
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      const saved = [];
      for (const row of rows) {
        primaryStore.set(row.control_key, row);
        saved.push(row);
      }
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return jsonResponse(saved[0] ?? null, 201);
      }
      return jsonResponse(saved, 201);
    }
  }

  if (url.pathname === "/rest/v1/sf_audit_events") {
    if (method === "GET") {
      const typeFilter = url.searchParams.get("event_type") || "";
      const expected = typeFilter.startsWith("eq.") ? typeFilter.slice(3) : null;
      const rows = expected
        ? auditStore.filter((r) => r.event_type === expected)
        : [...auditStore];
      // Newest first (matches ORDER BY created_at DESC)
      return jsonResponse([...rows].reverse(), 200);
    }
    if (method === "POST") {
      const parsed = init.body ? JSON.parse(String(init.body)) : [];
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      const saved = [];
      for (const row of rows) {
        auditCounter += 1;
        const stored = {
          id: `audit-${auditCounter}`,
          user_id: row.user_id ?? null,
          event_type: row.event_type ?? "",
          route: row.route ?? "",
          details: row.details ?? {},
          created_at: new Date(Date.now() + auditCounter).toISOString(),
        };
        auditStore.push(stored);
        saved.push(stored);
      }
      return jsonResponse(saved, 201);
    }
  }

  return jsonResponse({ message: `Unhandled: ${method} ${url.pathname}` }, 404);
};

const { GET, PATCH } = await import("../app/api/admin/controls/route.ts");
const {
  FEATURE_CONTROL_DEFINITIONS,
  clearFeatureControlsCache,
  evaluateFeatureGate,
} = await import("../lib/feature-controls.ts");

function resetState(missingTable = false) {
  simulateMissingFeatureControlsTable = missingTable;
  primaryStore.clear();
  auditStore.length = 0;
  auditCounter = 0;
  clearFeatureControlsCache();
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("1. All 46 switches individually verify initial value, ON, OFF, refresh persistence, feature gate, and audit trail in PRIMARY TABLE mode", async () => {
  resetState(false);
  assert.equal(FEATURE_CONTROL_DEFINITIONS.length, 46);

  // Initial load check
  const initRes = await GET(
    new Request("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer admin-jwt" },
    })
  );
  assert.equal(initRes.status, 200);
  const initBody = await initRes.json();
  assert.equal(initBody.storageMode, "primary_table");
  assert.equal(initBody.migrationPending, false);
  assert.equal(initBody.controls.length, 46);

  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    // 1. Initial value matches default
    assert.equal(
      initBody.controlMap[def.control_key],
      def.default_enabled,
      `Initial value mismatch for ${def.control_key}`
    );

    // 2. Toggle ON
    const onRes = await PATCH(
      new Request("http://localhost:3000/api/admin/controls", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer admin-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ control_key: def.control_key, is_enabled: true }),
      })
    );
    assert.equal(onRes.status, 200, `PATCH ON failed for ${def.control_key}`);
    const onBody = await onRes.json();
    assert.equal(onBody.controlMap[def.control_key], true);

    // Verify refresh persistence after clearing cache
    clearFeatureControlsCache();
    const afterOnGet = await GET(
      new Request("http://localhost:3000/api/admin/controls", {
        headers: { Authorization: "Bearer admin-jwt" },
      })
    );
    const afterOnJson = await afterOnGet.json();
    assert.equal(afterOnJson.controlMap[def.control_key], true);

    // Verify actual feature gate allows when ON
    assert.equal(
      evaluateFeatureGate(afterOnJson.controlMap, [def.control_key], "Paused").allowed,
      true
    );

    // 3. Toggle OFF
    const offRes = await PATCH(
      new Request("http://localhost:3000/api/admin/controls", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer admin-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ control_key: def.control_key, is_enabled: false }),
      })
    );
    assert.equal(offRes.status, 200, `PATCH OFF failed for ${def.control_key}`);
    const offBody = await offRes.json();
    assert.equal(offBody.controlMap[def.control_key], false);

    // Verify refresh persistence after clearing cache
    clearFeatureControlsCache();
    const afterOffGet = await GET(
      new Request("http://localhost:3000/api/admin/controls", {
        headers: { Authorization: "Bearer admin-jwt" },
      })
    );
    const afterOffJson = await afterOffGet.json();
    assert.equal(afterOffJson.controlMap[def.control_key], false);

    // Verify actual feature gate blocks when OFF
    const gateOff = evaluateFeatureGate(afterOffJson.controlMap, [def.control_key], "Paused");
    assert.equal(gateOff.allowed, false);

    // Verify latest audit event recorded exact Admin email, previous_value=true, new_value=false
    const latestAudit = auditStore[auditStore.length - 1];
    assert.equal(latestAudit.event_type, "feature_control_updated");
    assert.equal(latestAudit.details.control_key, def.control_key);
    assert.equal(latestAudit.details.actor_email, "superadmin@swamy.invalid");
    assert.equal(latestAudit.details.previous_value, true);
    assert.equal(latestAudit.details.new_value, false);
  }

  assert.equal(auditStore.length, 46 * 2);
});

test("2. All 46 switches work and persist across refresh in AUDIT LEDGER mode when sf_feature_controls returns PGRST205", async () => {
  resetState(true);

  // Initial GET resolves blocking migration warning via existing sf_audit_events ledger
  const initRes = await GET(
    new Request("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer admin-jwt" },
    })
  );
  assert.equal(initRes.status, 200);
  const initBody = await initRes.json();
  assert.equal(initBody.storageMode, "audit_ledger");
  assert.equal(initBody.migrationPending, false);
  assert.equal(initBody.dedicatedTablePending, true);

  // Toggle every one of the 46 switches to the opposite of its default and verify persistence
  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    const targetValue = !def.default_enabled;
    const patchRes = await PATCH(
      new Request("http://localhost:3000/api/admin/controls", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer admin-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ control_key: def.control_key, is_enabled: targetValue }),
      })
    );
    assert.equal(patchRes.status, 200, `Audit-ledger PATCH failed for ${def.control_key}`);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.storageMode, "audit_ledger");
    assert.equal(patchJson.controlMap[def.control_key], targetValue);
  }

  // Clear cache completely (simulate page refresh / cold server restart / logout+login)
  clearFeatureControlsCache();
  const refreshRes = await GET(
    new Request("http://localhost:3000/api/admin/controls", {
      headers: { Authorization: "Bearer admin-jwt" },
    })
  );
  assert.equal(refreshRes.status, 200);
  const refreshJson = await refreshRes.json();
  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    assert.equal(
      refreshJson.controlMap[def.control_key],
      !def.default_enabled,
      `Audit-ledger persistence lost after refresh for ${def.control_key}`
    );
  }

  // Unauthorized, Customer, and Partner writes are strictly rejected in audit_ledger mode too
  const beforeCount = auditStore.length;
  for (const header of [
    {},
    { Authorization: "Bearer customer-jwt" },
    { Authorization: "Bearer partner-jwt" },
  ]) {
    const res = await PATCH(
      new Request("http://localhost:3000/api/admin/controls", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...header },
        body: JSON.stringify({ control_key: "coupons_enabled", is_enabled: false }),
      })
    );
    assert.equal(res.status === 401 || res.status === 403, true);
  }
  assert.equal(auditStore.length, beforeCount);
});

test("3. 8 Executive Groups (A-H) cover all 46 switches cleanly and migration 20261130 seeds & syncs all 46", () => {
  const expectedGroups = new Set([
    "marketplace",
    "storefront",
    "payments_finance",
    "shipping",
    "notifications",
    "partner_kyc",
    "pricing_commission",
    "security_audit",
  ]);
  const seenKeys = new Set();
  const seenGroups = new Set();

  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    assert.equal(seenKeys.has(def.control_key), false, `Duplicate key: ${def.control_key}`);
    seenKeys.add(def.control_key);
    assert.equal(expectedGroups.has(def.ui_group), true, `Unexpected group ${def.ui_group}`);
    seenGroups.add(def.ui_group);
    assert.equal(Boolean(def.enforced_in && def.enforced_in.length > 4), true);
  }

  assert.equal(seenKeys.size, 46);
  assert.equal(seenGroups.size, 8);

  const migrationSql = fs.readFileSync(
    path.join(root, "database/migrations/20261130_feature_controls_complete_46_sync.sql"),
    "utf8"
  );
  for (const key of seenKeys) {
    assert.equal(
      migrationSql.includes(`'${key}'`),
      true,
      `Migration 20261130 missing switch seed: ${key}`
    );
  }
  assert.equal(migrationSql.includes("ENABLE ROW LEVEL SECURITY"), true);
  assert.equal(migrationSql.includes("GRANT ALL ON TABLE public.sf_feature_controls TO service_role"), true);
  assert.equal(migrationSql.includes("NOTIFY pgrst, 'reload schema'"), true);
  assert.equal(migrationSql.includes("sf_audit_events"), true);
});

test("4. Next-Generation Command Center, Control Center, and Sidebar Navigation architecture invariants hold", () => {
  const navBar = fs.readFileSync(path.join(root, "components/admin/AdminNavBar.tsx"), "utf8");
  assert.equal(navBar.includes("Admin Navigation Sidebar"), true);
  assert.equal(navBar.includes("Admin Navigation Drawer"), true);
  assert.equal(navBar.includes("Global Admin Search"), true);
  assert.equal(navBar.includes("Quick Action"), true);
  assert.equal(navBar.includes("Recent Pages"), true);
  assert.equal(navBar.includes("Breadcrumb"), true);
  assert.equal(navBar.includes("AdminNotificationCenter"), true);
  assert.equal(
    navBar.includes("AdminThemeSwitcher") || navBar.includes("ThemeToggle"),
    true
  );

  const layout = fs.readFileSync(path.join(root, "app/admin/layout.tsx"), "utf8");
  assert.equal(layout.includes("AdminErrorBoundary"), true);
  assert.equal(layout.includes("AdminToastProvider"), true);

  const dashboard = fs.readFileSync(path.join(root, "app/admin/page.tsx"), "utf8");
  assert.equal(dashboard.includes("Executive Command Center"), true);
  assert.equal(dashboard.includes("14-Day Sales &amp; Order Trajectory"), true);
  assert.equal(dashboard.includes("Order Status Distribution"), true);
  assert.equal(dashboard.includes("Admin Operations Center"), true);
  assert.equal(dashboard.includes("Gross Commission Revenue"), true);
  assert.equal(dashboard.includes("Audit &amp; Security Event Ledger"), true);

  const controlCenter = fs.readFileSync(
    path.join(root, "app/admin/control-center/page.tsx"),
    "utf8"
  );
  assert.equal(controlCenter.includes("Confirm High-Impact Change"), true);
  assert.equal(controlCenter.includes("Partner Approval & KYC"), true);
  assert.equal(controlCenter.includes("Seller Pricing & Commission"), true);
  assert.equal(controlCenter.includes("Security & Audit"), true);
});
