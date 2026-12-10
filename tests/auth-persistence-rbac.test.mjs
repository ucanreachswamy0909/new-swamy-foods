import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildLoginRedirectUrl,
  evaluateRouteAccess,
  getDefaultRouteForRole,
  getHeaderMenuMode,
  isSessionExpiringSoon,
  normalizeDbRole,
  parseDbRole,
  resolveDisplayName,
  sanitizeOAuthNextParam,
  sanitizeRedirectPath,
} from "../lib/auth-helpers.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("parseDbRole / normalizeDbRole strictly recognize only valid DB roles and NEVER silently coerce unknown values to retail", () => {
  assert.equal(parseDbRole("admin"), "admin");
  assert.equal(parseDbRole("business_partner"), "business_partner");
  assert.equal(parseDbRole("retail"), "retail");
  assert.equal(normalizeDbRole("admin"), "admin");

  // Unknown, case-mismatched, or missing roles must return null (never retail!)
  assert.equal(parseDbRole("ADMIN"), null);
  assert.equal(parseDbRole("superadmin"), null);
  assert.equal(parseDbRole(""), null);
  assert.equal(parseDbRole(null), null);
  assert.equal(parseDbRole(undefined), null);
  assert.equal(normalizeDbRole("unknown_role"), null);
  assert.equal(normalizeDbRole(null), null);
});

test("sanitizeRedirectPath prevents open redirects, auth loops, cross-role escalation, and homepage trapping for Admins/Partners", () => {
  // Open redirects blocked
  assert.equal(sanitizeRedirectPath("https://evil.example/steal", "retail", true), "/");
  assert.equal(sanitizeRedirectPath("//evil.example/steal", "retail", true), "/");
  assert.equal(sanitizeRedirectPath("/\\evil.example", "retail", true), "/");

  // Auth loop pages never redirected back into themselves
  assert.equal(sanitizeRedirectPath("/login", "retail", true), "/");
  assert.equal(sanitizeRedirectPath("/auth/callback?code=123", "retail", true), "/");
  assert.equal(sanitizeRedirectPath("/partner-login", "business_partner", true), "/partner");

  // Valid customer destinations preserved
  assert.equal(sanitizeRedirectPath("/checkout", "retail", true), "/checkout");
  assert.equal(sanitizeRedirectPath("/orders?success=1", "retail", true), "/orders?success=1");
  assert.equal(sanitizeRedirectPath("/account", "retail", true), "/account");

  // Retail customer cannot be redirected into /admin or /partner
  assert.equal(sanitizeRedirectPath("/admin", "retail", true), "/");
  assert.equal(sanitizeRedirectPath("/admin/orders", "retail", true), "/");
  assert.equal(sanitizeRedirectPath("/partner", "retail", true), "/");

  // Business partner redirects cleanly to /partner (including when next is "/" from homepage)
  assert.equal(getDefaultRouteForRole("business_partner", true), "/partner");
  assert.equal(sanitizeRedirectPath("/", "business_partner", true), "/partner");
  assert.equal(sanitizeRedirectPath("/partner", "business_partner", true), "/partner");
  assert.equal(sanitizeRedirectPath("/account", "business_partner", true), "/partner");
  assert.equal(sanitizeRedirectPath("/admin", "business_partner", true), "/partner");

  // Inactive partner lands safely on /
  assert.equal(getDefaultRouteForRole("business_partner", false), "/");
  assert.equal(sanitizeRedirectPath("/partner", "business_partner", false), "/");

  // Authorized active Admin opens /admin even when clicking Login from homepage (next="/" or null)
  assert.equal(getDefaultRouteForRole("admin", true), "/admin");
  assert.equal(sanitizeRedirectPath(null, "admin", true, "/admin"), "/admin");
  assert.equal(sanitizeRedirectPath("/", "admin", true, "/admin"), "/admin");
  assert.equal(sanitizeRedirectPath("/admin/orders", "admin", true, "/admin"), "/admin/orders");
  assert.equal(sanitizeRedirectPath("/admin/control-center", "admin", true, "/admin"), "/admin/control-center");

  // Inactive Admin NEVER receives /admin access
  assert.equal(getDefaultRouteForRole("admin", false), "/");
  assert.equal(sanitizeRedirectPath("/admin", "admin", false), "/");
  assert.equal(sanitizeRedirectPath("/admin/orders", "admin", false, "/admin"), "/");

  // Unknown role (null) NEVER lands on /admin or /partner
  assert.equal(getDefaultRouteForRole(null, true), "/");
  assert.equal(sanitizeRedirectPath("/admin", null, true), "/");

  // buildLoginRedirectUrl skips root "/" and auth routes so Admins aren't trapped on "/"
  assert.equal(buildLoginRedirectUrl("/"), "/login");
  assert.equal(buildLoginRedirectUrl("/checkout"), "/login?next=%2Fcheckout");
  assert.equal(buildLoginRedirectUrl("/admin/orders"), "/login?next=%2Fadmin%2Forders");
  assert.equal(buildLoginRedirectUrl("/login"), "/login");

  // sanitizeOAuthNextParam preserves deep links including /admin/* while stripping "/" and external URLs
  assert.equal(sanitizeOAuthNextParam("/"), null);
  assert.equal(sanitizeOAuthNextParam("/login"), null);
  assert.equal(sanitizeOAuthNextParam("https://evil.example"), null);
  assert.equal(sanitizeOAuthNextParam("/admin/orders"), "/admin/orders");
  assert.equal(sanitizeOAuthNextParam("/checkout"), "/checkout");
});

