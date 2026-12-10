/**
 * SWAMY FOODS — Centralized Server-Only MSGINFO WhatsApp API Client
 *
 * SECURITY & HONESTY GUARANTEES:
 * 1. SERVER-ONLY: Reads `MSGINFO_API_KEY` exclusively from server `process.env`.
 *    Never exposes the key to browsers, logs, audit rows, or error payloads.
 * 2. HONEST QUEUE SEMANTICS: MSGINFO HTTP 200 / `status: true` ONLY confirms
 *    the message was accepted into MSGINFO's processing queue. It does NOT
 *    prove final WhatsApp delivery to the recipient handset. Therefore:
 *      - `status: "queued"`
 *      - `deliveryConfirmed: false`
 * 3. DOC INCONSISTENCY & PROVIDER CAVEATS:
 *    - MSGINFO `send-media` docs list `api_key`, `number`, `media_url`,
 *      `media_type`, optional `msg`, `file_name`, while its error example
 *      mentions `sessionId`/`mediaUrl`/`mediaType`. This client strictly sends
 *      the documented GET query parameters (`api_key`, `number`, `media_url`,
 *      `media_type`, `msg`, `file_name`) and inspects provider responses safely.
 *    - MSGINFO requires `api_key` in the GET query string; therefore this client
 *      NEVER logs or returns full request URLs and strips `api_key` from any
 *      error text.
 *    - MSGINFO runs on a QR-linked WhatsApp session which can disconnect; all
 *      callers treat WhatsApp sends as non-blocking best-effort automation.
 */

export type MsginfoEndpoint = "send-text" | "send-image" | "send-media";
export type MsginfoMediaType = "image" | "video" | "audio" | "document";

export type MsginfoResultStatus =
  | "queued"
  | "failed"
  | "skipped_unconfigured"
  | "skipped_invalid_recipient"
  | "skipped_invalid_payload";

export type MsginfoErrorCode =
  | "MISSING_API_KEY"
  | "INVALID_NUMBER"
  | "INVALID_MESSAGE"
  | "INVALID_MEDIA_URL"
  | "INVALID_MEDIA_TYPE"
  | "INVALID_API_KEY"
  | "EXPIRED_SUBSCRIPTION"
  | "SESSION_DISCONNECTED"
  | "RATE_LIMITED"
  | "PROVIDER_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT";

export type MsginfoSendResult = {
  ok: boolean;
  provider: "msginfo";
  endpoint: MsginfoEndpoint;
  /** Always "queued" on provider acceptance — NEVER "delivered". */
  status: MsginfoResultStatus;
  /** Strictly false for MSGINFO because the API only confirms queuing. */
  deliveryConfirmed: false;
  providerTaskId: string | null;
  providerStatus: string | null;
  providerMessage: string | null;
  httpStatus: number | null;
  errorCode: MsginfoErrorCode | null;
  errorMessage: string | null;
  attempts: number;
  recipientMasked: string | null;
};

export type MsginfoRequestOptions = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
};

const MSGINFO_BASE_URL = "https://msginfo.co.in/api";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 1; // up to 2 total attempts on transient errors
const DEFAULT_RETRY_DELAY_MS = 300;
const MAX_MESSAGE_LENGTH = 3500;
const ALLOWED_MEDIA_TYPES = new Set<MsginfoMediaType>([
  "image",
  "video",
  "audio",
  "document",
]);

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Strip `api_key=...`, bearer tokens, or raw secrets from any error message or log string.
 */
export function redactApiKeyFromText(
  input: string | null | undefined,
  knownApiKey?: string
): string {
  let out = String(input || "");
  if (knownApiKey && knownApiKey.length >= 4) {
    out = out.split(knownApiKey).join("[REDACTED]");
  }
  out = out.replace(/([?&]api_key=)[^&\s"'<>]+/gi, "$1[REDACTED]");
  out = out.replace(/(api_key["'\s:=]+)[^\s"',}&]+/gi, "$1[REDACTED]");
  out = out.replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]");
  return out.slice(0, 500);
}

/**
 * Normalize Indian mobile numbers into MSGINFO's digits-only international format:
 * `91XXXXXXXXXX` (12 digits, starting with 91 + valid Indian mobile start 6-9).
 * Returns null if invalid.
 */
export function normalizeIndianWhatsappNumber(
  raw: string | number | null | undefined
): string | null {
  if (raw === null || raw === undefined) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!digits) return null;

  // 10-digit Indian mobile: 6-9XXXXXXXXX -> 91XXXXXXXXXX
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  // 11-digit with leading 0: 0XXXXXXXXXX -> 91XXXXXXXXXX
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return `91${digits.slice(1)}`;
  }
  // 12-digit with 91 prefix: 91[6-9]XXXXXXXXX
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return digits;
  }
  // 14-digit with 0091 prefix: 0091[6-9]XXXXXXXXX
  if (/^0091[6-9]\d{9}$/.test(digits)) {
    return digits.slice(2);
  }
  return null;
}

/**
 * Mask a phone number for safe storage in logs and Admin readouts.
 * Example: `919876543210` -> `91******3210`.
 */
export function maskWhatsappNumber(
  raw: string | number | null | undefined
): string | null {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 4) return null;
  if (digits.length <= 6) {
    return `${"*".repeat(digits.length - 2)}${digits.slice(-2)}`;
  }
  const prefix = digits.startsWith("91") && digits.length >= 12 ? "91" : "";
  const suffix = digits.slice(-4);
  const maskedLen = Math.max(4, digits.length - prefix.length - suffix.length);
  return `${prefix}${"*".repeat(maskedLen)}${suffix}`;
}

