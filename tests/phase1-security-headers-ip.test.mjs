import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_ORIGIN_VERIFY_HEADER,
  MIN_IP_HASH_SECRET_LENGTH,
  MIN_ORIGIN_VERIFY_SECRET_LENGTH,
  extractTrustedClientIp,
  getTrustedClientKey,
  hashIpForTelemetry,
  normalizeIpCandidate,
  resolveTrustedProxyTopology,
  verifyOriginSecretConstantTime,
} from "../lib/security-ip.ts";
import {
  DEFAULT_PRODUCTION_HSTS_MAX_AGE,
  THEME_PREPAINT_SCRIPT_HASH,
  THEME_PREPAINT_SCRIPT_SOURCE,
  buildContentSecurityPolicyReportOnly,
  buildGlobalSecurityHeaders,
  buildNextConfigHeaderRules,
  computeCspSha256Hash,
  isCspReportingActive,
} from "../lib/security-headers.ts";

const ROOT = process.cwd();
const TEST_ORIGIN_SECRET = "sf-test-origin-verify-secret-0123456789abcdef";
const TEST_IP_HMAC_SECRET_A = "sf-test-hmac-secret-alpha-0123456789abcdef";
const TEST_IP_HMAC_SECRET_B = "sf-test-hmac-secret-bravo-0123456789abcdef";

test("Phase 1 IP: normalizeIpCandidate validates IPv4/IPv6 and strips ports, brackets, and ::ffff: prefixes", () => {
  assert.equal(normalizeIpCandidate("203.0.113.42"), "203.0.113.42");
  assert.equal(normalizeIpCandidate("203.0.113.42:54321"), "203.0.113.42");
  assert.equal(normalizeIpCandidate("::ffff:198.51.100.7"), "198.51.100.7");
  assert.equal(normalizeIpCandidate("[2001:DB8::1]:443"), "2001:db8::1");
  assert.equal(normalizeIpCandidate("fe80::1%eth0"), "fe80::1");

  // Reject malformed / spoofing / multi-hop strings
  assert.equal(normalizeIpCandidate(""), null);
  assert.equal(normalizeIpCandidate("   "), null);
  assert.equal(normalizeIpCandidate("evil.example.com"), null);
  assert.equal(normalizeIpCandidate("1.2.3.4\r\nX-Injected: 1"), null);
  assert.equal(normalizeIpCandidate("999.999.999.999"), null);
  assert.equal(normalizeIpCandidate("1.2.3.4; DROP TABLE orders"), null);
  assert.equal(normalizeIpCandidate("1.1.1.1, 203.0.113.42"), null);
  assert.equal(normalizeIpCandidate("[2001:db8::1]:abc"), null);
  assert.equal(normalizeIpCandidate("203.0.113.42:notaport"), null);
});

test("Phase 1 IP: direct request with no verified proxy topology ('none') NEVER trusts any client-supplied IP headers", () => {
  const spoofedDirectReq = new Request("https://www.swamyfoods.co.in/api/shipping/quote", {
    headers: {
      "cf-connecting-ip": "198.51.100.5",
      "cf-ray": "8c1234567890abcd-MAA",
      "cf-ipcountry": "IN",
      "x-vercel-forwarded-for": "203.0.113.77",
      "x-vercel-ip-country": "IN",
      "x-real-ip": "203.0.113.88",
      "x-forwarded-for": "1.1.1.1, 203.0.113.99",
    },
  });

  const result = extractTrustedClientIp(spoofedDirectReq, { topology: "none" });
  assert.equal(result.ip, null);
  assert.equal(result.source, "none");
  assert.equal(result.country, null);
  assert.equal(result.topology, "none");
  assert.equal(result.verifiedOrigin, false);
  assert.equal(
    getTrustedClientKey(spoofedDirectReq, "safe-fallback", { topology: "none" }),
    "safe-fallback"
  );

  // Outside Vercel runtime (process.env.VERCEL !== "1"), default topology resolves to "none"
  const prevVercel = process.env.VERCEL;
  try {
    delete process.env.VERCEL;
    assert.equal(resolveTrustedProxyTopology(), "none");
    const defaultResult = extractTrustedClientIp(spoofedDirectReq);
    assert.equal(defaultResult.ip, null);
    assert.equal(defaultResult.source, "none");
  } finally {
    if (prevVercel !== undefined) process.env.VERCEL = prevVercel;
  }
});

