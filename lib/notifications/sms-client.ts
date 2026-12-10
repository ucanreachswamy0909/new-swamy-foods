/**
 * SWAMY FOODS — Centralized Server-Only MSGINFO SMS API Client
 *
 * CRITICAL COMPLIANCE & HONESTY GUARANTEES:
 * 1. SERVER-ONLY: Reads dedicated SMS environment variables exclusively on the
 *    server. NEVER falls back to WhatsApp `MSGINFO_API_KEY`, NEVER calls
 *    WhatsApp `send-text` to send SMS, and NEVER exposes credentials to clients
 *    or logs.
 * 2. ZERO INVENTED ENDPOINTS: MSGINFO's official SMS API endpoint, auth method,
 *    and parameter schema have NOT been verified from official MSGINFO SMS
 *    documentation. Therefore this client REQUIRES explicit server-side
 *    `MSGINFO_SMS_API_URL`, `MSGINFO_SMS_API_KEY`, `MSGINFO_SMS_SENDER_ID`,
 *    `MSGINFO_SMS_DLT_ENTITY_ID`, and per-event `MSGINFO_SMS_TEMPLATE_ID_*`.
 *    When any required setting is missing, it fails closed honestly with
 *    `status: "skipped_unconfigured"`.
 * 3. INDIA TRAI DLT ENFORCEMENT: Every SMS payload requires an approved
 *    6-character Sender ID, Principal Entity ID, and 12-20 digit DLT Template ID.
 * 4. STRICT URL & SECRET PROTECTION: Validates `MSGINFO_SMS_API_URL` and
 *    `MSGINFO_SMS_DLR_URL` as public HTTPS endpoints (blocking internal,
 *    loopback, link-local, metadata, and private RFC1918 addresses), enforces
 *    request timeouts and bounded transient retries, and redacts secrets from
 *    all error strings.
 * 5. HONEST DELIVERY SEMANTICS: HTTP acceptance returns `status: "queued"` and
 *    `deliveryConfirmed: false` unless a verified Delivery Report (DLR) check
 *    confirms handset delivery.
 */

import {
  getSmsTemplateConfigSummary,
  validateDltTemplateId,
} from "@/lib/notifications/sms-templates";

export type SmsProviderStatus =
  | "queued"
  | "failed"
  | "skipped_unconfigured"
  | "skipped_invalid_recipient"
  | "skipped_invalid_payload";

export type SmsClientErrorCode =
  | "CLIENT_EXECUTION_BLOCKED"
  | "UNVERIFIED_SMS_ENDPOINT"
  | "INVALID_SMS_ENDPOINT_URL"
  | "MISSING_SMS_API_KEY"
  | "MISSING_SENDER_ID"
  | "INVALID_SENDER_ID"
  | "MISSING_DLT_ENTITY_ID"
  | "INVALID_DLT_ENTITY_ID"
  | "MISSING_DLT_TEMPLATE_ID"
  | "INVALID_DLT_TEMPLATE_ID"
  | "INVALID_NUMBER"
  | "INVALID_MESSAGE"
  | "INVALID_API_KEY"
  | "INSUFFICIENT_CREDITS"
  | "DLT_REJECTED"
  | "IP_RESTRICTED"
  | "RATE_LIMITED"
  | "PROVIDER_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT";

export type SmsSendResult = {
  ok: boolean;
  provider: "msginfo_sms";
  /** Always "queued" on HTTP submit acceptance — never claims final handset delivery. */
  status: SmsProviderStatus;
  /** Strictly false on submit; handset delivery requires a verified DLR check/webhook. */
  deliveryConfirmed: boolean;
  providerMessageId: string | null;
  providerStatus: string | null;
  providerMessage: string | null;
  httpStatus: number | null;
  errorCode: SmsClientErrorCode | null;
  errorMessage: string | null;
  attempts: number;
  recipientMasked: string | null;
  dltTemplateId: string | null;
};

