import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  normalizeLocale,
  getLocaleMeta,
  formatLocalizedCurrency,
  formatLocalizedDate,
  getLocalizedWeightLabel,
  getLocalizedHalwaType,
  getLocalizedPackagingLabel,
  getLocalizedProductContent,
  getLocalizedCategoryName,
  interpolate,
  getLocalizedOrderStatusLabel,
  getLocalizedPaymentStatusLabel,
} from "../lib/i18n/config.ts";
import { en } from "../lib/i18n/en.ts";
import { te } from "../lib/i18n/te.ts";
import { hi } from "../lib/i18n/hi.ts";

const getDictionary = (locale) => {
  const map = { en, te, hi };
  return map[normalizeLocale(locale)] || en;
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function collectLeafPaths(obj, prefix = "") {
  const paths = [];
  if (Array.isArray(obj)) {
    paths.push({ path: prefix, type: "array", length: obj.length });
    obj.forEach((item, index) => {
      if (item && typeof item === "object") {
        paths.push(...collectLeafPaths(item, `${prefix}[${index}]`));
      }
    });
    return paths;
  }

  for (const [key, value] of Object.entries(obj)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") {
      paths.push(...collectLeafPaths(value, nextPath));
    } else {
      paths.push({ path: nextPath, type: typeof value, value });
    }
  }
  return paths;
}

test("Supported locales expose English, Telugu, and Hindi in native scripts", () => {
  assert.equal(DEFAULT_LOCALE, "en");
  assert.deepEqual(
    SUPPORTED_LOCALES.map((item) => ({
      code: item.code,
      nativeName: item.nativeName,
      dir: item.dir,
    })),
    [
      { code: "en", nativeName: "English", dir: "ltr" },
      { code: "te", nativeName: "తెలుగు", dir: "ltr" },
      { code: "hi", nativeName: "हिन्दी", dir: "ltr" },
    ]
  );

  assert.equal(normalizeLocale("te-IN"), "te");
  assert.equal(normalizeLocale("HI_in"), "hi");
  assert.equal(normalizeLocale("fr"), "en");
  assert.equal(normalizeLocale(null), "en");
  assert.equal(getLocaleMeta("te").bcp47, "te-IN");
});

test("English, Telugu, and Hindi dictionaries have full key parity and non-empty translations", () => {
  const en = getDictionary("en");
  const te = getDictionary("te");
  const hi = getDictionary("hi");

  const enLeaves = collectLeafPaths(en);
  const teLeaves = collectLeafPaths(te);
  const hiLeaves = collectLeafPaths(hi);

  const enPaths = enLeaves.map((entry) => entry.path);
  const tePaths = teLeaves.map((entry) => entry.path);
  const hiPaths = hiLeaves.map((entry) => entry.path);

  assert.deepEqual(tePaths, enPaths);
  assert.deepEqual(hiPaths, enPaths);

  for (const leaf of [...enLeaves, ...teLeaves, ...hiLeaves]) {
    if (leaf.type === "string") {
      assert.ok(
        String(leaf.value).trim().length > 0,
        `Empty translation value at path: ${leaf.path}`
      );
    } else if (leaf.type === "array") {
      assert.ok(leaf.length > 0, `Empty translation array at path: ${leaf.path}`);
    }
  }
});

test("Interpolation and localized formatters format INR, dates, weights, and order statuses accurately", () => {
  assert.equal(
    interpolate("Order #{id} total {amount}", { id: "ORD-123", amount: "₹650" }),
    "Order #ORD-123 total ₹650"
  );

  assert.match(formatLocalizedCurrency(650, "en"), /650/);
  assert.match(formatLocalizedCurrency(650, "te"), /650/);
  assert.match(formatLocalizedCurrency(650, "hi"), /650/);

  assert.equal(getLocalizedWeightLabel(250, "en"), "250 g");
  assert.equal(getLocalizedWeightLabel(250, "te"), "250 గ్రా");
  assert.equal(getLocalizedWeightLabel(1000, "hi"), "1 किलो");

  assert.equal(formatLocalizedDate("2026-10-15T10:30:00.000Z", "en").length > 0, true);
  assert.equal(formatLocalizedDate("invalid-date", "en"), "-");

  const teDict = getDictionary("te");
  const hiDict = getDictionary("hi");
  assert.equal(getLocalizedOrderStatusLabel("shipped", teDict), teDict.orders.statusShipped);
  assert.equal(getLocalizedOrderStatusLabel("delivered", hiDict), hiDict.orders.statusDelivered);
  assert.equal(getLocalizedPaymentStatusLabel("paid", teDict), teDict.orders.paymentPaid);
});