test("Phase 1 IP: Vercel topology trusts ONLY single-value x-vercel-forwarded-for and ignores XFF, x-real-ip, and spoofed Cloudflare headers", () => {
  const vercelReqWithSpoofedHeaders = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "cf-connecting-ip": "198.51.100.5",
      "cf-ray": "8c1234567890abcd-MAA",
      "cf-ipcountry": "US",
      "x-real-ip": "198.51.100.9",
      "x-forwarded-for": "1.1.1.1, 8.8.8.8, 198.51.100.10",
      "x-vercel-forwarded-for": "203.0.113.77",
      "x-vercel-ip-country": "IN",
    },
  });

  const res = extractTrustedClientIp(vercelReqWithSpoofedHeaders, {
    topology: "vercel",
    trustCloudflare: false,
  });
  assert.equal(res.ip, "203.0.113.77");
  assert.equal(res.source, "x-vercel-forwarded-for");
  assert.equal(res.country, "IN");
  assert.equal(res.topology, "vercel");
  assert.equal(res.verifiedOrigin, true);

  // Even if x-real-ip and x-forwarded-for are present without x-vercel-forwarded-for,
  // Vercel topology MUST NOT fall back to x-real-ip or raw x-forwarded-for.
  const onlyXffAndRealIp = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "x-real-ip": "198.51.100.9",
      "x-forwarded-for": "1.1.1.1, 203.0.113.99",
    },
  });
  const noVercelHeader = extractTrustedClientIp(onlyXffAndRealIp, {
    topology: "vercel",
  });
  assert.equal(noVercelHeader.ip, null);
  assert.equal(noVercelHeader.source, "none");
  assert.equal(noVercelHeader.country, null);
  assert.equal(noVercelHeader.verifiedOrigin, false);
  assert.equal(
    getTrustedClientKey(onlyXffAndRealIp, "anonymous", { topology: "vercel" }),
    "anonymous"
  );
});

test("Phase 1 IP: topology 'vercel' returns verifiedOrigin: false when x-vercel-forwarded-for is missing or invalid", () => {
  const missingHeaderReq = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "x-vercel-ip-country": "IN",
    },
  });
  const missingRes = extractTrustedClientIp(missingHeaderReq, { topology: "vercel" });
  assert.equal(missingRes.ip, null);
  assert.equal(missingRes.source, "none");
  assert.equal(missingRes.country, null);
  assert.equal(missingRes.topology, "vercel");
  assert.equal(missingRes.verifiedOrigin, false);

  const invalidHeaderReq = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "x-vercel-forwarded-for": "not-an-ip-address",
      "x-vercel-ip-country": "IN",
    },
  });
  const invalidRes = extractTrustedClientIp(invalidHeaderReq, { topology: "vercel" });
  assert.equal(invalidRes.ip, null);
  assert.equal(invalidRes.source, "none");
  assert.equal(invalidRes.country, null);
  assert.equal(invalidRes.topology, "vercel");
  assert.equal(invalidRes.verifiedOrigin, false);
});

test("Phase 1 IP: rejects multi-hop / malformed proxy chains instead of guessing rightmost IP", () => {
  const multiHopVercel = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "x-vercel-forwarded-for": "1.1.1.1, 203.0.113.99",
    },
  });
  const multiRes = extractTrustedClientIp(multiHopVercel, { topology: "vercel" });
  assert.equal(multiRes.ip, null);
  assert.equal(multiRes.source, "none");
  assert.equal(multiRes.verifiedOrigin, false);

  const malformedChain = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "x-vercel-forwarded-for": "not-an-ip, 203.0.113.99",
      "x-forwarded-for": "garbage, 198.51.100.2",
    },
  });
  const badRes = extractTrustedClientIp(malformedChain, { topology: "vercel" });
  assert.equal(badRes.ip, null);
  assert.equal(badRes.source, "none");
  assert.equal(badRes.verifiedOrigin, false);
});