export type SmsDeliveryReportResult = {
  ok: boolean;
  configured: boolean;
  providerMessageId: string;
  deliveryConfirmed: boolean;
  deliveryStatus: "delivered" | "pending" | "failed" | "unknown" | "unconfigured";
  providerRawStatus: string | null;
  errorMessage: string | null;
};

export type SmsClientOptions = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
};

export type NormalizedIndianSmsNumber = {
  /** 10-digit Indian mobile: e.g. 9876543210 */
  tenDigit: string;
  /** 12-digit digits-only international: e.g. 919876543210 */
  e164Digits: string;
  /** E.164 with leading plus: e.g. +919876543210 */
  e164Plus: string;
  /** Safe masked representation for logs: e.g. 91******3210 */
  masked: string;
};

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 350;
const MAX_SMS_LENGTH = 1000;

type CanonicalParamKey =
  | "apiKey"
  | "mobile"
  | "message"
  | "senderId"
  | "entityId"
  | "templateId"
  | "route";

const DEFAULT_PARAM_MAP: Record<CanonicalParamKey, string> = {
  apiKey: "api_key",
  mobile: "mobile",
  message: "message",
  senderId: "sender_id",
  entityId: "dlt_entity_id",
  templateId: "dlt_template_id",
  route: "route",
};

const ALLOWED_PARAM_KEYS = new Set<string>(Object.keys(DEFAULT_PARAM_MAP));

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Strip SMS API keys, bearer tokens, or query secrets from any error/log string.
 */
export function redactSmsSecrets(
  input: string | null | undefined,
  knownSecrets: Array<string | undefined | null> = []
): string {
  let out = String(input || "");
  for (const secret of knownSecrets) {
    const clean = String(secret || "").trim();
    if (clean.length >= 4) {
      out = out.split(clean).join("[REDACTED]");
    }
  }
  out = out.replace(
    /([?&](?:api_?key|authkey|apikey|token|password|secret)=)[^&\s"'<>]+/gi,
    "$1[REDACTED]"
  );
  out = out.replace(
    /((?:api_?key|authkey|apikey|x-api-key|authorization)["'\s:=]+)[^\s"',}&]+/gi,
    "$1[REDACTED]"
  );
  out = out.replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]");
  return out.slice(0, 500);
}

/**
 * Validate and normalize an Indian mobile number for SMS dispatch.
 * Accepts 10-digit (`9876543210`), `0`-prefixed, `91`-prefixed, `+91`, or `0091`.
 */
export function normalizeIndianSmsNumber(
  raw: string | number | null | undefined
): NormalizedIndianSmsNumber | null {
  if (raw === null || raw === undefined) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!digits) return null;

  let tenDigit: string | null = null;
  if (/^[6-9]\d{9}$/.test(digits)) {
    tenDigit = digits;
  } else if (/^0[6-9]\d{9}$/.test(digits)) {
    tenDigit = digits.slice(1);
  } else if (/^91[6-9]\d{9}$/.test(digits)) {
    tenDigit = digits.slice(2);
  } else if (/^0091[6-9]\d{9}$/.test(digits)) {
    tenDigit = digits.slice(4);
  }

  if (!tenDigit) return null;

  const e164Digits = `91${tenDigit}`;
  return {
    tenDigit,
    e164Digits,
    e164Plus: `+${e164Digits}`,
    masked: `91******${tenDigit.slice(-4)}`,
  };
}

export function maskSmsNumber(
  raw: string | number | null | undefined
): string | null {
  const normalized = normalizeIndianSmsNumber(raw);
  if (normalized) return normalized.masked;
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 4) return null;
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Validate TRAI DLT Sender ID / Header (strictly 6 alphanumeric characters).
 */
export function validateDltSenderId(
  raw: string | null | undefined
): string | null {
  const cleaned = String(raw || "").trim();
  if (!/^[A-Za-z0-9]{6}$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Validate TRAI DLT Principal Entity (PE) ID (12 to 20 numeric digits).
 */
export function validateDltEntityId(
  raw: string | null | undefined
): string | null {
  const cleaned = String(raw || "").trim();
  if (!/^\d{12,20}$/.test(cleaned)) return null;
  return cleaned;
}

function isBlockedInternalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !h ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "::" ||
    h === "metadata.google.internal" ||
    h === "metadata"
  ) {
    return true;
  }

  // Reject hex/octal/integer shorthand IPs like 2130706433 or 0x7f000001
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) {
    return true;
  }

  // IPv4 private / loopback / link-local / metadata / CGNAT
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  // IPv6 loopback / private / link-local / IPv4-mapped
  if (
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80") ||
    h.includes("::ffff:")
  ) {
    return true;
  }

  // Must contain a dot for a public FQDN
  if (!h.includes(".")) return true;

  return false;
}