test("resolveDisplayName prioritizes verified DB profile names and business_name for partners", () => {
  assert.equal(
    resolveDisplayName({
      role: "retail",
      profile: { full_name: "Ravi Kumar", business_name: null },
      userEmail: "ravi@example.com",
      userMetadataName: "Google Ravi",
    }),
    "Ravi Kumar"
  );

  assert.equal(
    resolveDisplayName({
      role: "business_partner",
      profile: { full_name: "Suresh", business_name: "Madugula Sweets Co" },
      userEmail: "suresh@example.com",
    }),
    "Madugula Sweets Co"
  );

  assert.equal(
    resolveDisplayName({
      role: "retail",
      profile: null,
      userEmail: "anitha.devi@example.com",
      userMetadataName: "",
    }),
    "anitha.devi"
  );
});

test("evaluateRouteAccess and getHeaderMenuMode enforce strict role separation and inactive/unknown blocking", () => {
  // Unauthenticated -> unauthenticated
  assert.deepEqual(
    evaluateRouteAccess("/admin/orders", {
      isAuthenticated: false,
      role: null,
      isActive: false,
    }),
    { allowed: false, reason: "unauthenticated" }
  );

  // Retail blocked from /admin and /partner
  assert.deepEqual(
    evaluateRouteAccess("/admin/orders", {
      isAuthenticated: true,
      role: "retail",
      isActive: true,
    }),
    { allowed: false, reason: "forbidden" }
  );
  assert.deepEqual(
    evaluateRouteAccess("/partner", {
      isAuthenticated: true,
      role: "retail",
      isActive: true,
    }),
    { allowed: false, reason: "forbidden" }
  );

  // Inactive Admin blocked from /admin
  assert.deepEqual(
    evaluateRouteAccess("/admin", {
      isAuthenticated: true,
      role: "admin",
      isActive: false,
    }),
    { allowed: false, reason: "forbidden" }
  );

  // Unknown role blocked from /admin and /partner
  assert.deepEqual(
    evaluateRouteAccess("/admin", {
      isAuthenticated: true,
      role: null,
      isActive: true,
    }),
    { allowed: false, reason: "forbidden" }
  );

  // Inactive partner gets inactive_partner
  assert.deepEqual(
    evaluateRouteAccess("/partner", {
      isAuthenticated: true,
      role: "business_partner",
      isActive: false,
    }),
    { allowed: false, reason: "inactive_partner" }
  );

  // Active Admin allowed on /admin
  assert.deepEqual(
    evaluateRouteAccess("/admin", {
      isAuthenticated: true,
      role: "admin",
      isActive: true,
    }),
    { allowed: true }
  );

  // Header menu modes
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: false, role: null, isActive: false }),
    "guest"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: "retail", isActive: true }),
    "retail"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: "business_partner", isActive: true }),
    "business_partner"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: "business_partner", isActive: false }),
    "pending_partner"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: "admin", isActive: true }),
    "admin"
  );
  // Inactive Admin and unknown role MUST NOT silently show Retail header menu
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: "admin", isActive: false }),
    "unverified"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: null, isActive: false }),
    "unverified"
  );
});

test("isSessionExpiringSoon detects near-expiry timestamps accurately", () => {
  const now = 1_700_000_000_000;
  assert.equal(isSessionExpiringSoon(1_700_000_030, 60, now), true);
  assert.equal(isSessionExpiringSoon(1_700_000_120, 60, now), false);
  assert.equal(isSessionExpiringSoon(undefined, 60, now), false);
});