test("Phase 1 IP: Cloudflare-to-Vercel topology NEVER trusts cf-connecting-ip on cf-ray alone; requires verified origin secret", () => {
  // Scenario A: Attacker sends spoofed cf-connecting-ip + valid-looking cf-ray directly to *.vercel.app
  // without the origin-verification secret header
  const directBypassAttempt = new Request("https://swamyfoods.vercel.app/api/orders", {
    headers: {
      "cf-connecting-ip": "198.51.100.5",
      "cf-ray": "8c1234567890abcd-MAA",
      "cf-ipcountry": "IN",
      "x-vercel-forwarded-for": "203.0.113.250",
    },
  });

  const bypassWithoutHeader = extractTrustedClientIp(directBypassAttempt, {
    topology: "cloudflare-to-vercel",
    trustCloudflare: true,
    originVerifySecret: TEST_ORIGIN_SECRET,
  });
  assert.equal(bypassWithoutHeader.ip, null);
  assert.equal(bypassWithoutHeader.source, "none");
  assert.equal(bypassWithoutHeader.country, null);
  assert.equal(bypassWithoutHeader.verifiedOrigin, false);

  // Scenario B: Wrong origin secret header -> must fail closed (never trust cf-connecting-ip)
  const wrongSecretReq = new Request("https://swamyfoods.vercel.app/api/orders", {
    headers: {
      "cf-connecting-ip": "198.51.100.5",
      "cf-ray": "8c1234567890abcd-MAA",
      [DEFAULT_ORIGIN_VERIFY_HEADER]: "wrong-secret-value-0123456789abcdef012345",
      "x-vercel-forwarded-for": "172.70.1.10",
    },
  });
  const wrongSecretRes = extractTrustedClientIp(wrongSecretReq, {
    topology: "cloudflare-to-vercel",
    trustCloudflare: true,
    originVerifySecret: TEST_ORIGIN_SECRET,
  });
  assert.equal(wrongSecretRes.ip, null);
  assert.equal(wrongSecretRes.verifiedOrigin, false);

  // Scenario C: Origin secret configured as missing or too short (< 32 chars) -> must fail closed
  const weakSecretRes = extractTrustedClientIp(directBypassAttempt, {
    topology: "cloudflare-to-vercel",
    trustCloudflare: true,
    originVerifySecret: "short-secret",
  });
  assert.equal(weakSecretRes.ip, null);
  assert.equal(weakSecretRes.verifiedOrigin, false);

  // Scenario D: trustCloudflare is false (default) even if secret matches -> must NOT trust cf-connecting-ip
  const validHeaderReq = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "cf-connecting-ip": "198.51.100.5",
      "cf-ray": "8c1234567890abcd-MAA",
      "cf-ipcountry": "IN",
      [DEFAULT_ORIGIN_VERIFY_HEADER]: TEST_ORIGIN_SECRET,
      "x-vercel-forwarded-for": "172.70.1.10",
    },
  });
  const trustDisabledRes = extractTrustedClientIp(validHeaderReq, {
    topology: "cloudflare-to-vercel",
    trustCloudflare: false,
    originVerifySecret: TEST_ORIGIN_SECRET,
  });
  assert.equal(trustDisabledRes.ip, null);
  assert.equal(trustDisabledRes.verifiedOrigin, false);

  // Scenario E: ALL trust prerequisites satisfied (trustCloudflare + valid cf-ray + constant-time origin secret match)
  const verifiedCfRes = extractTrustedClientIp(validHeaderReq, {
    topology: "cloudflare-to-vercel",
    trustCloudflare: true,
    originVerifySecret: TEST_ORIGIN_SECRET,
  });
  assert.equal(verifiedCfRes.ip, "198.51.100.5");
  assert.equal(verifiedCfRes.source, "cf-connecting-ip");
  assert.equal(verifiedCfRes.country, "IN");
  assert.equal(verifiedCfRes.topology, "cloudflare-to-vercel");
  assert.equal(verifiedCfRes.verifiedOrigin, true);

  // Scenario F: Multi-hop value inside cf-connecting-ip is rejected and verifiedOrigin is false
  const multiHopCfReq = new Request("https://www.swamyfoods.co.in/api/orders", {
    headers: {
      "cf-connecting-ip": "198.51.100.5, 172.70.1.10",
      "cf-ray": "8c1234567890abcd-MAA",
      [DEFAULT_ORIGIN_VERIFY_HEADER]: TEST_ORIGIN_SECRET,
    },
  });
  const multiHopCfRes = extractTrustedClientIp(multiHopCfReq, {
    topology: "cloudflare-to-vercel",
    trustCloudflare: true,
    originVerifySecret: TEST_ORIGIN_SECRET,
  });
  assert.equal(multiHopCfRes.ip, null);
  assert.equal(multiHopCfRes.source, "none");
  assert.equal(multiHopCfRes.country, null);
  assert.equal(multiHopCfRes.verifiedOrigin, false);

  assert.equal(
    verifyOriginSecretConstantTime(TEST_ORIGIN_SECRET, TEST_ORIGIN_SECRET),
    true
  );
  assert.equal(
    verifyOriginSecretConstantTime("too-short", "too-short"),
    false
  );
  assert.equal(MIN_ORIGIN_VERIFY_SECRET_LENGTH, 32);
});

