/**
 * In-memory sliding-window rate limiter for Next.js Node.js API routes.
 *
 * Security & Serverless Limitations (SF-SEC-004):
 * - Extracts client IP strictly via `lib/security-ip.ts` (never trusts client-spoofable
 *   leftmost `X-Forwarded-For` or `X-Real-IP`, and never hashes raw unverified Bearer tokens).
 * - Authenticated callers should be keyed using server-verified Supabase `user.id`
 *   via `buildAuthenticatedRateLimitKey()`.
 * - In-memory buckets are per Vercel serverless instance and ephemeral (NOT global limits).
 *   Distributed global enforcement is deferred to Phase 3 (Upstash Redis).
 * - OPTION A (Missing Trusted IP on Customer-Critical Routes):
 *   When a trusted client IP is unavailable (`ip === null`) on an anonymous request,
 *   the default `unverifiedPolicy: "fail-open"` allows the request so legitimate customers
 *   are never locked out in a shared `"anonymous"` bucket, and emits a throttled structured
 *   `SF_TRUSTED_IP_MISSING` JSON log in Production.
 *   IMPORTANT: `fail-open` provides ZERO application-level rate-limit protection during
 *   missing trusted-IP conditions. Vercel Runtime Logs capture `SF_TRUSTED_IP_MISSING`
 *   events but do NOT automatically send external alerts (external alerting is a separate
 *   infrastructure task).
 */

import {
  extractTrustedClientIp,
  type ExtractTrustedIpOptions,
  type TrustedProxyTopology,
} from "@/lib/security-ip";

export const UNVERIFIED_IP_SENTINEL = "__unverified_ip__";
export const MAX_RATE_LIMIT_BUCKETS = 20_000;
const MISSING_IP_LOG_WINDOW_MS = 60_000;

export type UnverifiedIpPolicy = "fail-open" | "aggregate";

type Bucket = {
  timestamps: number[];
};

const buckets = new Map<string, Bucket>();
let lastPruneAt = 0;

type MissingIpLogState = {
  lastLoggedAt: number;
  suppressedCount: number;
};

const missingIpLogState = new Map<string, MissingIpLogState>();