test("Product and category localization resolves explicit sf_translations and safely falls back without blanks", () => {
  const explicitProduct = {
    id: "prod-1",
    name: "Madugula Kaju Halwa 500g",
    description: "Traditional kaju halwa",
    sf_halwa_type: "kaju",
    sf_packaging: "gift",
    sf_translations: {
      te: {
        name: "ప్రత్యేక కాజు హల్వా 500గ్రా",
        description: "స్వచ్ఛమైన నెయ్యితో వండిన ప్రత్యేక కాజు హల్వా.",
      },
    },
  };

  const teContent = getLocalizedProductContent(explicitProduct, "te");
  assert.equal(teContent.name, "ప్రత్యేక కాజు హల్వా 500గ్రా");
  assert.equal(
    teContent.description,
    "స్వచ్ఛమైన నెయ్యితో వండిన ప్రత్యేక కాజు హల్వా."
  );
  assert.ok(teContent.ingredients.length > 0);
  assert.ok(teContent.packagingDetails.length > 0);
  assert.ok(teContent.shippingInfo.length > 0);

  // Missing Hindi explicit entry falls back cleanly to curated rules / base strings
  const hiContent = getLocalizedProductContent(explicitProduct, "hi");
  assert.ok(hiContent.name.includes("काजू हलवा"));
  assert.ok(hiContent.description.length > 0);

  // Unknown product with no translations falls back to base English strings, never blank
  const minimalProduct = {
    name: "Custom Festive Pack",
    description: "Limited batch sweet",
  };
  const fallbackTe = getLocalizedProductContent(minimalProduct, "te");
  assert.equal(fallbackTe.name, "Custom Festive Pack");
  assert.equal(fallbackTe.description, "Limited batch sweet");

  // Category translation prefers explicit sf_translations, then curated map, then original
  assert.equal(
    getLocalizedCategoryName("Kaju Halwa", "hi"),
    "काजू हलवा"
  );
  assert.equal(
    getLocalizedCategoryName("Festive Hampers", "te", {
      te: { name: "పండుగ హ్యాంపర్లు" },
    }),
    "పండుగ హ్యాంపర్లు"
  );
  assert.equal(
    getLocalizedCategoryName("Seasonal Specials", "te"),
    "Seasonal Specials"
  );

  assert.equal(getLocalizedHalwaType("organic_bellam", "hi"), "ऑर्गेनिक गुड़ हलवा");
  assert.equal(getLocalizedPackagingLabel("gift", "te"), "గిఫ్ట్ బాక్స్");
});

test("Layout, Header, Footer, Checkout, and API preserve state and wire global i18n cleanly", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /LanguageProvider/);
  assert.match(layout, /LANGUAGE_COOKIE_NAME/);

  const header = read("components/layout/Header.tsx");
  assert.match(header, /LanguageSelector/);
  assert.match(header, /useLanguage/);

  const footer = read("components/layout/SiteFooter.tsx");
  assert.match(footer, /LanguageSelector/);

  const checkout = read("app/checkout/page.tsx");
  assert.match(checkout, /useLanguage/);
  assert.match(checkout, /api\/razorpay\/order/);

  const languageProvider = read("components/i18n/LanguageProvider.tsx");
  assert.doesNotMatch(languageProvider, /useCart|clearCart/);

  const productsApi = read("app/api/products/route.ts");
  assert.match(productsApi, /sf_translations/);
  assert.match(productsApi, /isMissingSchemaColumnError/);
});