/**
 * Parse configured Admin WhatsApp numbers from `ADMIN_WHATSAPP_NUMBERS` (comma/semicolon-separated)
 * and/or `ADMIN_WHATSAPP_NUMBER`. Deduplicates normalized numbers.
 */
export function getConfiguredAdminWhatsappNumbers(
  env: Record<string, string | undefined> = process.env
): string[] {
  const combined = [
    String(env.ADMIN_WHATSAPP_NUMBERS || ""),
    String(env.ADMIN_WHATSAPP_NUMBER || ""),
  ]
    .filter(Boolean)
    .join(",");

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of combined.split(/[,;\n]+/)) {
    const normalized = normalizeIndianWhatsappNumber(part.trim());
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

/**
 * Safe configuration summary for Admin UI — NEVER returns the API key or full numbers.
 */
export function getMsginfoConfigStatus(
  env: Record<string, string | undefined> = process.env
) {
  const apiKey = String(env.MSGINFO_API_KEY || "").trim();
  const adminNumbers = getConfiguredAdminWhatsappNumbers(env);
  return {
    provider: "msginfo" as const,
    apiKeyConfigured: Boolean(apiKey),
    adminNumbersConfigured: adminNumbers.length > 0,
    adminNumberCount: adminNumbers.length,
    adminNumbersMasked: adminNumbers
      .map((n) => maskWhatsappNumber(n))
      .filter((v): v is string => Boolean(v)),
    queueSemanticsNotice:
      "MSGINFO API responses confirm message queuing only — not final handset delivery. WhatsApp runs over a QR-linked device session that can disconnect.",
    otpPolicyNotice:
      "Forgot Password WhatsApp OTP uses a QR-linked MSGINFO session rather than official Meta WhatsApp Business Cloud API authentication templates. Email reset remains active as the primary fallback.",
  };
}

/**
 * Validate outbound message text and ensure no server secrets are accidentally leaked.
 */
export function validateWhatsappMessage(
  msg: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): { ok: true; text: string } | { ok: false; error: string } {
  const text = String(msg || "").replace(/\r\n/g, "\n").trim();
  if (!text) {
    return { ok: false, error: "WhatsApp message body cannot be empty." };
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `WhatsApp message exceeds maximum length (${MAX_MESSAGE_LENGTH} chars).`,
    };
  }

  const secretValues = [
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
        error: "Blocked outbound WhatsApp message containing a server secret.",
      };
    }
  }

  if (/\bapi_key\s*=/i.test(text) || /\bNEXT_PUBLIC_MSGINFO/i.test(text)) {
    return {
      ok: false,
      error: "Blocked outbound WhatsApp message containing API key markers.",
    };
  }

  return { ok: true, text };
}

function isBlockedInternalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "metadata.google.internal"
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // cloud metadata & link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 private / link-local
  if (h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) {
    return true;
  }

  return false;
}

/**
 * Validate `image_url` / `media_url` to enforce public HTTPS URLs and prevent
 * internal network or metadata URL injection.
 */
export function validateMsginfoMediaUrl(
  rawUrl: string | null | undefined
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Media URL is required." };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: "Media URL exceeds maximum length." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Media URL is not a valid URL." };
  }
  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "Media URL must use public HTTPS protocol.",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Media URL must not contain embedded credentials.",
    };
  }
  if (isBlockedInternalHost(parsed.hostname)) {
    return {
      ok: false,
      error: "Media URL points to a blocked local or private network address.",
    };
  }
  return { ok: true, url: parsed.toString() };
}

