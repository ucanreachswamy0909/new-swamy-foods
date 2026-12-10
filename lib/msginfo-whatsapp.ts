/**
 * SWAMY FOODS — Strictly Server-Only MSGINFO WhatsApp API Client
 *
 * Security & Reliability Guarantees:
 * - Server-only: rejects browser execution immediately.
 * - Reads `process.env.MSGINFO_API_KEY` strictly on the server — NEVER exposes,
 *   returns, stores in DB, or logs the API key or full request URL.
 * - Normalizes Indian WhatsApp numbers strictly to 12-digit `91XXXXXXXXXX`.
 * - Encodes every query parameter with `URL` + `URLSearchParams`.
 * - Enforces request timeouts via `AbortSignal.timeout`.
 * - Validates `image_url` / `media_url` strictly as HTTPS public URLs (blocks
 *   localhost, loopback, private networks, metadata endpoints, and embedded credentials).
 * - Honest provider semantics: MSGINFO returns a queue confirmation, NOT proof of
 *   WhatsApp delivery. Successful responses are ALWAYS classified as `status: "queued"`
 *   with `deliveryConfirmed: false`.
 *
 * PROVIDER CONTRACT NOTES:
 * 1. MSGINFO documents GET endpoints with `api_key` in the query string.
 *    We NEVER log the constructed URL or query string and redact `api_key` from any
 *    thrown transport error. If MSGINFO adds header-based authentication in the future,
 *    this single client file can be upgraded cleanly without changing callers.
 * 2. MSGINFO's `send-media` error example mentions `sessionId`/`mediaUrl`/`mediaType`,
 *    while its parameter table specifies `api_key`/`media_url`/`media_type`.
 *    This client strictly uses the documented parameter names (`api_key`, `number`,
 *    `media_url`, `media_type`, optional `msg`, `file_name`) and does NOT guess or
 *    silently switch undocumented field names.
 */

import { isSafePublicHost } from "@/lib/shiprocket";
import { assertNoSensitiveSecretsInMessage } from "@/lib/whatsapp-templates";

export const MSGINFO_API_BASE = "https://msginfo.co.in/api";
export const MSGINFO_DEFAULT_TIMEOUT_MS = 10_000;
export const MSGINFO_MAX_MESSAGE_LENGTH = 4_000;

export type MsginfoMediaType = "image" | "video" | "audio" | "document";

export type MsginfoErrorCode =
  | "UNCONFIGURED"
  | "BROWSER_FORBIDDEN"
  | "INVALID_NUMBER"
  | "INVALID_MESSAGE"
  | "INVALID_MEDIA_URL"
  | "INVALID_MEDIA_TYPE"
  | "INVALID_API_KEY"
  | "SUBSCRIPTION_EXPIRED"
  | "SESSION_DISCONNECTED"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "PROVIDER_ERROR";

export type MsginfoSendResult = {
  ok: boolean;
  /** Always `"queued"` on provider acceptance — NEVER `"delivered"`, because MSGINFO only confirms queuing. */
  status: "queued" | "failed";
  /** Explicitly `false`: MSGINFO API does not prove end-user WhatsApp delivery. */
  deliveryConfirmed: false;
  provider: "msginfo";
  endpoint: "send-text" | "send-image" | "send-media";
  /** Masked recipient number safe for logs and database storage (`91******3210`). */
  maskedNumber: string;
  /** Provider queue/task ID if returned by MSGINFO. */
  taskId: string | null;
  httpStatus: number | null;
  errorCode: MsginfoErrorCode | null;
  /** Redacted, safe-to-log message. Never contains `api_key` or full URL. */
  message: string;
};

export type MsginfoConfigStatus = {
  provider: "msginfo";
  configured: boolean;
  adminNumbersConfigured: boolean;
  adminNumberCount: number;
  deliveryConfirmationAvailable: false;
  endpoints: {
    text: string;
    image: string;
    media: string;
  };
};

type FetchLike = typeof fetch;

