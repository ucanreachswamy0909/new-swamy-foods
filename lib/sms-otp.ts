/**
 * SWAMY FOODS — Secure Server-Side SMS OTP Engine
 *
 * Covers:
 * - Signup phone verification OTP (`purpose: "signup"`)
 * - Login verification OTP (`purpose: "login"`)
 * - Forgot Password OTP (`purpose: "forgot_password"`)
 *
 * SECURITY GUARANTEES:
 * 1. Cryptographically secure 6-digit OTP via `crypto.randomInt(100000, 1000000)`.
 * 2. NEVER stores plaintext OTP — only HMAC-SHA256 hash using server secret.
 * 3. Constant-time comparisons (`crypto.timingSafeEqual`) for OTP and tokens.
 * 4. Short 5-minute OTP expiration, max 5 attempts lockout, 60-second resend cooldown.
 * 5. Anti-enumeration responses for `login` and `forgot_password` so attackers
 *    cannot probe whether a mobile number is registered.
 * 6. NEVER exposes OTP in API responses or logs.
 * 7. NEVER marks a phone number as verified until the server verifies the OTP.
 * 8. Zero new DB migrations — persists hashed-only audit rows to existing
 *    `sf_audit_events` + in-memory store for fast atomic validation.
 */

import crypto from "crypto";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  maskSmsNumber,
  normalizeIndianSmsNumber,
} from "@/lib/notifications/sms-client";
import {
  sendOtpSms,
  type SmsDispatchOverrides,
} from "@/lib/notifications/sms-service";
import {
  defaultResolveOtpAccountByPhone,
  defaultUpdateUserPassword,
  MIN_PASSWORD_LENGTH,
  type EligibleOtpAccount,
  type OtpAccountResolver,
  type OtpPasswordUpdater,
} from "@/lib/whatsapp-otp";

export type SmsOtpPurpose = "signup" | "login" | "forgot_password";

export const SMS_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SMS_ACTION_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SMS_OTP_MAX_ATTEMPTS = 5;
export const SMS_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds

type SmsOtpChallengeRecord = {
  challengeId: string;
  purpose: SmsOtpPurpose;
  userId: string | null;
  normalizedPhone: string;
  otpHash: string;
  createdAtMs: number;
  expiresAtMs: number;
  attempts: number;
  locked: boolean;
  verifiedAtMs: number | null;
  phoneVerified: boolean;
  actionTokenHash: string | null;
  actionTokenExpiresAtMs: number | null;
  consumedAtMs: number | null;
};

const challengeStore = new Map<string, SmsOtpChallengeRecord>();
const latestChallengeByKey = new Map<string, string>();
const lastSendAtByKey = new Map<string, number>();

export function resetSmsOtpStoreForTests(): void {
  challengeStore.clear();
  latestChallengeByKey.clear();
  lastSendAtByKey.clear();
}

const EPHEMERAL_SMS_OTP_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

function getSmsOtpHmacSecret(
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
  return EPHEMERAL_SMS_OTP_FALLBACK_SECRET;
}

export function hashSmsOtpValue(
  challengeId: string,
  purpose: SmsOtpPurpose,
  normalizedPhone: string,
  otp: string,
  env: Record<string, string | undefined> = process.env
): string {
  return crypto
    .createHmac("sha256", getSmsOtpHmacSecret(env))
    .update(`sms_otp:${challengeId}:${purpose}:${normalizedPhone}:${otp.trim()}`)
    .digest("hex");
}

function hashSmsActionToken(
  challengeId: string,
  purpose: SmsOtpPurpose,
  normalizedPhone: string,
  actionToken: string,
  env: Record<string, string | undefined> = process.env
): string {
  return crypto
    .createHmac("sha256", getSmsOtpHmacSecret(env))
    .update(`sms_action:${challengeId}:${purpose}:${normalizedPhone}:${actionToken.trim()}`)
    .digest("hex");
}

function constantTimeEqualsHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSecureSmsSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