/**
 * Parse and classify a MSGINFO HTTP response honestly.
 * Recognizes queued acceptance, invalid key, expired subscription, disconnected
 * WhatsApp session, rate limit, and transient server errors.
 */
export function classifyMsginfoResponse(params: {
  httpStatus: number;
  bodyText: string;
  apiKey?: string;
}): {
  queued: boolean;
  retryable: boolean;
  providerTaskId: string | null;
  providerStatus: string | null;
  providerMessage: string | null;
  errorCode: MsginfoErrorCode | null;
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
    parsed?.msg ??
      parsed?.message ??
      parsed?.error ??
      parsed?.detail ??
      params.bodyText ??
      ""
  ).trim();
  const safeMessage = redactApiKeyFromText(rawMessage, params.apiKey);
  const lower = safeMessage.toLowerCase();

  const dataObj =
    parsed?.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : null;

  const taskIdRaw =
    parsed?.task_id ??
    parsed?.taskId ??
    parsed?.message_id ??
    parsed?.messageId ??
    parsed?.id ??
    dataObj?.task_id ??
    dataObj?.taskId ??
    dataObj?.id ??
    null;
  const providerTaskId =
    taskIdRaw !== null && taskIdRaw !== undefined && String(taskIdRaw).trim()
      ? String(taskIdRaw).trim().slice(0, 160)
      : null;

  const providerStatusRaw =
    parsed?.queue_status ??
    parsed?.status_text ??
    dataObj?.status ??
    (typeof parsed?.status === "string" ? parsed.status : null);
  const providerStatus = providerStatusRaw
    ? String(providerStatusRaw).trim().slice(0, 80)
    : null;

  const explicitSuccess =
    parsed?.status === true ||
    parsed?.success === true ||
    String(parsed?.status || "").toLowerCase() === "true" ||
    String(parsed?.status || "").toLowerCase() === "success" ||
    String(parsed?.status || "").toLowerCase() === "queued";

  const explicitFailure =
    parsed?.status === false ||
    parsed?.success === false ||
    String(parsed?.status || "").toLowerCase() === "false" ||
    String(parsed?.status || "").toLowerCase() === "error" ||
    String(parsed?.status || "").toLowerCase() === "failed";

  // Check permanent account/session failure phrases even if HTTP 200 was returned
  if (
    lower.includes("invalid api") ||
    lower.includes("invalid key") ||
    lower.includes("unauthorized") ||
    lower.includes("api_key is required") ||
    params.httpStatus === 401 ||
    params.httpStatus === 403
  ) {
    return {
      queued: false,
      retryable: false,
      providerTaskId: null,
      providerStatus,
      providerMessage: safeMessage || "MSGINFO rejected the API key.",
      errorCode: "INVALID_API_KEY",
      errorMessage: safeMessage || "MSGINFO API key is invalid or unauthorized.",
    };
  }

  if (
    lower.includes("expired") ||
    lower.includes("subscription") ||
    lower.includes("plan inactive") ||
    lower.includes("insufficient credit") ||
    lower.includes("balance")
  ) {
    return {
      queued: false,
      retryable: false,
      providerTaskId: null,
      providerStatus,
      providerMessage: safeMessage || "MSGINFO subscription inactive or expired.",
      errorCode: "EXPIRED_SUBSCRIPTION",
      errorMessage: safeMessage || "MSGINFO subscription or credits expired.",
    };
  }

  if (
    lower.includes("not connected") ||
    lower.includes("disconnected") ||
    lower.includes("session") ||
    lower.includes("scan qr") ||
    lower.includes("qr code") ||
    lower.includes("instance offline")
  ) {
    return {
      queued: false,
      retryable: false,
      providerTaskId: null,
      providerStatus,
      providerMessage:
        safeMessage || "MSGINFO WhatsApp QR session is disconnected.",
      errorCode: "SESSION_DISCONNECTED",
      errorMessage:
        safeMessage || "MSGINFO WhatsApp session is not connected.",
    };
  }

  if (params.httpStatus === 429 || lower.includes("rate limit") || lower.includes("too many")) {
    return {
      queued: false,
      retryable: true,
      providerTaskId: null,
      providerStatus,
      providerMessage: safeMessage || "MSGINFO rate limit exceeded.",
      errorCode: "RATE_LIMITED",
      errorMessage: safeMessage || "MSGINFO rate limit reached.",
    };
  }

  if (params.httpStatus >= 200 && params.httpStatus < 300 && !explicitFailure) {
    if (explicitSuccess || providerTaskId || lower.includes("queue")) {
      return {
        queued: true,
        retryable: false,
        providerTaskId,
        providerStatus: providerStatus || "queued",
        providerMessage:
          safeMessage || "Accepted into MSGINFO processing queue.",
        errorCode: null,
        errorMessage: null,
      };
    }
  }

  const retryable = params.httpStatus === 408 || params.httpStatus >= 500;
  return {
    queued: false,
    retryable,
    providerTaskId: null,
    providerStatus,
    providerMessage: safeMessage || null,
    errorCode: "PROVIDER_ERROR",
    errorMessage:
      safeMessage || `MSGINFO returned HTTP ${params.httpStatus}.`,
  };
}