type BaseSendOptions = {
  number: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

export type SendMsginfoTextOptions = BaseSendOptions & {
  msg: string;
};

export type SendMsginfoImageOptions = BaseSendOptions & {
  msg: string;
  imageUrl: string;
};

export type SendMsginfoMediaOptions = BaseSendOptions & {
  mediaUrl: string;
  mediaType: MsginfoMediaType;
  msg?: string;
  fileName?: string;
};

const ALLOWED_MEDIA_TYPES = new Set<MsginfoMediaType>([
  "image",
  "video",
  "audio",
  "document",
]);

function assertServerOnly(): boolean {
  return typeof window === "undefined";
}

/**
 * Masks a phone number for logs and database storage (`91******3210`).
 */
export function maskWhatsappNumber(input: string | null | undefined): string {
  if (!input) return "unknown";
  const digits = String(input).replace(/\D/g, "");
  if (digits.length < 4) return "****";
  if (digits.length >= 12 && digits.startsWith("91")) {
    return `91******${digits.slice(-4)}`;
  }
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Normalizes an Indian mobile number strictly to 12-digit `91XXXXXXXXXX` format.
 * Accepts:
 * - `9876543210` (10 digits starting with 6–9)
 * - `+91 98765-43210` / `919876543210` / `00919876543210`
 * - `09876543210` (leading trunk zero)
 * Rejects invalid lengths, non-mobile Indian prefixes, or non-numeric garbage.
 */
export function normalizeIndianWhatsappNumber(
  input: string | null | undefined
):
  | { ok: true; normalized: string; masked: string }
  | { ok: false; error: string; masked: string } {
  const masked = maskWhatsappNumber(input);
  if (!input || typeof input !== "string") {
    return { ok: false, error: "Phone number is missing.", masked };
  }

  let digits = input.replace(/\D/g, "");
  if (!digits) {
    return { ok: false, error: "Phone number contains no digits.", masked };
  }

  // Strip international prefix 00 if present (e.g. 00919876543210)
  if (digits.startsWith("00") && digits.length === 14) {
    digits = digits.slice(2);
  }

  // Strip leading trunk 0 on 11-digit Indian numbers (e.g. 09876543210)
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    const normalized = `91${digits}`;
    return { ok: true, normalized, masked: maskWhatsappNumber(normalized) };
  }

  if (digits.length === 12 && /^91[6-9]\d{9}$/.test(digits)) {
    return { ok: true, normalized: digits, masked: maskWhatsappNumber(digits) };
  }

  return {
    ok: false,
    error: "Invalid Indian WhatsApp mobile number (expected 10-digit mobile or 91XXXXXXXXXX).",
    masked,
  };
}

/**
 * Redacts `api_key=...` query params and any literal API key value from arbitrary text
 * so secrets can never leak into logs, audit tables, or HTTP error responses.
 */
export function redactApiKeyFromText(
  text: string | null | undefined,
  apiKey?: string | null
): string {
  if (!text) return "";
  let sanitized = String(text);
  if (apiKey && apiKey.trim().length > 0) {
    sanitized = sanitized.split(apiKey.trim()).join("[REDACTED]");
    sanitized = sanitized
      .split(encodeURIComponent(apiKey.trim()))
      .join("[REDACTED]");
  }
  sanitized = sanitized.replace(/([?&]api_key=)[^&\s"'<>]+/gi, "$1[REDACTED]");
  sanitized = sanitized.replace(/(api_key["']?\s*[:=]\s*["']?)[^"'\s,&}]+/gi, "$1[REDACTED]");
  return sanitized.trim().slice(0, 500);
}

/**
 * Validates and sanitizes a WhatsApp message body.
 * Rejects empty messages, overly long messages, and accidental credential patterns.
 */
export function validateWhatsappMessage(
  msg: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): { ok: true; message: string } | { ok: false; error: string } {
  if (typeof msg !== "string") {
    return { ok: false, error: "WhatsApp message must be a string." };
  }

  const cleaned = msg
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();

  if (!cleaned) {
    return { ok: false, error: "WhatsApp message cannot be empty." };
  }

  if (cleaned.length > MSGINFO_MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `WhatsApp message exceeds maximum allowed length of ${MSGINFO_MAX_MESSAGE_LENGTH} characters.`,
    };
  }

  try {
    assertNoSensitiveSecretsInMessage(cleaned, env);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Blocked WhatsApp message containing sensitive content.",
    };
  }

  return { ok: true, message: cleaned };
}

/**
 * Strict HTTPS-only public URL validator for `image_url` / `media_url` parameters.
 * Prevents server-side or provider-side requests to internal/loopback/metadata hosts.
 */
export function validateMsginfoMediaUrl(
  rawUrl: string | null | undefined
): { ok: true; url: string } | { ok: false; error: string } {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "Media URL is required." };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { ok: false, error: "Media URL is too long." };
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
      error: "Media URL must use HTTPS.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Media URL must not include embedded credentials.",
    };
  }

  if (!isSafePublicHost(parsed.hostname)) {
    return {
      ok: false,
      error: "Media URL host is not a permitted public address.",
    };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Parses configured server-side Admin WhatsApp numbers from:
 * - `ADMIN_WHATSAPP_NUMBER` (single number)
 * - `ADMIN_WHATSAPP_NUMBERS` (optional comma-separated list)
 * Never exposes full numbers to clients.
 */
export function getConfiguredAdminWhatsappNumbers(
  env: Record<string, string | undefined> = process.env
): string[] {
  const combined = [env.ADMIN_WHATSAPP_NUMBER, env.ADMIN_WHATSAPP_NUMBERS]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(",");

  if (!combined) return [];

  const unique = new Set<string>();
  for (const part of combined.split(/[,;\n]+/)) {
    const res = normalizeIndianWhatsappNumber(part);
    if (res.ok) {
      unique.add(res.normalized);
    }
  }
  return Array.from(unique);
}

/**
 * Returns safe boolean/count configuration status for Admin diagnostics.
 * NEVER returns `MSGINFO_API_KEY` or full phone numbers.
 */
export function getMsginfoConfigStatus(
  env: Record<string, string | undefined> = process.env
): MsginfoConfigStatus {
  const apiKey = typeof env.MSGINFO_API_KEY === "string" ? env.MSGINFO_API_KEY.trim() : "";
  const adminNumbers = getConfiguredAdminWhatsappNumbers(env);

  return {
    provider: "msginfo",
    configured: apiKey.length > 0,
    adminNumbersConfigured: adminNumbers.length > 0,
    adminNumberCount: adminNumbers.length,
    deliveryConfirmationAvailable: false,
    endpoints: {
      text: `${MSGINFO_API_BASE}/send-text`,
      image: `${MSGINFO_API_BASE}/send-image`,
      media: `${MSGINFO_API_BASE}/send-media`,
    },
  };
}

function extractProviderTaskId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const nested =
    obj.data && typeof obj.data === "object"
      ? (obj.data as Record<string, unknown>)
      : null;

  const candidates = [
    obj.task_id,
    obj.taskId,
    obj.queue_id,
    obj.queueId,
    obj.message_id,
    obj.messageId,
    obj.id,
    nested?.task_id,
    nested?.taskId,
    nested?.queue_id,
    nested?.queueId,
    nested?.message_id,
    nested?.messageId,
    nested?.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().slice(0, 128);
    }
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      return String(candidate);
    }
  }
  return null;
}

