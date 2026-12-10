/**
 * SWAMY FOODS — Centralized Server-Side SMS Orchestration Service
 *
 * - Completely decoupled from WhatsApp (`lib/notifications/whatsapp-service.ts`).
 * - Respects existing feature controls (`notifications_sms_enabled` plus
 *   event-level controls in `lib/feature-controls.ts` without modifying the
 *   46-control invariant).
 * - Enforces per-recipient and global SMS rate limits.
 * - Enforces 3-layer idempotency / deduplication (in-flight lock + 10-min TTL
 *   memory cache + existing `sf_notification_events` DB lookup) so webhook
 *   retries or repeated button clicks NEVER send duplicate SMS.
 * - Persists masked, non-PII, non-OTP logs into existing `sf_notification_events`
 *   (`channel: "sms"` — zero new database migrations required).
 */

import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getFeatureControls,
  type FeatureControlKey,
} from "@/lib/feature-controls";
import { sanitizeAuditDetails } from "@/lib/partner-kyc";
import {
  maskSmsNumber,
  normalizeIndianSmsNumber,
  sendMsginfoSms,
  type SmsClientErrorCode,
  type SmsClientOptions,
} from "@/lib/notifications/sms-client";
import {
  formatSmsAmount,
  formatSmsOrderRef,
  renderSmsTemplate,
  type SmsEventType,
} from "@/lib/notifications/sms-templates";

export type SmsDispatchStatus =
  | "queued"
  | "failed"
  | "skipped_unconfigured"
  | "skipped_disabled"
  | "skipped_duplicate"
  | "skipped_rate_limited"
  | "skipped_invalid_recipient";

export type SmsDispatchResult = {
  ok: boolean;
  channel: "sms";
  eventType: SmsEventType;
  status: SmsDispatchStatus;
  deliveryConfirmed: false;
  provider: "msginfo_sms" | null;
  providerMessageId: string | null;
  dltTemplateId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  duplicate?: boolean;
  idempotencyKey: string | null;
  recipientMasked: string | null;
};

export type SmsDispatchOverrides = SmsClientOptions & {
  featureControlsOverride?: Record<string, boolean>;
  skipDbLookup?: boolean;
  skipDbLog?: boolean;
  /** Optional override for tests only. */
  bypassRateLimit?: boolean;
};

const EVENT_TO_FEATURE_CONTROL: Partial<Record<SmsEventType, FeatureControlKey>> = {
  order_placed: "notify_order_confirmation",
  payment_success: "notify_order_confirmation",
  payment_failed: "notify_payment_failure",
  order_confirmed: "notify_order_confirmation",
  order_packed: "notify_shipment_updates",
  order_shipped: "notify_shipment_updates",
  tracking_update: "notify_shipment_updates",
  out_for_delivery: "notify_shipment_updates",
  order_delivered: "notify_delivery_confirmation",
  order_cancelled: "notify_cancellation",
  refund_initiated: "notify_refund_updates",
  refund_processed: "notify_refund_updates",
  refund_failed: "notify_refund_updates",
};

const DEDUPE_CACHE_TTL_MS = 10 * 60 * 1000;
const recentSentDedupeCache = new Map<string, number>();
const inFlightDedupeKeys = new Set<string>();

const SMS_RATE_WINDOW_MS = 15 * 60 * 1000;
const SMS_MAX_PER_RECIPIENT_PER_WINDOW = 10;
const SMS_MAX_GLOBAL_PER_WINDOW = 250;
const recipientSendTimestamps = new Map<string, number[]>();
let globalSendTimestamps: number[] = [];

export function resetSmsServiceCachesForTests(): void {
  recentSentDedupeCache.clear();
  inFlightDedupeKeys.clear();
  recipientSendTimestamps.clear();
  globalSendTimestamps = [];
}

function pruneDedupeCache(now: number): void {
  for (const [key, expiresAt] of recentSentDedupeCache.entries()) {
    if (expiresAt <= now) {
      recentSentDedupeCache.delete(key);
    }
  }
}

function checkAndRecordSmsRateLimit(recipientDigits: string, now: number): boolean {
  const cutoff = now - SMS_RATE_WINDOW_MS;

  globalSendTimestamps = globalSendTimestamps.filter((ts) => ts > cutoff);
  if (globalSendTimestamps.length >= SMS_MAX_GLOBAL_PER_WINDOW) {
    return false;
  }

  const prev = (recipientSendTimestamps.get(recipientDigits) || []).filter(
    (ts) => ts > cutoff
  );
  if (prev.length >= SMS_MAX_PER_RECIPIENT_PER_WINDOW) {
    recipientSendTimestamps.set(recipientDigits, prev);
    return false;
  }

  prev.push(now);
  recipientSendTimestamps.set(recipientDigits, prev);
  globalSendTimestamps.push(now);
  return true;
}

