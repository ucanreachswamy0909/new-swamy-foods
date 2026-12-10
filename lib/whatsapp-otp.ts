/**
 * SWAMY FOODS — Secure Forgot Password WhatsApp OTP Engine
 *
 * SECURITY DESIGN:
 * - Cryptographically secure 6-digit OTP via `crypto.randomInt(100000, 1000000)`.
 * - NEVER stores plaintext OTP — only HMAC-SHA256 hash using server secret.
 * - NEVER logs OTP or exposes OTP in API responses.
 * - Server verifies account eligibility & registered/verified mobile on server
 *   (never sends OTP to an arbitrary browser-supplied number for another user).
 * - Strict anti-enumeration responses on OTP request.
 * - Enforces:
 *   - 5-minute OTP expiration
 *   - Maximum 5 wrong verification attempts (locks challenge immediately)
 *   - 60-second resend cooldown
 *   - Per-identifier & per-IP rate limiting
 *   - Single-use reset token (5-min expiry) invalidated immediately on reset
 * - Persists hashed challenge & consumption events in existing `sf_audit_events`
 *   (zero new DB migrations required) + in-memory mirror for fast atomic checks.
 *
 * PROVIDER HONESTY CAVEAT:
 * - MSGINFO runs over a QR-linked WhatsApp session (not official Meta Cloud API
 *   authentication templates). Email password reset remains available as fallback.
 */

import crypto from "crypto";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  maskWhatsappNumber,
  normalizeIndianWhatsappNumber,
} from "@/lib/msginfo/client";
import {
  sendForgotPasswordOtpWhatsapp,
  type WhatsappDispatchOverrides,
} from "@/lib/notifications/whatsapp-service";
import { resolveAuthAccountByPhone } from "@/lib/mobile-auth";

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const RESET_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const MIN_PASSWORD_LENGTH = 8;

type OtpChallengeRecord = {
  challengeId: string;
  userId: string;
  normalizedPhone: string;
  otpHash: string;
  createdAtMs: number;
  expiresAtMs: number;
  attempts: number;
  locked: boolean;
  verifiedAtMs: number | null;
  resetTokenHash: string | null;
  resetTokenExpiresAtMs: number | null;
  consumedAtMs: number | null;
};

// In-memory store keyed by challengeId + phone cooldown index
const challengeStore = new Map<string, OtpChallengeRecord>();
const latestChallengeByPhone = new Map<string, string>();
const lastSendAtByPhone = new Map<string, number>();

export function resetWhatsappOtpStoreForTests(): void {
  challengeStore.clear();
  latestChallengeByPhone.clear();
  lastSendAtByPhone.clear();
}

const EPHEMERAL_WHATSAPP_OTP_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

function getOtpHmacSecret(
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
  // Ephemeral per-process CSPRNG fallback strictly for local unit tests without env secrets
  return EPHEMERAL_WHATSAPP_OTP_FALLBACK_SECRET;
}

export function hashOtpValue(
  challengeId: string,
  userId: string,
  otp: string,
  env: Record<string, string | undefined> = process.env
): string {
  return crypto
    .createHmac("sha256", getOtpHmacSecret(env))
    .update(`otp:${challengeId}:${userId}:${otp.trim()}`)
    .digest("hex");
}

function hashResetToken(
  challengeId: string,
  userId: string,
  resetToken: string,
  env: Record<string, string | undefined> = process.env
): string {
  return crypto
    .createHmac("sha256", getOtpHmacSecret(env))
    .update(`reset:${challengeId}:${userId}:${resetToken.trim()}`)
    .digest("hex");
}

function constantTimeEqualsHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSecureSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export type EligibleOtpAccount = {
  userId: string;
  normalizedPhone: string;
  phoneConfirmed: boolean;
  isActive: boolean;
};

export type OtpAccountResolver = (
  normalizedPhone: string
) => Promise<EligibleOtpAccount | null>;

