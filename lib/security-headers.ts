import { createHash } from "node:crypto";

export type SecurityHeaderEntry = {
  key: string;
  value: string;
};

export type NextHeaderRule = {
  source: string;
  headers: SecurityHeaderEntry[];
};

export type SecurityHeadersOptions = {
  /**
   * True strictly for live Production deployments (e.g., `process.env.VERCEL_ENV === "production"`).
   * Enables conservative HSTS (no `includeSubDomains` by default), `X-Frame-Options: DENY`,
   * `frame-ancestors 'none'`, and `upgrade-insecure-requests`.
   * Kept false in local development and preview iframes so preview embedding never breaks.
   */
  isProduction?: boolean;
  /**
   * True during local `next dev` so CSP-Report-Only does not spam false reports on dev Fast Refresh.
   */
  isDevelopment?: boolean;
  /**
   * Optional same-origin CSP violation report endpoint URI (must be a clean relative path
   * like `/api/csp-report`).
   *
   * IMPORTANT: Left unset by default in Phase 1. Centralized CSP violation reporting is
   * NOT active unless an approved collector endpoint is explicitly configured here;
   * violations are observable only in local browser DevTools Console until then.
   */
  cspReportUri?: string | null;
  /**
   * HSTS `max-age` in seconds for Production deployments.
   * Defaults to `86400` (24 hours) for safe initial rollout and rollback window before
   * ramping up to `31536000` (1 year) after live verification.
   */
  hstsMaxAge?: number;
  /**
   * Whether to append `; includeSubDomains` to `Strict-Transport-Security`.
   * Defaults to `false` — MUST NOT be enabled until every subdomain under
   * `swamyfoods.co.in` is independently verified to serve valid HTTPS.
   */
  includeHstsSubDomains?: boolean;
};

/** Safe initial Production HSTS max-age (24 hours) until live HTTPS & subdomain verification completes. */
export const DEFAULT_PRODUCTION_HSTS_MAX_AGE = 86400;

/**
 * Exact copy of `THEME_PREPAINT_SCRIPT` from `components/theme/ThemeProvider.tsx`.
 * Kept pure (no `"use client"` React import) so `next.config.ts` can load this module cleanly.
 * Verified byte-for-byte against `ThemeProvider.tsx` by automated security tests.
 */
export const THEME_PREPAINT_SCRIPT_SOURCE = `(function(){try{var k='swamy-foods-theme';var s=localStorage.getItem(k)||localStorage.getItem('swamy-foods-home-theme')||localStorage.getItem('swamy-customer-account-theme');var t=(s==='dark'||s==='light')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');var r=document.documentElement;var d=t==='dark';r.classList.toggle('dark',d);r.classList.toggle('swamy-dark',d);r.dataset.theme=t;r.style.colorScheme=t;}catch(e){}})();`;

/**
 * Computes the CSP `'sha256-...'` source expression for an inline script body.
 */
