import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

/**
 * Explicit proxy trust topology for client IP extraction.
 *
 * - `"none"`: No verified edge proxy is established (local dev, standalone Node server,
 *   or unverified reverse proxy). ALL forwarding headers (`cf-connecting-ip`,
 *   `x-vercel-forwarded-for`, `x-real-ip`, `x-forwarded-for`) are treated as untrusted
 *   client input and rejected (`ip: null`).
 * - `"vercel"`: Direct Vercel Edge deployment (`process.env.VERCEL === "1"`).
 *   Per official Vercel Request Headers documentation, Vercel populates and overwrites
 *   `x-forwarded-for` from the incoming TCP connection and provides the equivalent
 *   Vercel-specific system header `x-vercel-forwarded-for` carrying the connecting
 *   client IP through Vercel's edge network. This utility reads single-value
 *   `x-vercel-forwarded-for` strictly and rejects missing, malformed, or multi-hop
 *   chains (`ip: null`, `verifiedOrigin: false`). `x-real-ip`, raw `x-forwarded-for`,
 *   and unverified `cf-connecting-ip` headers are NOT trusted.
 * - `"cloudflare-to-vercel"`: Cloudflare Orange-Cloud proxy verified in front of Vercel
 *   WITH cryptographic origin-trust verification (`originVerifySecret` injected by a
 *   Cloudflare Transform Rule / Origin Rule and verified in constant time).
 *   Never inferred from `cf-ray` alone. Cloudflare trust remains disabled by default
 *   until DNS/proxy configuration and origin protection are independently verified.
 */
export type TrustedProxyTopology = "none" | "vercel" | "cloudflare-to-vercel";

export type TrustedIpSource =
  | "cf-connecting-ip"
  | "x-vercel-forwarded-for"
  | "none";

export type TrustedClientIpResult = {
  ip: string | null;
  source: TrustedIpSource;
  /** Coarse ISO-3166-1 alpha-2 country code from verified edge proxy headers only (never GPS). */
  country: string | null;
  /** Effective trusted proxy topology evaluated for this request. */
  topology: TrustedProxyTopology;
  /**
   * True ONLY when BOTH the declared edge trust boundary AND a valid single-hop
   * trusted client IP header were established (`ip !== null` and `source !== "none"`):
   * - `"vercel"`: valid single-value `x-vercel-forwarded-for` present under Vercel topology
   * - `"cloudflare-to-vercel"`: `trustCloudflare === true` AND valid `cf-ray` AND
   *   constant-time match of `originVerifySecret` AND valid single-value `cf-connecting-ip`
   * - `"none"`: always `false`
   *
   * Always `false` if the trusted IP header is missing, malformed, or multi-hop.
   */
  verifiedOrigin: boolean;
};

export type ExtractTrustedIpOptions = {
  /**
   * Explicit proxy topology override (for callers with verified deployment config or tests).
   * When omitted:
   * - Resolves to `"vercel"` ONLY when `process.env.VERCEL === "1"`.
   * - Resolves to `"none"` everywhere else so arbitrary client-supplied headers are never trusted.
   */
  topology?: TrustedProxyTopology;
  /**
   * Opt-in flag indicating Cloudflare Orange-Cloud proxy is verified active in front of
   * this deployment. Defaults to `process.env.TRUST_CLOUDFLARE_PROXY === "true"` (`false` by default).
   * Even when `true`, `cf-connecting-ip` is NEVER trusted without `topology: "cloudflare-to-vercel"`
   * AND a verified `originVerifySecret`.
   */
  trustCloudflare?: boolean;
  /**
   * Server-side shared secret injected by Cloudflare (Transform Rule / Origin Rule) and
   * validated in constant time before `cf-connecting-ip` is ever accepted.
   * Must be at least 32 characters. Passed explicitly by callers — Phase 1 does NOT
   * create or read any new unapproved environment variables.
   */
  originVerifySecret?: string | null;
  /**
   * Header name carrying the Cloudflare-to-Origin verification secret.
   * Defaults to `"x-sf-origin-verify"`.
   */
  originVerifyHeaderName?: string;
};

export const DEFAULT_ORIGIN_VERIFY_HEADER = "x-sf-origin-verify";
export const MIN_ORIGIN_VERIFY_SECRET_LENGTH = 32;
export const MIN_IP_HASH_SECRET_LENGTH = 32;

type HeaderLike = {
  get(name: string): string | null;
};

function toHeaders(input: Request | Headers | HeaderLike): HeaderLike {
  if (
    "headers" in input &&
    input.headers &&
    typeof input.headers.get === "function"
  ) {
    return input.headers;
  }
  return input as HeaderLike;
}