async function executeMsginfoGet(params: {
  endpoint: MsginfoEndpoint;
  recipient: string;
  queryParams: Record<string, string>;
  options?: MsginfoRequestOptions;
}): Promise<MsginfoSendResult> {
  const env = params.options?.env ?? process.env;
  const fetchImpl = params.options?.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1000, params.options?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxRetries = Math.max(
    0,
    Math.min(2, params.options?.maxRetries ?? DEFAULT_MAX_RETRIES)
  );
  const retryDelayMs = Math.max(
    0,
    params.options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  );

  const recipientMasked = maskWhatsappNumber(params.recipient);
  const apiKey = String(env.MSGINFO_API_KEY || "").trim();

  if (!apiKey) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: params.endpoint,
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "MISSING_API_KEY",
      errorMessage: "MSGINFO_API_KEY is not configured on the server.",
      attempts: 0,
      recipientMasked,
    };
  }

  const url = new URL(`${MSGINFO_BASE_URL}/${params.endpoint}`);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("number", params.recipient);
  for (const [k, v] of Object.entries(params.queryParams)) {
    if (v !== "") {
      url.searchParams.set(k, v);
    }
  }

  const totalAttempts = 1 + maxRetries;
  let attempts = 0;
  let lastResult: MsginfoSendResult = {
    ok: false,
    provider: "msginfo",
    endpoint: params.endpoint,
    status: "failed",
    deliveryConfirmed: false,
    providerTaskId: null,
    providerStatus: null,
    providerMessage: null,
    httpStatus: null,
    errorCode: "NETWORK_ERROR",
    errorMessage: "Unable to contact MSGINFO API.",
    attempts: 0,
    recipientMasked,
  };

  while (attempts < totalAttempts) {
    attempts += 1;
    try {
      const response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: { Accept: "application/json, text/plain;q=0.9, */*;q=0.8" },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const bodyText = await response.text().catch(() => "");
      const classified = classifyMsginfoResponse({
        httpStatus: response.status,
        bodyText,
        apiKey,
      });

      if (classified.queued) {
        return {
          ok: true,
          provider: "msginfo",
          endpoint: params.endpoint,
          status: "queued",
          deliveryConfirmed: false,
          providerTaskId: classified.providerTaskId,
          providerStatus: classified.providerStatus || "queued",
          providerMessage: classified.providerMessage,
          httpStatus: response.status,
          errorCode: null,
          errorMessage: null,
          attempts,
          recipientMasked,
        };
      }

      lastResult = {
        ok: false,
        provider: "msginfo",
        endpoint: params.endpoint,
        status: "failed",
        deliveryConfirmed: false,
        providerTaskId: null,
        providerStatus: classified.providerStatus,
        providerMessage: classified.providerMessage,
        httpStatus: response.status,
        errorCode: classified.errorCode,
        errorMessage: classified.errorMessage,
        attempts,
        recipientMasked,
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
      const rawErr = err instanceof Error ? err.message : "Network failure";
      lastResult = {
        ok: false,
        provider: "msginfo",
        endpoint: params.endpoint,
        status: "failed",
        deliveryConfirmed: false,
        providerTaskId: null,
        providerStatus: null,
        providerMessage: null,
        httpStatus: null,
        errorCode: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
        errorMessage: redactApiKeyFromText(rawErr, apiKey),
        attempts,
        recipientMasked,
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
 * Send a text WhatsApp message via `GET https://msginfo.co.in/api/send-text`.
 */
export async function sendMsginfoText(
  params: { number: string | number | null | undefined; msg: string },
  options?: MsginfoRequestOptions
): Promise<MsginfoSendResult> {
  const normalized = normalizeIndianWhatsappNumber(params.number);
  if (!normalized) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-text",
      status: "skipped_invalid_recipient",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      errorMessage: "Recipient WhatsApp number is missing or invalid.",
      attempts: 0,
      recipientMasked: maskWhatsappNumber(params.number),
    };
  }

  const msgCheck = validateWhatsappMessage(params.msg, options?.env);
  if (!msgCheck.ok) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-text",
      status: "skipped_invalid_payload",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_MESSAGE",
      errorMessage: msgCheck.error,
      attempts: 0,
      recipientMasked: maskWhatsappNumber(normalized),
    };
  }

  return executeMsginfoGet({
    endpoint: "send-text",
    recipient: normalized,
    queryParams: { msg: msgCheck.text },
    options,
  });
}