function extractProviderMessage(payload: unknown, rawText: string): string {
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    const nested =
      obj.data && typeof obj.data === "object"
        ? (obj.data as Record<string, unknown>)
        : null;
    const candidates = [
      obj.message,
      obj.msg,
      obj.error,
      obj.detail,
      nested?.message,
      nested?.error,
    ];
    for (const item of candidates) {
      if (typeof item === "string" && item.trim()) {
        return item.trim();
      }
    }
  }
  return rawText.trim().slice(0, 300);
}

/**
 * Classifies an HTTP/JSON response from MSGINFO cleanly into `queued` or a specific
 * failure category. NEVER classifies any response as `delivered`.
 */
export function classifyMsginfoResponse(
  httpStatus: number,
  payload: unknown,
  rawText: string,
  apiKey?: string | null
): {
  ok: boolean;
  status: "queued" | "failed";
  taskId: string | null;
  errorCode: MsginfoErrorCode | null;
  message: string;
} {
  const providerMsg = redactApiKeyFromText(
    extractProviderMessage(payload, rawText),
    apiKey
  );
  const lower = providerMsg.toLowerCase();
  const taskId = extractProviderTaskId(payload);

  const obj =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : null;

  const statusVal = obj?.status;
  const successVal = obj?.success;

  const explicitTrue =
    statusVal === true ||
    statusVal === "true" ||
    statusVal === "success" ||
    statusVal === "queued" ||
    statusVal === 1 ||
    successVal === true ||
    successVal === "true";

  const explicitFalse =
    statusVal === false ||
    statusVal === "false" ||
    statusVal === "error" ||
    statusVal === "failed" ||
    statusVal === 0 ||
    successVal === false ||
    successVal === "false";

  if (httpStatus >= 200 && httpStatus < 300 && explicitTrue && !explicitFalse) {
    return {
      ok: true,
      status: "queued",
      taskId,
      errorCode: null,
      message:
        providerMsg ||
        "Message accepted into MSGINFO processing queue (delivery not yet confirmed).",
    };
  }

  // Classify specific documented MSGINFO failure modes
  if (
    httpStatus === 401 ||
    /invalid[\s_-]*api[\s_-]*key|api[\s_-]*key.*invalid|unauthorized|missing[\s_-]*api[\s_-]*key/i.test(
      lower
    )
  ) {
    return {
      ok: false,
      status: "failed",
      taskId: null,
      errorCode: "INVALID_API_KEY",
      message:
        providerMsg || "MSGINFO rejected the configured API key.",
    };
  }

  if (
    /subscription|expired|plan.*expired|package.*expired|insufficient.*credit|quota.*exceeded|limit.*reached/i.test(
      lower
    )
  ) {
    return {
      ok: false,
      status: "failed",
      taskId: null,
      errorCode: "SUBSCRIPTION_EXPIRED",
      message:
        providerMsg || "MSGINFO subscription or quota has expired.",
    };
  }

  if (
    /session.*(not|dis|closed|offline|inactive|expired)|device.*(not|dis|offline)|qr.*scan|not connected|reconnect/i.test(
      lower
    )
  ) {
    return {
      ok: false,
      status: "failed",
      taskId: null,
      errorCode: "SESSION_DISCONNECTED",
      message:
        providerMsg ||
        "MSGINFO WhatsApp session is disconnected. Re-pair QR in MSGINFO dashboard.",
    };
  }

  if (
    /invalid.*number|number.*invalid|not.*whatsapp|invalid.*phone|missing.*number/i.test(
      lower
    )
  ) {
    return {
      ok: false,
      status: "failed",
      taskId: null,
      errorCode: "INVALID_NUMBER",
      message:
        providerMsg || "MSGINFO rejected the recipient WhatsApp number.",
    };
  }

  return {
    ok: false,
    status: "failed",
    taskId: null,
    errorCode: "PROVIDER_ERROR",
    message:
      providerMsg ||
      `MSGINFO returned unexpected response (HTTP ${httpStatus}).`,
  };
}