/**
 * Strictly validate an external SMS API or DLR endpoint URL:
 * - Must be valid HTTPS
 * - No embedded username/password
 * - Must resolve to a public hostname (blocks localhost, private, metadata IPs)
 * - Blocks accidental misuse of MSGINFO WhatsApp endpoints (`/api/send-text`, etc.)
 */
export function validateSmsApiUrl(
  rawUrl: string | null | undefined
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, error: "MSGINFO_SMS_API_URL is not configured." };
  }
  if (trimmed.length > 1024) {
    return { ok: false, error: "SMS API URL exceeds maximum length." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "SMS API URL is not a valid URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "SMS API URL must use HTTPS." };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "SMS API URL must not contain embedded credentials.",
    };
  }

  if (isBlockedInternalHost(parsed.hostname)) {
    return {
      ok: false,
      error: "SMS API URL points to a blocked local or private network host.",
    };
  }

  // Guard against mistakenly pointing SMS to the MSGINFO WhatsApp endpoints
  const lowerPath = parsed.pathname.toLowerCase();
  if (
    parsed.hostname.toLowerCase().endsWith("msginfo.co.in") &&
    (lowerPath === "/api/send-text" ||
      lowerPath === "/api/send-image" ||
      lowerPath === "/api/send-media")
  ) {
    return {
      ok: false,
      error:
        "MSGINFO WhatsApp endpoints (/api/send-text, /api/send-image, /api/send-media) cannot be used for SMS. Configure the official verified MSGINFO SMS API endpoint.",
    };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Validate outbound SMS text to ensure it is non-empty, within bounds,
 * and never leaks server secrets.
 */
export function validateSmsMessageText(
  message: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): { ok: true; text: string } | { ok: false; error: string } {
  const text = String(message || "").replace(/\r\n/g, "\n").trim();
  if (!text) {
    return { ok: false, error: "SMS message text cannot be empty." };
  }
  if (text.length > MAX_SMS_LENGTH) {
    return {
      ok: false,
      error: `SMS message exceeds maximum length (${MAX_SMS_LENGTH} chars).`,
    };
  }

  const secretValues = [
    env.MSGINFO_SMS_API_KEY,
    env.MSGINFO_API_KEY,
    env.RAZORPAY_KEY_SECRET,
    env.RAZORPAY_WEBHOOK_SECRET,
    env.SUPABASE_SERVICE_ROLE_KEY,
    env.INVOICE_SECRET,
    env.SHIPROCKET_PASSWORD,
  ]
    .map((v) => String(v || "").trim())
    .filter((v) => v.length >= 8);

  for (const secret of secretValues) {
    if (text.includes(secret)) {
      return {
        ok: false,
        error: "Blocked outbound SMS containing a server secret.",
      };
    }
  }

  return { ok: true, text };
}

function parseParamMap(
  rawJson: string | undefined
): Record<CanonicalParamKey, string> {
  const merged: Record<CanonicalParamKey, string> = { ...DEFAULT_PARAM_MAP };
  const trimmed = String(rawJson || "").trim();
  if (!trimmed) return merged;

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (
          ALLOWED_PARAM_KEYS.has(k) &&
          typeof v === "string" &&
          /^[A-Za-z0-9_.-]{1,40}$/.test(v.trim())
        ) {
          merged[k as CanonicalParamKey] = v.trim();
        }
      }
    }
  } catch {
    // Ignore malformed override JSON and fall back to canonical names
  }

  return merged;
}

