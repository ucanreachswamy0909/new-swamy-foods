import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  INDIAN_STATES_AND_UTS,
  composeCityWithDistrict,
  getDistrictsForIndianState,
  normalizeIndianStateName,
  splitCityAndDistrict,
} from "../lib/indian-states.ts";

const ROOT = process.cwd();

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("Indian States & UTs dataset includes all 28 states and 8 union territories with districts", () => {
  const states = INDIAN_STATES_AND_UTS.filter((s) => s.type === "state");
  const uts = INDIAN_STATES_AND_UTS.filter((s) => s.type === "ut");

  assert.equal(states.length, 28, "Expected 28 Indian states");
  assert.equal(uts.length, 8, "Expected 8 Indian union territories");

  for (const entry of INDIAN_STATES_AND_UTS) {
    assert.ok(
      entry.districts.length > 0,
      `${entry.name} must define at least one district`
    );
  }

  const apDistricts = getDistrictsForIndianState("Andhra Pradesh");
  assert.ok(apDistricts.includes("Anakapalli"));
  assert.ok(apDistricts.includes("Visakhapatnam"));
  assert.ok(apDistricts.includes("Guntur"));

  const tsDistricts = getDistrictsForIndianState("Telangana");
  assert.ok(tsDistricts.includes("Hyderabad"));
  assert.ok(tsDistricts.includes("Warangal"));

  assert.equal(normalizeIndianStateName("AP"), "Andhra Pradesh");
  assert.equal(normalizeIndianStateName("orissa"), "Odisha");
  assert.equal(normalizeIndianStateName("pondicherry"), "Puducherry");
});

test("City and District composition and round-trip splitting preserve compatibility", () => {
  const combined = composeCityWithDistrict("Madugula", "Anakapalli");
  assert.equal(combined, "Madugula, Anakapalli");

  // Avoid duplicating district when city already equals or includes it
  assert.equal(composeCityWithDistrict("Visakhapatnam", "Visakhapatnam"), "Visakhapatnam");
  assert.equal(composeCityWithDistrict("Madugula, Anakapalli", "Anakapalli"), "Madugula, Anakapalli");

  const split = splitCityAndDistrict("Madugula, Anakapalli", "Andhra Pradesh");
  assert.deepEqual(split, { city: "Madugula", district: "Anakapalli" });

  const exact = splitCityAndDistrict("Hyderabad", "Telangana");
  assert.deepEqual(exact, { city: "Hyderabad", district: "Hyderabad" });
});

test("Shopping Cart enforces stock/max caps, variant switcher, packaging sync, and PIN estimator", () => {
  const hookSrc = readRepoFile("hooks/useCart.tsx");
  const cartSrc = readRepoFile("app/cart/page.tsx");

  assert.match(hookSrc, /export function resolveItemMaxQty/);
  assert.match(hookSrc, /PACKAGING_STORAGE_KEY\s*=\s*"swamy-foods-packaging"/);
  assert.match(hookSrc, /const hardCap = resolveItemMaxQty\(item\)/);
  assert.match(hookSrc, /window\.addEventListener\("storage",\s*handleStorage\)/);

  assert.match(cartSrc, /replaceCartItem/);
  assert.match(cartSrc, /setPackagingPreference/);
  assert.match(cartSrc, /\/api\/shipping\/quote/);
  assert.ok(!cartSrc.includes("placehold.co"), "Cart page must not use placehold.co");
  assert.match(cartSrc, /\bdark:/, "Cart page must support dark mode");
});

test("ProductCard allows approved Business Partner products and shows MRP savings", () => {
  const cardSrc = readRepoFile("components/products/ProductCard.tsx");
  assert.match(cardSrc, /is_partner_product/);
  assert.match(cardSrc, /approval_status/);
  assert.match(cardSrc, /sf_mrp/);
});

test("Shop page supports packaging filter, in-stock filter, clear filters, and pagination", () => {
  const shopSrc = readRepoFile("app/shop/page.tsx");
  assert.match(shopSrc, /packagingFilter/);
  assert.match(shopSrc, /inStockOnly/);
  assert.match(shopSrc, /Load More Products/);
  assert.match(shopSrc, /clearFilters/);
});

test("Product detail page renders Related Products, MRP discount, image gallery, and no placehold.co", () => {
  const pdpSrc = readRepoFile("app/products/[id]/page.tsx");
  assert.match(pdpSrc, /Related Madugula Halwa Packs/);
  assert.match(pdpSrc, /galleryImages/);
  assert.match(pdpSrc, /packagingVariants/);
  assert.match(pdpSrc, /sf_mrp/);
  assert.ok(!pdpSrc.includes("placehold.co"), "PDP must not use placehold.co");
});

test("Checkout and Account pages support Indian States + Districts, Edit Profile, Edit/Default Address, and Support Tickets", () => {
  const checkoutSrc = readRepoFile("app/checkout/page.tsx");
  const accountSrc = readRepoFile("app/account/page.tsx");

  assert.match(checkoutSrc, /INDIAN_STATES_AND_UTS/);
  assert.match(checkoutSrc, /id="checkout-district"/);
  assert.match(checkoutSrc, /packagingPreference/);

  assert.match(accountSrc, /\/api\/account\/profile/);
  assert.match(accountSrc, /handleSetDefaultAddress/);
  assert.match(accountSrc, /startEditAddress/);
  assert.match(accountSrc, /\/api\/support\/tickets/);
  assert.match(accountSrc, /INDIAN_STATES_AND_UTS/);
});

test("Admin Customers and Support Desk routes enforce server-side requireAdmin and dark mode parity", () => {
  const custApi = readRepoFile("app/api/admin/customers/route.ts");
  const supApi = readRepoFile("app/api/admin/support/route.ts");
  const custPage = readRepoFile("app/admin/customers/page.tsx");
  const supPage = readRepoFile("app/admin/support/page.tsx");
  const navSrc = readRepoFile("components/admin/AdminNavBar.tsx");
  const ordersPage = readRepoFile("app/admin/orders/page.tsx");

  assert.match(custApi, /requireAdmin\(request\)/);
  assert.match(supApi, /requireAdmin\(request\)/);
  assert.match(custApi, /"Cache-Control":\s*"no-store"/);
  assert.match(supApi, /"Cache-Control":\s*"no-store"/);

  assert.match(custPage, /\bdark:/);
  assert.match(supPage, /\bdark:/);
  assert.match(navSrc, /\/admin\/customers/);
  assert.match(navSrc, /\/admin\/support/);
  assert.ok(!ordersPage.includes("window.alert("), "Admin orders page must not use window.alert");
});