test("Phase 1 IP: hashIpForTelemetry uses keyed HMAC-SHA256 and fails closed when secret is missing or weak", () => {
  assert.equal(MIN_IP_HASH_SECRET_LENGTH, 32);

  // Fail closed without a strong server-side secret (NO hardcoded static salt fallback!)
  assert.equal(hashIpForTelemetry("203.0.113.42", undefined), null);
  assert.equal(hashIpForTelemetry("203.0.113.42", null), null);
  assert.equal(hashIpForTelemetry("203.0.113.42", ""), null);
  assert.equal(hashIpForTelemetry("203.0.113.42", "too-short-secret"), null);

  // Reject invalid IPs even with a strong secret
  assert.equal(hashIpForTelemetry("not-an-ip", TEST_IP_HMAC_SECRET_A), null);
  assert.equal(hashIpForTelemetry(null, TEST_IP_HMAC_SECRET_A), null);

  // Deterministic normalization + keyed HMAC behavior
  const h1 = hashIpForTelemetry("203.0.113.42", TEST_IP_HMAC_SECRET_A);
  const h2 = hashIpForTelemetry("::ffff:203.0.113.42", TEST_IP_HMAC_SECRET_A);
  const hDiffKey = hashIpForTelemetry("203.0.113.42", TEST_IP_HMAC_SECRET_B);
  assert.ok(h1);
  assert.equal(h1, h2);
  assert.equal(h1.length, 32);
  assert.ok(!h1.includes("203.0.113.42"));
  assert.notEqual(h1, hDiffKey);
});

test("Phase 1 Headers: THEME_PREPAINT_SCRIPT_SOURCE matches ThemeProvider.tsx byte-for-byte", () => {
  const themeProviderSrc = fs.readFileSync(
    path.join(ROOT, "components/theme/ThemeProvider.tsx"),
    "utf8"
  );
  const match = themeProviderSrc.match(
    /export const THEME_PREPAINT_SCRIPT = `([\s\S]*?)`;/
  );
  assert.ok(match, "THEME_PREPAINT_SCRIPT export must exist in ThemeProvider.tsx");
  assert.equal(THEME_PREPAINT_SCRIPT_SOURCE, match[1]);
  assert.equal(
    THEME_PREPAINT_SCRIPT_HASH,
    computeCspSha256Hash(match[1])
  );
});