/**
 * Safe server-side configuration summary for Admin UI and health checks.
 * NEVER exposes API keys, full endpoint URLs, or full DLT IDs.
 */
export function getMsginfoSmsConfigStatus(
  env: Record<string, string | undefined> = process.env
) {
  const endpointCheck = validateSmsApiUrl(env.MSGINFO_SMS_API_URL);
  const dlrCheck = env.MSGINFO_SMS_DLR_URL
    ? validateSmsApiUrl(env.MSGINFO_SMS_DLR_URL)
    : { ok: false as const, error: "Not configured" };

  const smsApiKeyConfigured = Boolean(String(env.MSGINFO_SMS_API_KEY || "").trim());
  const senderId = validateDltSenderId(env.MSGINFO_SMS_SENDER_ID);
  const dltEntityId = validateDltEntityId(env.MSGINFO_SMS_DLT_ENTITY_ID);
  const templates = getSmsTemplateConfigSummary(env);

  const missingRequirements: string[] = [];
  if (!endpointCheck.ok) {
    missingRequirements.push("MSGINFO_SMS_API_URL (official verified MSGINFO SMS endpoint)");
  }
  if (!smsApiKeyConfigured) {
    missingRequirements.push(
      "MSGINFO_SMS_API_KEY (separate SMS API key — WhatsApp MSGINFO_API_KEY is NOT reused)"
    );
  }
  if (!senderId) {
    missingRequirements.push("MSGINFO_SMS_SENDER_ID (approved 6-character TRAI DLT header)");
  }
  if (!dltEntityId) {
    missingRequirements.push(
      "MSGINFO_SMS_DLT_ENTITY_ID (TRAI DLT Principal Entity ID, 12-20 digits)"
    );
  }
  if (templates.configuredCount === 0) {
    missingRequirements.push(
      "MSGINFO_SMS_TEMPLATE_ID_* (approved TRAI DLT content template IDs)"
    );
  }

  const transportReady =
    endpointCheck.ok &&
    smsApiKeyConfigured &&
    Boolean(senderId) &&
    Boolean(dltEntityId);

  return {
    provider: "msginfo_sms" as const,
    /** True ONLY when endpoint, separate SMS key, Sender ID, DLT PE ID, and >=1 template ID are valid. */
    configured: transportReady && templates.configuredCount > 0,
    transportReady,
    endpointConfigured: endpointCheck.ok,
    smsApiKeyConfigured,
    senderIdConfigured: Boolean(senderId),
    senderIdPreview: senderId || null,
    dltEntityConfigured: Boolean(dltEntityId),
    dlrConfigured: dlrCheck.ok,
    deliveryConfirmationAvailable: dlrCheck.ok,
    templateConfiguredCount: templates.configuredCount,
    templateTotalCount: templates.totalTemplates,
    missingTemplateEnvVars: templates.missingEnvVars,
    missingRequirements,
    honestStatusNotice:
      "MSGINFO SMS API endpoint & credentials are strictly isolated from WhatsApp. Submit responses confirm queuing only unless a verified Delivery Report (DLR) endpoint confirms handset delivery.",
  };
}