async function persistSmsOtpAudit(
  eventType:
    | "sms_otp_created"
    | "sms_otp_verified"
    | "sms_otp_consumed"
    | "sms_otp_failed",
  record: SmsOtpChallengeRecord,
  skipDb?: boolean
): Promise<void> {
  if (skipDb || !isSupabaseAdminConfigured) return;
  try {
    // STRICT SECURITY: Only hashed OTP / hashed token stored — NEVER raw OTP or password.
    await supabaseAdmin.from("sf_audit_events").insert({
      actor_user_id: record.userId,
      actor_role: "customer",
      event_type: eventType,
      entity_type: "sms_otp_challenge",
      entity_id: record.challengeId,
      summary: `SMS OTP event (${record.purpose}): ${eventType}`,
      details: {
        challenge_id: record.challengeId,
        purpose: record.purpose,
        phone_masked: maskSmsNumber(record.normalizedPhone),
        otp_hash: record.otpHash,
        expires_at_ms: record.expiresAtMs,
        attempts: record.attempts,
        locked: record.locked,
        phone_verified: record.phoneVerified,
        action_token_hash: record.actionTokenHash,
        action_token_expires_at_ms: record.actionTokenExpiresAtMs,
        consumed_at_ms: record.consumedAtMs,
      },
      route: "/api/auth/otp/sms",
    });
  } catch {
    // Non-blocking
  }
}

async function loadSmsChallengeRecord(
  challengeId: string,
  skipDb?: boolean
): Promise<SmsOtpChallengeRecord | null> {
  const mem = challengeStore.get(challengeId);
  if (mem) return mem;
  if (skipDb || !isSupabaseAdminConfigured) return null;

  try {
    const res = await supabaseAdmin
      .from("sf_audit_events")
      .select("actor_user_id, details, created_at")
      .eq("entity_type", "sms_otp_challenge")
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
    const purpose = String(details.purpose || "") as SmsOtpPurpose;
    if (purpose !== "signup" && purpose !== "login" && purpose !== "forgot_password") {
      return null;
    }

    const reconstructed: SmsOtpChallengeRecord = {
      challengeId,
      purpose,
      userId: latest.actor_user_id ? String(latest.actor_user_id) : null,
      normalizedPhone: "",
      otpHash: String(details.otp_hash || ""),
      createdAtMs,
      expiresAtMs: Number(details.expires_at_ms || 0),
      attempts: Number(details.attempts || 0),
      locked: Boolean(details.locked),
      verifiedAtMs: details.phone_verified ? Date.now() : null,
      phoneVerified: Boolean(details.phone_verified),
      actionTokenHash: details.action_token_hash
        ? String(details.action_token_hash)
        : null,
      actionTokenExpiresAtMs: details.action_token_expires_at_ms
        ? Number(details.action_token_expires_at_ms)
        : null,
      consumedAtMs: details.consumed_at_ms ? Number(details.consumed_at_ms) : null,
    };

    if (!reconstructed.otpHash) return null;
    challengeStore.set(challengeId, reconstructed);
    return reconstructed;
  } catch {
    return null;
  }
}

export const ANTI_ENUMERATION_SMS_OTP_MESSAGE =
  "If an active Swamy Foods account matches that mobile number, a 6-digit SMS verification code has been queued.";

export const SIGNUP_SMS_OTP_MESSAGE =
  "A 6-digit SMS verification code has been queued for your mobile number. Your mobile number will only be marked verified after you confirm the code.";

/**
 * Step 1: Request an SMS OTP for signup, login, or forgot_password.
 */