test("Phase 1 Headers: emits CSP-Report-Only (NEVER enforcing CSP), conservative HSTS without includeSubDomains, and honest reporting status", () => {
  const devHeaders = buildGlobalSecurityHeaders({
    isProduction: false,
    isDevelopment: true,
  });
  const prodHeaders = buildGlobalSecurityHeaders({
    isProduction: true,
    isDevelopment: false,
  });

  // Strict Phase 1 requirement: NEVER emit enforcing Content-Security-Policy
  assert.equal(
    devHeaders.some((h) => h.key.toLowerCase() === "content-security-policy"),
    false
  );
  assert.equal(
    prodHeaders.some((h) => h.key.toLowerCase() === "content-security-policy"),
    false
  );

  // Centralized CSP reporting must honestly report inactive by default
  assert.equal(isCspReportingActive(), false);
  assert.equal(isCspReportingActive({ cspReportUri: "//evil.example/csp" }), false);
  assert.equal(isCspReportingActive({ cspReportUri: "/api/csp; script-src *" }), false);
  assert.equal(isCspReportingActive({ cspReportUri: "/api/csp-report" }), true);

  const prodMap = new Map(prodHeaders.map((h) => [h.key, h.value]));
  assert.equal(prodMap.get("X-Content-Type-Options"), "nosniff");
  assert.equal(prodMap.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.equal(prodMap.get("X-Frame-Options"), "DENY");

  // Conservative HSTS: NO includeSubDomains and NO preload by default
  const hsts = prodMap.get("Strict-Transport-Security") || "";
  assert.equal(hsts, `max-age=${DEFAULT_PRODUCTION_HSTS_MAX_AGE}`);
  assert.ok(!hsts.includes("includeSubDomains"));
  assert.ok(!hsts.includes("preload"));

  assert.ok(
    prodMap.get("Permissions-Policy")?.includes('payment=(self "https://checkout.razorpay.com")'),
    "Permissions-Policy must preserve Razorpay checkout payment support"
  );
  assert.ok(
    prodMap.get("Permissions-Policy")?.includes("geolocation=(self)"),
    "Permissions-Policy must block third-party geolocation without breaking first-party check-in"
  );

  // Dev/Preview omits X-Frame-Options and HSTS so local dev and preview embeds never break
  const devMap = new Map(devHeaders.map((h) => [h.key, h.value]));
  assert.equal(devMap.has("X-Frame-Options"), false);
  assert.equal(devMap.has("Strict-Transport-Security"), false);

  const csp = prodMap.get("Content-Security-Policy-Report-Only") || "";
  assert.ok(csp.includes(THEME_PREPAINT_SCRIPT_HASH));
  assert.ok(csp.includes("https://checkout.razorpay.com"));
  assert.ok(csp.includes("https://api.razorpay.com"));
  assert.ok(csp.includes("https://accounts.google.com"));
  assert.ok(csp.includes("https://*.supabase.co"));
  assert.ok(csp.includes("wss://*.supabase.co"));
  assert.ok(csp.includes("https://www.youtube-nocookie.com"));
  assert.ok(csp.includes("https://player.vimeo.com"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(csp.includes("upgrade-insecure-requests"));
  assert.ok(!csp.includes("report-uri "), "No fake report-uri should be emitted when cspReportUri is unset");
  assert.ok(!csp.includes("'unsafe-eval'"), "Production CSP-Report-Only must not allow unsafe-eval");

  const devCsp = buildContentSecurityPolicyReportOnly({
    isProduction: false,
    isDevelopment: true,
  });
  assert.ok(devCsp.includes("https://*.aistudio.google.com"));
  assert.ok(!devCsp.includes("upgrade-insecure-requests"));
});

test("Phase 1 Headers: next.config.ts applies global + stricter /invoice/:path* headers and disables X-Powered-By", () => {
  const rules = buildNextConfigHeaderRules({ isProduction: true, isDevelopment: false });
  assert.equal(rules.length, 2);
  assert.equal(rules[0].source, "/:path*");
  assert.equal(rules[1].source, "/invoice/:path*");

  const invoiceMap = new Map(rules[1].headers.map((h) => [h.key, h.value]));
  assert.equal(invoiceMap.get("Referrer-Policy"), "no-referrer");
  assert.equal(invoiceMap.get("X-Robots-Tag"), "noindex, nofollow");
  assert.equal(invoiceMap.get("Cache-Control"), "private, no-store, max-age=0");

  const nextConfigSrc = fs.readFileSync(path.join(ROOT, "next.config.ts"), "utf8");
  assert.ok(nextConfigSrc.includes("poweredByHeader: false"));
  assert.ok(nextConfigSrc.includes("buildNextConfigHeaderRules"));
  assert.ok(nextConfigSrc.includes('output: "standalone"'));
});

test("Phase 1 Patch: package.json uses patched Next.js 16.4.6 without introducing Phase 3 vendor deps or unapproved env vars", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.dependencies.next, "16.4.6");
  assert.equal(pkg.devDependencies["eslint-config-next"], "16.4.6");
  // Strict scope check: Upstash Redis must NOT be installed in Phase 1
  assert.equal(pkg.dependencies["@upstash/redis"], undefined);
  assert.equal(pkg.dependencies["@upstash/ratelimit"], undefined);

  // Confirm lib/security-ip.ts does NOT read any new unapproved environment variables
  const securityIpSrc = fs.readFileSync(path.join(ROOT, "lib/security-ip.ts"), "utf8");
  const envRefs = [...securityIpSrc.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map(
    (m) => m[1]
  );
  const uniqueEnvRefs = [...new Set(envRefs)].sort();
  assert.deepEqual(uniqueEnvRefs, ["TRUST_CLOUDFLARE_PROXY", "VERCEL"]);
});
