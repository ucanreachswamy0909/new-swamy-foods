/**
 * SWAMY FOODS — Honest Notification Dispatcher & Event Logger
 *
 * CRITICAL HONESTY RULE:
 * - Never claim an email/SMS/WhatsApp notification was sent unless an actual
 *   provider API confirms acceptance.
 * - If `RESEND_API_KEY` + `NOTIFICATION_FROM_EMAIL` are configured, dispatches
 *   real transactional email via Resend REST API with duplicate-send protection,
 *   safe bounded retry on transient 429/5xx/network errors, and Resend
 *   `Idempotency-Key` header support.
 * - If unconfigured, logs the event in `sf_notification_events` with
 *   `status = "skipped_unconfigured"` so Admin sees exact truth.
 */

import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getFeatureControls,
  type FeatureControlKey,
} from "@/lib/feature-controls";
import { maskPhoneForInternalLog } from "@/lib/customer-privacy";
import { getMsginfoConfigStatus } from "@/lib/msginfo-whatsapp";
import { getMsginfoSmsConfigStatus } from "@/lib/notifications/sms-client";
import { sanitizeAuditDetails } from "@/lib/partner-kyc";

export type NotificationEventType =
  | "order_confirmed"
  | "order_cancelled"
  | "order_shipped"
  | "order_delivered"
  | "refund_initiated"
  | "refund_processed"
  | "refund_failed"
  | "payment_order_failure_admin_alert"
  | "partner_application_submitted"
  | "partner_approved"
  | "partner_rejected"
  | "partner_correction_requested"
  | "partner_suspended"
  | "partner_documents_resubmitted";

export type NotificationDeliveryStatus =
  | "sent"
  | "failed"
  | "skipped_unconfigured"
  | "skipped_disabled"
  | "skipped_duplicate";

const EVENT_TO_CONTROL_KEY: Record<NotificationEventType, FeatureControlKey> = {
  order_confirmed: "notify_order_confirmation",
  order_cancelled: "notify_cancellation",
  order_shipped: "notify_shipment_updates",
  order_delivered: "notify_delivery_confirmation",
  refund_initiated: "notify_refund_updates",
  refund_processed: "notify_refund_updates",
  refund_failed: "notify_refund_updates",
  payment_order_failure_admin_alert: "notify_payment_failure",
  partner_application_submitted: "partner_notifications_enabled",
  partner_approved: "partner_notifications_enabled",
  partner_rejected: "partner_notifications_enabled",
  partner_correction_requested: "partner_notifications_enabled",
  partner_suspended: "partner_notifications_enabled",
  partner_documents_resubmitted: "partner_notifications_enabled",
};

export type NotificationDispatchResult = {
  channel: "email" | "admin_log";
  status: NotificationDeliveryStatus;
  provider: string | null;
  providerMessageId: string | null;
  errorMessage: string | null;
  attempts: number;
  duplicate?: boolean;
  idempotencyKey?: string | null;
};

const DEDUPE_CACHE_TTL_MS = 10 * 60 * 1000;
const recentSentDedupeCache = new Map<string, number>();
const inFlightDedupeKeys = new Set<string>();

export function resetNotificationDedupeCacheForTests(): void {
  recentSentDedupeCache.clear();
  inFlightDedupeKeys.clear();
}

