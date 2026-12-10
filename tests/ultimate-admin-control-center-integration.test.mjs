import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Razorpay webhook status uses webhookSecretConfigured consistently across Admin Settings and Admin Shipping", () => {
  const razorpayLib = read("lib/razorpay.ts");
  const settingsPage = read("app/admin/settings/page.tsx");
  const shippingPage = read("app/admin/shipping/page.tsx");

  assert.match(razorpayLib, /webhookSecretConfigured:\s*resolved\.webhookSecretConfigured/);
  assert.doesNotMatch(
    settingsPage,
    /\bwebhookConfigured\b/,
    "Admin Settings must NOT reference nonexistent webhookConfigured property"
  );
  assert.match(settingsPage, /integrations\.razorpay\?\.webhookSecretConfigured/);
  assert.match(shippingPage, /razorpayStatus\?\.webhookSecretConfigured/);
  assert.match(settingsPage, /\/api\/razorpay\/webhook/);
  assert.match(shippingPage, /\/api\/razorpay\/webhook/);
});

test("Admin API routes return auth.status (401/403) and never hardcode 403 on !auth.user", () => {
  function walk(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (entry.name === "route.ts") out.push(full);
    }
    return out;
  }

  const routes = walk(path.join(ROOT, "app/api/admin"));
  assert.ok(routes.length >= 25, `Expected >=25 admin routes, found ${routes.length}`);

  for (const routeFile of routes) {
    const src = fs.readFileSync(routeFile, "utf8");
    const rel = path.relative(ROOT, routeFile);
    const badGuards = [...src.matchAll(/if\s*\(\s*!auth\.user\s*\)\s*\{[\s\S]{0,160}?\}/g)].filter(
      (m) => /status:\s*403\b/.test(m[0]) && !/auth\.status/.test(m[0])
    );
    assert.equal(
      badGuards.length,
      0,
      `${rel} must return auth.status instead of hardcoded 403 on !auth.user`
    );
  }
});