async function persistSmsEventLog(params: {
  result: SmsDispatchResult;
  orderId?: string | number | null;
  userId?: string | null;
  safeSummary: string;
  metadata?: Record<string, unknown>;
  skipDbLog?: boolean;
}): Promise<void> {
  if (params.skipDbLog || !isSupabaseAdminConfigured) return;

  try {
    const safeMetadata = sanitizeAuditDetails({
      ...(params.metadata || {}),
      ...(params.result.idempotencyKey
        ? { idempotency_key: params.result.idempotencyKey }
        : {}),
      dlt_template_id: params.result.dltTemplateId,
      error_code: params.result.errorCode,
      attempts: params.result.attempts,
      delivery_confirmed: false,
      channel_provider: params.result.provider,
    });

    await supabaseAdmin
      .from("sf_notification_events")
      .insert({
        event_type: `sms_${params.result.eventType}`,
        order_id: params.orderId != null ? String(params.orderId) : null,
        user_id: params.userId || null,
        channel: "sms",
        recipient: params.result.recipientMasked,
        subject: params.safeSummary.slice(0, 240),
        status: params.result.status,
        provider: params.result.provider,
        provider_message_id: params.result.providerMessageId,
        error_message: params.result.errorMessage
          ? params.result.errorMessage.slice(0, 400)
          : null,
        metadata: safeMetadata,
      })
      .then(
        () => {},
        () => {}
      );
  } catch {
    // Non-blocking — never break checkout, payment, shipment, or auth flows
  }
}

/**
 * Core SMS dispatcher used by both OTP and transactional order/payment/shipping events.
 */