test("Authentication, Admin Guard, and Orders Isolation architecture enforce strict server-side RBAC", () => {
  const supabaseLib = read("lib/supabase.ts");
  assert.match(supabaseLib, /persistSession:\s*true/);
  assert.match(supabaseLib, /autoRefreshToken:\s*true/);
  assert.match(supabaseLib, /detectSessionInUrl:\s*true/);
  assert.match(supabaseLib, /flowType:\s*["']pkce["']/);

  // Session API queries ONLY verified Production sf_profiles columns (no non-existent columns)
  const sessionApi = read("app/api/auth/session/route.ts");
  assert.match(sessionApi, /getVerifiedUser/);
  assert.match(sessionApi, /\.from\(["']sf_profiles["']\)/);
  assert.match(sessionApi, /parseDbRole/);
  assert.match(sessionApi, /ignoreDuplicates:\s*true/);
  assert.doesNotMatch(sessionApi, /preferred_language/);

  // Dedicated server-side Admin verify endpoint enforces requireAdmin
  const adminVerifyApi = read("app/api/admin/verify/route.ts");
  assert.match(adminVerifyApi, /requireAdmin/);
  assert.match(adminVerifyApi, /authorized:\s*true/);

  // AdminGuard requires live server-side verification via /api/admin/verify before rendering children
  const adminGuard = read("components/auth/AdminGuard.tsx");
  assert.match(adminGuard, /\/api\/admin\/verify/);
  assert.match(adminGuard, /roleResolved/);
  assert.match(adminGuard, /serverStatus !== "authorized"/);

  // AuthProvider never defaults role to "retail" and tracks roleResolved explicitly
  const authProvider = read("components/auth/AuthProvider.tsx");
  assert.match(authProvider, /\/api\/auth\/session/);
  assert.match(authProvider, /parseDbRole/);
  assert.match(authProvider, /roleResolved/);
  assert.doesNotMatch(authProvider, /useState<SfRole>\(["']retail["']\)/);
  assert.doesNotMatch(authProvider, /setRole\(["']retail["']\)/);
  assert.doesNotMatch(authProvider, /localStorage\.setItem/);

  // Login page waits for roleResolved and does not hardcode "retail" for Google OAuth
  const loginPage = read("app/login/page.tsx");
  assert.match(loginPage, /roleResolved/);
  assert.match(loginPage, /sanitizeOAuthNextParam/);
  assert.doesNotMatch(loginPage, /sanitizeRedirectPath\(requestedNext,\s*["']retail["']/);

  // Orders API strictly isolates customer My Orders vs Admin Orders (?scope=admin)
  const ordersApi = read("app/api/orders/route.ts");
  assert.match(ordersApi, /scope === ["']admin["']/);
  assert.match(ordersApi, /requireAdmin\(request\)/);
  assert.match(ordersApi, /\.eq\(["']user_id["'],\s*user\.id\)/);

  const customerOrdersPage = read("app/orders/page.tsx");
  assert.match(customerOrdersPage, /\/api\/orders\?scope=mine/);

  const adminOrdersPage = read("app/admin/orders/page.tsx");
  assert.match(adminOrdersPage, /\/api\/orders\?scope=admin/);

  const sellerCategoriesApi = read("app/api/seller/categories/route.ts");
  assert.doesNotMatch(sellerCategoriesApi, /"retail"/);

  const header = read("components/layout/Header.tsx");
  assert.match(header, /useAuth/);
  assert.match(header, /roleResolved/);
  assert.match(header, /\/admin\/control-center/);
  assert.match(header, /dict\.nav\.register/);
  assert.match(header, /dict\.nav\.myAccount/);
  assert.match(header, /dict\.nav\.myOrders/);
  assert.match(header, /dict\.nav\.savedAddresses/);
  assert.match(header, /dict\.nav\.partnerDashboard/);
  assert.match(header, /dict\.nav\.adminDashboard/);
  assert.match(header, /dict\.nav\.logout/);

  const partnerLogin = read("app/partner-login/page.tsx");
  assert.doesNotMatch(partnerLogin, /signOut\(/);

  const partnerPage = read("app/partner/page.tsx");
  assert.doesNotMatch(partnerPage, /signOut\(/);
  assert.match(partnerPage, /id="my-products"/);

  const accountPage = read("app/account/page.tsx");
  assert.match(accountPage, /id="saved-addresses"/);

  const adminLayout = read("app/admin/layout.tsx");
  assert.match(adminLayout, /AdminGuard/);

  const callbackPage = read("app/auth/callback/page.tsx");
  assert.match(callbackPage, /exchangeCodeForSession/);
  assert.match(callbackPage, /refreshAuth/);
  assert.match(callbackPage, /roleResolved/);
});