export async function requestSmsOtp(params: {
  purpose: SmsOtpPurpose;
  phone: string;
  authenticatedUserId?: string | null;
  nowMs?: number;
  resolveAccount?: OtpAccountResolver;
  dispatchOverrides?: SmsDispatchOverrides;
}): Promise<{
  ok: boolean;
  cooldownActive?: boolean;
  retryAfterSeconds?: number;
  message: string;
  challengeId: string;
  phoneVerified: false;
  /** Internal diagnostic for tests only — NEVER returns plaintext OTP. */
  internalStatus?:
    | "queued"
    | "account_not_found"
    | "cooldown"
    | "dispatch_unconfigured"
    | "dispatch_failed";
}> {
  const nowMs = params.nowMs ?? Date.now();
  const normalized = normalizeIndianSmsNumber(params.phone);
  if (!normalized) {
    return {
      ok: false,
      message: "Please enter a valid 10-digit Indian mobile number.",
      challengeId: "",
      phoneVerified: false,
    };
  }

  const cooldownKey = `${params.purpose}:${normalized.e164Digits}`;
  const lastSend = lastSendAtByKey.get(cooldownKey);
  if (lastSend && nowMs - lastSend < SMS_OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.ceil(
      (SMS_OTP_RESEND_COOLDOWN_MS - (nowMs - lastSend)) / 1000
    );
    return {
      ok: false,
      cooldownActive: true,
      retryAfterSeconds,
      message: `Please wait ${retryAfterSeconds} seconds before requesting another SMS verification code.`,
      challengeId: latestChallengeByKey.get(cooldownKey) || crypto.randomUUID(),
      phoneVerified: false,
      internalStatus: "cooldown",
    };
  }

  // Record cooldown timestamp immediately to eliminate timing oracle
  lastSendAtByKey.set(cooldownKey, nowMs);
  const challengeId = crypto.randomUUID();

  let targetUserId: string | null = params.authenticatedUserId || null;

  if (params.purpose === "login" || params.purpose === "forgot_password") {
    const resolver = params.resolveAccount ?? defaultResolveOtpAccountByPhone;
    const account: EligibleOtpAccount | null = await resolver(normalized.e164Digits);
    if (!account || !account.isActive) {
      latestChallengeByKey.set(cooldownKey, challengeId);
      return {
        ok: true,
        message: ANTI_ENUMERATION_SMS_OTP_MESSAGE,
        challengeId,
        phoneVerified: false,
        internalStatus: "account_not_found",
      };
    }
    targetUserId = account.userId;
  }

  // Lock any previous active challenge for the same purpose + phone
  const prevId = latestChallengeByKey.get(cooldownKey);
  if (prevId) {
    const prev = challengeStore.get(prevId);
    if (prev && !prev.consumedAtMs) {
      prev.locked = true;
    }
  }

  const otp = generateSecureSmsSixDigitOtp();
  const otpHash = hashSmsOtpValue(
    challengeId,
    params.purpose,
    normalized.e164Digits,
    otp,
    params.dispatchOverrides?.env
  );

  const record: SmsOtpChallengeRecord = {
    challengeId,
    purpose: params.purpose,
    userId: targetUserId,
    normalizedPhone: normalized.e164Digits,
    otpHash,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + SMS_OTP_TTL_MS,
    attempts: 0,
    locked: false,
    verifiedAtMs: null,
    phoneVerified: false, // STRICT: never verified until OTP is confirmed
    actionTokenHash: null,
    actionTokenExpiresAtMs: null,
    consumedAtMs: null,
  };

  challengeStore.set(challengeId, record);
  latestChallengeByKey.set(cooldownKey, challengeId);

  await persistSmsOtpAudit(
    "sms_otp_created",
    record,
    params.dispatchOverrides?.skipDbLog
  );

  const dispatchRes = await sendOtpSms({
    purpose: params.purpose,
    recipientPhone: normalized.e164Digits,
    otp,
    expiryMinutes: Math.round(SMS_OTP_TTL_MS / 60_000),
    challengeId,
    userId: targetUserId,
    overrides: params.dispatchOverrides,
  });

  // For signup, explicitly report if SMS gateway is unavailable so users aren't left hanging;
  // for login/forgot_password, preserve strict anti-enumeration messaging unless unconfigured.
  if (
    dispatchRes.status === "skipped_unconfigured" ||
    dispatchRes.status === "skipped_disabled"
  ) {
    return {
      ok: false,
      message:
        "SMS verification is currently unavailable while SMS gateway & DLT templates are being configured. Please use Email or WhatsApp.",
      challengeId,
      phoneVerified: false,
      internalStatus: "dispatch_unconfigured",
    };
  }

  return {
    ok: true,
    message:
      params.purpose === "signup"
        ? SIGNUP_SMS_OTP_MESSAGE
        : ANTI_ENUMERATION_SMS_OTP_MESSAGE,
    challengeId,
    phoneVerified: false,
    internalStatus: dispatchRes.ok ? "queued" : "dispatch_failed",
  };
}

/**
 * Step 2: Verify the 6-digit SMS OTP server-side.
 * Marks `phoneVerified: true` ONLY when the HMAC hash matches in constant time
 * within TTL and attempt bounds. Issues a single-use short-lived action token.
 */