async function executeMsginfoGetRequest(params: {
  endpoint: "send-text" | "send-image" | "send-media";
  queryParams: Record<string, string>;
  maskedNumber: string;
  env: Record<string, string | undefined>;
  fetchImpl: FetchLike;
  timeoutMs: number;
}): Promise<MsginfoSendResult> {
  if (!assertServerOnly()) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: params.endpoint,
      maskedNumber: params.maskedNumber,
      taskId: null,
      httpStatus: null,
      errorCode: "BROWSER_FORBIDDEN",
      message: "MSGINFO WhatsApp client may only run on the server.",
    };
  }

  const apiKey =
    typeof params.env.MSGINFO_API_KEY === "string"
      ? params.env.MSGINFO_API_KEY.trim()
      : "";

  if (!apiKey) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: params.endpoint,
      maskedNumber: params.maskedNumber,
      taskId: null,
      httpStatus: null,
      errorCode: "UNCONFIGURED",
      message: "MSGINFO_API_KEY is not configured on the server.",
    };
  }

  // Construct URL with strict URLSearchParams encoding — NEVER log this URL.
  const requestUrl = new URL(`${MSGINFO_API_BASE}/${params.endpoint}`);
  const searchParams = new URLSearchParams();
  searchParams.set("api_key", apiKey);
  for (const [key, value] of Object.entries(params.queryParams)) {
    searchParams.set(key, value);
  }
  requestUrl.search = searchParams.toString();

  const effectiveTimeout = Math.max(
    1_000,
    Math.min(30_000, Math.round(params.timeoutMs || MSGINFO_DEFAULT_TIMEOUT_MS))
  );

  try {
    const response = await params.fetchImpl(requestUrl.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json, text/plain;q=0.9",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(effectiveTimeout),
    });

    const rawText = await response.text().catch(() => "");
    let parsedJson: unknown = null;
    try {
      parsedJson = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsedJson = null;
    }

    const classified = classifyMsginfoResponse(
      response.status,
      parsedJson,
      rawText,
      apiKey
    );

    return {
      ok: classified.ok,
      status: classified.status,
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: params.endpoint,
      maskedNumber: params.maskedNumber,
      taskId: classified.taskId,
      httpStatus: response.status,
      errorCode: classified.errorCode,
      message: classified.message,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" ||
        err.name === "AbortError" ||
        /timeout|aborted/i.test(err.message));

    const safeErr = redactApiKeyFromText(
      err instanceof Error ? err.message : "Network request failed",
      apiKey
    );

    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: params.endpoint,
      maskedNumber: params.maskedNumber,
      taskId: null,
      httpStatus: null,
      errorCode: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
      message: isTimeout
        ? `MSGINFO request timed out after ${effectiveTimeout}ms.`
        : safeErr || "Network error while contacting MSGINFO.",
    };
  }
}

/**
 * Primary MSGINFO endpoint: `GET https://msginfo.co.in/api/send-text`
 * Parameters: `api_key`, `number`, `msg`
 */