export async function dispatchSmsEvent(params: {
  eventType: SmsEventType;
  recipientPhone: string | number | null | undefined;
  variables: Record<string, string | number | null | undefined>;
  orderId?: string | number | null;
  userId?: string | null;
  idempotencyKey?: string | null;
  metadata?: Record<string, unknown>;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const overrides = params.overrides;
  const env = overrides?.env ?? process.env;
  const normalized = normalizeIndianSmsNumber(params.recipientPhone);
  const recipientMasked = normalized?.masked ?? maskSmsNumber(params.recipientPhone);
  const effectiveKey = String(params.idempotencyKey || "").trim().slice(0, 200) || null;

  if (!normalized) {
    const res: SmsDispatchResult = {
      ok: false,
      channel: "sms",
      eventType: params.eventType,
      status: "skipped_invalid_recipient",
      deliveryConfirmed: false,
      provider: null,
      providerMessageId: null,
      dltTemplateId: null,
      errorCode: "INVALID_NUMBER",
      errorMessage: "Valid Indian mobile number is required for SMS.",
      attempts: 0,
      idempotencyKey: effectiveKey,
      recipientMasked,
    };
    await persistSmsEventLog({
      result: res,
      orderId: params.orderId,
      userId: params.userId,
      safeSummary: `Swamy Foods SMS (${params.eventType})`,
      metadata: params.metadata,
      skipDbLog: overrides?.skipDbLog,
    });
    return res;
  }

  // 1. Feature control gate (`notifications_sms_enabled` + event-level control)
  const controls = overrides?.featureControlsOverride
    ? overrides.featureControlsOverride
    : (await getFeatureControls()).map;

  const smsMasterEnabled = controls.notifications_sms_enabled === true;
  const eventControlKey = EVENT_TO_FEATURE_CONTROL[params.eventType];
  const eventEnabled = !eventControlKey || controls[eventControlKey] !== false;

  if (!smsMasterEnabled || !eventEnabled) {
    const disabledControl = !smsMasterEnabled
      ? "notifications_sms_enabled"
      : eventControlKey;
    const res: SmsDispatchResult = {
      ok: false,
      channel: "sms",
      eventType: params.eventType,
      status: "skipped_disabled",
      deliveryConfirmed: false,
      provider: null,
      providerMessageId: null,
      dltTemplateId: null,
      errorCode: "SMS_DISABLED",
      errorMessage: `SMS skipped because "${disabledControl}" is disabled in Admin Control Center.`,
      attempts: 0,
      idempotencyKey: effectiveKey,
      recipientMasked: normalized.masked,
    };
    await persistSmsEventLog({
      result: res,
      orderId: params.orderId,
      userId: params.userId,
      safeSummary: `Swamy Foods SMS (${params.eventType})`,
      metadata: params.metadata,
      skipDbLog: overrides?.skipDbLog,
    });
    return res;
  }

  // 2. Deduplication / idempotency protection (in-flight + TTL cache + DB)
  let acquiredInFlightKey: string | null = null;
  if (effectiveKey) {
    const cacheKey = `sms::${params.eventType}::${effectiveKey}`;
    const now = Date.now();
    pruneDedupeCache(now);

    if (recentSentDedupeCache.has(cacheKey) || inFlightDedupeKeys.has(cacheKey)) {
      return {
        ok: true,
        channel: "sms",
        eventType: params.eventType,
        status: "skipped_duplicate",
        deliveryConfirmed: false,
        provider: "msginfo_sms",
        providerMessageId: null,
        dltTemplateId: null,
        errorCode: null,
        errorMessage: null,
        attempts: 0,
        duplicate: true,
        idempotencyKey: effectiveKey,
        recipientMasked: normalized.masked,
      };
    }

    inFlightDedupeKeys.add(cacheKey);
    acquiredInFlightKey = cacheKey;

    if (isSupabaseAdminConfigured && !overrides?.skipDbLookup) {
      try {
        const existing = await supabaseAdmin
          .from("sf_notification_events")
          .select("id, provider_message_id")
          .eq("channel", "sms")
          .eq("event_type", `sms_${params.eventType}`)
          .in("status", ["queued", "sent"])
          .contains("metadata", { idempotency_key: effectiveKey })
          .limit(1)
          .maybeSingle();

        if (!existing.error && existing.data?.id) {
          recentSentDedupeCache.set(cacheKey, now + DEDUPE_CACHE_TTL_MS);
          inFlightDedupeKeys.delete(cacheKey);
          acquiredInFlightKey = null;
          return {
            ok: true,
            channel: "sms",
            eventType: params.eventType,
            status: "skipped_duplicate",
            deliveryConfirmed: false,
            provider: "msginfo_sms",
            providerMessageId: existing.data.provider_message_id
              ? String(existing.data.provider_message_id)
              : null,
            dltTemplateId: null,
            errorCode: null,
            errorMessage: null,
            attempts: 0,
            duplicate: true,
            idempotencyKey: effectiveKey,
            recipientMasked: normalized.masked,
          };
        }
      } catch {
        // Non-blocking if table or JSONB index unavailable
      }
    }
  }

  try {
    // 3. Render & validate TRAI DLT template
    const rendered = renderSmsTemplate({
      eventType: params.eventType,
      variables: params.variables,
      env,
    });

    if (!rendered.ok) {
      const res: SmsDispatchResult = {
        ok: false,
        channel: "sms",
        eventType: params.eventType,
        status: "skipped_unconfigured",
        deliveryConfirmed: false,
        provider: "msginfo_sms",
        providerMessageId: null,
        dltTemplateId: null,
        errorCode: rendered.errorCode,
        errorMessage: rendered.errorMessage,
        attempts: 0,
        idempotencyKey: effectiveKey,
        recipientMasked: normalized.masked,
      };
      await persistSmsEventLog({
        result: res,
        orderId: params.orderId,
        userId: params.userId,
        safeSummary: `Swamy Foods SMS (${params.eventType})`,
        metadata: params.metadata,
        skipDbLog: overrides?.skipDbLog,
      });
      return res;
    }

    // 4. Rate limit protection (per-recipient + global)
    if (
      !overrides?.bypassRateLimit &&
      !checkAndRecordSmsRateLimit(normalized.e164Digits, Date.now())
    ) {
      const res: SmsDispatchResult = {
        ok: false,
        channel: "sms",
        eventType: params.eventType,
        status: "skipped_rate_limited",
        deliveryConfirmed: false,
        provider: "msginfo_sms",
        providerMessageId: null,
        dltTemplateId: rendered.dltTemplateId,
        errorCode: "RATE_LIMITED",
        errorMessage: "SMS rate limit reached for this recipient or server window.",
        attempts: 0,
        idempotencyKey: effectiveKey,
        recipientMasked: normalized.masked,
      };
      await persistSmsEventLog({
        result: res,
        orderId: params.orderId,
        userId: params.userId,
        safeSummary: rendered.safeSummary,
        metadata: params.metadata,
        skipDbLog: overrides?.skipDbLog,
      });
      return res;
    }

    // 5. Execute server-only SMS client call
    const sendRes = await sendMsginfoSms(
      {
        mobile: normalized.e164Digits,
        message: rendered.messageText,
        dltTemplateId: rendered.dltTemplateId,
      },
      {
        env,
        fetchImpl: overrides?.fetchImpl,
        timeoutMs: overrides?.timeoutMs,
        maxRetries: overrides?.maxRetries,
        retryDelayMs: overrides?.retryDelayMs,
      }
    );

    const mappedStatus: SmsDispatchStatus =
      sendRes.status === "queued"
        ? "queued"
        : sendRes.status === "skipped_unconfigured"
          ? "skipped_unconfigured"
          : sendRes.status === "skipped_invalid_recipient"
            ? "skipped_invalid_recipient"
            : "failed";

    if (mappedStatus === "queued" && effectiveKey) {
      recentSentDedupeCache.set(
        `sms::${params.eventType}::${effectiveKey}`,
        Date.now() + DEDUPE_CACHE_TTL_MS
      );
    }

    const finalResult: SmsDispatchResult = {
      ok: sendRes.ok,
      channel: "sms",
      eventType: params.eventType,
      status: mappedStatus,
      deliveryConfirmed: false,
      provider: "msginfo_sms",
      providerMessageId: sendRes.providerMessageId,
      dltTemplateId: rendered.dltTemplateId,
      errorCode: sendRes.errorCode as SmsClientErrorCode | null,
      errorMessage: sendRes.errorMessage,
      attempts: sendRes.attempts,
      idempotencyKey: effectiveKey,
      recipientMasked: normalized.masked,
    };

    await persistSmsEventLog({
      result: finalResult,
      orderId: params.orderId,
      userId: params.userId,
      safeSummary: rendered.safeSummary,
      metadata: params.metadata,
      skipDbLog: overrides?.skipDbLog,
    });

    return finalResult;
  } finally {
    if (acquiredInFlightKey) {
      inFlightDedupeKeys.delete(acquiredInFlightKey);
    }
  }
}

// ---------------------------------------------------------------------------
// HIGH-LEVEL DOMAIN HELPERS (OTP + TRANSACTIONAL ORDER/PAYMENT/SHIPPING)
// ---------------------------------------------------------------------------

export async function sendOtpSms(params: {
  purpose: "signup" | "login" | "forgot_password";
  recipientPhone: string | number | null | undefined;
  otp: string;
  expiryMinutes: number;
  challengeId: string;
  userId?: string | null;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const eventType: SmsEventType =
    params.purpose === "signup"
      ? "otp_signup"
      : params.purpose === "login"
        ? "otp_login"
        : "otp_forgot_password";

  return dispatchSmsEvent({
    eventType,
    recipientPhone: params.recipientPhone,
    userId: params.userId || null,
    idempotencyKey: `otp:${params.purpose}:${params.challengeId}`,
    variables: {
      otp: params.otp,
      expiryMinutes: String(params.expiryMinutes),
    },
    metadata: {
      purpose: params.purpose,
      challenge_id: params.challengeId,
    },
    overrides: params.overrides,
  });
}

export async function notifyOrderPlacedSms(params: {
  orderId: string | number;
  orderNumber?: string | null;
  userId?: string | null;
  customerPhone: string | null | undefined;
  totalAmountRupees: number;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const orderRef = formatSmsOrderRef(params.orderNumber || params.orderId);
  return dispatchSmsEvent({
    eventType: "order_placed",
    recipientPhone: params.customerPhone,
    orderId: params.orderId,
    userId: params.userId || null,
    idempotencyKey: `order_placed:${String(params.orderId)}`,
    variables: {
      orderRef,
      amount: formatSmsAmount(params.totalAmountRupees),
    },
    overrides: params.overrides,
  });
}

export async function notifyPaymentStatusSms(params: {
  status: "success" | "failed";
  orderId?: string | number | null;
  orderNumber?: string | null;
  userId?: string | null;
  customerPhone: string | null | undefined;
  amountRupees: number;
  paymentId?: string | null;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const orderRef = formatSmsOrderRef(
    params.orderNumber || params.orderId || params.paymentId || "PAYMENT"
  );
  const paymentRef = params.paymentId
    ? String(params.paymentId).slice(0, 24)
    : orderRef;

  const eventType: SmsEventType =
    params.status === "success" ? "payment_success" : "payment_failed";

  const idempotencyKey =
    params.status === "success"
      ? `payment_success:${params.paymentId || params.orderId || orderRef}`
      : `payment_failed:${params.paymentId || params.orderId || orderRef}`;

  return dispatchSmsEvent({
    eventType,
    recipientPhone: params.customerPhone,
    orderId: params.orderId ?? null,
    userId: params.userId || null,
    idempotencyKey,
    variables:
      params.status === "success"
        ? {
            amount: formatSmsAmount(params.amountRupees),
            orderRef,
            paymentRef,
          }
        : {
            amount: formatSmsAmount(params.amountRupees),
            orderRef,
          },
    metadata: {
      payment_id: params.paymentId || null,
    },
    overrides: params.overrides,
  });
}

export async function notifyOrderStatusSms(params: {
  stage: "confirmed" | "packed" | "cancelled";
  orderId: string | number;
  orderNumber?: string | null;
  userId?: string | null;
  customerPhone: string | null | undefined;
  amountRupees?: number;
  reason?: string | null;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const orderRef = formatSmsOrderRef(params.orderNumber || params.orderId);
  const eventType: SmsEventType =
    params.stage === "confirmed"
      ? "order_confirmed"
      : params.stage === "packed"
        ? "order_packed"
        : "order_cancelled";

  return dispatchSmsEvent({
    eventType,
    recipientPhone: params.customerPhone,
    orderId: params.orderId,
    userId: params.userId || null,
    idempotencyKey: `${eventType}:${String(params.orderId)}`,
    variables:
      params.stage === "confirmed"
        ? {
            orderRef,
            amount: formatSmsAmount(params.amountRupees ?? 0),
          }
        : params.stage === "packed"
          ? { orderRef }
          : {
              orderRef,
              reason: params.reason || "Cancelled",
            },
    overrides: params.overrides,
  });
}

export async function notifyShippingUpdateSms(params: {
  stage: "shipped" | "tracking_update" | "out_for_delivery" | "delivered";
  orderId: string | number;
  orderNumber?: string | null;
  userId?: string | null;
  customerPhone: string | null | undefined;
  courierName?: string | null;
  awbCode?: string | null;
  trackingStatus?: string | null;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const orderRef = formatSmsOrderRef(params.orderNumber || params.orderId);
  const awb = String(params.awbCode || "Assigned").trim().slice(0, 28);
  const courier = String(params.courierName || "Courier").trim().slice(0, 28);
  const statusText = String(params.trackingStatus || "In Transit").trim().slice(0, 28);

  const eventType: SmsEventType =
    params.stage === "shipped"
      ? "order_shipped"
      : params.stage === "tracking_update"
        ? "tracking_update"
        : params.stage === "out_for_delivery"
          ? "out_for_delivery"
          : "order_delivered";

  const idempotencyKey =
    params.stage === "shipped"
      ? `order_shipped:${String(params.orderId)}:${awb}`
      : params.stage === "tracking_update"
        ? `tracking_update:${String(params.orderId)}:${awb}:${statusText.toLowerCase().replace(/\s+/g, "_")}`
        : `${eventType}:${String(params.orderId)}`;

  return dispatchSmsEvent({
    eventType,
    recipientPhone: params.customerPhone,
    orderId: params.orderId,
    userId: params.userId || null,
    idempotencyKey,
    variables:
      params.stage === "shipped"
        ? { orderRef, courier, awb }
        : params.stage === "tracking_update"
          ? { orderRef, status: statusText, awb }
          : params.stage === "out_for_delivery"
            ? { orderRef, awb }
            : { orderRef },
    metadata: {
      awb_code: params.awbCode || null,
      courier_name: params.courierName || null,
      tracking_status: params.trackingStatus || null,
    },
    overrides: params.overrides,
  });
}

export async function notifyCancellationOrRefundSms(params: {
  stage: "order_cancelled" | "refund_initiated" | "refund_processed" | "refund_failed";
  orderId: string | number;
  orderNumber?: string | null;
  userId?: string | null;
  customerPhone: string | null | undefined;
  amountRupees?: number;
  refundReference?: string | null;
  reason?: string | null;
  overrides?: SmsDispatchOverrides;
}): Promise<SmsDispatchResult> {
  const orderRef = formatSmsOrderRef(params.orderNumber || params.orderId);
  const refundRef = String(params.refundReference || "PROCESSING").slice(0, 26);

  const idempotencyKey =
    params.stage === "order_cancelled"
      ? `order_cancelled:${String(params.orderId)}`
      : `${params.stage}:${String(params.orderId)}:${refundRef}`;

  return dispatchSmsEvent({
    eventType: params.stage,
    recipientPhone: params.customerPhone,
    orderId: params.orderId,
    userId: params.userId || null,
    idempotencyKey,
    variables:
      params.stage === "order_cancelled"
        ? { orderRef, reason: params.reason || "Order cancelled" }
        : params.stage === "refund_failed"
          ? { orderRef }
          : {
              amount: formatSmsAmount(params.amountRupees ?? 0),
              orderRef,
              refundRef,
            },
    metadata: {
      refund_reference: params.refundReference || null,
    },
    overrides: params.overrides,
  });
}