/**
 * Send an image WhatsApp message via `GET https://msginfo.co.in/api/send-image`.
 */
export async function sendMsginfoImage(
  params: {
    number: string | number | null | undefined;
    msg: string;
    imageUrl: string;
  },
  options?: MsginfoRequestOptions
): Promise<MsginfoSendResult> {
  const normalized = normalizeIndianWhatsappNumber(params.number);
  if (!normalized) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-image",
      status: "skipped_invalid_recipient",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      errorMessage: "Recipient WhatsApp number is missing or invalid.",
      attempts: 0,
      recipientMasked: maskWhatsappNumber(params.number),
    };
  }

  const msgCheck = validateWhatsappMessage(params.msg, options?.env);
  if (!msgCheck.ok) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-image",
      status: "skipped_invalid_payload",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_MESSAGE",
      errorMessage: msgCheck.error,
      attempts: 0,
      recipientMasked: maskWhatsappNumber(normalized),
    };
  }

  const urlCheck = validateMsginfoMediaUrl(params.imageUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-image",
      status: "skipped_invalid_payload",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_MEDIA_URL",
      errorMessage: urlCheck.error,
      attempts: 0,
      recipientMasked: maskWhatsappNumber(normalized),
    };
  }

  return executeMsginfoGet({
    endpoint: "send-image",
    recipient: normalized,
    queryParams: {
      msg: msgCheck.text,
      image_url: urlCheck.url,
    },
    options,
  });
}

/**
 * Send a media/document WhatsApp message via `GET https://msginfo.co.in/api/send-media`.
 * Used for PDF invoices (`mediaType: "document"`).
 */
export async function sendMsginfoMedia(
  params: {
    number: string | number | null | undefined;
    mediaUrl: string;
    mediaType: MsginfoMediaType;
    msg?: string;
    fileName?: string;
  },
  options?: MsginfoRequestOptions
): Promise<MsginfoSendResult> {
  const normalized = normalizeIndianWhatsappNumber(params.number);
  if (!normalized) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-media",
      status: "skipped_invalid_recipient",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      errorMessage: "Recipient WhatsApp number is missing or invalid.",
      attempts: 0,
      recipientMasked: maskWhatsappNumber(params.number),
    };
  }

  if (!ALLOWED_MEDIA_TYPES.has(params.mediaType)) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-media",
      status: "skipped_invalid_payload",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_MEDIA_TYPE",
      errorMessage: `Unsupported media_type "${String(params.mediaType)}".`,
      attempts: 0,
      recipientMasked: maskWhatsappNumber(normalized),
    };
  }

  const urlCheck = validateMsginfoMediaUrl(params.mediaUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      provider: "msginfo",
      endpoint: "send-media",
      status: "skipped_invalid_payload",
      deliveryConfirmed: false,
      providerTaskId: null,
      providerStatus: null,
      providerMessage: null,
      httpStatus: null,
      errorCode: "INVALID_MEDIA_URL",
      errorMessage: urlCheck.error,
      attempts: 0,
      recipientMasked: maskWhatsappNumber(normalized),
    };
  }

  const queryParams: Record<string, string> = {
    media_url: urlCheck.url,
    media_type: params.mediaType,
  };

  if (params.msg && params.msg.trim()) {
    const msgCheck = validateWhatsappMessage(params.msg, options?.env);
    if (!msgCheck.ok) {
      return {
        ok: false,
        provider: "msginfo",
        endpoint: "send-media",
        status: "skipped_invalid_payload",
        deliveryConfirmed: false,
        providerTaskId: null,
        providerStatus: null,
        providerMessage: null,
        httpStatus: null,
        errorCode: "INVALID_MESSAGE",
        errorMessage: msgCheck.error,
        attempts: 0,
        recipientMasked: maskWhatsappNumber(normalized),
      };
    }
    queryParams.msg = msgCheck.text;
  }

  if (params.fileName && params.fileName.trim()) {
    const safeFileName = params.fileName
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .slice(0, 120);
    if (safeFileName) {
      queryParams.file_name = safeFileName;
    }
  }

  return executeMsginfoGet({
    endpoint: "send-media",
    recipient: normalized,
    queryParams,
    options,
  });
}