export async function sendMsginfoText(
  options: SendMsginfoTextOptions
): Promise<MsginfoSendResult> {
  const env = options.env ?? process.env;
  const numRes = normalizeIndianWhatsappNumber(options.number);
  if (!numRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-text",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      message: numRes.error,
    };
  }

  const msgRes = validateWhatsappMessage(options.msg, env);
  if (!msgRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-text",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_MESSAGE",
      message: msgRes.error,
    };
  }

  return executeMsginfoGetRequest({
    endpoint: "send-text",
    queryParams: {
      number: numRes.normalized,
      msg: msgRes.message,
    },
    maskedNumber: numRes.masked,
    env,
    fetchImpl: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? MSGINFO_DEFAULT_TIMEOUT_MS,
  });
}

/**
 * MSGINFO Image endpoint: `GET https://msginfo.co.in/api/send-image`
 * Parameters: `api_key`, `number`, `msg`, `image_url`
 */
export async function sendMsginfoImage(
  options: SendMsginfoImageOptions
): Promise<MsginfoSendResult> {
  const env = options.env ?? process.env;
  const numRes = normalizeIndianWhatsappNumber(options.number);
  if (!numRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-image",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      message: numRes.error,
    };
  }

  const msgRes = validateWhatsappMessage(options.msg, env);
  if (!msgRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-image",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_MESSAGE",
      message: msgRes.error,
    };
  }

  const urlRes = validateMsginfoMediaUrl(options.imageUrl);
  if (!urlRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-image",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_MEDIA_URL",
      message: urlRes.error,
    };
  }

  return executeMsginfoGetRequest({
    endpoint: "send-image",
    queryParams: {
      number: numRes.normalized,
      msg: msgRes.message,
      image_url: urlRes.url,
    },
    maskedNumber: numRes.masked,
    env,
    fetchImpl: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? MSGINFO_DEFAULT_TIMEOUT_MS,
  });
}

/**
 * MSGINFO Media endpoint: `GET https://msginfo.co.in/api/send-media`
 *
 * Uses strictly the documented query parameters:
 * - `api_key`, `number`, `media_url`, `media_type` (image|video|audio|document)
 * - optional `msg`, `file_name`
 *
 * IMPORTANT CONTRACT WARNING:
 * MSGINFO's documentation error example references `sessionId`, `mediaUrl`, and `mediaType`,
 * which contradicts its own parameter table (`api_key`, `media_url`, `media_type`).
 * We do NOT guess or switch parameter names silently. Verify `send-media` directly against
 * MSGINFO before enabling document/media sends in production.
 */
export async function sendMsginfoMedia(
  options: SendMsginfoMediaOptions
): Promise<MsginfoSendResult> {
  const env = options.env ?? process.env;
  const numRes = normalizeIndianWhatsappNumber(options.number);
  if (!numRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-media",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_NUMBER",
      message: numRes.error,
    };
  }

  if (!ALLOWED_MEDIA_TYPES.has(options.mediaType)) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-media",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_MEDIA_TYPE",
      message: "Unsupported media_type (allowed: image, video, audio, document).",
    };
  }

  const urlRes = validateMsginfoMediaUrl(options.mediaUrl);
  if (!urlRes.ok) {
    return {
      ok: false,
      status: "failed",
      deliveryConfirmed: false,
      provider: "msginfo",
      endpoint: "send-media",
      maskedNumber: numRes.masked,
      taskId: null,
      httpStatus: null,
      errorCode: "INVALID_MEDIA_URL",
      message: urlRes.error,
    };
  }

  const queryParams: Record<string, string> = {
    number: numRes.normalized,
    media_url: urlRes.url,
    media_type: options.mediaType,
  };

  if (typeof options.msg === "string" && options.msg.trim().length > 0) {
    const msgRes = validateWhatsappMessage(options.msg, env);
    if (!msgRes.ok) {
      return {
        ok: false,
        status: "failed",
        deliveryConfirmed: false,
        provider: "msginfo",
        endpoint: "send-media",
        maskedNumber: numRes.masked,
        taskId: null,
        httpStatus: null,
        errorCode: "INVALID_MESSAGE",
        message: msgRes.error,
      };
    }
    queryParams.msg = msgRes.message;
  }

  if (typeof options.fileName === "string" && options.fileName.trim().length > 0) {
    const safeFileName = options.fileName
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .slice(0, 120);
    if (safeFileName) {
      queryParams.file_name = safeFileName;
    }
  }

  return executeMsginfoGetRequest({
    endpoint: "send-media",
    queryParams,
    maskedNumber: numRes.masked,
    env,
    fetchImpl: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? MSGINFO_DEFAULT_TIMEOUT_MS,
  });
}