export function classifySmsProviderResponse(params: {
  httpStatus: number;
  bodyText: string;
  secretsToRedact?: Array<string | undefined>;
}): {
  queued: boolean;
  retryable: boolean;
  providerMessageId: string | null;
  providerStatus: string | null;
  providerMessage: string | null;
  errorCode: SmsClientErrorCode | null;
  errorMessage: string | null;
} {
  let parsed: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(params.bodyText);
    if (json && typeof json === "object" && !Array.isArray(json)) {
      parsed = json as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  const rawMessage = String(
    parsed?.message ??
      parsed?.msg ??
      parsed?.error ??
      parsed?.detail ??
      parsed?.description ??
      params.bodyText ??
      ""
  ).trim();
  const safeMessage = redactSmsSecrets(rawMessage, params.secretsToRedact);
  const lower = safeMessage.toLowerCase();

  const dataObj =
    parsed?.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : null;

  const rawId =
    parsed?.message_id ??
    parsed?.messageId ??
    parsed?.request_id ??
    parsed?.requestId ??
    parsed?.job_id ??
    parsed?.task_id ??
    parsed?.id ??
    dataObj?.message_id ??
    dataObj?.request_id ??
    dataObj?.id ??
    null;

  const providerMessageId =
    rawId !== null && rawId !== undefined && String(rawId).trim()
      ? String(rawId).trim().slice(0, 160)
      : null;

  const rawStatus =
    parsed?.delivery_status ??
    parsed?.queue_status ??
    dataObj?.status ??
    (typeof parsed?.status === "string" ? parsed.status : null);
  const providerStatus = rawStatus ? String(rawStatus).trim().slice(0, 80) : null;

  const explicitSuccess =
    parsed?.status === true ||
    parsed?.success === true ||
    String(parsed?.status || "").toLowerCase() === "success" ||
    String(parsed?.status || "").toLowerCase() === "ok" ||
    String(parsed?.status || "").toLowerCase() === "queued" ||
    String(parsed?.status || "").toLowerCase() === "submitted";

  const explicitFailure =
    parsed?.status === false ||
    parsed?.success === false ||
    String(parsed?.status || "").toLowerCase() === "error" ||
    String(parsed?.status || "").toLowerCase() === "failed" ||
    String(parsed?.status || "").toLowerCase() === "rejected";

  if (
    params.httpStatus === 401 ||
    params.httpStatus === 403 ||
    lower.includes("invalid api") ||
    lower.includes("invalid key") ||
    lower.includes("unauthorized")
  ) {
    if (lower.includes("ip ") || lower.includes("whitelist")) {
      return {
        queued: false,
        retryable: false,
        providerMessageId: null,
        providerStatus,
        providerMessage: safeMessage || "SMS provider rejected server IP address.",
        errorCode: "IP_RESTRICTED",
        errorMessage: safeMessage || "Server IP is not whitelisted on SMS provider.",
      };
    }
    return {
      queued: false,
      retryable: false,
      providerMessageId: null,
      providerStatus,
      providerMessage: safeMessage || "SMS API key rejected.",
      errorCode: "INVALID_API_KEY",
      errorMessage: safeMessage || "SMS API key is invalid or unauthorized.",
    };
  }

  if (
    lower.includes("insufficient") ||
    lower.includes("credit") ||
    lower.includes("balance") ||
    lower.includes("expired")
  ) {
    return {
      queued: false,
      retryable: false,
      providerMessageId: null,
      providerStatus,
      providerMessage: safeMessage || "Insufficient SMS balance or inactive account.",
      errorCode: "INSUFFICIENT_CREDITS",
      errorMessage: safeMessage || "Insufficient SMS credits or expired plan.",
    };
  }

  if (
    lower.includes("dlt") ||
    lower.includes("template") ||
    lower.includes("sender id") ||
    lower.includes("header") ||
    lower.includes("entity")
  ) {
    return {
      queued: false,
      retryable: false,
      providerMessageId: null,
      providerStatus,
      providerMessage: safeMessage || "TRAI DLT template/header rejected by provider.",
      errorCode: "DLT_REJECTED",
      errorMessage: safeMessage || "SMS rejected due to TRAI DLT configuration.",
    };
  }

  if (params.httpStatus === 429 || lower.includes("rate limit") || lower.includes("too many")) {
    return {
      queued: false,
      retryable: true,
      providerMessageId: null,
      providerStatus,
      providerMessage: safeMessage || "SMS provider rate limit exceeded.",
      errorCode: "RATE_LIMITED",
      errorMessage: safeMessage || "SMS provider rate limit exceeded.",
    };
  }

  if (params.httpStatus >= 200 && params.httpStatus < 300 && !explicitFailure) {
    if (explicitSuccess || providerMessageId) {
      return {
        queued: true,
        retryable: false,
        providerMessageId,
        providerStatus: providerStatus || "queued",
        providerMessage: safeMessage || "SMS accepted by provider queue.",
        errorCode: null,
        errorMessage: null,
      };
    }
  }

  const retryable = params.httpStatus === 408 || params.httpStatus >= 500;
  return {
    queued: false,
    retryable,
    providerMessageId: null,
    providerStatus,
    providerMessage: safeMessage || null,
    errorCode: "PROVIDER_ERROR",
    errorMessage: safeMessage || `SMS provider returned HTTP ${params.httpStatus}.`,
  };
}

/**
 * Send a single DLT-compliant SMS using the configured official SMS endpoint.
 * Strictly server-only. Fails closed if ANY provider or TRAI DLT setting is missing.
 */
export async function sendMsginfoSms(
  params: {
    mobile: string | number | null | undefined;
    message: string;
    dltTemplateId: string;
    routeOverride?: string;
  },
  options?: SmsClientOptions
): Promise<SmsSendResult> {
  if (typeof window !== "undefined") {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "failed",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "CLIENT_EXECUTION_BLOCKED",
      errorMessage: "SMS client can only execute on the server.",
      attempts: 0,
      recipientMasked: null,
      dltTemplateId: null,
    };
  }

  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1000, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxRetries = Math.max(0, Math.min(2, options?.maxRetries ?? DEFAULT_MAX_RETRIES));
  const retryDelayMs = Math.max(0, options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);

  const normalized = normalizeIndianSmsNumber(params.mobile);
  if (!normalized) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_invalid_recipient",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      errorMessage: "Recipient Indian mobile number is missing or invalid.",
      attempts: 0,
      recipientMasked: maskSmsNumber(params.mobile),
      dltTemplateId: null,
    };
  }

  const validTemplateId = validateDltTemplateId(params.dltTemplateId);
  if (!validTemplateId) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: params.dltTemplateId ? "INVALID_DLT_TEMPLATE_ID" : "MISSING_DLT_TEMPLATE_ID",
      errorMessage: "Approved 12-20 digit TRAI DLT Template ID is required.",
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: null,
    };
  }

  const msgCheck = validateSmsMessageText(params.message, env);
  if (!msgCheck.ok) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_invalid_payload",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_MESSAGE",
      errorMessage: msgCheck.error,
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: validTemplateId,
    };
  }

  // Strictly require verified official SMS endpoint URL — never guess or fall back to WhatsApp
  const rawEndpoint = String(env.MSGINFO_SMS_API_URL || "").trim();
  if (!rawEndpoint) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "UNVERIFIED_SMS_ENDPOINT",
      errorMessage:
        "MSGINFO_SMS_API_URL is not configured. Official MSGINFO SMS API documentation is required before live SMS dispatch.",
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: validTemplateId,
    };
  }

  const endpointCheck = validateSmsApiUrl(rawEndpoint);
  if (!endpointCheck.ok) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_SMS_ENDPOINT_URL",
      errorMessage: endpointCheck.error,
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: validTemplateId,
    };
  }

  // Strictly require separate SMS API key — NEVER reuse WhatsApp MSGINFO_API_KEY
  const smsApiKey = String(env.MSGINFO_SMS_API_KEY || "").trim();
  if (!smsApiKey) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "MISSING_SMS_API_KEY",
      errorMessage:
        "MSGINFO_SMS_API_KEY is not configured. WhatsApp MSGINFO_API_KEY is intentionally never reused for SMS.",
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: validTemplateId,
    };
  }

  const rawSenderId = String(env.MSGINFO_SMS_SENDER_ID || "").trim();
  const senderId = validateDltSenderId(rawSenderId);
  if (!senderId) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: rawSenderId ? "INVALID_SENDER_ID" : "MISSING_SENDER_ID",
      errorMessage:
        "Approved 6-character TRAI DLT Sender ID (MSGINFO_SMS_SENDER_ID) is required.",
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: validTemplateId,
    };
  }

  const rawEntityId = String(env.MSGINFO_SMS_DLT_ENTITY_ID || "").trim();
  const entityId = validateDltEntityId(rawEntityId);
  if (!entityId) {
    return {
      ok: false,
      provider: "msginfo_sms",
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerMessageId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: rawEntityId ? "INVALID_DLT_ENTITY_ID" : "MISSING_DLT_ENTITY_ID",
      errorMessage:
        "Approved 12-20 digit TRAI DLT Principal Entity ID (MSGINFO_SMS_DLT_ENTITY_ID) is required.",
      attempts: 0,
      recipientMasked: normalized.masked,
      dltTemplateId: validTemplateId,
    };
  }

  const paramMap = parseParamMap(env.MSGINFO_SMS_PARAM_MAP_JSON);
  const httpMethod =
    String(env.MSGINFO_SMS_HTTP_METHOD || "POST").trim().toUpperCase() === "GET"
      ? "GET"
      : "POST";
  const authMode = String(env.MSGINFO_SMS_AUTH_MODE || "bearer")
    .trim()
    .toLowerCase();
  const authHeaderName =
    String(env.MSGINFO_SMS_AUTH_HEADER || "x-api-key").trim() || "x-api-key";
  const numberFormat = String(env.MSGINFO_SMS_NUMBER_FORMAT || "91")
    .trim()
    .toLowerCase();
  const routeValue = String(
    params.routeOverride || env.MSGINFO_SMS_ROUTE || ""
  ).trim();

  const formattedRecipient =
    numberFormat === "10"
      ? normalized.tenDigit
      : numberFormat === "+91"
        ? normalized.e164Plus
        : normalized.e164Digits;

  const payloadFields: Record<string, string> = {
    [paramMap.mobile]: formattedRecipient,
    [paramMap.message]: msgCheck.text,
    [paramMap.senderId]: senderId,
    [paramMap.entityId]: entityId,
    [paramMap.templateId]: validTemplateId,
  };
  if (routeValue) {
    payloadFields[paramMap.route] = routeValue;
  }

  const headers: Record<string, string> = {
    Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
  };
  const requestUrl = new URL(endpointCheck.url);

  if (authMode === "header") {
    headers[authHeaderName] = smsApiKey;
  } else if (authMode === "query") {
    requestUrl.searchParams.set(paramMap.apiKey, smsApiKey);
  } else if (authMode === "body" && httpMethod === "POST") {
    payloadFields[paramMap.apiKey] = smsApiKey;
  } else {
    headers.Authorization = `Bearer ${smsApiKey}`;
  }

  let fetchBody: string | undefined;
  if (httpMethod === "GET") {
    for (const [k, v] of Object.entries(payloadFields)) {
      requestUrl.searchParams.set(k, v);
    }
  } else {
    headers["Content-Type"] = "application/json";
    fetchBody = JSON.stringify(payloadFields);
  }

  const totalAttempts = 1 + maxRetries;
  let attempts = 0;
  let lastResult: SmsSendResult = {
    ok: false,
    provider: "msginfo_sms",
    status: "failed",
    deliveryConfirmed: false,
    providerMessageId: null,
    providerStatus: null,
    providerMessage: null,
    httpStatus: null,
    errorCode: "NETWORK_ERROR",
    errorMessage: "Unable to contact SMS provider.",
    attempts: 0,
    recipientMasked: normalized.masked,
    dltTemplateId: validTemplateId,
  };

  while (attempts < totalAttempts) {
    attempts += 1;
    try {
      const response = await fetchImpl(requestUrl.toString(), {
        method: httpMethod,
        headers,
        body: fetchBody,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });

      const bodyText = await response.text().catch(() => "");
      const classified = classifySmsProviderResponse({
        httpStatus: response.status,
        bodyText,
        secretsToRedact: [smsApiKey, env.MSGINFO_API_KEY],
      });

      if (classified.queued) {
        return {
          ok: true,
          provider: "msginfo_sms",
          status: "queued",
          deliveryConfirmed: false,
          providerMessageId: classified.providerMessageId,
          providerStatus: classified.providerStatus || "queued",
          providerMessage: classified.providerMessage,
          httpStatus: response.status,
          errorCode: null,
          errorMessage: null,
          attempts,
          recipientMasked: normalized.masked,
          dltTemplateId: validTemplateId,
        };
      }

      lastResult = {
        ok: false,
        provider: "msginfo_sms",
        status: "failed",
        deliveryConfirmed: false,
        providerMessageId: null,
        providerStatus: classified.providerStatus,
        providerMessage: classified.providerMessage,
        httpStatus: response.status,
        errorCode: classified.errorCode,
        errorMessage: classified.errorMessage,
        attempts,
        recipientMasked: normalized.masked,
        dltTemplateId: validTemplateId,
      };

      if (classified.retryable && attempts < totalAttempts) {
        await sleep(retryDelayMs * attempts);
        continue;
      }
      return lastResult;
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError");
      const rawErr = err instanceof Error ? err.message : "Network error";
      lastResult = {
        ok: false,
        provider: "msginfo_sms",
        status: "failed",
        deliveryConfirmed: false,
        providerMessageId: null,
        providerStatus: null,
        providerMessage: null,
        httpStatus: null,
        errorCode: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
        errorMessage: redactSmsSecrets(rawErr, [smsApiKey, env.MSGINFO_API_KEY]),
        attempts,
        recipientMasked: normalized.masked,
        dltTemplateId: validTemplateId,
      };

      if (attempts < totalAttempts) {
        await sleep(retryDelayMs * attempts);
        continue;
      }
      return lastResult;
    }
  }

  return lastResult;
}