test("Admin Analytics, Notifications, Order Alerts & Assistant routes reference valid SQL tables, columns, and enums", () => {
  const analytics = read("app/api/admin/analytics/route.ts");
  const notifications = read("app/api/admin/notifications/route.ts");
  const orderAlerts = read("app/api/admin/order-alerts/route.ts");
  const assistant = read("app/api/assistant/chat/route.ts");

  // Analytics fixes
  assert.doesNotMatch(analytics, /\.from\(\s*["']sf_notification_logs["']\s*\)/);
  assert.match(analytics, /\.from\(\s*["']sf_notification_events["']\s*\)/);
  assert.doesNotMatch(analytics, /select\([^)]*courier_status/);
  assert.match(analytics, /current_tracking_status/);
  assert.doesNotMatch(analytics, /select\([^)]*reward_amount["',]/);
  assert.match(analytics, /reward_amount_paise/);
  assert.match(analytics, /moduleDiagnostics/);

  // Notifications enum fixes
  assert.doesNotMatch(notifications, /pending_admin_review/);
  assert.match(notifications, /\["submitted",\s*"under_review"\]/);
  assert.match(notifications, /\["pending_approval",\s*"draft",\s*"on_hold"\]/);

  // Order alerts sf_user_notifications required fields
  assert.match(orderAlerts, /idempotency_key:\s*draft\.idempotency_key/);
  assert.match(orderAlerts, /event_type:\s*"order_delay_notice"/);

  // Assistant coupons table fix
  assert.doesNotMatch(assistant, /\.from\(\s*["']coupons["']\s*\)/);
  assert.match(assistant, /\.from\(\s*["']sf_coupons["']\s*\)/);
});

test("Admin Settings API surfaces real DB errors instead of silently hiding them as defaults", () => {
  const settingsApi = read("app/api/admin/settings/route.ts");
  assert.match(settingsApi, /settingsQueryError/);
  assert.match(settingsApi, /status:\s*503/);
});

test("Admin Homepage CMS supports newsletter unsubscribe/reactivate, CSV export, and preserves Halwa Charithra", () => {
  const homepageApi = read("app/api/admin/homepage/route.ts");
  const homepagePage = read("app/admin/homepage/page.tsx");

  assert.match(homepageApi, /action === "toggle_subscriber"/);
  assert.match(homepageApi, /admin_newsletter_subscriber_updated/);
  assert.match(homepagePage, /handleToggleSubscriber/);
  assert.match(homepagePage, /handleExportSubscribersCsv/);
  assert.match(homepagePage, /HalwaBookCmsPanel/);
  assert.match(homepagePage, /tab === "halwa_book"/);
  assert.ok(fs.existsSync(path.join(ROOT, "components/heritage/HalwaCharithraBookReader.tsx")));
  assert.ok(fs.existsSync(path.join(ROOT, "components/admin/HalwaBookCmsPanel.tsx")));
});

test("Consolidated SQL migration is conflict-free, additive, idempotent, and includes immutability & verification", () => {
  const sqlPath = "database/migrations/20261206_ultimate_admin_control_center_consolidated.sql";
  const verifyPath = "database/migrations/20261206_ultimate_admin_control_center_verify.sql";

  assert.ok(fs.existsSync(path.join(ROOT, sqlPath)), "Consolidated SQL migration must exist");
  assert.ok(fs.existsSync(path.join(ROOT, verifyPath)), "Verification SQL script must exist");

  const sql = read(sqlPath);
  const nonCommentLines = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, ""));
  const nonCommentSql = nonCommentLines.join("\n");

  // Zero duplicate CREATE TABLE statements
  const creates = {};
  for (const m of nonCommentSql.matchAll(
    /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi
  )) {
    const tbl = m[1].toLowerCase();
    creates[tbl] = (creates[tbl] || 0) + 1;
  }
  const dupTables = Object.entries(creates).filter(([, c]) => c > 1);
  assert.deepEqual(dupTables, [], `Found duplicate CREATE TABLEs: ${JSON.stringify(dupTables)}`);
  assert.ok(Object.keys(creates).length >= 50, "Consolidated migration must cover all module tables");

  // Zero duplicate CREATE FUNCTION statements
  const fns = {};
  for (const m of nonCommentSql.matchAll(
    /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)/gi
  )) {
    const fn = m[1].toLowerCase();
    fns[fn] = (fns[fn] || 0) + 1;
  }
  const dupFns = Object.entries(fns).filter(([, c]) => c > 1);
  assert.deepEqual(dupFns, [], `Found duplicate CREATE FUNCTIONs: ${JSON.stringify(dupFns)}`);

  // Zero executable destructive forward statements
  const destructive = nonCommentLines.filter((l) =>
    /\b(drop\s+table|drop\s+column|truncate\s+table|delete\s+from)\b/i.test(l)
  );
  assert.deepEqual(destructive, [], `Found executable destructive SQL: ${destructive.join("; ")}`);

  // Reconciled columns, immutability triggers, column-level notification locks, and private KYC bucket
  assert.match(nonCommentSql, /trg_sf_product_history_immutable/i);
  assert.match(nonCommentSql, /trg_sf_partner_activity_logs_immutable/i);
  assert.match(nonCommentSql, /trg_sf_reward_ledger_immutable/i);
  assert.match(nonCommentSql, /trg_sf_user_notifications_protect_immutable_fields/i);
  assert.match(nonCommentSql, /trg_sf_partner_notifications_protect_immutable_fields/i);
  assert.match(nonCommentSql, /sf-partner-kyc-private/i);
  assert.match(
    nonCommentSql,
    /GRANT SELECT, UPDATE \(is_read, read_at\) ON TABLE public\.sf_user_notifications TO authenticated/i
  );
  assert.match(nonCommentSql, /NOTIFY pgrst,\s*'reload schema'/i);
});

test("Public Halwa Book API requires no auth, serves published pages only, and strips internal CMS metadata", () => {
  const halwaPublic = read("app/api/halwa-book/route.ts");
  assert.doesNotMatch(halwaPublic, /requireAdmin|getVerifiedUser|authorization/i);
  assert.match(halwaPublic, /page\.status === "published"/);
  assert.doesNotMatch(halwaPublic, /placeholderNote:\s*page\./);
  assert.doesNotMatch(halwaPublic, /isEditablePlaceholder:\s*page\./);
});

test("Public Admin Settings API (?public=1) strictly allowlists 12 public fields and never selects '*' or leaks internals", () => {
  const settingsApi = read("app/api/admin/settings/route.ts");
  assert.match(settingsApi, /PUBLIC_STORE_SETTINGS_COLUMNS/);
  assert.match(settingsApi, /pickPublicStoreSettings/);
  assert.doesNotMatch(settingsApi, /\.select\(\s*["']\*["']\s*\)/);
});

test("Section 20 R2 security hardening: notification column-level locks, true append-only reward ledger, scoped service_role grants, atomic guarded SQL & zero auto shipping update", () => {
  const consolidatedSql = read("database/migrations/20261206_ultimate_admin_control_center_consolidated.sql");
  const section20Idx = consolidatedSql.indexOf("SECTION 20 —");
  assert.ok(section20Idx > 0, "Section 20 marker must exist");
  const section20Raw = consolidatedSql.slice(section20Idx);
  const section20 = section20Raw
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
  const allNonComment = consolidatedSql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  // A. Notifications: zero table-wide UPDATE to authenticated + API field rejection
  assert.doesNotMatch(
    allNonComment,
    /GRANT\s+SELECT,\s*UPDATE\s+ON\s+(?:TABLE\s+)?public\.sf_user_notifications\s+TO\s+authenticated/i,
    "Must NEVER grant table-wide UPDATE on sf_user_notifications to authenticated"
  );
  assert.match(
    section20,
    /GRANT SELECT, UPDATE \(is_read, read_at\) ON TABLE public\.sf_user_notifications TO authenticated/i
  );
  assert.match(
    section20,
    /GRANT SELECT, UPDATE \(is_read, read_at\) ON TABLE public\.sf_partner_notifications TO authenticated/i
  );
  const customerNotifApi = read("app/api/account/notifications/route.ts");
  const partnerNotifApi = read("app/api/partner/notifications/route.ts");
  assert.match(customerNotifApi, /PROTECTED_NOTIFICATION_FIELDS/);
  assert.match(customerNotifApi, /status:\s*400/);
  assert.match(partnerNotifApi, /PROTECTED_PARTNER_NOTIFICATION_FIELDS/);
  assert.match(partnerNotifApi, /status:\s*400/);

  // B. Reward Ledger: BEFORE UPDATE OR DELETE trigger + zero .update() calls in referrals-store.ts
  assert.match(
    section20,
    /CREATE TRIGGER trg_sf_reward_ledger_immutable[\s\S]*?BEFORE UPDATE OR DELETE ON public\.sf_reward_ledger/i
  );
  assert.match(section20, /REVOKE UPDATE, DELETE ON TABLE public\.sf_reward_ledger FROM service_role/i);
  const referralsStore = read("lib/referrals-store.ts");
  assert.doesNotMatch(
    referralsStore,
    /\.from\(\s*["']sf_reward_ledger["']\s*\)[\s\S]{0,80}?\.update\(/,
    "lib/referrals-store.ts must NEVER call .update() on sf_reward_ledger"
  );

  // C. Zero global GRANT ALL ON ALL TABLES / SEQUENCES / FUNCTIONS
  assert.doesNotMatch(allNonComment, /GRANT\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public/i);
  assert.doesNotMatch(allNonComment, /GRANT\s+ALL\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+public/i);
  assert.doesNotMatch(allNonComment, /GRANT\s+EXECUTE\s+ON\s+ALL\s+FUNCTIONS\s+IN\s+SCHEMA\s+public/i);

  // D. Existing valid RLS policies preserved via pg_policies checks
  assert.match(section20, /FROM pg_policies[\s\S]*?sf_user_notifications_owner_select/i);
  assert.match(section20, /FROM pg_policies[\s\S]*?sf_user_notifications_owner_update/i);
  assert.match(section20, /FROM pg_policies[\s\S]*?sf_user_notifications_admin_all/i);

  // E. Atomic transaction & missing-table/function guards
  assert.match(section20, /\bBEGIN;/);
  assert.match(section20, /\bCOMMIT;/);
  assert.match(section20, /to_regclass\('public\.sf_offers'\)/);
  assert.match(section20, /to_regclass\('public\.sf_reward_ledger'\)/);
  assert.match(section20, /to_regprocedure\(v_fn_sig\)/);

  // F. Zero automatic UPDATE on public.sf_shipping_settings in Section 20
  assert.doesNotMatch(
    section20,
    /\bUPDATE\s+public\.sf_shipping_settings\b/i,
    "Section 20 must NOT run unapproved UPDATE on public.sf_shipping_settings"
  );
});

test("Hardened verification SQL is 100% read-only, crash-proof, and cross-checked against consolidated migration", () => {
  const verifySql = read("database/migrations/20261206_ultimate_admin_control_center_verify.sql");
  const consolidatedSql = read("database/migrations/20261206_ultimate_admin_control_center_consolidated.sql");

  const noComments = verifySql.replace(/--[^\n]*/g, "");
  const noStrings = noComments.replace(/'(?:''|[^'])*'/g, "'STR'");

  // 1. Strictly READ-ONLY: zero DDL, DML, or temporary tables
  const forbidden = noStrings.match(
    /\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|TEMP|TEMPORARY)\b/gi
  );
  assert.equal(forbidden, null, `verify.sql must be 100% read-only; found: ${forbidden}`);

  // 2. Crash-proof: zero direct FROM public.* or storage.* outside guarded query_to_xml string literals
  assert.equal(noStrings.match(/\bFROM\s+(?:public|storage)\.[a-z0-9_]+/gi), null);

  // 3. Cross-check all 9 hardened functions (search_path + service_role execute lock)
  for (const fn of [
    "sf_record_paid_order_with_shipping",
    "sf_cancel_order_and_restore_stock",
    "sf_reserve_reward_balance",
    "sf_confirm_reward_reservation",
    "sf_release_reward_reservation",
    "sf_block_audit_ledger_mutation",
    "sf_block_reward_ledger_mutation",
    "sf_guard_user_notification_update",
    "sf_guard_partner_notification_update",
  ]) {
    assert.ok(verifySql.includes(fn), `verify.sql missing function ${fn}`);
    assert.ok(consolidatedSql.includes(fn), `consolidated.sql missing function ${fn}`);
  }
  assert.match(consolidatedSql, /public\.sf_record_paid_order_with_shipping\(/i);
  assert.match(consolidatedSql, /SET search_path = public, pg_temp/i);

  // 4. Cross-check all 5 security & immutability triggers, Check 3B & KYC bucket
  for (const trig of [
    "trg_sf_product_history_immutable",
    "trg_sf_partner_activity_logs_immutable",
    "trg_sf_reward_ledger_immutable",
    "trg_sf_user_notifications_protect_immutable_fields",
    "trg_sf_partner_notifications_protect_immutable_fields",
  ]) {
    assert.ok(verifySql.includes(trig), `verify.sql missing trigger ${trig}`);
    assert.ok(consolidatedSql.includes(trig), `consolidated.sql missing trigger ${trig}`);
  }
  assert.ok(verifySql.includes("CHECK 3B: NOTIFICATION COLUMN-LEVEL UPDATE ISOLATION AUDIT"));
  assert.ok(verifySql.includes("sf-partner-kyc-private"));
  assert.ok(verifySql.includes("OVERALL MIGRATION READINESS"));
});

