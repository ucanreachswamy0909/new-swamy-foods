import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { THEME_PREPAINT_SCRIPT_SOURCE } from "../lib/security-headers.ts";

const ROOT = process.cwd();

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function collectAdminPages(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectAdminPages(full));
    } else if (entry.isFile() && entry.name === "page.tsx") {
      results.push(path.relative(ROOT, full));
    }
  }
  return results.sort();
}

function runPrepaintScript({ storage = {}, prefersDark = false } = {}) {
  const classes = new Set();
  const rootEl = {
    classList: {
      toggle(name, force) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    dataset: {},
    style: {},
  };

  const sandbox = {
    localStorage: {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(storage, key)
          ? storage[key]
          : null;
      },
    },
    document: { documentElement: rootEl },
    window: {
      matchMedia: () => ({ matches: prefersDark }),
    },
  };

  vm.runInNewContext(THEME_PREPAINT_SCRIPT_SOURCE, sandbox);
  return {
    isDark: classes.has("dark"),
    isSwamyDark: classes.has("swamy-dark"),
    dataTheme: rootEl.dataset.theme,
    colorScheme: rootEl.style.colorScheme,
  };
}

test("AdminThemeSwitcher component implements accessible toolbar and drawer variants backed by useTheme", () => {
  const src = readRepoFile("components/admin/AdminThemeSwitcher.tsx");
  assert.match(src, /import\s+\{[^}]*useTheme[^}]*\}\s+from\s+"@\/components\/theme\/ThemeProvider"/);
  assert.match(src, /role="group"/);
  assert.match(src, /aria-label="Theme mode"/);
  assert.match(src, /aria-pressed=\{active\}/);
  assert.match(src, /data-admin-theme-switcher="toolbar"/);
  assert.match(src, /data-admin-theme-switcher="drawer"/);
  assert.match(src, /setTheme\(opt\.value\)/);
});

test("AdminNavBar mounts AdminThemeSwitcher globally across the Admin shell layout", () => {
  const layoutSrc = readRepoFile("app/admin/layout.tsx");
  const navSrc = readRepoFile("components/admin/AdminNavBar.tsx");

  assert.match(layoutSrc, /<AdminNavBar\b/);
  assert.match(navSrc, /import AdminThemeSwitcher from "@\/components\/admin\/AdminThemeSwitcher"/);
  assert.match(navSrc, /<AdminThemeSwitcher\s+variant="toolbar"\s*\/>/);
  assert.match(navSrc, /<AdminThemeSwitcher\s+variant="drawer"\s*\/>/);
});

test("ThemeProvider unifies primary, account, storefront, and legacy admin localStorage keys", () => {
  const providerSrc = readRepoFile("components/theme/ThemeProvider.tsx");
  const requiredKeys = [
    "swamy-foods-theme",
    "swamy-foods-home-theme",
    "swamy-customer-account-theme",
    "swamy-admin-orders-theme",
    "swamy-admin-shipping-theme",
    "sf-product-admin-theme",
  ];

  for (const key of requiredKeys) {
    assert.ok(
      providerSrc.includes(`"${key}"`),
      `ThemeProvider must handle localStorage key "${key}"`
    );
  }

  assert.match(providerSrc, /window\.addEventListener\("storage",\s*handleStorage\)/);
  assert.match(providerSrc, /root\.classList\.toggle\("dark",\s*dark\)/);
  assert.match(providerSrc, /root\.dataset\.theme\s*=\s*theme/);
  assert.match(providerSrc, /root\.style\.colorScheme\s*=\s*theme/);
});

test("Pre-paint theme script honors swamy-foods-theme, account page key, and OS preference without flash", () => {
  const fromPrimary = runPrepaintScript({
    storage: { "swamy-foods-theme": "dark" },
    prefersDark: false,
  });
  assert.deepEqual(fromPrimary, {
    isDark: true,
    isSwamyDark: true,
    dataTheme: "dark",
    colorScheme: "dark",
  });

  const fromAccountKey = runPrepaintScript({
    storage: { "swamy-customer-account-theme": "dark" },
    prefersDark: false,
  });
  assert.deepEqual(fromAccountKey, {
    isDark: true,
    isSwamyDark: true,
    dataTheme: "dark",
    colorScheme: "dark",
  });

  const primaryOverridesAccount = runPrepaintScript({
    storage: {
      "swamy-foods-theme": "light",
      "swamy-customer-account-theme": "dark",
    },
    prefersDark: true,
  });
  assert.deepEqual(primaryOverridesAccount, {
    isDark: false,
    isSwamyDark: false,
    dataTheme: "light",
    colorScheme: "light",
  });

  const osFallback = runPrepaintScript({
    storage: {},
    prefersDark: true,
  });
  assert.deepEqual(osFallback, {
    isDark: true,
    isSwamyDark: true,
    dataTheme: "dark",
    colorScheme: "dark",
  });
});

test("Account page and previously isolated admin pages delegate theme state to global useTheme()", () => {
  const unifiedFiles = [
    { file: "app/account/page.tsx", forbiddenKey: "swamy-customer-account-theme" },
    { file: "app/admin/orders/page.tsx", forbiddenKey: "swamy-admin-orders-theme" },
    { file: "app/admin/shipping/page.tsx", forbiddenKey: "swamy-admin-shipping-theme" },
    { file: "app/admin/products/page.tsx", forbiddenKey: "sf-product-admin-theme" },
  ];

  for (const { file, forbiddenKey } of unifiedFiles) {
    const src = readRepoFile(file);
    assert.match(
      src,
      /import\s+\{[^}]*useTheme[^}]*\}\s+from\s+"@\/components\/theme\/ThemeProvider"/,
      `${file} should import useTheme from ThemeProvider`
    );
    assert.ok(
      !src.includes(forbiddenKey),
      `${file} should not manage isolated localStorage key "${forbiddenKey}" directly`
    );
  }
});

test("Every administrative page and shared admin panel supports both light and dark themes", () => {
  const adminPages = collectAdminPages(path.join(ROOT, "app/admin"));
  assert.ok(
    adminPages.length >= 16,
    `Expected at least 16 admin pages, found ${adminPages.length}`
  );

  const targets = [
    ...adminPages,
    "components/admin/AdminCommissionsSettlementsPanel.tsx",
    "components/admin/HalwaBookCmsPanel.tsx",
  ];

  for (const relPath of targets) {
    const src = readRepoFile(relPath);
    const hasTailwindDark = /\bdark:/.test(src);
    const usesThemeHook = /\buseTheme\s*\(/.test(src);
    assert.ok(
      hasTailwindDark || usesThemeHook,
      `${relPath} must support dark mode via Tailwind dark:* utilities or useTheme()`
    );
  }

  // Homepage CMS & Halwa Book CMS must also provide light mode defaults (not hardcoded dark-only)
  for (const cmsFile of [
    "app/admin/homepage/page.tsx",
    "components/admin/HalwaBookCmsPanel.tsx",
  ]) {
    const src = readRepoFile(cmsFile);
    assert.match(src, /\bbg-white\b/, `${cmsFile} must provide light-mode card surfaces`);
    assert.match(src, /\bdark:bg-/, `${cmsFile} must pair dark-mode card surfaces`);
  }
});
