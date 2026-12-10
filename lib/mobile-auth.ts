/**
 * SWAMY FOODS — Unified Mobile + Password & Server-Verified Mobile OTP Authentication
 *
 * SUPABASE AUTH COMPATIBILITY & SECURITY GUARANTEES:
 * 1. NEVER stores plaintext passwords in custom tables — all password verification
 *    executes strictly against Supabase Auth (`auth.users`).
 * 2. NEVER creates duplicate user accounts or changes existing `user_id` ownership —
 *    all existing profiles, orders, saved addresses, referrals, and wallets remain intact.
 * 3. NEVER assumes a mobile number is an email address. Resolves existing accounts via
 *    verified server-side lookups (`sf_profiles.phone`, `sf_partners.mobile`,
 *    `auth.users.phone`, `auth.users.user_metadata.phone`), rejecting ambiguous collisions.
 * 4. STRICT OPERATION SEPARATION:
 *    - Login OTP uses HMAC domain `"login_auth"` and can ONLY authenticate an existing user.
 *    - Forgot Password OTP (`lib/whatsapp-otp.ts` & `lib/sms-otp.ts`) can ONLY authorize
 *      a password change and can NEVER issue a login session.
 * 5. REAL SESSION ISSUANCE (NO FAKE CLIENT OTP LOGIN):
 *    - After server-side OTP verification succeeds, issues a genuine signed Supabase Auth
 *      session using `supabaseAdmin.auth.admin.generateLink({ type: "magiclink" })` +
 *      ephemeral server-side `verifyOtp({ token_hash, type: "magiclink" })`.
 * 6. HONEST OTP PROVIDER AVAILABILITY:
 *    - MSGINFO SMS API is checked independently from MSGINFO WhatsApp (`MSGINFO_API_KEY`
 *      is NEVER reused for SMS). If SMS is unconfigured, returns an honest unavailable
 *      status instead of pretending SMS OTP works.
 */

import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { parseDbRole, type SfRole } from "@/lib/auth-helpers";
import { getFeatureControls } from "@/lib/feature-controls";
import {
  getMsginfoSmsConfigStatus,
  maskSmsNumber,
  normalizeIndianSmsNumber,
} from "@/lib/notifications/sms-client";
import { validateDltTemplateId } from "@/lib/notifications/sms-templates";
import {
  sendOtpSms,
  type SmsDispatchOverrides,
} from "@/lib/notifications/sms-service";
import {
  getMsginfoConfigStatus,
  sendMsginfoText,
  type MsginfoRequestOptions,
} from "@/lib/msginfo/client";

export type LoginPortal = "customer" | "partner";
export type LoginOtpChannel = "whatsapp" | "sms";

export const LOGIN_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const LOGIN_OTP_MAX_ATTEMPTS = 5;
export const LOGIN_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds

export type ResolvedMobileAuthAccount = {
  userId: string;
  email: string | null;
  authPhone: string | null;
  normalizedPhone: string; // 91XXXXXXXXXX
  role: SfRole | null;
  isActive: boolean;
  partnerLoginAllowed?: boolean;
};

export type SupabaseSessionTokens = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
};

export type MobileAuthDeps = {
  env?: Record<string, string | undefined>;
  resolveAccount?: (
    normalizedPhone: string
  ) => Promise<{
    account: ResolvedMobileAuthAccount | null;
    ambiguous?: boolean;
  }>;
  signInWithEmailPassword?: (
    email: string,
    password: string
  ) => Promise<{ session: SupabaseSessionTokens | null; error?: string }>;
  signInWithPhonePassword?: (
    e164Phone: string,
    password: string
  ) => Promise<{ session: SupabaseSessionTokens | null; error?: string }>;
  issueSessionForVerifiedUser?: (
    account: ResolvedMobileAuthAccount
  ) => Promise<{ session: SupabaseSessionTokens | null; error?: string }>;
  featureControlsOverride?: Record<string, boolean>;
  smsOverrides?: SmsDispatchOverrides;
  whatsappOptions?: MsginfoRequestOptions;
  skipDb?: boolean;
};