/**
 * Validates and normalizes a single raw IP candidate string.
 * - Rejects malformed strings, comma chains, control chars, injection payloads, and hostnames.
 * - Strips IPv6 brackets (`[::1]:443`), IPv4 `:port` suffixes, IPv6 `%zone` suffixes,
 *   and `::ffff:` IPv4-mapped prefixes.
 */
export function normalizeIpCandidate(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate || candidate.length > 128) return null;

  // Reject commas, whitespace, control characters, or header-splitting characters
  if (/[\s\r\n\t,;]/.test(candidate)) return null;

  // Handle bracketed IPv6 with optional port: [2001:db8::1]:443
  if (candidate.startsWith("[")) {
    const closeIdx = candidate.indexOf("]");
    if (closeIdx <= 1) return null;
    const afterBracket = candidate.slice(closeIdx + 1);
    if (afterBracket && !/^:\d{1,5}$/.test(afterBracket)) return null;
    candidate = candidate.slice(1, closeIdx);
  } else if (candidate.includes(".") && candidate.includes(":")) {
    // Either IPv4:port (e.g. 203.0.113.5:54321) or IPv4-mapped IPv6 (::ffff:203.0.113.5)
    const mappedMatch = candidate.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mappedMatch) {
      candidate = mappedMatch[1];
    } else if (candidate.indexOf(":") === candidate.lastIndexOf(":")) {
      const [hostPart, portPart] = candidate.split(":");
      if (!/^\d{1,5}$/.test(portPart)) return null;
      candidate = hostPart;
    }
  }

  // Strip IPv6 zone identifier if present (e.g., fe80::1%eth0)
  const zoneIdx = candidate.indexOf("%");
  if (zoneIdx > 0) {
    candidate = candidate.slice(0, zoneIdx);
  }

  if (isIP(candidate) === 0) return null;
  return candidate.toLowerCase();
}

/**
 * Parses a single-IP edge header strictly.
 * Rejects comma-separated multi-hop chains rather than guessing leftmost or rightmost,
 * because both Vercel (`x-vercel-forwarded-for`) and Cloudflare (`cf-connecting-ip`)
 * emit a single connecting IP when operating under their documented edge topology.
 */
function extractSingleStrictIp(headerValue: string | null): string | null {
  if (!headerValue) return null;
  if (headerValue.includes(",")) return null;
  return normalizeIpCandidate(headerValue);
}

function normalizeCountryCode(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(trimmed)) return null;
  // Cloudflare uses "XX" for unknown country
  if (trimmed === "XX") return null;
  return trimmed;
}

/**
 * Validates basic Cloudflare Ray ID structure (16 hex chars + optional 3-5 char PoP code).
 * Used strictly as a secondary sanity check alongside cryptographic origin verification —
 * NEVER sufficient by itself to establish Cloudflare trust.
 */
function isValidCfRayFormat(raw: string | null): boolean {
  if (!raw) return false;
  return /^[a-f0-9]{16}(?:-[A-Z0-9]{3,5})?$/i.test(raw.trim());
}

/**
 * Compares the incoming origin-verification header against the expected server-side secret
 * in constant time using SHA-256 digests + `crypto.timingSafeEqual` (prevents length leaks).
 */