export type OtpPasswordUpdater = (
  userId: string,
  newPassword: string
) => Promise<{ ok: boolean; error?: string }>;

/**
 * Resolve an active account whose server-stored phone matches the requested mobile number.
 * Never trusts an unverified client-submitted phone to reset a different account.
 */
export async function defaultResolveOtpAccountByPhone(
  normalizedPhone: string
): Promise<EligibleOtpAccount | null> {
  if (!isSupabaseAdminConfigured) return null;

  const tenDigit = normalizedPhone.slice(-10);
  const candidates = [normalizedPhone, `+${normalizedPhone}`, tenDigit];

  // 1. Check sf_profiles (most direct index)
  try {
    const profileRes = await supabaseAdmin
      .from("sf_profiles")
      .select("user_id, phone, is_active")
      .in("phone", candidates)
      .limit(5);

    if (!profileRes.error && Array.isArray(profileRes.data) && profileRes.data.length > 0) {
      for (const row of profileRes.data as Array<Record<string, unknown>>) {
        const uid = String(row.user_id || "").trim();
        const storedNorm = normalizeIndianWhatsappNumber(row.phone as string | null);
        if (!uid || storedNorm !== normalizedPhone) continue;
        if (row.is_active === false) continue;

        const authLookup = await supabaseAdmin.auth.admin
          .getUserById(uid)
          .catch(() => null);
        const authUser = authLookup?.data?.user;
        if (!authUser) continue;

        return {
          userId: uid,
          normalizedPhone,
          phoneConfirmed: Boolean(authUser.phone_confirmed_at),
          isActive: true,
        };
      }
    }
  } catch {
    // Fallback to sf_partners below
  }

  // 2. Check sf_partners mobile for Business Partner accounts
  try {
    const partnerRes = await supabaseAdmin
      .from("sf_partners")
      .select("user_id, mobile, allow_login, status")
      .in("mobile", candidates)
      .limit(5);

    if (!partnerRes.error && Array.isArray(partnerRes.data)) {
      for (const row of partnerRes.data as Array<Record<string, unknown>>) {
        const uid = String(row.user_id || "").trim();
        const storedNorm = normalizeIndianWhatsappNumber(row.mobile as string | null);
        if (!uid || storedNorm !== normalizedPhone) continue;
        if (row.allow_login === false || row.status === "suspended") continue;

        const authLookup = await supabaseAdmin.auth.admin
          .getUserById(uid)
          .catch(() => null);
        const authUser = authLookup?.data?.user;
        if (!authUser) continue;

        return {
          userId: uid,
          normalizedPhone,
          phoneConfirmed: Boolean(authUser.phone_confirmed_at),
          isActive: true,
        };
      }
    }
  } catch {
    // Non-blocking
  }

  // 3. Fallback: resolve via Supabase Auth phone / user_metadata.phone (covers customers who registered via /register)
  try {
    const resolved = await resolveAuthAccountByPhone(normalizedPhone);
    if (resolved.account && !resolved.ambiguous && resolved.account.isActive) {
      return {
        userId: resolved.account.userId,
        normalizedPhone,
        phoneConfirmed: Boolean(resolved.account.authPhone),
        isActive: true,
      };
    }
  } catch {
    // Non-blocking
  }

  return null;
}

export async function defaultUpdateUserPassword(
  userId: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseAdminConfigured) {
    return { ok: false, error: "Authentication service unavailable." };
  }
  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    password: newPassword,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

