import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Ensure Supabase admin env vars are absent for unconfigured fail-closed checks
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    if (specifier.startsWith("@/")) {
      const base = path.join(ROOT, specifier.slice(2));
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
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
        path.join(base, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

function walkSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      ["node_modules", ".next", ".git", ".aistudio", "dist", "public", "tests"].includes(
        entry.name
      )
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function resolveRelativeImport(fromFile, spec) {
  let base;
  if (spec.startsWith("@/")) {
    base = path.join(ROOT, spec.slice(2));
  } else if (spec.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.normalize(candidate);
    }
  }
  return null;
}

test("1. Zero 'use client' components import lib/supabase-admin.ts directly or transitively", () => {
  const files = walkSourceFiles(ROOT);
  const importsMap = new Map();
  const useClientFiles = [];

  for (const file of files) {
    const norm = path.normalize(file);
    const src = fs.readFileSync(norm, "utf8");
    if (/^\s*["']use client["']\s*;?/m.test(src)) {
      useClientFiles.push(norm);
    }
    const deps = [];
    const re =
      /(?:^|\n)\s*import\s+(?!type\s)[\s\S]*?from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const resolved = resolveRelativeImport(norm, m[1] || m[2]);
      if (resolved) deps.push(resolved);
    }
    importsMap.set(norm, deps);
  }

  const adminTarget = path.normalize(path.join(ROOT, "lib/supabase-admin.ts"));
  const leaks = [];

  for (const clientFile of useClientFiles) {
    const visited = new Set();
    const queue = [[clientFile, [path.relative(ROOT, clientFile)]]];
    while (queue.length > 0) {
      const [cur, chain] = queue.shift();
      if (visited.has(cur)) continue;
      visited.add(cur);
      if (cur === adminTarget) {
        leaks.push(chain.join(" -> "));
        continue;
      }
      for (const next of importsMap.get(cur) || []) {
        if (!visited.has(next)) {
          queue.push([next, [...chain, path.relative(ROOT, next)]]);
        }
      }
    }
  }

  assert.deepEqual(
    leaks,
    [],
    `Client components must never import lib/supabase-admin.ts transitively: ${leaks.join("; ")}`
  );
});

test("2. lib/supabase-admin.ts enforces browser runtime guard and lib/supabase.ts preserves key fallback", () => {
  const adminSrc = fs.readFileSync(path.join(ROOT, "lib/supabase-admin.ts"), "utf8");
  assert.match(adminSrc, /typeof window !== "undefined"/);
  assert.match(adminSrc, /throw new Error\(/);

  const clientSrc = fs.readFileSync(path.join(ROOT, "lib/supabase.ts"), "utf8");
  assert.match(clientSrc, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  assert.match(clientSrc, /NEXT_PUBLIC_SUPABASE_ANON_KEY/);
});

test("3. lib/sf-admin-auth.ts fails closed with HTTP 503 before touching placeholder client", async () => {
  const sfAdminAuth = await import("@/lib/sf-admin-auth");
  const fakeReq = new Request("https://swamyfoods.co.in/api/admin/test", {
    headers: { Authorization: "Bearer fake-token" },
  });

  const verified = await sfAdminAuth.getVerifiedUser(fakeReq);
  assert.equal(verified.user, null);
  assert.equal(verified.status, 503);

  const admin = await sfAdminAuth.requireAdmin(fakeReq);
  assert.equal(admin.user, null);
  assert.equal(admin.status, 503);

  const partner = await sfAdminAuth.requireBusinessPartner(fakeReq);
  assert.equal(partner.user, null);
  assert.equal(partner.status, 503);

  const partnerRec = await sfAdminAuth.verifyApprovedPartnerRecord("user-1");
  assert.equal(partnerRec.ok, false);
  assert.equal(partnerRec.status, 503);

  const approvedPartner = await sfAdminAuth.requireApprovedBusinessPartner(fakeReq);
  assert.equal(approvedPartner.user, null);
  assert.equal(approvedPartner.status, 503);

  const role = await sfAdminAuth.getRole("user-1");
  assert.equal(role, null);
});

test("4. All 24 hardened sensitive API routes return HTTP 503 without calling placeholder client", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async (...args) => {
    fetchCalls += 1;
    return originalFetch(...args);
  };

  try {
    const cases = [
      { route: "@/app/api/admin/coupons/route", methods: ["GET", "POST", "PATCH", "DELETE"] },
      { route: "@/app/api/admin/reviews/route", methods: ["GET", "PATCH"] },
      { route: "@/app/api/admin/categories/route", methods: ["GET", "POST", "PATCH"] },
      { route: "@/app/api/seller/categories/route", methods: ["GET"] },
      { route: "@/app/api/reviews/route", methods: ["GET", "POST"] },
      { route: "@/app/api/analytics/event/route", methods: ["POST"] },
      { route: "@/app/api/location/check-in/route", methods: ["POST"] },
      { route: "@/app/api/products/route", methods: ["POST", "PATCH", "DELETE"] },
      { route: "@/app/api/admin/analytics/route", methods: ["GET"] },
      { route: "@/app/api/admin/controls/route", methods: ["GET", "PATCH"] },
      { route: "@/app/api/admin/halwa-book/route", methods: ["GET", "PUT", "POST"] },
      { route: "@/app/api/admin/marketplace-controls/route", methods: ["GET", "PATCH"] },
      { route: "@/app/api/admin/shipping/route", methods: ["GET", "PUT", "POST", "PATCH", "DELETE"] },
      { route: "@/app/api/admin/whatsapp/route", methods: ["GET", "PATCH", "POST"] },
      { route: "@/app/api/auth/whatsapp-events/route", methods: ["POST"] },
      { route: "@/app/api/auth/login/mobile-password/route", methods: ["POST"] },
      { route: "@/app/api/auth/login/otp/route", methods: ["POST"] },
      { route: "@/app/api/auth/forgot-password/whatsapp/route", methods: ["POST"] },
      { route: "@/app/api/admin/referrals/route", methods: ["GET", "PATCH", "POST"] },
      { route: "@/app/api/referrals/me/route", methods: ["GET", "PATCH"] },
      { route: "@/app/api/referrals/attribute/route", methods: ["GET", "POST"] },
      { route: "@/app/api/referrals/lifecycle/route", methods: ["POST"] },
      { route: "@/app/api/referrals/wallet/release-reservation/route", methods: ["POST"] },
    ];

    for (const c of cases) {
      const mod = await import(c.route);
      for (const method of c.methods) {
        const req = new Request("https://swamyfoods.co.in/api/test", {
          method,
          headers: {
            Authorization: "Bearer fake-token",
            "Content-Type": "application/json",
          },
          body: method === "GET" ? undefined : JSON.stringify({}),
        });
        const res = await mod[method](req);
        assert.equal(
          res.status,
          503,
          `${c.route} [${method}] expected HTTP 503 when unconfigured, got ${res.status}`
        );
      }
    }

    // Also verify dynamic route app/api/invoice/[id]/pdf/route.ts
    const invoicePdfRoute = await import("@/app/api/invoice/[id]/pdf/route");
    const pdfRes = await invoicePdfRoute.GET(
      new Request("https://swamyfoods.co.in/api/invoice/ord-1/pdf", {
        headers: { Authorization: "Bearer fake-token" },
      }),
      { params: Promise.resolve({ id: "ord-1" }) }
    );
    assert.equal(pdfRes.status, 503);

    // Also verify products GET ?trash=true returns 503 while public GET returns 200 [] without calling fetch
    const productsRoute = await import("@/app/api/products/route");
    const trashRes = await productsRoute.GET(
      new Request("https://swamyfoods.co.in/api/products?trash=true", {
        headers: { Authorization: "Bearer fake-token" },
      })
    );
    assert.equal(trashRes.status, 503);

    const publicProdRes = await productsRoute.GET(
      new Request("https://swamyfoods.co.in/api/products")
    );
    assert.equal(publicProdRes.status, 200);

    assert.equal(
      fetchCalls,
      0,
      `Expected 0 outbound/placeholder fetch calls when Supabase admin is unconfigured, saw ${fetchCalls}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
