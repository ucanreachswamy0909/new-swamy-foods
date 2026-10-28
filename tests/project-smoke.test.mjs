import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const exists = (relative) => fs.existsSync(path.join(root, relative));

test("existing commerce routes remain in the source project", () => {
  for (const file of ["app/page.tsx", "app/shop/page.tsx", "app/cart/page.tsx", "app/checkout/page.tsx", "app/orders/page.tsx", "app/api/orders/route.ts", "app/api/products/route.ts"]) {
    assert.equal(exists(file), true, `${file} should exist`);
  }
});

test("homepage references user-provided heritage asset and real data helpers", () => {
  const home = read("app/page.tsx");
  assert.match(home, /getProducts\(\)/);
  assert.match(home, /getCategories\(\)/);
  assert.match(home, /getHomepageReviews\(\)/);
  assert.match(home, /modha-kondamma-ammavaru\.jpg/);
  assert.equal(exists("public/halwa-heritage-hero.webp"), true);
  assert.equal(exists("public/halwa-gift-boxes.webp"), true);
});

test("category management API enforces admin authentication", () => {
  const route = read("app/api/admin/categories/route.ts");
  assert.match(route, /requireAdmin/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.match(route, /export async function PATCH/);
  assert.doesNotMatch(route, /\.delete\(\).*categories/);
});

test("seller category checks are server-side and location check-in requires consent", () => {
  const products = read("app/api/products/route.ts");
  const permission = read("lib/category-permissions.ts");
  const location = read("app/api/location/check-in/route.ts");
  assert.match(products, /canSellerUseCategory/);
  assert.match(permission, /sf_category_seller_access/);
  assert.match(location, /body\?\.consent !== true/);
  assert.match(location, /location_consent: true/);
  assert.match(location, /location_check_in/);
});

test("secret-bearing environment file is not included in repository root", () => {
  assert.equal(exists(".env.local"), false, ".env.local must not be packaged");
  assert.equal(exists(".env.example"), true);
  const envExample = read(".env.example");
  assert.match(envExample, /SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(envExample, /sk_live_[A-Za-z0-9]+/);
});