export function verifyOriginSecretConstantTime(
  providedHeaderValue: string | null | undefined,
  expectedSecret: string | null | undefined
): boolean {
  if (!providedHeaderValue || !expectedSecret) return false;
  const provided = providedHeaderValue.trim();
  const expected = expectedSecret.trim();
  if (!provided || expected.length < MIN_ORIGIN_VERIFY_SECRET_LENGTH) {
    return false;
  }

  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * Determines the effective trusted proxy topology.
 * Never infers `"cloudflare-to-vercel"` automatically without explicit caller opt-in.
 */
export function resolveTrustedProxyTopology(
  options?: Pick<ExtractTrustedIpOptions, "topology">
): TrustedProxyTopology {
  if (options?.topology) {
    return options.topology;
  }
  if (process.env.VERCEL === "1") {
    return "vercel";
  }
  return "none";
}

/**
 * Extracts a verified client IP strictly according to the declared proxy trust topology.
 *
 * Security invariants:
 * 1. When topology is `"none"` (local dev / direct Node / unverified origin):
 *    NEVER trusts any forwarding header (`x-forwarded-for`, `x-real-ip`,
 *    `x-vercel-forwarded-for`, `cf-connecting-ip`). Always returns `ip: null`, `verifiedOrigin: false`.
 * 2. When topology is `"vercel"` (direct Vercel Edge without verified Cloudflare):
 *    Trusts ONLY single-value `x-vercel-forwarded-for` populated by Vercel Edge.
 *    Never trusts `x-real-ip`, arbitrary `x-forwarded-for`, or spoofable `cf-connecting-ip`.
 *    If `x-vercel-forwarded-for` is missing, invalid, or multi-hop, returns `ip: null`,
 *    `source: "none"`, `country: null`, and `verifiedOrigin: false`.
 * 3. When topology is `"cloudflare-to-vercel"`:
 *    Trusts `cf-connecting-ip` ONLY when ALL of the following hold:
 *      - `trustCloudflare` is explicitly `true`
 *      - `cf-ray` matches valid Cloudflare ray format
 *      - `originVerifySecret` (>= 32 chars) matches the request's origin-verify header
 *        via constant-time comparison (`verifyOriginSecretConstantTime`)
 *      - `cf-connecting-ip` is a valid single IP (not missing, malformed, or multi-hop)
 *    If origin verification fails OR `cf-connecting-ip` is missing/invalid, fails closed
 *    (`ip: null`, `source: "none"`, `country: null`, `verifiedOrigin: false`).
 */
export function extractTrustedClientIp(
  requestOrHeaders: Request | Headers | HeaderLike,
  options?: ExtractTrustedIpOptions
): TrustedClientIpResult {
  const headers = toHeaders(requestOrHeaders);
  const topology = resolveTrustedProxyTopology(options);

  if (topology === "none") {
    return {
      ip: null,
      source: "none",
      country: null,
      topology,
      verifiedOrigin: false,
    };
  }

  if (topology === "vercel") {
    const vercelIp = extractSingleStrictIp(
      headers.get("x-vercel-forwarded-for")
    );
    if (!vercelIp) {
      return {
        ip: null,
        source: "none",
        country: null,
        topology,
        verifiedOrigin: false,
      };
    }

    const country = normalizeCountryCode(headers.get("x-vercel-ip-country"));
    return {
      ip: vercelIp,
      source: "x-vercel-forwarded-for",
      country,
      topology,
      verifiedOrigin: true,
    };
  }

  // topology === "cloudflare-to-vercel"
  const trustCloudflare =
    options?.trustCloudflare ?? process.env.TRUST_CLOUDFLARE_PROXY === "true";
  const originHeaderName =
    options?.originVerifyHeaderName?.trim().toLowerCase() ||
    DEFAULT_ORIGIN_VERIFY_HEADER;

  const originVerified =
    trustCloudflare &&
    isValidCfRayFormat(headers.get("cf-ray")) &&
    verifyOriginSecretConstantTime(
      headers.get(originHeaderName),
      options?.originVerifySecret
    );

  if (!originVerified) {
    return {
      ip: null,
      source: "none",
      country: null,
      topology,
      verifiedOrigin: false,
    };
  }

  const cfIp = extractSingleStrictIp(headers.get("cf-connecting-ip"));
  if (!cfIp) {
    return {
      ip: null,
      source: "none",
      country: null,
      topology,
      verifiedOrigin: false,
    };
  }

  const country = normalizeCountryCode(headers.get("cf-ipcountry"));
  return {
    ip: cfIp,
    source: "cf-connecting-ip",
    country,
    topology,
    verifiedOrigin: true,
  };
}

/**
 * Returns a normalized verified client IP string or the supplied safe fallback
 * whenever a trusted IP cannot be established.
 */
export function getTrustedClientKey(
  requestOrHeaders: Request | Headers | HeaderLike,
  fallback = "anonymous",
  options?: ExtractTrustedIpOptions
): string {
  const { ip } = extractTrustedClientIp(requestOrHeaders, options);
  return ip ?? fallback;
}

/**
 * Server-side keyed HMAC-SHA256 pseudonymization of a validated IP address.
 *
 * Security invariants:
 * - Never uses a static hardcoded salt (which would allow offline IPv4 enumeration).
 * - Requires an explicit high-entropy server-side secret (>= 32 characters).
 * - Fails closed (returns `null`) if called in a browser runtime, if the secret is missing
 *   or too short, or if the input is not a valid IP address.
 * - Collects no GPS or precise location data.
 * - Phase 1 does NOT create or read any new unapproved environment variables; callers must
 *   pass an approved server-side secret explicitly once enabled in later phases.
 */
export function hashIpForTelemetry(
  ip: string | null | undefined,
  secret: string | null | undefined
): string | null {
  if (typeof window !== "undefined") {
    return null;
  }

  if (!secret || secret.trim().length < MIN_IP_HASH_SECRET_LENGTH) {
    return null;
  }

  const normalized = normalizeIpCandidate(ip);
  if (!normalized) {
    return null;
  }

  return createHmac("sha256", secret.trim())
    .update(`swamy-foods-ip-hmac-v2:${normalized}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}