export async function verifySmsOtp(params: {
  challengeId: string;
  purpose: SmsOtpPurpose;
  phone: string;
  otp: string;
  nowMs?: number;
  env?: Record<string, string | undefined>;
  skipDb?: boolean;
  onPhoneVerified?: (userId: string, normalizedPhone: string) => Promise<void>;
}): Promise<{
  ok: boolean;
  phoneVerified: boolean;
  error?: string;
  actionToken?: string;
  remainingAttempts?: number;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const challengeId = String(params.challengeId || "").trim();
  const otp = String(params.otp || "").replace(/\D/g, "");
  const normalized = normalizeIndianSmsNumber(params.phone);

  if (!challengeId || !normalized || !/^\d{6}$/.test(otp)) {
    return {
      ok: false,
      phoneVerified: false,
      error: "Please enter a valid mobile number and 6-digit verification code.",
    };
  }

  const record = await loadSmsChallengeRecord(challengeId, params.skipDb);
  if (!record || record.purpose !== params.purpose) {
    return {
      ok: false,
      phoneVerified: false,
      error: "Invalid or expired verification code.",
    };
  }

  if (record.normalizedPhone && record.normalizedPhone !== normalized.e164Digits) {
    return {
      ok: false,
      phoneVerified: false,
      error: "Mobile number does not match this verification session.",
    };
  }

  if (record.consumedAtMs) {
    return {
      ok: false,
      phoneVerified: false,
      error: "This verification code has already been used.",
    };
  }

  if (record.locked || record.attempts >= SMS_OTP_MAX_ATTEMPTS) {
    return {
      ok: false,
      phoneVerified: false,
      error: "Too many invalid attempts. Please request a new SMS code.",
      remainingAttempts: 0,
    };
  }

  if (nowMs > record.expiresAtMs) {
    record.locked = true;
    await persistSmsOtpAudit("sms_otp_failed", record, params.skipDb);
    return {
      ok: false,
      phoneVerified: false,
      error: "Verification code has expired. Please request a new code.",
    };
  }

  const candidateHash = hashSmsOtpValue(
    record.challengeId,
    record.purpose,
    normalized.e164Digits,
    otp,
    params.env
  );

  if (!constantTimeEqualsHex(candidateHash, record.otpHash)) {
    record.attempts += 1;
    if (record.attempts >= SMS_OTP_MAX_ATTEMPTS) {
      record.locked = true;
    }
    await persistSmsOtpAudit("sms_otp_failed", record, params.skipDb);
    const remaining = Math.max(0, SMS_OTP_MAX_ATTEMPTS - record.attempts);
    return {
      ok: false,
      phoneVerified: false,
      error:
        remaining === 0
          ? "Too many invalid attempts. Please request a new SMS code."
          : `Invalid verification code. ${remaining} attempt(s) remaining.`,
      remainingAttempts: remaining,
    };
  }

  // Verified! Lock OTP against replay and issue a single-use action token.
  const actionToken = crypto.randomBytes(32).toString("hex");
  record.normalizedPhone = normalized.e164Digits;
  record.verifiedAtMs = nowMs;
  record.phoneVerified = true;
  record.locked = true;
  record.actionTokenHash = hashSmsActionToken(
    record.challengeId,
    record.purpose,
    normalized.e164Digits,
    actionToken,
    params.env
  );
  record.actionTokenExpiresAtMs = nowMs + SMS_ACTION_TOKEN_TTL_MS;

  await persistSmsOtpAudit("sms_otp_verified", record, params.skipDb);

  // Only mark user phone verified AFTER OTP verification succeeds
  if (params.purpose === "signup" && record.userId) {
    if (params.onPhoneVerified) {
      await params.onPhoneVerified(record.userId, normalized.e164Digits);
    } else if (!params.skipDb && isSupabaseAdminConfigured) {
      await supabaseAdmin.auth.admin
        .updateUserById(record.userId, {
          user_metadata: {
            phone: normalized.e164Digits,
            phone_verified_via_sms: true,
            phone_verified_at: new Date(nowMs).toISOString(),
          },
        })
        .catch(() => {});
    }
  }

  return {
    ok: true,
    phoneVerified: true,
    actionToken,
  };
}