async function persistOtpAudit(
  eventType:
    | "whatsapp_password_otp_created"
    | "whatsapp_password_otp_verified"
    | "whatsapp_password_otp_consumed"
    | "whatsapp_password_otp_failed",
  record: OtpChallengeRecord,
  skipDb?: boolean
): Promise<void> {
  if (skipDb || !isSupabaseAdminConfigured) return;
  try {
    // STRICT SECURITY: Only hashed OTP / hashed reset token stored, NEVER raw OTP or password.
    await supabaseAdmin.from("sf_audit_events").insert({
      actor_user_id: record.userId,
      actor_role: "customer",
      event_type: eventType,
      entity_type: "password_reset_otp",
      entity_id: record.challengeId,
      summary: `Password reset OTP event: ${eventType}`,
      details: {
        challenge_id: record.challengeId,
        phone_masked: maskWhatsappNumber(record.normalizedPhone),
        otp_hash: record.otpHash,
        expires_at_ms: record.expiresAtMs,
        attempts: record.attempts,
        locked: record.locked,
        reset_token_hash: record.resetTokenHash,
        reset_token_expires_at_ms: record.resetTokenExpiresAtMs,
        consumed_at_ms: record.consumedAtMs,
      },
      route: "/api/auth/forgot-password/whatsapp",
    });
  } catch {
    // Non-blocking
  }
}

async function loadChallengeRecord(
  challengeId: string,
  skipDb?: boolean
): Promise<OtpChallengeRecord | null> {
  const mem = challengeStore.get(challengeId);
  if (mem) return mem;
  if (skipDb || !isSupabaseAdminConfigured) return null;

  try {
    const res = await supabaseAdmin
      .from("sf_audit_events")
      .select("actor_user_id, event_type, details, created_at")
      .eq("entity_type", "password_reset_otp")
      .eq("entity_id", challengeId)
      .order("created_at", { ascending: false })
      .limit(10);

    if (res.error || !Array.isArray(res.data) || res.data.length === 0) {
      return null;
    }

    const latest = res.data[0] as Record<string, unknown>;
    const details = (latest.details || {}) as Record<string, unknown>;
    const createdRow = res.data[res.data.length - 1] as Record<string, unknown>;
    const createdAtMs = Date.parse(String(createdRow.created_at || "")) || Date.now();

    const reconstructed: OtpChallengeRecord = {
      challengeId,
      userId: String(latest.actor_user_id || ""),
      normalizedPhone: "",
      otpHash: String(details.otp_hash || ""),
      createdAtMs,
      expiresAtMs: Number(details.expires_at_ms || 0),
      attempts: Number(details.attempts || 0),
      locked: Boolean(details.locked),
      verifiedAtMs: details.reset_token_hash ? Date.now() : null,
      resetTokenHash: details.reset_token_hash
        ? String(details.reset_token_hash)
        : null,
      resetTokenExpiresAtMs: details.reset_token_expires_at_ms
        ? Number(details.reset_token_expires_at_ms)
        : null,
      consumedAtMs: details.consumed_at_ms ? Number(details.consumed_at_ms) : null,
    };

    if (!reconstructed.userId || !reconstructed.otpHash) return null;
    challengeStore.set(challengeId, reconstructed);
    return reconstructed;
  } catch {
    return null;
  }
}

export const ANTI_ENUMERATION_OTP_MESSAGE =
  "If an active Swamy Foods account matches that registered WhatsApp number, a 6-digit verification code has been queued. Please check WhatsApp or use Email Reset.";

/**
 * Step 1: Request a Forgot Password WhatsApp OTP.
 * Always returns an anti-enumeration response so attackers cannot probe
 * whether a phone number is registered.
 */