type LoginOtpChallengeRecord = {
  challengeId: string;
  userId: string;
  normalizedPhone: string;
  channel: LoginOtpChannel;
  otpHash: string;
  createdAtMs: number;
  expiresAtMs: number;
  attempts: number;
  locked: boolean;
  consumedAtMs: number | null;
};

const loginChallengeStore = new Map<string, LoginOtpChallengeRecord>();
const latestLoginChallengeByPhone = new Map<string, string>();
const lastLoginOtpSentByPhone = new Map<string, number>();

export function resetMobileLoginOtpStoreForTests(): void {
  loginChallengeStore.clear();
  latestLoginChallengeByPhone.clear();
  lastLoginOtpSentByPhone.clear();
}

const EPHEMERAL_LOGIN_OTP_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

function getLoginOtpHmacSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const raw = String(
    env.OTP_HMAC_SECRET ||
      env.INVOICE_SECRET ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.RAZORPAY_KEY_SECRET ||
      ""
  ).trim();
  if (raw) return raw;
  return EPHEMERAL_LOGIN_OTP_FALLBACK_SECRET;
}

export function hashLoginOtpValue(
  challengeId: string,
  userId: string,
  normalizedPhone: string,
  otp: string,
  env: Record<string, string | undefined> = process.env
): string {
  // Distinct HMAC domain `"login_auth"` ensures Forgot Password OTPs can NEVER authenticate a session.
  return crypto
    .createHmac("sha256", getLoginOtpHmacSecret(env))
    .update(`login_auth:${challengeId}:${userId}:${normalizedPhone}:${otp.trim()}`)
    .digest("hex");
}

function constantTimeEqualsHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createEphemeralSupabaseAuthClient(
  env: Record<string, string | undefined> = process.env
) {
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const anonKey = String(
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      ""
  ).trim();

  if (!url || !anonKey) {
    return null;
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

async function loadAuthoritativeRoleAndStatus(userId: string): Promise<{
  role: SfRole | null;
  isActive: boolean;
}> {
  const { data, error } = await supabaseAdmin
    .from("sf_profiles")
    .select("role, is_active")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) {
    return { role: null, isActive: false };
  }

  const role = parseDbRole(data.role);
  return {
    role,
    isActive: role !== null && data.is_active === true,
  };
}

/**
 * Resolve an existing Supabase Auth account from a normalized Indian mobile number (`91XXXXXXXXXX`).
 * Searches `sf_profiles.phone`, `sf_partners.mobile`, and Supabase `auth.users` (`phone` and
 * `user_metadata.phone`), rejecting ambiguous collisions across different user IDs.
 */
export async function resolveAuthAccountByPhone(
  normalizedPhone: string
): Promise<{
  account: ResolvedMobileAuthAccount | null;
  ambiguous?: boolean;
}> {
  if (!isSupabaseAdminConfigured) {
    return { account: null };
  }

  const tenDigit = normalizedPhone.slice(-10);
  const candidates = [normalizedPhone, `+${normalizedPhone}`, tenDigit];
  const matchedUserIds = new Set<string>();
  const partnerLoginFlagByUser = new Map<string, boolean>();

  // 1. Check sf_profiles.phone (gracefully ignore if column does not exist in older schemas)
  try {
    const profileRes = await supabaseAdmin
      .from("sf_profiles")
      .select("user_id, phone")
      .in("phone", candidates)
      .limit(5);

    if (!profileRes.error && Array.isArray(profileRes.data)) {
      for (const row of profileRes.data as Array<Record<string, unknown>>) {
        const uid = String(row.user_id || "").trim();
        const norm = normalizeIndianSmsNumber(row.phone as string | null);
        if (uid && norm?.e164Digits === normalizedPhone) {
          matchedUserIds.add(uid);
        }
      }
    }
  } catch {
    // Graceful fallback
  }

  // 2. Check sf_partners.mobile (Business Partner accounts)
  try {
    const partnerRes = await supabaseAdmin
      .from("sf_partners")
      .select("user_id, mobile, allow_login, status")
      .in("mobile", candidates)
      .limit(5);

    if (!partnerRes.error && Array.isArray(partnerRes.data)) {
      for (const row of partnerRes.data as Array<Record<string, unknown>>) {
        const uid = String(row.user_id || "").trim();
        const norm = normalizeIndianSmsNumber(row.mobile as string | null);
        if (uid && norm?.e164Digits === normalizedPhone) {
          matchedUserIds.add(uid);
          partnerLoginFlagByUser.set(
            uid,
            row.allow_login !== false && row.status !== "suspended"
          );
        }
      }
    }
  } catch {
    // Graceful fallback
  }

  // 3. If not yet found in profile/partner tables, check auth.users (native phone + signup user_metadata.phone)
  if (matchedUserIds.size === 0) {
    try {
      const MAX_PAGES = 10;
      const PER_PAGE = 200;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const listRes = await supabaseAdmin.auth.admin.listUsers({
          page,
          perPage: PER_PAGE,
        });
        const users = listRes.data?.users || [];
        for (const u of users) {
          const authPhoneNorm = normalizeIndianSmsNumber(u.phone);
          const metaPhoneNorm = normalizeIndianSmsNumber(
            typeof u.user_metadata?.phone === "string"
              ? u.user_metadata.phone
              : null
          );
          if (
            authPhoneNorm?.e164Digits === normalizedPhone ||
            metaPhoneNorm?.e164Digits === normalizedPhone
          ) {
            matchedUserIds.add(u.id);
          }
        }
        if (users.length < PER_PAGE || matchedUserIds.size > 1) {
          break;
        }
      }
    } catch {
      // Non-blocking
    }
  }

  if (matchedUserIds.size === 0) {
    return { account: null };
  }
  if (matchedUserIds.size > 1) {
    return { account: null, ambiguous: true };
  }

  const userId = Array.from(matchedUserIds)[0];
  const authRes = await supabaseAdmin.auth.admin
    .getUserById(userId)
    .catch(() => null);
  const authUser = authRes?.data?.user;
  if (!authUser) {
    return { account: null };
  }

  const { role, isActive } = await loadAuthoritativeRoleAndStatus(userId);
  const effectiveRole: SfRole | null = role ?? "retail";
  const effectiveActive = role === null ? true : isActive;

  return {
    account: {
      userId,
      email: authUser.email ? String(authUser.email).trim() : null,
      authPhone: authUser.phone ? String(authUser.phone).trim() : null,
      normalizedPhone,
      role: effectiveRole,
      isActive: effectiveActive,
      partnerLoginAllowed: partnerLoginFlagByUser.get(userId),
    },
  };
}