function pruneOldBuckets(nowMs: number, maxWindowMs: number) {
  if (
    lastPruneAt > 0 &&
    nowMs >= lastPruneAt &&
    nowMs - lastPruneAt < 60_000 &&
    buckets.size < MAX_RATE_LIMIT_BUCKETS
  ) {
    return;
  }
  lastPruneAt = nowMs;
  for (const [key, bucket] of buckets.entries()) {
    const filtered = bucket.timestamps.filter((ts) => nowMs - ts < maxWindowMs);
    if (filtered.length === 0) {
      buckets.delete(key);
    } else {
      bucket.timestamps = filtered;
    }
  }

  // Hard cap protection against unbounded memory growth under key spray
  if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const excess = buckets.size - MAX_RATE_LIMIT_BUCKETS + 1;
    let removed = 0;
    for (const oldestKey of buckets.keys()) {
      buckets.delete(oldestKey);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function isProductionRuntime(): boolean {
  return process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
}

function emitMissingTrustedIpLog(params: {
  routePrefix: string;
  policyApplied: UnverifiedIpPolicy;
  topology: TrustedProxyTopology;
  hasVercelForwardedFor: boolean;
  hasCfRay: boolean;
  nowMs: number;
}): void {
  const stateKey = `${params.routePrefix}:${params.policyApplied}`;
  const existing = missingIpLogState.get(stateKey);

  if (existing && params.nowMs - existing.lastLoggedAt < MISSING_IP_LOG_WINDOW_MS) {
    existing.suppressedCount += 1;
    return;
  }

  const occurrencesInWindow = (existing?.suppressedCount ?? 0) + 1;
  missingIpLogState.set(stateKey, {
    lastLoggedAt: params.nowMs,
    suppressedCount: 0,
  });

  console.error(
    JSON.stringify({
      event: "SF_TRUSTED_IP_MISSING",
      severity: "error",
      route_prefix: params.routePrefix,
      policy_applied: params.policyApplied,
      topology: params.topology,
      has_vercel_forwarded_for: params.hasVercelForwardedFor,
      has_cf_ray: params.hasCfRay,
      occurrences_in_window: occurrencesInWindow,
      timestamp: new Date(params.nowMs).toISOString(),
    })
  );
}

/**
 * Builds a deterministic rate-limit key anchored to a server-verified Supabase `user.id`.
 * Preserves rate-limit continuity across JWT access-token refreshes and multi-tab sessions.
 */
export function buildAuthenticatedRateLimitKey(
  routePrefix: string,
  verifiedUserId: string
): string {
  return `${routePrefix}:user:${verifiedUserId.trim()}`;
}

/**
 * Extracts a trusted client IP via `lib/security-ip.ts`.
 * Returns `UNVERIFIED_IP_SENTINEL` whenever a verified edge client IP cannot be established.
 * Never trusts client-spoofable `X-Forwarded-For` leftmost or `X-Real-IP`, and never hashes
 * raw unverified `Authorization` headers.
 */
export function getRequestClientKey(
  request: Request,
  _fallback = "anonymous",
  options?: ExtractTrustedIpOptions
): string {
  void _fallback;
  const { ip } = extractTrustedClientIp(request, options);
  return ip ?? UNVERIFIED_IP_SENTINEL;
}

export function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  nowMs?: number;
  /**
   * Behavior when a request is anonymous and has no trusted edge IP (`__unverified_ip__`):
   * - `"fail-open"` (default): Allows request in Production with `SF_TRUSTED_IP_MISSING`
   *   structured log (provides ZERO rate-limit protection during missing-IP conditions,
   *   avoiding shared-anonymous lockout of legitimate customers).
   * - `"aggregate"`: Applies a separate high-ceiling aggregate circuit-breaker bucket
   *   (`max(limit * 10, 120)`) on unauthenticated spam/cost routes, isolated from verified
   *   per-IP customer buckets, plus `SF_TRUSTED_IP_MISSING` structured log.
   */
  unverifiedPolicy?: UnverifiedIpPolicy;
  /** Optional request reference for safe non-PII header presence flags in `SF_TRUSTED_IP_MISSING` logs. */
  request?: Request;
  /** Optional proxy topology override for tests. */
  topology?: TrustedProxyTopology;
}): {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
} {
  const nowMs = params.nowMs ?? Date.now();
  const windowMs = Math.max(1000, params.windowMs);
  const limit = Math.max(1, Math.floor(params.limit));
  const unverifiedPolicy: UnverifiedIpPolicy = params.unverifiedPolicy ?? "fail-open";

  let effectiveKey = params.key;
  let effectiveLimit = limit;

  // Handle keys referencing the unverified IP sentinel
  if (
    effectiveKey === UNVERIFIED_IP_SENTINEL ||
    effectiveKey.endsWith(`:${UNVERIFIED_IP_SENTINEL}`)
  ) {
    const parts = effectiveKey.split(":");
    const routePrefix = parts[0] || "unknown";

    // Case 1: Key already includes a verified actor segment (e.g. `admin_refund:<user_id>:__unverified_ip__`)
    // Strip the missing-IP suffix and enforce strictly per verified user identity.
    if (parts.length >= 3 && parts[1] && parts[1] !== UNVERIFIED_IP_SENTINEL) {
      effectiveKey = parts.slice(0, -1).join(":");
    } else {
      // Case 2: Anonymous IP-only request with no trusted edge client IP
      if (!isProductionRuntime()) {
        // Local development / non-Vercel non-production: never collapse into a shared anonymous bucket
        return {
          allowed: true,
          remaining: limit,
          retryAfterSeconds: 0,
        };
      }

      const topology: TrustedProxyTopology =
        params.topology ?? (process.env.VERCEL === "1" ? "vercel" : "none");
      emitMissingTrustedIpLog({
        routePrefix,
        policyApplied: unverifiedPolicy,
        topology,
        hasVercelForwardedFor: Boolean(
          params.request?.headers.get("x-vercel-forwarded-for")
        ),
        hasCfRay: Boolean(params.request?.headers.get("cf-ray")),
        nowMs,
      });

      if (unverifiedPolicy === "fail-open") {
        // OPTION A: Zero application-level rate-limit protection during missing trusted-IP condition.
        return {
          allowed: true,
          remaining: limit,
          retryAfterSeconds: 0,
        };
      }

      // Explicit `"aggregate"` opt-in for unauthenticated spam/cost routes only
      effectiveKey = `unverified-origin:${routePrefix}`;
      effectiveLimit = Math.max(limit * 10, 120);
    }
  }

  pruneOldBuckets(nowMs, Math.max(windowMs, 10 * 60_000));

  const bucket = buckets.get(effectiveKey) ?? { timestamps: [] };
  const active = bucket.timestamps.filter((ts) => nowMs - ts < windowMs);

  if (active.length >= effectiveLimit) {
    const oldest = active[0] ?? nowMs;
    const retryAfterMs = Math.max(1000, windowMs - (nowMs - oldest));
    bucket.timestamps = active;
    buckets.set(effectiveKey, bucket);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  active.push(nowMs);
  bucket.timestamps = active;
  buckets.set(effectiveKey, bucket);

  return {
    allowed: true,
    remaining: Math.max(0, effectiveLimit - active.length),
    retryAfterSeconds: 0,
  };
}

export function getRateLimitBucketCount(): number {
  return buckets.size;
}

export function resetRateLimitStore(): void {
  buckets.clear();
  missingIpLogState.clear();
  lastPruneAt = 0;
}