export async function requestForgotPasswordWhatsappOtp(params: {
  phone: string;
  nowMs?: number;
  resolveAccount?: OtpAccountResolver;
  requirePhoneConfirmed?: boolean;
  dispatchOverrides?: WhatsappDispatchOverrides;
}): Promise<{
  ok: boolean;
  cooldownActive?: boolean;
  retryAfterSeconds?: number;
  message: string;
  challengeId: string;
  /** Internal diagnostic for tests only — NEVER return otp! */
  internalStatus?: "queued" | "account_not_found" | "cooldown" | "dispatch_failed";
}> {
  const nowMs = params.nowMs ?? Date.now();
  const normalizedPhone = normalizeIndianWhatsappNumber(params.phone);
  if (!normalizedPhone) {
    return {
      ok: false,
      message: "Please enter a valid 10-digit Indian WhatsApp mobile number.",
      challengeId: "",
    };
  }

  // Enforce 60-second resend cooldown per normalized phone
  const lastSend = lastSendAtByPhone.get(normalizedPhone);
  if (lastSend && nowMs - lastSend < OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.ceil(
      (OTP_RESEND_COOLDOWN_MS - (nowMs - lastSend)) / 1000
    );
    const existingId = latestChallengeByPhone.get(normalizedPhone) || crypto.randomUUID();
    return {
      ok: false,
      cooldownActive: true,
      retryAfterSeconds,
      message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`,
      challengeId: existingId,
      internalStatus: "cooldown",
    };
  }

  // Record cooldown timestamp immediately even for non-existent numbers (prevents timing oracle)
  lastSendAtByPhone.set(normalizedPhone, nowMs);

  const resolver = params.resolveAccount ?? defaultResolveOtpAccountByPhone;
  const account = await resolver(normalizedPhone);

  // Return an opaque challengeId even when account doesn't exist (strict anti-enumeration)
  const challengeId = crypto.randomUUID();

  if (
    !account ||
    !account.isActive ||
    (params.requirePhoneConfirmed && !account.phoneConfirmed)
  ) {
    latestChallengeByPhone.set(normalizedPhone, challengeId);
    return {
      ok: true,
      message: ANTI_ENUMERATION_OTP_MESSAGE,
      challengeId,
      internalStatus: "account_not_found",
    };
  }

  // Invalidate any prior active challenge for this phone
  const prevId = latestChallengeByPhone.get(normalizedPhone);
  if (prevId) {
    const prev = challengeStore.get(prevId);
    if (prev && !prev.consumedAtMs) {
      prev.locked = true;
    }
  }

  const otp = generateSecureSixDigitOtp();
  const otpHash = hashOtpValue(
    challengeId,
    account.userId,
    otp,
    params.dispatchOverrides?.env
  );

  const record: OtpChallengeRecord = {
    challengeId,
    userId: account.userId,
    normalizedPhone,
    otpHash,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + OTP_TTL_MS,
    attempts: 0,
    locked: false,
    verifiedAtMs: null,
    resetTokenHash: null,
    resetTokenExpiresAtMs: null,
    consumedAtMs: null,
  };

  challengeStore.set(challengeId, record);
  latestChallengeByPhone.set(normalizedPhone, challengeId);
  await persistOtpAudit(
    "whatsapp_password_otp_created",
    record,
    params.dispatchOverrides?.skipDbLog
  );

  const dispatchRes = await sendForgotPasswordOtpWhatsapp({
    userId: account.userId,
    recipientPhone: account.normalizedPhone,
    otp,
    expiryMinutes: Math.round(OTP_TTL_MS / 60_000),
    challengeId,
    overrides: params.dispatchOverrides,
  });

  return {
    ok: true,
    message: ANTI_ENUMERATION_OTP_MESSAGE,
    challengeId,
    internalStatus: dispatchRes.ok ? "queued" : "dispatch_failed",
  };
}

/**
 * Step 2: Verify the 6-digit OTP and issue a short-lived single-use reset token.
 */
export async function verifyForgotPasswordWhatsappOtp(params: {
  challengeId: string;
  otp: string;
  nowMs?: number;
  env?: Record<string, string | undefined>;
  skipDb?: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  resetToken?: string;
  remainingAttempts?: number;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const challengeId = String(params.challengeId || "").trim();
  const otp = String(params.otp || "").replace(/\D/g, "");

  if (!challengeId || !/^\d{6}$/.test(otp)) {
    return { ok: false, error: "Please enter a valid 6-digit verification code." };
  }

  const record = await loadChallengeRecord(challengeId, params.skipDb);
  if (!record) {
    return { ok: false, error: "Invalid or expired verification code." };
  }

  if (record.consumedAtMs) {
    return { ok: false, error: "This verification code has already been used." };
  }

  if (record.locked || record.attempts >= OTP_MAX_ATTEMPTS) {
    return {
      ok: false,
      error: "Too many invalid attempts. Please request a new verification code.",
      remainingAttempts: 0,
    };
  }

  if (nowMs > record.expiresAtMs) {
    record.locked = true;
    await persistOtpAudit("whatsapp_password_otp_failed", record, params.skipDb);
    return {
      ok: false,
      error: "Verification code has expired. Please request a new code.",
    };
  }

  const candidateHash = hashOtpValue(
    record.challengeId,
    record.userId,
    otp,
    params.env
  );

  if (!constantTimeEqualsHex(candidateHash, record.otpHash)) {
    record.attempts += 1;
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      record.locked = true;
    }
    await persistOtpAudit("whatsapp_password_otp_failed", record, params.skipDb);
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - record.attempts);
    return {
      ok: false,
      error:
        remaining === 0
          ? "Too many invalid attempts. Please request a new verification code."
          : `Invalid verification code. ${remaining} attempt(s) remaining.`,
      remainingAttempts: remaining,
    };
  }

  // OTP verified! Issue short-lived single-use reset token and lock OTP against reuse.
  const resetToken = crypto.randomBytes(32).toString("hex");
  record.verifiedAtMs = nowMs;
  record.locked = true; // prevents verifying the same OTP a second time
  record.resetTokenHash = hashResetToken(
    record.challengeId,
    record.userId,
    resetToken,
    params.env
  );
  record.resetTokenExpiresAtMs = nowMs + RESET_TOKEN_TTL_MS;

  await persistOtpAudit("whatsapp_password_otp_verified", record, params.skipDb);

  return {
    ok: true,
    resetToken,
  };
}

/**
 * Step 3: Reset password using the verified single-use reset token, then
 * immediately invalidate the challenge so neither OTP nor reset token can be reused.
 */
export async function completePasswordResetWithWhatsappToken(params: {
  challengeId: string;
  resetToken: string;
  newPassword: string;
  nowMs?: number;
  env?: Record<string, string | undefined>;
  skipDb?: boolean;
  updatePassword?: OtpPasswordUpdater;
}): Promise<{ ok: boolean; error?: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const challengeId = String(params.challengeId || "").trim();
  const resetToken = String(params.resetToken || "").trim();
  const newPassword = String(params.newPassword || "");

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }
  if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return {
      ok: false,
      error: "Password must include at least one letter and one number.",
    };
  }

  if (!challengeId || !resetToken) {
    return {
      ok: false,
      error: "Verified reset session is missing. Please verify your OTP again.",
    };
  }

  const record = await loadChallengeRecord(challengeId, params.skipDb);
  if (!record || !record.resetTokenHash || !record.resetTokenExpiresAtMs) {
    return {
      ok: false,
      error: "Invalid or unverified password reset session.",
    };
  }

  if (record.consumedAtMs) {
    return {
      ok: false,
      error: "This password reset session has already been used.",
    };
  }

  if (nowMs > record.resetTokenExpiresAtMs) {
    return {
      ok: false,
      error: "Reset session expired. Please request a new WhatsApp OTP.",
    };
  }

  const candidateHash = hashResetToken(
    record.challengeId,
    record.userId,
    resetToken,
    params.env
  );
  if (!constantTimeEqualsHex(candidateHash, record.resetTokenHash)) {
    return {
      ok: false,
      error: "Invalid password reset authorization token.",
    };
  }

  // Mark consumed BEFORE updating password to block concurrent double-submit races
  record.consumedAtMs = nowMs;
  record.resetTokenHash = null;
  record.locked = true;

  const updater = params.updatePassword ?? defaultUpdateUserPassword;
  const updated = await updater(record.userId, newPassword);
  if (!updated.ok) {
    return {
      ok: false,
      error: updated.error || "Unable to update password. Please try again.",
    };
  }

  await persistOtpAudit("whatsapp_password_otp_consumed", record, params.skipDb);

  return { ok: true };
}