async function defaultSignInWithEmailPassword(
  email: string,
  password: string,
  env: Record<string, string | undefined> = process.env
): Promise<{ session: SupabaseSessionTokens | null; error?: string }> {
  const client = createEphemeralSupabaseAuthClient(env);
  if (!client) {
    return { session: null, error: "Authentication service is not configured." };
  }

  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.session?.access_token || !data.session?.refresh_token) {
    return { session: null, error: error?.message || "Invalid credentials." };
  }

  return {
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at,
    },
  };
}

async function defaultSignInWithPhonePassword(
  e164Phone: string,
  password: string,
  env: Record<string, string | undefined> = process.env
): Promise<{ session: SupabaseSessionTokens | null; error?: string }> {
  const client = createEphemeralSupabaseAuthClient(env);
  if (!client) {
    return { session: null, error: "Authentication service is not configured." };
  }

  const { data, error } = await client.auth.signInWithPassword({
    phone: e164Phone,
    password,
  });

  if (error || !data.session?.access_token || !data.session?.refresh_token) {
    return { session: null, error: error?.message || "Invalid credentials." };
  }

  return {
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at,
    },
  };
}

/**
 * Issues a genuine signed Supabase Auth session for a server-verified existing user
 * without modifying passwords, creating duplicate accounts, or sending emails.
 */