function pruneDedupeCache(now: number): void {
  for (const [key, expiresAt] of recentSentDedupeCache.entries()) {
    if (expiresAt <= now) {
      recentSentDedupeCache.delete(key);
    }
  }
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildNotificationIdempotencyKey(params: {
  eventType: NotificationEventType;
  orderId?: string | number | null;
  explicitKey?: string | null;
  metadata?: Record<string, unknown>;
}): string | null {
  const explicit = String(
    params.explicitKey ??
      (typeof params.metadata?.idempotency_key === "string"
        ? params.metadata.idempotency_key
        : "")
  ).trim();
  if (explicit) return explicit.slice(0, 200);

  if (
    params.orderId != null &&
    String(params.orderId).trim() !== "" &&
    (params.eventType === "order_confirmed" ||
      params.eventType === "order_delivered" ||
      params.eventType === "order_cancelled")
  ) {
    return `${params.eventType}:${String(params.orderId).trim()}`;
  }

  return null;
}

export function getNotificationProviderStatus(
  env: Record<string, string | undefined> = process.env
) {
  const resendKey = String(env.RESEND_API_KEY || "").trim();
  const fromEmail = String(env.NOTIFICATION_FROM_EMAIL || "").trim();
  const adminAlertEmail = String(env.ADMIN_ALERT_EMAIL || "").trim();
  const msginfo = getMsginfoConfigStatus(env);
  const msginfoSms = getMsginfoSmsConfigStatus(env);

  return {
    emailConfigured: Boolean(resendKey && fromEmail),
    emailProvider: resendKey && fromEmail ? "resend" : null,
    fromEmail: fromEmail || null,
    adminAlertEmail: adminAlertEmail || null,
    smsConfigured: msginfoSms.configured,
    smsProvider: msginfoSms.configured ? msginfoSms.provider : null,
    smsEndpointConfigured: msginfoSms.endpointConfigured,
    smsDltConfigured:
      msginfoSms.senderIdConfigured &&
      msginfoSms.dltEntityConfigured &&
      msginfoSms.templateConfiguredCount > 0,
    smsDeliveryConfirmationAvailable: msginfoSms.deliveryConfirmationAvailable,
    whatsappConfigured: msginfo.configured,
    whatsappProvider: msginfo.configured ? msginfo.provider : null,
    adminWhatsappConfigured: msginfo.adminNumbersConfigured,
    adminWhatsappCount: msginfo.adminNumberCount,
    whatsappDeliveryConfirmationAvailable: msginfo.deliveryConfirmationAvailable,
  };
}

export async function dispatchNotification(params: {
  eventType: NotificationEventType;
  orderId?: string | number | null;
  userId?: string | null;
  recipientEmail?: string | null;
  recipientPhone?: string | null;
  subject: string;
  bodyText: string;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string | null;
  maxRetries?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  featureControlsOverride?: Record<string, boolean>;
  skipDbLookup?: boolean;
  skipDbLog?: boolean;
}): Promise<NotificationDispatchResult> {
  const env = params.env ?? process.env;
  const resendKey = String(env.RESEND_API_KEY || "").trim();
  const fromEmail = String(env.NOTIFICATION_FROM_EMAIL || "").trim();
  let recipientEmail = String(params.recipientEmail || "").trim();
  const fetchImpl = params.fetchImpl ?? fetch;
  const maxRetries = Math.max(0, Math.min(3, params.maxRetries ?? 2));
  const retryDelayMs = Math.max(0, params.retryDelayMs ?? 350);

  if (
    !recipientEmail &&
    params.userId &&
    isSupabaseAdminConfigured &&
    !params.skipDbLookup
  ) {
    try {
      const authLookup = await supabaseAdmin.auth.admin.getUserById(
        params.userId
      );
      const lookedUpEmail = String(authLookup?.data?.user?.email || "").trim();
      if (lookedUpEmail) {
        recipientEmail = lookedUpEmail;
      }
    } catch {
      // Never block order/shipment flows if Auth email lookup fails.
    }
  }

  const effectiveIdempotencyKey = buildNotificationIdempotencyKey({
    eventType: params.eventType,
    orderId: params.orderId,
    explicitKey: params.idempotencyKey,
    metadata: params.metadata,
  });

  // Duplicate notification prevention (in-flight lock + in-memory cache + DB lookup)
  let acquiredInFlightKey: string | null = null;
  if (effectiveIdempotencyKey) {
    const cacheKey = `${params.eventType}::${effectiveIdempotencyKey}`;
    const now = Date.now();
    pruneDedupeCache(now);

    if (recentSentDedupeCache.has(cacheKey) || inFlightDedupeKeys.has(cacheKey)) {
      return {
        channel: recipientEmail ? "email" : "admin_log",
        status: "skipped_duplicate",
        provider: null,
        providerMessageId: null,
        errorMessage: null,
        attempts: 0,
        duplicate: true,
        idempotencyKey: effectiveIdempotencyKey,
      };
    }

    inFlightDedupeKeys.add(cacheKey);
    acquiredInFlightKey = cacheKey;

    if (isSupabaseAdminConfigured && !params.skipDbLookup) {
      try {
        const existingRes = await supabaseAdmin
          .from("sf_notification_events")
          .select("id, provider_message_id")
          .eq("event_type", params.eventType)
          .eq("status", "sent")
          .contains("metadata", { idempotency_key: effectiveIdempotencyKey })
          .limit(1)
          .maybeSingle();

        if (!existingRes.error && existingRes.data?.id) {
          recentSentDedupeCache.set(cacheKey, now + DEDUPE_CACHE_TTL_MS);
          inFlightDedupeKeys.delete(cacheKey);
          acquiredInFlightKey = null;
          return {
            channel: recipientEmail ? "email" : "admin_log",
            status: "skipped_duplicate",
            provider: "resend",
            providerMessageId: existingRes.data.provider_message_id
              ? String(existingRes.data.provider_message_id)
              : null,
            errorMessage: null,
            attempts: 0,
            duplicate: true,
            idempotencyKey: effectiveIdempotencyKey,
          };
        }
      } catch {
        // Non-blocking if table or JSONB filter unavailable
      }
    }
  }

  try {

  const controls = params.featureControlsOverride
    ? params.featureControlsOverride
    : (await getFeatureControls()).map;
  const eventControlKey = EVENT_TO_CONTROL_KEY[params.eventType];
  const notificationsAllowed =
    controls.notifications_email_enabled === true &&
    (!eventControlKey || controls[eventControlKey] === true);

  let result: NotificationDispatchResult = {
    channel: recipientEmail ? "email" : "admin_log",
    status: !notificationsAllowed ? "skipped_disabled" : "skipped_unconfigured",
    provider: null,
    providerMessageId: null,
    errorMessage: !notificationsAllowed
      ? `Notification skipped because "${!controls.notifications_email_enabled ? "notifications_email_enabled" : eventControlKey}" is turned OFF in Admin Control Center.`
      : !resendKey || !fromEmail
        ? "Email notification provider (RESEND_API_KEY / NOTIFICATION_FROM_EMAIL) is not configured."
        : !recipientEmail
          ? "Recipient email address is not available."
          : null,
    attempts: 0,
    idempotencyKey: effectiveIdempotencyKey,
  };

  if (notificationsAllowed && resendKey && fromEmail && recipientEmail) {
    let attempts = 0;
    const totalAllowedAttempts = 1 + maxRetries;

    while (attempts < totalAllowedAttempts) {
      attempts += 1;
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        };
        if (effectiveIdempotencyKey) {
          headers["Idempotency-Key"] = effectiveIdempotencyKey.slice(0, 256);
        }

        const response = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers,
          body: JSON.stringify({
            from: fromEmail,
            to: [recipientEmail],
            subject: params.subject,
            text: params.bodyText,
          }),
          signal: AbortSignal.timeout(8000),
        });

        const payload = (await response.json().catch(() => null)) as {
          id?: string;
          message?: string;
        } | null;

        if (response.ok && payload?.id) {
          result = {
            channel: "email",
            status: "sent",
            provider: "resend",
            providerMessageId: String(payload.id),
            errorMessage: null,
            attempts,
            idempotencyKey: effectiveIdempotencyKey,
          };
          if (effectiveIdempotencyKey) {
            recentSentDedupeCache.set(
              `${params.eventType}::${effectiveIdempotencyKey}`,
              Date.now() + DEDUPE_CACHE_TTL_MS
            );
          }
          break;
        }

        result = {
          channel: "email",
          status: "failed",
          provider: "resend",
          providerMessageId: null,
          errorMessage:
            payload?.message ||
            `Email provider returned HTTP ${response.status}.`,
          attempts,
          idempotencyKey: effectiveIdempotencyKey,
        };

        if (
          attempts < totalAllowedAttempts &&
          isRetryableHttpStatus(response.status)
        ) {
          await sleep(retryDelayMs * attempts);
          continue;
        }
        break;
      } catch (err) {
        result = {
          channel: "email",
          status: "failed",
          provider: "resend",
          providerMessageId: null,
          errorMessage:
            err instanceof Error ? err.message : "Email dispatch failed.",
          attempts,
          idempotencyKey: effectiveIdempotencyKey,
        };

        if (attempts < totalAllowedAttempts) {
          await sleep(retryDelayMs * attempts);
          continue;
        }
        break;
      }
    }
  }

  // Persist immutable notification attempt record (best-effort if table not yet migrated)
  // Never store raw customer phone numbers or sensitive tokens in notification logs
  if (isSupabaseAdminConfigured && !params.skipDbLog) {
    const safeRecipient =
      recipientEmail || maskPhoneForInternalLog(params.recipientPhone) || null;
    const mergedMetadata = sanitizeAuditDetails({
      ...(params.metadata || {}),
      ...(effectiveIdempotencyKey
        ? { idempotency_key: effectiveIdempotencyKey }
        : {}),
      attempts: result.attempts,
    });

    await supabaseAdmin
      .from("sf_notification_events")
      .insert({
        event_type: params.eventType,
        order_id: params.orderId != null ? String(params.orderId) : null,
        user_id: params.userId || null,
        channel: result.channel,
        recipient: safeRecipient,
        subject: params.subject.slice(0, 240),
        status: result.status,
        provider: result.provider,
        provider_message_id: result.providerMessageId,
        error_message: result.errorMessage,
        metadata: mergedMetadata,
      })
      .then(() => {}, () => {});
  }

  return result;
  } finally {
    if (acquiredInFlightKey) {
      inFlightDedupeKeys.delete(acquiredInFlightKey);
    }
  }
}
