export type SfRole = "retail" | "business_partner" | "admin";

export type SfAuthProfile = {
  user_id: string;
  full_name: string | null;
  business_name: string | null;
  role: SfRole | null;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

export type HeaderMenuMode =
  | "guest"
  | "retail"
  | "business_partner"
  | "admin"
  | "pending_partner"
  | "unverified";

const AUTH_LOOP_PREFIXES = [
  "/login",
  "/partner-login",
  "/register",
  "/partner-register",
  "/auth/callback",
  "/forgot-password",
  "/reset-password",
];

const SAFE_CUSTOMER_PREFIXES = [
  "/",
  "/shop",
  "/products",
  "/cart",
  "/checkout",
  "/orders",
  "/account",
  "/faq",
  "/contact",
  "/privacy",
  "/invoice",
];

/**
 * SWAMY FOODS — Unified 3-Role Model:
 *   1. CUSTOMER (stored in existing production DB as `retail` or `customer`)
 *   2. BUSINESS_PARTNER (`business_partner`)
 *   3. ADMIN (`admin`)
 *
 * There is NO separate Retailer role. Every buyer (household, shop, bulk) uses
 * the single Customer role.
 *
 * Strictly parses a database role value from `public.sf_profiles`.
 * Returns `null` for unknown, empty, or malformed values — NEVER silently
 * converts an unknown role into `"retail"` and NEVER escalates privileges.
 */
export function parseDbRole(rawRole: unknown): SfRole | null {
  if (rawRole === "admin") return "admin";
  if (rawRole === "business_partner") return "business_partner";
  if (rawRole === "retail" || rawRole === "customer") return "retail";
  return null;
}

export function isCustomerRole(role: SfRole | null | undefined): boolean {
  return role === "retail";
}

export function getRoleDisplayLabel(role: SfRole | null | undefined): string {
  if (role === "admin") return "Admin";
  if (role === "business_partner") return "Business Partner";
  if (role === "retail") return "Customer";
  return "Account";
}

/**
 * Backwards-compatible alias for `parseDbRole`.
 * Strictly returns `null` for unrecognized roles instead of coercing to `"retail"`.
 */
export function normalizeDbRole(rawRole: unknown): SfRole | null {
  return parseDbRole(rawRole);
}

export function getDefaultRouteForRole(
  role: SfRole | null,
  isActive: boolean
): string {
  if (!isActive || !role) return "/";
  if (role === "admin") return "/admin";
  if (role === "business_partner") return "/partner";
  return "/";
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  if (prefix === "/") return pathname === "/";
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isAuthLoopPath(pathname: string): boolean {
  return AUTH_LOOP_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

function isAdminPath(pathname: string): boolean {
  return matchesPrefix(pathname, "/admin");
}

function isPartnerDashboardPath(pathname: string): boolean {
  return matchesPrefix(pathname, "/partner");
}

function isSafePathFormat(rawPath: string): boolean {
  if (!rawPath || !rawPath.startsWith("/")) return false;
  if (rawPath.startsWith("//") || rawPath.startsWith("/\\")) return false;
  if (rawPath.includes("://") || /[\u0000-\u001F\u007F]/.test(rawPath)) {
    return false;
  }
  return true;
}

/**
 * Sanitizes an optional `?next=` parameter before initiating OAuth without
 * pre-filtering by a hardcoded `"retail"` role. Preserves explicit deep-links
 * (including `/admin/*` and `/partner/*`) while stripping root `"/"`, open
 * redirects, and auth-loop routes. `/auth/callback` then enforces strict
 * role-based routing using the server-verified database role.
 */
export function sanitizeOAuthNextParam(
  nextParam: string | null | undefined
): string | null {
  if (!nextParam || typeof nextParam !== "string") {
    return null;
  }

  const trimmed = nextParam.trim();
  if (!isSafePathFormat(trimmed)) {
    return null;
  }

  const pathOnly = trimmed.split("?")[0]?.split("#")[0] || "/";
  if (pathOnly === "/" || isAuthLoopPath(pathOnly)) {
    return null;
  }

  const isAllowedTarget =
    isAdminPath(pathOnly) ||
    isPartnerDashboardPath(pathOnly) ||
    SAFE_CUSTOMER_PREFIXES.some((prefix) => matchesPrefix(pathOnly, prefix));

  return isAllowedTarget ? trimmed : null;
}

/**
 * Sanitizes `?next=` targets so OAuth / email / OTP logins never create
 * open redirects, auth redirect loops, cross-role unauthorized jumps, or
 * accidental trapping of Admin/Partner logins on the retail homepage `"/"`.
 */
export function sanitizeRedirectPath(
  nextParam: string | null | undefined,
  role: SfRole | null,
  isActive = true,
  fallbackOverride?: string
): string {
  const defaultDest =
    fallbackOverride || getDefaultRouteForRole(role, isActive);

  if (!isActive || !role) {
    return "/";
  }

  if (!nextParam || typeof nextParam !== "string") {
    return defaultDest;
  }

  const trimmed = nextParam.trim();
  if (!isSafePathFormat(trimmed)) {
    return defaultDest;
  }

  const pathOnly = trimmed.split("?")[0]?.split("#")[0] || "/";

  if (isAuthLoopPath(pathOnly)) {
    return defaultDest;
  }

  // Generic root homepage `?next=/` must not override Admin or Partner dashboard landing.
  if (pathOnly === "/" && (role === "admin" || role === "business_partner")) {
    return defaultDest;
  }

  if (isAdminPath(pathOnly)) {
    return role === "admin" ? trimmed : defaultDest;
  }

  if (isPartnerDashboardPath(pathOnly)) {
    return role === "business_partner" ? trimmed : defaultDest;
  }

  // Partners visiting customer-only /account go cleanly to their partner dashboard
  if (matchesPrefix(pathOnly, "/account") && role === "business_partner") {
    return "/partner";
  }

  const isKnownSafeStorefront = SAFE_CUSTOMER_PREFIXES.some((prefix) =>
    matchesPrefix(pathOnly, prefix)
  );

  return isKnownSafeStorefront ? trimmed : defaultDest;
}

export function buildLoginRedirectUrl(
  nextPath: string | null | undefined,
  loginRoute: "/login" | "/partner-login" = "/login"
): string {
  if (!nextPath || !isSafePathFormat(nextPath)) {
    return loginRoute;
  }
  const pathOnly = nextPath.split("?")[0]?.split("#")[0] || "/";
  // Never encode generic homepage "/" as ?next=%2F so role-based post-login redirects work cleanly.
  if (pathOnly === "/" || isAuthLoopPath(pathOnly)) {
    return loginRoute;
  }
  return `${loginRoute}?next=${encodeURIComponent(nextPath)}`;
}

/**
 * Resolves a human-friendly display name strictly from verified DB profile first,
 * falling back to safe OAuth/email display strings (never used for authorization).
 */
export function resolveDisplayName(params: {
  role: SfRole | null;
  profile?: { full_name?: string | null; business_name?: string | null } | null;
  userEmail?: string | null;
  userMetadataName?: unknown;
  fallbackLabel?: string;
}): string {
  const { role, profile, userEmail, userMetadataName, fallbackLabel } = params;

  const businessName =
    typeof profile?.business_name === "string" ? profile.business_name.trim() : "";
  const profileFullName =
    typeof profile?.full_name === "string" ? profile.full_name.trim() : "";

  if (role === "business_partner") {
    if (businessName) return businessName;
    if (profileFullName) return profileFullName;
  } else {
    if (profileFullName) return profileFullName;
  }

  const metaName =
    typeof userMetadataName === "string" ? userMetadataName.trim() : "";
  if (metaName) return metaName;

  if (typeof userEmail === "string" && userEmail.includes("@")) {
    const emailPrefix = userEmail.split("@")[0]?.trim();
    if (emailPrefix) return emailPrefix;
  }

  if (fallbackLabel && fallbackLabel.trim()) return fallbackLabel.trim();
  return role === "business_partner"
    ? "Business Partner"
    : role === "admin"
      ? "Admin"
      : "Account";
}

export type RouteAccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason: "unauthenticated" | "forbidden" | "inactive_partner";
    };

/**
 * Determines client-side route access consistently with server API RBAC.
 */
export function evaluateRouteAccess(
  pathname: string,
  auth: {
    isAuthenticated: boolean;
    role: SfRole | null;
    isActive: boolean;
  }
): RouteAccessDecision {
  if (!auth.isAuthenticated) {
    return { allowed: false, reason: "unauthenticated" };
  }

  if (isAdminPath(pathname)) {
    if (auth.role === "admin" && auth.isActive) {
      return { allowed: true };
    }
    return { allowed: false, reason: "forbidden" };
  }

  if (isPartnerDashboardPath(pathname)) {
    if (auth.role !== "business_partner") {
      return { allowed: false, reason: "forbidden" };
    }
    if (!auth.isActive) {
      return { allowed: false, reason: "inactive_partner" };
    }
    return { allowed: true };
  }

  return { allowed: true };
}

/**
 * Produces deterministic header menu state for desktop & mobile headers.
 * Never silently downgrades an unknown or inactive account to `"retail"`.
 */
export function getHeaderMenuMode(params: {
  isAuthenticated: boolean;
  role: SfRole | null;
  isActive: boolean;
}): HeaderMenuMode {
  if (!params.isAuthenticated) {
    return "guest";
  }

  if (!params.role) {
    return "unverified";
  }

  if (params.role === "admin") {
    return params.isActive ? "admin" : "unverified";
  }

  if (params.role === "business_partner") {
    return params.isActive ? "business_partner" : "pending_partner";
  }

  if (params.role === "retail") {
    return params.isActive ? "retail" : "unverified";
  }

  return "unverified";
}

/**
 * Checks if a Supabase access token expires within a threshold (default 60s).
 */
export function isSessionExpiringSoon(
  expiresAtSeconds: number | null | undefined,
  bufferSeconds = 60,
  nowMs = Date.now()
): boolean {
  if (!expiresAtSeconds || !Number.isFinite(expiresAtSeconds)) {
    return false;
  }
  return expiresAtSeconds * 1000 <= nowMs + bufferSeconds * 1000;
}