async function defaultIssueSessionForVerifiedUser(
  account: ResolvedMobileAuthAccount,
  env: Record<string, string | undefined> = process.env
): Promise<{ session: SupabaseSessionTokens | null; error?: string }> {
  if (!isSupabaseAdminConfigured) {
    return { session: null, error: "Authentication service is not configured." };
  }

  if (!account.email) {
    return {
      session: null,
      error:
        "This mobile-only account requires Supabase Phone Auth provider configuration to issue an OTP session. Please sign in with Password or contact support.",
    };
  }

  const linkRes = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email: account.email,
  });

  const hashedToken = linkRes.data?.properties?.hashed_token;
  if (linkRes.error || !hashedToken) {
    return {
      session: null,
      error: "Could not initialize an authenticated session. Please try again.",
    };
  }

  const anonClient = createEphemeralSupabaseAuthClient(env);
  if (!anonClient) {
    return { session: null, error: "Authentication service is not configured." };
  }

  const verifyRes = await anonClient.auth.verifyOtp({
    token_hash: hashedToken,
    type: "magiclink",
  });

  if (
    verifyRes.error ||
    !verifyRes.data?.session?.access_token ||
    !verifyRes.data?.session?.refresh_token
  ) {
    return {
      session: null,
      error: "Unable to complete OTP session verification. Please try again.",
    };
  }

  return {
    session: {
      access_token: verifyRes.data.session.access_token,
      refresh_token: verifyRes.data.session.refresh_token,
      expires_at: verifyRes.data.session.expires_at,
    },
  };
}

function validatePortalRoleAccess(
  account: ResolvedMobileAuthAccount,
  portal: LoginPortal
): { ok: true } | { ok: false; error: string; status: number } {
  if (account.role === "admin" && !account.isActive) {
    return {
      ok: false,
      status: 403,
      error: "Your administrator account is inactive. Please contact support.",
    };
  }

  if (account.role === "business_partner") {
    if (!account.isActive || account.partnerLoginAllowed === false) {
      return {
        ok: false,
        status: 403,
        error:
          "Your Business Partner account is pending Admin approval or currently inactive.",
      };
    }
    return { ok: true };
  }

  if (portal === "partner" && account.role !== "admin") {
    return {
      ok: false,
      status: 403,
      error:
        "This mobile number belongs to a Customer account. Please use Customer Login instead.",
    };
  }

  if (!account.isActive) {
    return {
      ok: false,
      status: 403,
      error: "This account is currently inactive. Please contact support.",
    };
  }

  return { ok: true };
}

/**
 * METHOD 1 — Mobile Number + Password Login (Server-Verified against Supabase Auth)
 */
export async function authenticateWithMobilePassword(params: {
  phone: string;
  password: string;
  portal?: LoginPortal;
  deps?: MobileAuthDeps;
}): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  session?: SupabaseSessionTokens;
  role?: SfRole | null;
  isActive?: boolean;
}> {
  const portal = params.portal ?? "customer";
  const env = params.deps?.env ?? process.env;
  const normalized = normalizeIndianSmsNumber(params.phone);
  const password = String(params.password || "");

  if (!normalized) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a valid 10-digit Indian mobile number.",
    };
  }

  if (!password) {
    return {
      ok: false,
      status: 400,
      error: "Please enter your password.",
    };
  }

  const resolver = params.deps?.resolveAccount ?? resolveAuthAccountByPhone;
  const { account, ambiguous } = await resolver(normalized.e164Digits);

  if (ambiguous) {
    return {
      ok: false,
      status: 409,
      error:
        "Multiple accounts share this mobile number. Please sign in with your Email Address or contact support.",
    };
  }

  if (!account) {
    return {
      ok: false,
      status: 401,
      error: "Invalid mobile number or password.",
    };
  }

  const emailSignIn =
    params.deps?.signInWithEmailPassword ??
    ((email: string, pw: string) => defaultSignInWithEmailPassword(email, pw, env));
  const phoneSignIn =
    params.deps?.signInWithPhonePassword ??
    ((e164: string, pw: string) => defaultSignInWithPhonePassword(e164, pw, env));

  let authResult: { session: SupabaseSessionTokens | null; error?: string } = {
    session: null,
  };

  // Try native Supabase phone+password if account has auth.users.phone, else verified email+password
  if (account.authPhone) {
    authResult = await phoneSignIn(account.authPhone, password);
  }
  if (!authResult.session && account.email) {
    authResult = await emailSignIn(account.email, password);
  }

  if (!authResult.session) {
    return {
      ok: false,
      status: 401,
      error: "Invalid mobile number or password.",
    };
  }

  const roleCheck = validatePortalRoleAccess(account, portal);
  if (!roleCheck.ok) {
    return {
      ok: false,
      status: roleCheck.status,
      error: roleCheck.error,
    };
  }

  return {
    ok: true,
    status: 200,
    session: authResult.session,
    role: account.role,
    isActive: account.isActive,
  };
}

