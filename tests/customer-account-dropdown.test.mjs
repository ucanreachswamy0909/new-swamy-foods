import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getHeaderMenuMode } from "../lib/auth-helpers.ts";
import { en } from "../lib/i18n/en.ts";
import { te } from "../lib/i18n/te.ts";
import { hi } from "../lib/i18n/hi.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function extractZIndex(cssSource, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = cssSource.match(
    new RegExp(`${escaped}\\s*\\{[^}]*?z-index:\\s*(\\d+)`, "m")
  );
  return match ? Number(match[1]) : null;
}

test("Header CSS stacking hierarchy places customer account dropdown strictly above nav, trust strip, and floating social bar", () => {
  const header = read("components/layout/Header.tsx");

  const headerTopZ = extractZIndex(header, ".sf-header-top");
  const navZ = extractZIndex(header, ".sf-nav");
  const trustZ = extractZIndex(header, ".sf-header-trust");
  const floatingZ = extractZIndex(header, ".sf-floating");
  const dropdownZ = extractZIndex(header, ".sf-account-dropdown");

  assert.ok(headerTopZ !== null, ".sf-header-top must define z-index");
  assert.ok(navZ !== null, ".sf-nav must define z-index");
  assert.ok(trustZ !== null, ".sf-header-trust must define z-index");
  assert.ok(floatingZ !== null, ".sf-floating must define z-index");
  assert.ok(dropdownZ !== null, ".sf-account-dropdown must define z-index");

  // Top header must sit above sticky nav, trust strip, and floating contact buttons
  assert.ok(
    headerTopZ > navZ,
    `.sf-header-top (${headerTopZ}) must exceed .sf-nav (${navZ})`
  );
  assert.ok(
    headerTopZ > trustZ,
    `.sf-header-top (${headerTopZ}) must exceed .sf-header-trust (${trustZ})`
  );
  assert.ok(
    headerTopZ > floatingZ,
    `.sf-header-top (${headerTopZ}) must exceed .sf-floating (${floatingZ})`
  );

  // Portalized dropdown must sit cleanly above every header & floating layer
  assert.ok(
    dropdownZ > headerTopZ && dropdownZ > floatingZ && dropdownZ > navZ,
    `.sf-account-dropdown (${dropdownZ}) must exceed all header/nav/floating layers`
  );

  // Verify the header top & trust strip wrappers use distinct stacking classes
  assert.match(header, /className="sf-header sf-header-top"/);
  assert.match(header, /className="sf-header sf-header-trust"/);
});

test("Customer account dropdown renders via React Portal with viewport clamping, scroll safety, outside-click, and Escape close", () => {
  const header = read("components/layout/Header.tsx");

  // Escapes parent stacking contexts via document.body portal
  assert.match(header, /import\s*\{\s*createPortal\s*\}\s*from\s*["']react-dom["']/);
  assert.match(header, /createPortal\([\s\S]*data-testid="customer-account-dropdown"[\s\S]*document\.body/);

  // Fixed positioning with viewport bounds & overflow scrolling
  assert.match(
    header,
    /\.sf-account-dropdown\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*200;[^}]*max-width:\s*calc\(100vw - 16px\);[^}]*overflow-y:\s*auto;/s
  );
  assert.match(header, /pointer-events:\s*auto;/);

  // Dynamic viewport clamping and upward flip calculation
  assert.match(header, /getBoundingClientRect\(\)/);
  assert.match(header, /window\.innerWidth/);
  assert.match(header, /window\.innerHeight/);
  assert.match(header, /openUpward/);

  // Outside-click checks both trigger wrapper and portal ref; Escape closes menu
  assert.match(header, /accountDropdownRef\.current\?\.contains\(target\)/);
  assert.match(header, /accountMenuPortalRef\.current\?\.contains\(target\)/);
  assert.match(header, /event\.key === "Escape"/);
});

test("Logged-in retail customer dropdown and mobile menu expose My Orders, My Profile, Saved Addresses, and Logout cleanly", () => {
  const header = read("components/layout/Header.tsx");
  const authProvider = read("components/auth/AuthProvider.tsx");

  // Customer dropdown menuMode === "retail" block contains all required links
  const retailBlockMatch = header.match(
    /\{menuMode === "retail" && \(\s*<>([\s\S]*?)<\/>\s*\)\}/
  );
  assert.ok(retailBlockMatch, "Expected retail menuMode block in account dropdown");
  const retailBlock = retailBlockMatch[1];

  assert.match(retailBlock, /href="\/orders"/);
  assert.match(retailBlock, /dict\.nav\.myOrders/);
  assert.match(retailBlock, /href="\/account"/);
  assert.match(retailBlock, /dict\.nav\.myProfile/);
  assert.match(retailBlock, /href="\/account#saved-addresses"/);
  assert.match(retailBlock, /dict\.nav\.savedAddresses/);

  // Logout button appears inside portalized dropdown and invokes handleLogout -> logout() -> supabase.auth.signOut()
  assert.match(header, /className="sf-dropdown-item sf-dropdown-logout"/);
  assert.match(header, /handleLogout\(/);
  assert.match(authProvider, /supabase\.auth\.signOut\(\)/);
  assert.match(authProvider, /clearAuthState\(\)/);

  // Mobile menu also exposes My Orders, My Profile, Saved Addresses, and Logout
  const mobileRetailMatches = header.match(/dict\.nav\.myProfile/g) || [];
  assert.ok(
    mobileRetailMatches.length >= 2,
    "dict.nav.myProfile should be rendered in both desktop dropdown and mobile menu"
  );

  // Translations exist across all 3 locales
  assert.equal(en.nav.myOrders, "My Orders");
  assert.equal(en.nav.myProfile, "My Profile");
  assert.equal(en.nav.logout, "Logout");
  assert.ok(te.nav.myProfile.length > 0);
  assert.ok(hi.nav.myProfile.length > 0);
});

test("Guest state and role-based header menu separation remain intact without weakening RBAC", () => {
  const header = read("components/layout/Header.tsx");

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
    getHeaderMenuMode({ isAuthenticated: true, role: "admin", isActive: true }),
    "admin"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: "business_partner", isActive: false }),
    "pending_partner"
  );
  assert.equal(
    getHeaderMenuMode({ isAuthenticated: true, role: null, isActive: true }),
    "unverified"
  );

  // Guest header preserves Login + Register links
  assert.match(header, /menuMode === "guest"/);
  assert.match(header, /href=\{loginHref\} className="sf-login"/);
  assert.match(header, /href="\/register" className="sf-register-btn"/);

  // Dark mode CSS covers portalized .sf-account-dropdown under html.dark
  const globalsCss = read("app/globals.css");
  assert.match(globalsCss, /html\.dark \.sf-account-dropdown/);
  assert.match(globalsCss, /html\.dark \.sf-dropdown-item/);
  assert.match(globalsCss, /html\.dark \.sf-dropdown-logout/);
});