export function computeCspSha256Hash(scriptBody: string): string {
  const digest = createHash("sha256").update(scriptBody, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

export const THEME_PREPAINT_SCRIPT_HASH = computeCspSha256Hash(
  THEME_PREPAINT_SCRIPT_SOURCE
);

/**
 * Validates an optional relative CSP report endpoint path to prevent directive injection.
 * Only clean single-leading-slash relative paths are accepted (never protocol-relative `//` or whitespace).
 */
function sanitizeCspReportUri(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (!/^\/[a-zA-Z0-9/_-]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Honestly reports whether centralized CSP violation collection is active for the given options.
 * Returns `false` by default in Phase 1 (no reporting endpoint invented or configured yet).
 */
export function isCspReportingActive(
  options: SecurityHeadersOptions = {}
): boolean {
  return sanitizeCspReportUri(options.cspReportUri) !== null;
}

/**
 * Builds the Phase 1 Content-Security-Policy-Report-Only directive string.
 *
 * IMPORTANT:
 * - Phase 1 strictly emits `Content-Security-Policy-Report-Only` (observation only, zero blocking).
 * - `'unsafe-inline'` remains present in `script-src` and `style-src` during Phase 1 Report-Only
 *   because Next.js 16 App Router emits inline RSC/hydration scripts (`self.__next_f.push(...)`)
 *   and React/Tailwind inline styles; migrating `script-src` to per-request nonces / `'strict-dynamic'`
 *   is deferred to Phase 6 after staging validation.
 * - `THEME_PREPAINT_SCRIPT_HASH` is computed and included now for drift-checked parity with
 *   `ThemeProvider.tsx`, though browsers ignore `'unsafe-inline'` only when a hash/nonce is paired
 *   with strict enforcement in later phases (note: per CSP3, presence of a hash in `script-src`
 *   causes modern browsers to ignore `'unsafe-inline'` in Report-Only console logs for non-matching
 *   inline scripts — which intentionally helps surface Next.js inline chunks during Report-Only audit
 *   without blocking anything!).
 * - Explicitly allows all verified SWAMY FOODS integrations:
 *   Razorpay Checkout, Supabase Auth/Realtime/Storage, Google OAuth, YouTube/Vimeo video reviews,
 *   local `next/font/local` fonts, and Cloudflare Turnstile (ready for future opt-in).
 */
export function buildContentSecurityPolicyReportOnly(
  options: SecurityHeadersOptions = {}
): string {
  const isProduction =
    options.isProduction ?? process.env.VERCEL_ENV === "production";
  const isDevelopment =
    options.isDevelopment ?? process.env.NODE_ENV === "development";

  const scriptSources = [
    "'self'",
    "'unsafe-inline'",
    THEME_PREPAINT_SCRIPT_HASH,
    "https://checkout.razorpay.com",
    "https://challenges.cloudflare.com",
  ];
  if (isDevelopment) {
    scriptSources.push("'unsafe-eval'");
  }

  const frameAncestors = isProduction
    ? ["'none'"]
    : [
        "'self'",
        "https://*.aistudio.google.com",
        "https://*.googleusercontent.com",
      ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self' https://api.razorpay.com https://checkout.razorpay.com https://accounts.google.com",
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com",
    "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://www.youtube-nocookie.com https://player.vimeo.com https://*.supabase.co https://challenges.cloudflare.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `frame-ancestors ${frameAncestors.join(" ")}`,
  ];

  if (isProduction) {
    directives.push("upgrade-insecure-requests");
  }

  const reportUri = sanitizeCspReportUri(options.cspReportUri);
  if (reportUri) {
    directives.push(`report-uri ${reportUri}`);
  }

  return directives.join("; ");
}

function buildHstsValue(options: SecurityHeadersOptions): string {
  const rawMaxAge = options.hstsMaxAge ?? DEFAULT_PRODUCTION_HSTS_MAX_AGE;
  const maxAge =
    Number.isInteger(rawMaxAge) && rawMaxAge >= 0
      ? rawMaxAge
      : DEFAULT_PRODUCTION_HSTS_MAX_AGE;
  return options.includeHstsSubDomains === true
    ? `max-age=${maxAge}; includeSubDomains`
    : `max-age=${maxAge}`;
}

/**
 * Builds the Phase 1 global HTTP security headers array.
 *
 * Zero-breaking-changes guarantees:
 * - Never emits an enforcing `Content-Security-Policy` in Phase 1 (Report-Only only).
 * - Omits `includeSubDomains` and `preload` from HSTS by default until all subdomains of
 *   `swamyfoods.co.in` are verified HTTPS; starts with a safe 24-hour (`max-age=86400`) window.
 * - Preserves `payment=(self "https://checkout.razorpay.com")` for Razorpay Checkout.
 * - Preserves `geolocation=(self)` so existing Seller optional check-in is not disrupted
 *   while blocking third-party iframes from requesting geolocation.
 * - Applies `X-Frame-Options: DENY` and HSTS strictly in Vercel Production so local dev
 *   and embedded preview iframes continue working normally.
 */
export function buildGlobalSecurityHeaders(
  options: SecurityHeadersOptions = {}
): SecurityHeaderEntry[] {
  const isProduction =
    options.isProduction ?? process.env.VERCEL_ENV === "production";

  const headers: SecurityHeaderEntry[] = [
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
    },
    {
      key: "Permissions-Policy",
      value:
        'camera=(), microphone=(), geolocation=(self), payment=(self "https://checkout.razorpay.com"), usb=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=()',
    },
    {
      key: "X-DNS-Prefetch-Control",
      value: "on",
    },
    {
      key: "Content-Security-Policy-Report-Only",
      value: buildContentSecurityPolicyReportOnly(options),
    },
  ];

  if (isProduction) {
    headers.push(
      {
        key: "Strict-Transport-Security",
        value: buildHstsValue(options),
      },
      {
        key: "X-Frame-Options",
        value: "DENY",
      }
    );
  }

  return headers;
}

/**
 * Builds the complete `headers()` rule array for `next.config.ts`.
 * - Applies global baseline + CSP-Report-Only to all routes (`/:path*`).
 * - Applies stricter non-caching, no-referrer, noindex headers to `/invoice/:path*`
 *   so signed `?token=` invoice URLs do not leak via Referer, search crawlers, or shared caches.
 * - Never alters request bodies, authentication, or Razorpay/shipping webhook behavior.
 */
export function buildNextConfigHeaderRules(
  options: SecurityHeadersOptions = {}
): NextHeaderRule[] {
  return [
    {
      source: "/:path*",
      headers: buildGlobalSecurityHeaders(options),
    },
    {
      source: "/invoice/:path*",
      headers: [
        {
          key: "Referrer-Policy",
          value: "no-referrer",
        },
        {
          key: "X-Robots-Tag",
          value: "noindex, nofollow",
        },
        {
          key: "Cache-Control",
          value: "private, no-store, max-age=0",
        },
      ],
    },
  ];
}