/**
 * Honest server-side OTP provider status check (safe booleans only — zero secrets).
 */
export async function getOtpProviderCapabilities(options?: {
  env?: Record<string, string | undefined>;
  featureControlsOverride?: Record<string, boolean>;
}): Promise<{
  whatsappAvailable: boolean;
  smsConfigured: boolean;
  smsLoginAvailable: boolean;
  smsForgotPasswordAvailable: boolean;
  preferredLoginChannel: LoginOtpChannel | null;
  preferredResetChannel: LoginOtpChannel | null;
  smsStatusNotice: string;
}> {
  const env = options?.env ?? process.env;
  const controls = options?.featureControlsOverride
    ? options.featureControlsOverride
    : (await getFeatureControls()).map;

  const waConfig = getMsginfoConfigStatus(env);
  const smsConfig = getMsginfoSmsConfigStatus(env);

  const whatsappAvailable =
    waConfig.apiKeyConfigured && controls.notifications_whatsapp_enabled === true;

  const smsMasterOn = controls.notifications_sms_enabled === true;
  const smsLoginTemplateOk = Boolean(
    validateDltTemplateId(env.MSGINFO_SMS_TEMPLATE_ID_OTP_LOGIN)
  );
  const smsResetTemplateOk = Boolean(
    validateDltTemplateId(env.MSGINFO_SMS_TEMPLATE_ID_OTP_FORGOT_PASSWORD)
  );

  const smsLoginAvailable =
    smsConfig.transportReady && smsMasterOn && smsLoginTemplateOk;
  const smsForgotPasswordAvailable =
    smsConfig.transportReady && smsMasterOn && smsResetTemplateOk;

  const preferredLoginChannel: LoginOtpChannel | null = smsLoginAvailable
    ? "sms"
    : whatsappAvailable
      ? "whatsapp"
      : null;

  const preferredResetChannel: LoginOtpChannel | null = whatsappAvailable
    ? "whatsapp"
    : smsForgotPasswordAvailable
      ? "sms"
      : null;

  return {
    whatsappAvailable,
    smsConfigured: smsConfig.configured,
    smsLoginAvailable,
    smsForgotPasswordAvailable,
    preferredLoginChannel,
    preferredResetChannel,
    smsStatusNotice: smsLoginAvailable
      ? "MSGINFO SMS OTP is configured."
      : "SMS OTP requires official MSGINFO SMS API credentials and approved TRAI DLT templates.",
  };
}

async function persistLoginOtpAudit(
  eventType:
    | "mobile_login_otp_created"
    | "mobile_login_otp_verified"
    | "mobile_login_otp_failed",
  record: LoginOtpChallengeRecord,
  skipDb?: boolean
): Promise<void> {
  if (skipDb || !isSupabaseAdminConfigured) return;
  try {
    // STRICT SECURITY: Only HMAC-hashed OTP stored — NEVER raw OTP.
    await supabaseAdmin.from("sf_audit_events").insert({
      actor_user_id: record.userId,
      actor_role: "customer",
      event_type: eventType,
      entity_type: "mobile_login_otp",
      entity_id: record.challengeId,
      summary: `Mobile login OTP event (${record.channel}): ${eventType}`,
      details: {
        challenge_id: record.challengeId,
        channel: record.channel,
        phone_masked: maskSmsNumber(record.normalizedPhone),
        otp_hash: record.otpHash,
        expires_at_ms: record.expiresAtMs,
        attempts: record.attempts,
        locked: record.locked,
        consumed_at_ms: record.consumedAtMs,
      },
      route: "/api/auth/login/otp",
    });
  } catch {
    // Non-blocking
  }
}