/**
 * Step 3 (Forgot Password): Reset password using a verified single-use SMS action token.
 */
export async function completePasswordResetWithSmsToken(params: {
  challengeId: string;
  phone: string;
  actionToken: string;
  newPassword: string;
  nowMs?: number;
  env?: Record<string, string | undefined>;
  skipDb?: boolean;
  updatePassword?: OtpPasswordUpdater;
}): Promise<{ ok: boolean; error?: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const challengeId = String(params.challengeId || "").trim();
  const actionToken = String(params.actionToken || "").trim();
  const newPassword = String(params.newPassword || "");
  const normalized = normalizeIndianSmsNumber(params.phone);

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

  if (!challengeId || !actionToken || !normalized) {
    return {
      ok: false,
      error: "Verified SMS reset session is missing. Please verify your OTP again.",
    };
  }

  const record = await loadSmsChallengeRecord(challengeId, params.skipDb);
  if (
    !record ||
    record.purpose !== "forgot_password" ||
    !record.userId ||
    !record.phoneVerified ||
    !record.actionTokenHash ||
    !record.actionTokenExpiresAtMs
  ) {
    return {
      ok: false,
      error: "Invalid or unverified SMS password reset session.",
    };
  }

  if (record.consumedAtMs) {
    return {
      ok: false,
      error: "This SMS password reset session has already been used.",
    };
  }

  if (nowMs > record.actionTokenExpiresAtMs) {
    return {
      ok: false,
      error: "SMS reset session expired. Please request a new verification code.",
    };
  }

  const candidateHash = hashSmsActionToken(
    record.challengeId,
    "forgot_password",
    normalized.e164Digits,
    actionToken,
    params.env
  );

  if (!constantTimeEqualsHex(candidateHash, record.actionTokenHash)) {
    return {
      ok: false,
      error: "Invalid SMS password reset authorization token.",
    };
  }

  // Mark consumed before password update to block concurrent double-submit races
  record.consumedAtMs = nowMs;
  record.actionTokenHash = null;
  record.locked = true;

  const updater = params.updatePassword ?? defaultUpdateUserPassword;
  const updated = await updater(record.userId, newPassword);
  if (!updated.ok) {
    return {
      ok: false,
      error: updated.error || "Unable to update password. Please try again.",
    };
  }

  await persistSmsOtpAudit("sms_otp_consumed", record, params.skipDb);
  return { ok: true };
}

/**
 * Verify and consume a single-use signup/login SMS verification token on the server.
 */
export async function consumeVerifiedSmsActionToken(params: {
  challengeId: string;
  purpose: "signup" | "login";
  phone: string;
  actionToken: string;
  nowMs?: number;
  env?: Record<string, string | undefined>;
  skipDb?: boolean;
}): Promise<{ ok: boolean; normalizedPhone?: string; userId?: string | null; error?: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const normalized = normalizeIndianSmsNumber(params.phone);
  if (!params.challengeId || !params.actionToken || !normalized) {
    return { ok: false, error: "Invalid verification session." };
  }

  const record = await loadSmsChallengeRecord(params.challengeId, params.skipDb);
  if (
    !record ||
    record.purpose !== params.purpose ||
    !record.phoneVerified ||
    !record.actionTokenHash ||
    !record.actionTokenExpiresAtMs
  ) {
    return { ok: false, error: "Phone number has not been verified via SMS OTP." };
  }

  if (record.consumedAtMs) {
    return { ok: false, error: "This verification token has already been used." };
  }

  if (nowMs > record.actionTokenExpiresAtMs) {
    return { ok: false, error: "Verification token expired. Please verify again." };
  }

  const candidateHash = hashSmsActionToken(
    record.challengeId,
    params.purpose,
    normalized.e164Digits,
    params.actionToken,
    params.env
  );

  if (!constantTimeEqualsHex(candidateHash, record.actionTokenHash)) {
    return { ok: false, error: "Invalid SMS verification token." };
  }

  record.consumedAtMs = nowMs;
  record.actionTokenHash = null;
  record.locked = true;
  await persistSmsOtpAudit("sms_otp_consumed", record, params.skipDb);

  return {
    ok: true,
    normalizedPhone: normalized.e164Digits,
    userId: record.userId,
  };
}