/**
 * Optional Delivery Report (DLR) lookup — only active when MSGINFO supplies
 * and verifies an official DLR endpoint (`MSGINFO_SMS_DLR_URL`).
 */
export async function fetchMsginfoSmsDeliveryReport(
  providerMessageId: string,
  options?: SmsClientOptions
): Promise<SmsDeliveryReportResult> {
  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1000, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const messageId = String(providerMessageId || "").trim();

  const dlrUrlCheck = validateSmsApiUrl(env.MSGINFO_SMS_DLR_URL);
  const smsApiKey = String(env.MSGINFO_SMS_API_KEY || "").trim();

  if (!dlrUrlCheck.ok || !smsApiKey || !messageId) {
    return {
      ok: false,
      configured: false,
      providerMessageId: messageId,
      deliveryConfirmed: false,
      deliveryStatus: "unconfigured",
      providerRawStatus: null,
      errorMessage:
        "MSGINFO_SMS_DLR_URL or MSGINFO_SMS_API_KEY is not configured.",
    };
  }

  try {
    const url = new URL(dlrUrlCheck.url);
    url.searchParams.set("message_id", messageId);
    const res = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${smsApiKey}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    const bodyText = await res.text().catch(() => "");
    let parsed: Record<string, unknown> | null = null;
    try {
      const json = JSON.parse(bodyText);
      if (json && typeof json === "object") parsed = json as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    const rawStatus = String(
      parsed?.delivery_status ?? parsed?.status ?? ""
    ).trim();
    const lower = rawStatus.toLowerCase();

    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        providerMessageId: messageId,
        deliveryConfirmed: false,
        deliveryStatus: "unknown",
        providerRawStatus: rawStatus || null,
        errorMessage: redactSmsSecrets(
          `DLR endpoint returned HTTP ${res.status}`,
          [smsApiKey]
        ),
      };
    }

    const delivered = lower === "delivered" || lower === "delivrd";
    const failed =
      lower === "failed" ||
      lower === "undelivered" ||
      lower === "rejected" ||
      lower === "expired";

    return {
      ok: true,
      configured: true,
      providerMessageId: messageId,
      deliveryConfirmed: delivered,
      deliveryStatus: delivered ? "delivered" : failed ? "failed" : "pending",
      providerRawStatus: rawStatus || null,
      errorMessage: null,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      providerMessageId: messageId,
      deliveryConfirmed: false,
      deliveryStatus: "unknown",
      providerRawStatus: null,
      errorMessage: redactSmsSecrets(
        err instanceof Error ? err.message : "DLR check failed.",
        [smsApiKey]
      ),
    };
  }
}