async function loadLoginChallengeRecord(
  challengeId: string,
  skipDb?: boolean
): Promise<LoginOtpChallengeRecord | null> {
  const mem = loginChallengeStore.get(challengeId);
  if (mem) return mem;
  if (skipDb || !isSupabaseAdminConfigured) return null;

  try {
    const res = await supabaseAdmin
      .from("sf_audit_events")
      .select("actor_user_id, details, created_at")
      .eq("entity_type", "mobile_login_otp")
      .eq("entity_id", challengeId)
      .order("created_at", { ascending: false })
      .limit(10);

    if (res.error || !Array.isArray(res.data) || res.data.length === 0) {
      return null;
    }

    const latest = res.data[0] as Record<string, unknown>;
    const details = (latest.details || {}) as Record<string, unknown>;
    const createdRow = res.data[res.data.length - 1] as Record<string, unknown>;
    const createdAtMs =
      Date.parse(String(createdRow.created_at || "")) || Date.now();
    const channel: LoginOtpChannel =
      details.channel === "sms" ? "sms" : "whatsapp";

    const reconstructed: LoginOtpChallengeRecord = {
      challengeId,
      userId: String(latest.actor_user_id || ""),
      normalizedPhone: "",
      channel,
      otpHash: String(details.otp_hash || ""),
      createdAtMs,
      expiresAtMs: Number(details.expires_at_ms || 0),
      attempts: Number(details.attempts || 0),
      locked: Boolean(details.locked),
      consumedAtMs: details.consumed_at_ms ? Number(details.consumed_at_ms) : null,
    };

    if (!reconstructed.userId || !reconstructed.otpHash) return null;
    loginChallengeStore.set(challengeId, reconstructed);
    return reconstructed;
  } catch {
    return null;
  }
}

export const ANTI_ENUMERATION_LOGIN_OTP_MESSAGE =
  "If an active Swamy Foods account matches that registered mobile number, a 6-digit login OTP has been queued.";

/**
 * METHOD 2 (Step 1) — Request a server-verified Login OTP via configured provider.
 */
export async function requestMobileLoginOtp(params: {
  phone: string;
  channel?: LoginOtpChannel;
  portal?: LoginPortal;
  nowMs?: number;
  deps?: MobileAuthDeps;
}): Promise<{
  ok: boolean;
  status: number;
  challengeId: string;
  channelUsed?: LoginOtpChannel;
  cooldownActive?: boolean;
  retryAfterSeconds?: number;
  providerUnavailable?: boolean;
  message: string;
  /** Internal diagnostic for tests only — NEVER includes plaintext OTP. */
  internalStatus?:
    | "queued"
    | "account_not_found"
    | "cooldown"
    | "provider_unavailable"
    | "dispatch_failed";
}> {
  const nowMs = params.nowMs ?? Date.now();
  const env = params.deps?.env ?? process.env;
  const normalized = normalizeIndianSmsNumber(params.phone);

  if (!normalized) {
    return {
      ok: false,
      status: 400,
      challengeId: "",
      message: "Please enter a valid 10-digit Indian mobile number.",
    };
  }

  const capabilities = await getOtpProviderCapabilities({
    env,
    featureControlsOverride: params.deps?.featureControlsOverride,
  });

  const selectedChannel: LoginOtpChannel | null =
    params.channel || capabilities.preferredLoginChannel;

  if (selectedChannel === "sms" && !capabilities.smsLoginAvailable) {
    return {
      ok: false,
      status: 503,
      challengeId: "",
      providerUnavailable: true,
      internalStatus: "provider_unavailable",
      message: capabilities.whatsappAvailable
        ? "SMS OTP is not yet configured (official MSGINFO SMS API & TRAI DLT templates pending). Switch to WhatsApp OTP or use Mobile + Password."
        : "SMS OTP is not yet configured on the server. Please sign in with Mobile + Password, Email, or Google.",
    };
  }

  if (selectedChannel === "whatsapp" && !capabilities.whatsappAvailable) {
    return {
      ok: false,
      status: 503,
      challengeId: "",
      providerUnavailable: true,
      internalStatus: "provider_unavailable",
      message:
        "WhatsApp OTP is currently unavailable. Please sign in with Mobile + Password, Email, or Google.",
    };
  }

  if (!selectedChannel) {
    return {
      ok: false,
      status: 503,
      challengeId: "",
      providerUnavailable: true,
      internalStatus: "provider_unavailable",
      message:
        "No OTP delivery channel is currently configured on the server. Please sign in with Mobile + Password, Email, or Google.",
    };
  }

  // Enforce 60-second resend cooldown per normalized mobile number
  const lastSend = lastLoginOtpSentByPhone.get(normalized.e164Digits);
  if (lastSend && nowMs - lastSend < LOGIN_OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.ceil(
      (LOGIN_OTP_RESEND_COOLDOWN_MS - (nowMs - lastSend)) / 1000
    );
    return {
      ok: false,
      status: 429,
      challengeId: latestLoginChallengeByPhone.get(normalized.e164Digits) || "",
      channelUsed: selectedChannel,
      cooldownActive: true,
      retryAfterSeconds,
      internalStatus: "cooldown",
      message: `Please wait ${retryAfterSeconds} seconds before requesting another OTP.`,
    };
  }

  // Record cooldown timestamp immediately to prevent timing oracle
  lastLoginOtpSentByPhone.set(normalized.e164Digits, nowMs);
  const challengeId = crypto.randomUUID();

  const resolver = params.deps?.resolveAccount ?? resolveAuthAccountByPhone;
  const { account, ambiguous } = await resolver(normalized.e164Digits);

  if (ambiguous || !account || !account.isActive) {
    latestLoginChallengeByPhone.set(normalized.e164Digits, challengeId);
    return {
      ok: true,
      status: 200,
      challengeId,
      channelUsed: selectedChannel,
      message: ANTI_ENUMERATION_LOGIN_OTP_MESSAGE,
      internalStatus: "account_not_found",
    };
  }

  // Lock any previous unconsumed login challenge for this phone
  const prevId = latestLoginChallengeByPhone.get(normalized.e164Digits);
  if (prevId) {
    const prev = loginChallengeStore.get(prevId);
    if (prev && !prev.consumedAtMs) {
      prev.locked = true;
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashLoginOtpValue(
    challengeId,
    account.userId,
    normalized.e164Digits,
    otp,
    env
  );

  const record: LoginOtpChallengeRecord = {
    challengeId,
    userId: account.userId,
    normalizedPhone: normalized.e164Digits,
    channel: selectedChannel,
    otpHash,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + LOGIN_OTP_TTL_MS,
    attempts: 0,
    locked: false,
    consumedAtMs: null,
  };

  loginChallengeStore.set(challengeId, record);
  latestLoginChallengeByPhone.set(normalized.e164Digits, challengeId);
  await persistLoginOtpAudit("mobile_login_otp_created", record, params.deps?.skipDb);

  let dispatchedOk = false;
  if (selectedChannel === "sms") {
    const smsRes = await sendOtpSms({
      purpose: "login",
      recipientPhone: normalized.e164Digits,
      otp,
      expiryMinutes: Math.round(LOGIN_OTP_TTL_MS / 60_000),
      challengeId,
      userId: account.userId,
      overrides: {
        env,
        featureControlsOverride: params.deps?.featureControlsOverride,
        skipDbLookup: params.deps?.skipDb,
        skipDbLog: params.deps?.skipDb,
        ...params.deps?.smsOverrides,
      },
    });
    dispatchedOk = smsRes.ok;
  } else {
    const waText = [
      "SWAMY FOODS — Login Verification OTP",
      `Your 6-digit login code is: ${otp}`,
      "Valid for 5 minutes. Do not share this code with anyone.",
    ].join("\n");

    const waRes = await sendMsginfoText(
      { number: normalized.e164Digits, msg: waText },
      { env, ...params.deps?.whatsappOptions }
    );
    dispatchedOk = waRes.ok;
  }

  return {
    ok: true,
    status: 200,
    challengeId,
    channelUsed: selectedChannel,
    message: ANTI_ENUMERATION_LOGIN_OTP_MESSAGE,
    internalStatus: dispatchedOk ? "queued" : "dispatch_failed",
  };
}

/**
 * METHOD 2 (Step 2) — Verify Login OTP on the server and issue a real Supabase Auth session.
 */
export async function verifyMobileLoginOtpAndCreateSession(params: {
  challengeId: string;
  phone: string;
  otp: string;
  portal?: LoginPortal;
  nowMs?: number;
  deps?: MobileAuthDeps;
}): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  remainingAttempts?: number;
  session?: SupabaseSessionTokens;
  role?: SfRole | null;
  isActive?: boolean;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const portal = params.portal ?? "customer";
  const env = params.deps?.env ?? process.env;
  const challengeId = String(params.challengeId || "").trim();
  const otp = String(params.otp || "").replace(/\D/g, "");
  const normalized = normalizeIndianSmsNumber(params.phone);

  if (!challengeId || !normalized || !/^\d{6}$/.test(otp)) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a valid mobile number and 6-digit OTP.",
    };
  }

  const record = await loadLoginChallengeRecord(challengeId, params.deps?.skipDb);
  if (!record) {
    return {
      ok: false,
      status: 400,
      error: "Invalid or expired OTP. Please request a new code.",
    };
  }

  if (record.normalizedPhone && record.normalizedPhone !== normalized.e164Digits) {
    return {
      ok: false,
      status: 400,
      error: "Mobile number does not match this OTP request.",
    };
  }

  if (record.consumedAtMs) {
    return {
      ok: false,
      status: 400,
      error: "This OTP has already been used. Please request a new code.",
    };
  }

  if (record.locked || record.attempts >= LOGIN_OTP_MAX_ATTEMPTS) {
    return {
      ok: false,
      status: 429,
      error: "Too many incorrect OTP attempts. Please request a new code.",
      remainingAttempts: 0,
    };
  }

  if (nowMs > record.expiresAtMs) {
    record.locked = true;
    await persistLoginOtpAudit("mobile_login_otp_failed", record, params.deps?.skipDb);
    return {
      ok: false,
      status: 400,
      error: "This OTP has expired. Please request a new code.",
    };
  }

  const candidateHash = hashLoginOtpValue(
    record.challengeId,
    record.userId,
    normalized.e164Digits,
    otp,
    env
  );

  if (!constantTimeEqualsHex(candidateHash, record.otpHash)) {
    record.attempts += 1;
    if (record.attempts >= LOGIN_OTP_MAX_ATTEMPTS) {
      record.locked = true;
    }
    await persistLoginOtpAudit("mobile_login_otp_failed", record, params.deps?.skipDb);
    const remaining = Math.max(0, LOGIN_OTP_MAX_ATTEMPTS - record.attempts);
    return {
      ok: false,
      status: 400,
      error:
        remaining === 0
          ? "Too many incorrect OTP attempts. Please request a new code."
          : `Incorrect OTP. ${remaining} attempt(s) remaining.`,
      remainingAttempts: remaining,
    };
  }

  // Re-resolve authoritative account & role before issuing session
  const resolver = params.deps?.resolveAccount ?? resolveAuthAccountByPhone;
  const { account } = await resolver(normalized.e164Digits);
  if (!account || account.userId !== record.userId) {
    return {
      ok: false,
      status: 401,
      error: "Account could not be verified. Please contact support.",
    };
  }

  const roleCheck = validatePortalRoleAccess(account, portal);
  if (!roleCheck.ok) {
    return {
      ok: false,
      status: roleCheck.status,
      error: roleCheck.error,
    };
  }

  // Mark consumed BEFORE issuing session to prevent concurrent replay races
  record.consumedAtMs = nowMs;
  record.locked = true;

  const issuer =
    params.deps?.issueSessionForVerifiedUser ??
    ((acct: ResolvedMobileAuthAccount) =>
      defaultIssueSessionForVerifiedUser(acct, env));
  const issued = await issuer(account);

  if (!issued.session) {
    return {
      ok: false,
      status: 503,
      error: issued.error || "Could not complete OTP sign-in. Please try again.",
    };
  }

  await persistLoginOtpAudit("mobile_login_otp_verified", record, params.deps?.skipDb);

  return {
    ok: true,
    status: 200,
    session: issued.session,
    role: account.role,
    isActive: account.isActive,
  };
}
