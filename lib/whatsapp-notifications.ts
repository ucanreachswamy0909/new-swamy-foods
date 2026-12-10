/**
 * SWAMY FOODS — Idempotent, Role-Gated WhatsApp Notification Dispatcher
 *
 * Responsibilities:
 * - Enforces Admin feature controls:
 *   1. Master switch: `notifications_whatsapp_enabled`
 *   2. Audience switch: `notifications_whatsapp_customer_enabled` /
 *      `notifications_whatsapp_admin_enabled` / `notifications_whatsapp_seller_enabled`
 *   3. Event switch: `notify_order_confirmation`, `notify_payment_confirmation`,
 *      `notify_payment_failure`, `notify_shipment_updates`, `notify_delivery_confirmation`,
 *      `notify_cancellation`, `partner_notifications_enabled`.
 * - Enforces 3-layer duplicate prevention WITHOUT requiring new database migrations:
 *   1. In-process `inFlightKeys` lock + TTL `recentQueuedKeys` cache
 *   2. Primary database lookup in `public.sf_notification_events`
 *   3. Fallback database lookup in existing `public.sf_audit_events` when
 *      `sf_notification_events` is not yet installed.
 * - Persists metadata-only notification logs (masked phone ONLY, ZERO API keys,
 *   ZERO raw customer contact details, honest `status: "queued"` / `delivery_confirmed: false`).
 * - Never throws unhandled errors into order, payment, or shipment API routes.
 */

import { supabaseAdmin } from "@/lib/supabase-admin";
import { getFeatureControls, type FeatureControlKey } from "@/lib/feature-controls";
import {
  getConfiguredAdminWhatsappNumbers,
  getMsginfoConfigStatus,
  maskWhatsappNumber,
  normalizeIndianWhatsappNumber,
  redactApiKeyFromText,
  sendMsginfoText,
  type MsginfoErrorCode,
} from "@/lib/msginfo-whatsapp";
import {
  assertSellerWhatsappMessageHasNoCustomerPii,
  buildAdminNewPaidOrderMessage,
  buildAdminOrderProcessingErrorMessage,
  buildAdminPaymentFailedMessage,
  buildAdminShipmentFailedMessage,
  buildAdminTestWhatsappMessage,
  buildCustomerOrderCancelledMessage,
  buildCustomerOrderConfirmedMessage,
  buildCustomerOrderDeliveredMessage,
  buildCustomerOrderShippedMessage,
  buildCustomerPaymentSuccessfulMessage,
  buildSellerNewSuborderMessage,
  buildSellerShipmentStatusMessage,
  type WhatsappOrderItemSummary,
} from "@/lib/whatsapp-templates";

export type WhatsappAudience = "customer" | "admin" | "seller";

export type WhatsappEventType =
  | "customer_order_confirmed"
  | "customer_payment_successful"
  | "customer_order_shipped"
  | "customer_order_delivered"
  | "customer_order_cancelled"
  | "admin_new_paid_order"
  | "admin_payment_failed"
  | "admin_shipment_failed"
  | "admin_order_processing_error"
  | "seller_new_suborder"
  | "seller_shipment_status_update"
  | "admin_test_whatsapp";

export type WhatsappDispatchStatus =
  | "queued"
  | "failed"
  | "skipped_disabled"
  | "skipped_unconfigured"
  | "skipped_duplicate"
  | "skipped_invalid_number"
  | "skipped_precondition";

export type WhatsappDispatchOutcome = {
  ok: boolean;
  status: WhatsappDispatchStatus;
  /** Always false: MSGINFO confirms queueing only, never final WhatsApp delivery. */
  deliveryConfirmed: false;
  eventType: WhatsappEventType;
  audience: WhatsappAudience;
  idempotencyKey: string;
  maskedRecipient: string;
  taskId: string | null;
  errorCode: MsginfoErrorCode | null;
  message: string;
};

export type WhatsappAudienceControls = {
  customer_enabled: boolean;
  admin_enabled: boolean;
  seller_enabled: boolean;
};

export type WhatsappDispatcherRuntimeDeps = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  controlMapOverride?: Partial<Record<FeatureControlKey, boolean>>;
  audienceControlsOverride?: Partial<WhatsappAudienceControls>;
  skipDbPersistence?: boolean;
  /** Optional custom dedupe store for deterministic automated tests. */
  externalDedupeStore?: Set<string>;
};

const IN_FLIGHT_KEYS = new Set<string>();
const RECENT_QUEUED_KEYS = new Map<string, number>();
const RECENT_KEY_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const MAX_RECENT_KEYS = 2_000;

function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

function pruneRecentKeys(now: number): void {
  if (RECENT_QUEUED_KEYS.size <= MAX_RECENT_KEYS) return;
  for (const [key, expiresAt] of RECENT_QUEUED_KEYS.entries()) {
    if (expiresAt <= now) {
      RECENT_QUEUED_KEYS.delete(key);
    }
  }
  while (RECENT_QUEUED_KEYS.size > MAX_RECENT_KEYS) {
    const oldest = RECENT_QUEUED_KEYS.keys().next().value;
    if (!oldest) break;
    RECENT_QUEUED_KEYS.delete(oldest);
  }
}

export function clearWhatsappDedupeMemoryCacheForTests(): void {
  IN_FLIGHT_KEYS.clear();
  RECENT_QUEUED_KEYS.clear();
}

const DEFAULT_AUDIENCE_CONTROLS: WhatsappAudienceControls = {
  customer_enabled: true,
  admin_enabled: true,
  seller_enabled: true,
};

let cachedAudienceControls: {
  value: WhatsappAudienceControls;
  expiresAt: number;
} | null = null;
const AUDIENCE_CACHE_TTL_MS = 15_000;

export function clearWhatsappAudienceControlsCacheForTests(): void {
  cachedAudienceControls = null;
}

/**
 * Loads separate Admin ON/OFF toggles for Customer, Admin, and Seller WhatsApp notifications
 * from existing `public.sf_audit_events` (`event_type = 'whatsapp_audience_controls_updated'`),
 * requiring ZERO database migrations and preserving the 46-control contract in `lib/feature-controls.ts`.
 */
export async function getWhatsappAudienceControls(options?: {
  bypassCache?: boolean;
}): Promise<WhatsappAudienceControls> {
  const now = Date.now();
  if (
    !options?.bypassCache &&
    cachedAudienceControls &&
    cachedAudienceControls.expiresAt > now
  ) {
    return { ...cachedAudienceControls.value };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_audit_events")
      .select("details")
      .eq("event_type", "whatsapp_audience_controls_updated")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data && data.details && typeof data.details === "object") {
      const d = data.details as Record<string, unknown>;
      const resolved: WhatsappAudienceControls = {
        customer_enabled:
          typeof d.customer_enabled === "boolean"
            ? d.customer_enabled
            : DEFAULT_AUDIENCE_CONTROLS.customer_enabled,
        admin_enabled:
          typeof d.admin_enabled === "boolean"
            ? d.admin_enabled
            : DEFAULT_AUDIENCE_CONTROLS.admin_enabled,
        seller_enabled:
          typeof d.seller_enabled === "boolean"
            ? d.seller_enabled
            : DEFAULT_AUDIENCE_CONTROLS.seller_enabled,
      };
      cachedAudienceControls = {
        value: resolved,
        expiresAt: now + AUDIENCE_CACHE_TTL_MS,
      };
      return { ...resolved };
    }
  } catch {
    // Fall back safely to defaults
  }

  return { ...DEFAULT_AUDIENCE_CONTROLS };
}

/**
 * Persists Admin updates to Customer, Admin, and Seller WhatsApp notification toggles
 * in existing `public.sf_audit_events` with full audit trail.
 */
export async function updateWhatsappAudienceControls(params: {
  patch: Partial<WhatsappAudienceControls>;
  actorUserId: string;
  actorEmail?: string | null;
}): Promise<{ ok: boolean; controls: WhatsappAudienceControls; error?: string }> {
  const current = await getWhatsappAudienceControls({ bypassCache: true });
  const next: WhatsappAudienceControls = {
    customer_enabled:
      typeof params.patch.customer_enabled === "boolean"
        ? params.patch.customer_enabled
        : current.customer_enabled,
    admin_enabled:
      typeof params.patch.admin_enabled === "boolean"
        ? params.patch.admin_enabled
        : current.admin_enabled,
    seller_enabled:
      typeof params.patch.seller_enabled === "boolean"
        ? params.patch.seller_enabled
        : current.seller_enabled,
  };

  try {
    const { error } = await supabaseAdmin.from("sf_audit_events").insert({
      user_id: params.actorUserId,
      event_type: "whatsapp_audience_controls_updated",
      route: "/api/admin/whatsapp",
      details: {
        actor_email: params.actorEmail || null,
        customer_enabled: next.customer_enabled,
        admin_enabled: next.admin_enabled,
        seller_enabled: next.seller_enabled,
        previous: current,
        updated_at: new Date().toISOString(),
      },
    });

    if (error) {
      return { ok: false, controls: current, error: error.message };
    }

    cachedAudienceControls = {
      value: next,
      expiresAt: Date.now() + AUDIENCE_CACHE_TTL_MS,
    };
    return { ok: true, controls: next };
  } catch (err) {
    return {
      ok: false,
      controls: current,
      error: err instanceof Error ? err.message : "Failed to save WhatsApp toggles.",
    };
  }
}

function getEventControlKey(eventType: WhatsappEventType): FeatureControlKey | null {
  switch (eventType) {
    case "customer_order_confirmed":
    case "admin_new_paid_order":
      return "notify_order_confirmation";
    case "customer_payment_successful":
      return "notify_payment_confirmation";
    case "admin_payment_failed":
    case "admin_order_processing_error":
      return "notify_payment_failure";
    case "customer_order_shipped":
    case "admin_shipment_failed":
      return "notify_shipment_updates";
    case "customer_order_delivered":
      return "notify_delivery_confirmation";
    case "customer_order_cancelled":
      return "notify_cancellation";
    case "seller_new_suborder":
    case "seller_shipment_status_update":
      return "partner_notifications_enabled";
    case "admin_test_whatsapp":
      return null;
  }
}

async function resolveWhatsappControls(
  deps?: WhatsappDispatcherRuntimeDeps
): Promise<{
  featureMap: Record<string, boolean>;
  audience: WhatsappAudienceControls;
}> {
  let featureMap: Record<string, boolean>;
  if (deps?.controlMapOverride) {
    featureMap = {
      notifications_whatsapp_enabled: false,
      notify_order_confirmation: true,
      notify_payment_confirmation: true,
      notify_payment_failure: true,
      notify_shipment_updates: true,
      notify_delivery_confirmation: true,
      notify_cancellation: true,
      partner_notifications_enabled: true,
      ...deps.controlMapOverride,
    };
  } else {
    try {
      const result = await getFeatureControls();
      featureMap = result.map;
    } catch {
      featureMap = { notifications_whatsapp_enabled: false };
    }
  }

  let audience: WhatsappAudienceControls;
  if (deps?.audienceControlsOverride) {
    audience = {
      ...DEFAULT_AUDIENCE_CONTROLS,
      ...deps.audienceControlsOverride,
    };
  } else {
    audience = await getWhatsappAudienceControls();
  }

  return { featureMap, audience };
}

async function checkDatabaseDuplicate(idempotencyKey: string): Promise<boolean> {
  // Layer 2: Primary `sf_notification_events` table
  try {
    const { data, error } = await supabaseAdmin
      .from("sf_notification_events")
      .select("id")
      .eq("channel", "whatsapp")
      .in("status", ["queued", "sent"])
      .contains("metadata", { idempotency_key: idempotencyKey })
      .limit(1);

    if (!error && Array.isArray(data) && data.length > 0) {
      return true;
    }

    if (!error) {
      return false;
    }

    if (!isMissingTableError(error)) {
      // Non-missing-table error: do not block on unknown schema error, check audit fallback too
    }
  } catch {
    // Fall through to sf_audit_events fallback
  }

  // Layer 3: Existing `sf_audit_events` table fallback (works even before `sf_notification_events` migration runs)
  try {
    const { data, error } = await supabaseAdmin
      .from("sf_audit_events")
      .select("id")
      .eq("event_type", "whatsapp_notification_event")
      .contains("details", {
        idempotency_key: idempotencyKey,
        status: "queued",
      })
      .limit(1);

    if (!error && Array.isArray(data) && data.length > 0) {
      return true;
    }
  } catch {
    // Best-effort lookup
  }

  return false;
}

async function persistWhatsappNotificationLog(params: {
  eventType: WhatsappEventType;
  audience: WhatsappAudience;
  orderId?: string | null;
  suborderId?: string | null;
  maskedRecipient: string;
  status: WhatsappDispatchStatus;
  taskId: string | null;
  errorCode: MsginfoErrorCode | null;
  errorMessage: string | null;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
  apiKey?: string | null;
}): Promise<void> {
  const safeError = params.errorMessage
    ? redactApiKeyFromText(params.errorMessage, params.apiKey).slice(0, 300)
    : null;

  const logMeta: Record<string, unknown> = {
    ...(params.metadata || {}),
    idempotency_key: params.idempotencyKey,
    audience: params.audience,
    provider: "msginfo",
    status: params.status,
    delivery_confirmed: false,
    task_id: params.taskId,
    error_code: params.errorCode,
    masked_recipient: params.maskedRecipient,
    suborder_id: params.suborderId || null,
  };

  // Primary write to `sf_notification_events`
  let writtenToPrimary = false;
  try {
    const { error } = await supabaseAdmin.from("sf_notification_events").insert({
      order_id: params.orderId || null,
      event_type: params.eventType,
      channel: "whatsapp",
      recipient: params.maskedRecipient,
      subject: `WhatsApp (${params.audience}) · ${params.eventType}`,
      status: params.status,
      provider: "msginfo",
      provider_message_id: params.taskId,
      error_message: safeError,
      metadata: logMeta,
    });

    if (!error) {
      writtenToPrimary = true;
    } else if (!isMissingTableError(error)) {
      console.warn(
        `[whatsapp-notifications] sf_notification_events log warning (${params.eventType}):`,
        error.message
      );
    }
  } catch {
    // Fall through to sf_audit_events fallback
  }

  // Fallback write to existing `public.sf_audit_events` whenever `sf_notification_events` is pending migration
  if (!writtenToPrimary) {
    try {
      await supabaseAdmin.from("sf_audit_events").insert({
        actor_role: "system",
        event_type: "whatsapp_notification_event",
        entity_type: params.orderId ? "order" : "whatsapp_notification",
        entity_id: params.orderId || params.suborderId || params.idempotencyKey.slice(0, 64),
        summary: `WhatsApp ${params.eventType} (${params.audience}) -> ${params.maskedRecipient}: ${params.status}`,
        details: {
          ...logMeta,
          event_type: params.eventType,
          order_id: params.orderId || null,
          error_message: safeError,
        },
        route: "/lib/whatsapp-notifications",
      });
    } catch {
      // Never break business flow on audit logging failure
    }
  }
}

export async function dispatchWhatsappNotification(params: {
  eventType: WhatsappEventType;
  audience: WhatsappAudience;
  recipientNumber: string | null | undefined;
  message: string;
  idempotencyKey: string;
  orderId?: string | null;
  suborderId?: string | null;
  metadata?: Record<string, unknown>;
  bypassControlsForAdminTest?: boolean;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  const env = params.deps?.env ?? process.env;
  const masked = maskWhatsappNumber(params.recipientNumber);
  const apiKey = typeof env.MSGINFO_API_KEY === "string" ? env.MSGINFO_API_KEY : null;

  const logIfEnabled = async (outcome: WhatsappDispatchOutcome) => {
    if (params.deps?.skipDbPersistence) return;
    // Avoid noisy duplicate logs in DB unless useful; always record queued/failed/skipped_unconfigured
    if (outcome.status === "skipped_duplicate") return;
    await persistWhatsappNotificationLog({
      eventType: params.eventType,
      audience: params.audience,
      orderId: params.orderId,
      suborderId: params.suborderId,
      maskedRecipient: outcome.maskedRecipient,
      status: outcome.status,
      taskId: outcome.taskId,
      errorCode: outcome.errorCode,
      errorMessage: outcome.ok ? null : outcome.message,
      idempotencyKey: params.idempotencyKey,
      metadata: params.metadata,
      apiKey,
    });
  };

  // 1. Admin feature control gating (master switch + separate audience switch + event switch)
  if (!params.bypassControlsForAdminTest) {
    const { featureMap, audience } = await resolveWhatsappControls(params.deps);
    const masterOn = Boolean(featureMap.notifications_whatsapp_enabled);
    const audienceOn =
      params.audience === "customer"
        ? audience.customer_enabled
        : params.audience === "admin"
          ? audience.admin_enabled
          : audience.seller_enabled;
    const eventKey = getEventControlKey(params.eventType);
    const eventOn = eventKey ? featureMap[eventKey] !== false : true;

    if (!masterOn || !audienceOn || !eventOn) {
      const disabledReason = !masterOn
        ? "Master WhatsApp notifications switch is OFF."
        : !audienceOn
          ? `WhatsApp ${params.audience} notifications switch is OFF.`
          : `Event notification control (${eventKey}) is OFF.`;

      const outcome: WhatsappDispatchOutcome = {
        ok: false,
        status: "skipped_disabled",
        deliveryConfirmed: false,
        eventType: params.eventType,
        audience: params.audience,
        idempotencyKey: params.idempotencyKey,
        maskedRecipient: masked,
        taskId: null,
        errorCode: null,
        message: disabledReason,
      };
      return outcome;
    }
  }

  // 2. Validate server configuration BEFORE attempting dedupe or API call
  const config = getMsginfoConfigStatus(env);
  if (!config.configured) {
    const outcome: WhatsappDispatchOutcome = {
      ok: false,
      status: "skipped_unconfigured",
      deliveryConfirmed: false,
      eventType: params.eventType,
      audience: params.audience,
      idempotencyKey: params.idempotencyKey,
      maskedRecipient: masked,
      taskId: null,
      errorCode: "UNCONFIGURED",
      message: "MSGINFO_API_KEY is not configured on the server.",
    };
    await logIfEnabled(outcome);
    return outcome;
  }

  // 3. Validate and normalize recipient number strictly to 91XXXXXXXXXX
  const numberCheck = normalizeIndianWhatsappNumber(params.recipientNumber);
  if (!numberCheck.ok) {
    const outcome: WhatsappDispatchOutcome = {
      ok: false,
      status: "skipped_invalid_number",
      deliveryConfirmed: false,
      eventType: params.eventType,
      audience: params.audience,
      idempotencyKey: params.idempotencyKey,
      maskedRecipient: numberCheck.masked,
      taskId: null,
      errorCode: "INVALID_NUMBER",
      message: numberCheck.error,
    };
    await logIfEnabled(outcome);
    return outcome;
  }

  // 4. Duplicate prevention (in-memory lock + TTL cache + optional external test store + DB check)
  const now = Date.now();
  pruneRecentKeys(now);
  const recentExpiry = RECENT_QUEUED_KEYS.get(params.idempotencyKey);
  const alreadyInExternalStore = Boolean(
    params.deps?.externalDedupeStore?.has(params.idempotencyKey)
  );

  if (
    IN_FLIGHT_KEYS.has(params.idempotencyKey) ||
    (typeof recentExpiry === "number" && recentExpiry > now) ||
    alreadyInExternalStore
  ) {
    return {
      ok: true,
      status: "skipped_duplicate",
      deliveryConfirmed: false,
      eventType: params.eventType,
      audience: params.audience,
      idempotencyKey: params.idempotencyKey,
      maskedRecipient: numberCheck.masked,
      taskId: null,
      errorCode: null,
      message: "Duplicate WhatsApp notification suppressed.",
    };
  }

  IN_FLIGHT_KEYS.add(params.idempotencyKey);
  try {
    if (!params.deps?.skipDbPersistence && !params.bypassControlsForAdminTest) {
      const dbDup = await checkDatabaseDuplicate(params.idempotencyKey);
      if (dbDup) {
        RECENT_QUEUED_KEYS.set(params.idempotencyKey, Date.now() + RECENT_KEY_TTL_MS);
        return {
          ok: true,
          status: "skipped_duplicate",
          deliveryConfirmed: false,
          eventType: params.eventType,
          audience: params.audience,
          idempotencyKey: params.idempotencyKey,
          maskedRecipient: numberCheck.masked,
          taskId: null,
          errorCode: null,
          message: "Duplicate WhatsApp notification suppressed (already queued in database).",
        };
      }
    }

    const sendRes = await sendMsginfoText({
      number: numberCheck.normalized,
      msg: params.message,
      env,
      fetchImpl: params.deps?.fetchImpl,
    });

    if (sendRes.ok) {
      RECENT_QUEUED_KEYS.set(params.idempotencyKey, Date.now() + RECENT_KEY_TTL_MS);
      params.deps?.externalDedupeStore?.add(params.idempotencyKey);
    }

    const outcome: WhatsappDispatchOutcome = {
      ok: sendRes.ok,
      status: sendRes.ok ? "queued" : "failed",
      deliveryConfirmed: false,
      eventType: params.eventType,
      audience: params.audience,
      idempotencyKey: params.idempotencyKey,
      maskedRecipient: numberCheck.masked,
      taskId: sendRes.taskId,
      errorCode: sendRes.errorCode,
      message: sendRes.message,
    };

    await logIfEnabled(outcome);

    if (!sendRes.ok) {
      console.warn(
        `[whatsapp-notifications] Failed ${params.eventType} (${params.audience}) to ${numberCheck.masked}: [${sendRes.errorCode || "PROVIDER_ERROR"}] ${sendRes.message}`
      );
    }

    return outcome;
  } finally {
    IN_FLIGHT_KEYS.delete(params.idempotencyKey);
  }
}

// ============================================================================
// CUSTOMER TRIGGERS (5)
// ============================================================================

export async function notifyCustomerOrderConfirmed(params: {
  orderId: string;
  customerMobile: string | null | undefined;
  customerName?: string | null;
  items?: WhatsappOrderItemSummary[] | null;
  totalAmount?: number | null;
  paymentStatus?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  const message = buildCustomerOrderConfirmedMessage({
    customerName: params.customerName,
    orderId: params.orderId,
    items: params.items,
    totalAmount: params.totalAmount,
    paymentStatus: params.paymentStatus,
  });

  return dispatchWhatsappNotification({
    eventType: "customer_order_confirmed",
    audience: "customer",
    recipientNumber: params.customerMobile,
    message,
    idempotencyKey: `wa:customer_order_confirmed:${params.orderId}`,
    orderId: params.orderId,
    deps: params.deps,
  });
}

export async function notifyCustomerPaymentSuccessful(params: {
  orderId: string;
  razorpayPaymentId?: string | null;
  customerMobile: string | null | undefined;
  customerName?: string | null;
  paidAmount?: number | null;
  paymentMethod?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  const dedupeToken = params.razorpayPaymentId?.trim() || params.orderId;
  const message = buildCustomerPaymentSuccessfulMessage({
    customerName: params.customerName,
    orderId: params.orderId,
    paidAmount: params.paidAmount,
    paymentMethod: params.paymentMethod,
  });

  return dispatchWhatsappNotification({
    eventType: "customer_payment_successful",
    audience: "customer",
    recipientNumber: params.customerMobile,
    message,
    idempotencyKey: `wa:customer_payment_successful:${dedupeToken}`,
    orderId: params.orderId,
    metadata: {
      payment_ref: params.razorpayPaymentId ? params.razorpayPaymentId.slice(-8) : null,
    },
    deps: params.deps,
  });
}

/**
 * STRICT PRECONDITION: Never sends a "shipped" WhatsApp notification without a
 * verified, saved non-empty AWB number. Never triggers Shiprocket creation.
 */
export async function notifyCustomerOrderShipped(params: {
  orderId: string;
  customerMobile: string | null | undefined;
  customerName?: string | null;
  courierName: string | null | undefined;
  awbCode: string | null | undefined;
  trackingUrl?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  const cleanAwb = typeof params.awbCode === "string" ? params.awbCode.trim() : "";
  if (!cleanAwb) {
    return {
      ok: false,
      status: "skipped_precondition",
      deliveryConfirmed: false,
      eventType: "customer_order_shipped",
      audience: "customer",
      idempotencyKey: `wa:customer_order_shipped:${params.orderId}:missing_awb`,
      maskedRecipient: maskWhatsappNumber(params.customerMobile),
      taskId: null,
      errorCode: null,
      message: "Skipped order_shipped WhatsApp alert: verified AWB code is required.",
    };
  }

  const message = buildCustomerOrderShippedMessage({
    customerName: params.customerName,
    orderId: params.orderId,
    courierName: params.courierName || "Courier Partner",
    awbCode: cleanAwb,
    trackingUrl: params.trackingUrl,
  });

  return dispatchWhatsappNotification({
    eventType: "customer_order_shipped",
    audience: "customer",
    recipientNumber: params.customerMobile,
    message,
    idempotencyKey: `wa:customer_order_shipped:${params.orderId}:${cleanAwb}`,
    orderId: params.orderId,
    metadata: { awb_code: cleanAwb },
    deps: params.deps,
  });
}

export async function notifyCustomerOrderDelivered(params: {
  orderId: string;
  customerMobile: string | null | undefined;
  customerName?: string | null;
  verifiedDeliveredStatus: string;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  if (params.verifiedDeliveredStatus.trim().toLowerCase() !== "delivered") {
    return {
      ok: false,
      status: "skipped_precondition",
      deliveryConfirmed: false,
      eventType: "customer_order_delivered",
      audience: "customer",
      idempotencyKey: `wa:customer_order_delivered:${params.orderId}`,
      maskedRecipient: maskWhatsappNumber(params.customerMobile),
      taskId: null,
      errorCode: null,
      message: "Skipped order_delivered WhatsApp alert: order status is not confirmed delivered.",
    };
  }

  const message = buildCustomerOrderDeliveredMessage({
    customerName: params.customerName,
    orderId: params.orderId,
  });

  return dispatchWhatsappNotification({
    eventType: "customer_order_delivered",
    audience: "customer",
    recipientNumber: params.customerMobile,
    message,
    idempotencyKey: `wa:customer_order_delivered:${params.orderId}`,
    orderId: params.orderId,
    deps: params.deps,
  });
}

export async function notifyCustomerOrderCancelled(params: {
  orderId: string;
  customerMobile: string | null | undefined;
  customerName?: string | null;
  reason?: string | null;
  refundNote?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  const message = buildCustomerOrderCancelledMessage({
    customerName: params.customerName,
    orderId: params.orderId,
    reason: params.reason,
    refundNote: params.refundNote,
  });

  return dispatchWhatsappNotification({
    eventType: "customer_order_cancelled",
    audience: "customer",
    recipientNumber: params.customerMobile,
    message,
    idempotencyKey: `wa:customer_order_cancelled:${params.orderId}`,
    orderId: params.orderId,
    deps: params.deps,
  });
}

// ============================================================================
// ADMIN ALERTS (4) — SENT ONLY TO CONFIGURED `ADMIN_WHATSAPP_NUMBER(S)`
// ============================================================================

async function dispatchToAllConfiguredAdmins(params: {
  eventType:
    | "admin_new_paid_order"
    | "admin_payment_failed"
    | "admin_shipment_failed"
    | "admin_order_processing_error";
  message: string;
  baseIdempotencyKey: string;
  orderId?: string | null;
  suborderId?: string | null;
  metadata?: Record<string, unknown>;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome[]> {
  const env = params.deps?.env ?? process.env;
  const adminNumbers = getConfiguredAdminWhatsappNumbers(env);

  if (adminNumbers.length === 0) {
    return [
      {
        ok: false,
        status: "skipped_unconfigured",
        deliveryConfirmed: false,
        eventType: params.eventType,
        audience: "admin",
        idempotencyKey: params.baseIdempotencyKey,
        maskedRecipient: "unconfigured",
        taskId: null,
        errorCode: "UNCONFIGURED",
        message: "ADMIN_WHATSAPP_NUMBER is not configured on the server.",
      },
    ];
  }

  return Promise.all(
    adminNumbers.map((adminNumber) =>
      dispatchWhatsappNotification({
        eventType: params.eventType,
        audience: "admin",
        recipientNumber: adminNumber,
        message: params.message,
        idempotencyKey: `${params.baseIdempotencyKey}:${adminNumber.slice(-4)}`,
        orderId: params.orderId,
        suborderId: params.suborderId,
        metadata: params.metadata,
        deps: params.deps,
      })
    )
  );
}

export async function notifyAdminNewPaidOrder(params: {
  orderId: string;
  customerName?: string | null;
  totalAmount?: number | null;
  itemCount?: number | null;
  paymentMethod?: string | null;
  city?: string | null;
  state?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome[]> {
  const message = buildAdminNewPaidOrderMessage({
    orderId: params.orderId,
    customerName: params.customerName,
    totalAmount: params.totalAmount,
    itemCount: params.itemCount,
    paymentMethod: params.paymentMethod,
    city: params.city,
    state: params.state,
  });

  return dispatchToAllConfiguredAdmins({
    eventType: "admin_new_paid_order",
    message,
    baseIdempotencyKey: `wa:admin_new_paid_order:${params.orderId}`,
    orderId: params.orderId,
    deps: params.deps,
  });
}

export async function notifyAdminPaymentFailed(params: {
  orderId?: string | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  amount?: number | null;
  reason?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome[]> {
  const dedupeToken =
    params.razorpayPaymentId?.trim() ||
    params.razorpayOrderId?.trim() ||
    params.orderId?.trim() ||
    "unknown";

  const message = buildAdminPaymentFailedMessage({
    orderId: params.orderId,
    razorpayOrderId: params.razorpayOrderId,
    amount: params.amount,
    reason: params.reason,
  });

  return dispatchToAllConfiguredAdmins({
    eventType: "admin_payment_failed",
    message,
    baseIdempotencyKey: `wa:admin_payment_failed:${dedupeToken}`,
    orderId: params.orderId,
    deps: params.deps,
  });
}

export async function notifyAdminShipmentFailed(params: {
  orderId: string;
  suborderId?: string | null;
  actorRole?: "admin" | "business_partner" | string | null;
  errorCode?: string | null;
  errorSummary?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome[]> {
  // Bucket by 15-minute window + error code so rapid clicks don't spam Admin,
  // while a new retry later after a fix attempt can still alert if it fails again.
  const fifteenMinBucket = Math.floor(Date.now() / (15 * 60 * 1000));
  const code = (params.errorCode || "SHIPMENT_ERROR").slice(0, 40);
  const message = buildAdminShipmentFailedMessage({
    orderId: params.orderId,
    suborderId: params.suborderId,
    actorRole: params.actorRole,
    errorCode: params.errorCode,
    errorSummary: params.errorSummary,
  });

  return dispatchToAllConfiguredAdmins({
    eventType: "admin_shipment_failed",
    message,
    baseIdempotencyKey: `wa:admin_shipment_failed:${params.orderId}:${params.suborderId || "order"}:${code}:${fifteenMinBucket}`,
    orderId: params.orderId,
    suborderId: params.suborderId,
    metadata: { error_code: code },
    deps: params.deps,
  });
}

export async function notifyAdminOrderProcessingError(params: {
  orderId?: string | null;
  paymentRef?: string | null;
  stage: string;
  amount?: number | null;
  summary?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome[]> {
  const token = params.paymentRef?.trim() || params.orderId?.trim() || "unknown";
  const message = buildAdminOrderProcessingErrorMessage({
    orderId: params.orderId,
    stage: params.stage,
    amount: params.amount,
    summary: params.summary,
  });

  return dispatchToAllConfiguredAdmins({
    eventType: "admin_order_processing_error",
    message,
    baseIdempotencyKey: `wa:admin_order_error:${token}:${params.stage}`,
    orderId: params.orderId,
    metadata: { stage: params.stage },
    deps: params.deps,
  });
}

// ============================================================================
// SELLER ALERTS (2) — STRICT PRIVACY ISOLATION
// ============================================================================

async function lookupSellerContact(sellerUserId: string): Promise<{
  mobile: string | null;
  businessName: string | null;
} | null> {
  if (!sellerUserId) return null;
  try {
    const { data, error } = await supabaseAdmin
      .from("sf_partners")
      .select("mobile, business_name, status")
      .eq("user_id", sellerUserId)
      .maybeSingle();

    if (error || !data) return null;
    if (String((data as Record<string, unknown>).status || "").toLowerCase() === "suspended") {
      return null;
    }
    return {
      mobile: typeof data.mobile === "string" ? data.mobile : null,
      businessName: typeof data.business_name === "string" ? data.business_name : null,
    };
  } catch {
    return null;
  }
}

export async function notifySellerNewSuborder(params: {
  sellerUserId: string;
  sellerMobile?: string | null;
  sellerBusinessName?: string | null;
  orderId: string;
  suborderId: string;
  items?: WhatsappOrderItemSummary[] | null;
  itemCount?: number | null;
  fulfillmentStatus?: string | null;
  customerPiiGuardHints?: {
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerAddress?: string | null;
  };
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  let mobile = params.sellerMobile || null;
  let businessName = params.sellerBusinessName || null;

  if (!mobile && !params.deps?.skipDbPersistence) {
    const lookedUp = await lookupSellerContact(params.sellerUserId);
    if (lookedUp) {
      mobile = lookedUp.mobile;
      businessName = businessName || lookedUp.businessName;
    }
  }

  const message = buildSellerNewSuborderMessage({
    businessName,
    orderId: params.orderId,
    suborderId: params.suborderId,
    items: params.items,
    itemCount: params.itemCount,
    fulfillmentStatus: params.fulfillmentStatus,
  });

  // Extra runtime PII guard against accidental leaks
  assertSellerWhatsappMessageHasNoCustomerPii(message, params.customerPiiGuardHints);

  return dispatchWhatsappNotification({
    eventType: "seller_new_suborder",
    audience: "seller",
    recipientNumber: mobile,
    message,
    idempotencyKey: `wa:seller_new_suborder:${params.suborderId}`,
    orderId: params.orderId,
    suborderId: params.suborderId,
    deps: params.deps,
  });
}

export async function notifySellerShipmentStatusUpdate(params: {
  sellerUserId: string;
  sellerMobile?: string | null;
  sellerBusinessName?: string | null;
  orderId: string;
  suborderId: string;
  status: string;
  courierName?: string | null;
  awbCode?: string | null;
  customerPiiGuardHints?: {
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerAddress?: string | null;
  };
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  let mobile = params.sellerMobile || null;
  let businessName = params.sellerBusinessName || null;

  if (!mobile && !params.deps?.skipDbPersistence) {
    const lookedUp = await lookupSellerContact(params.sellerUserId);
    if (lookedUp) {
      mobile = lookedUp.mobile;
      businessName = businessName || lookedUp.businessName;
    }
  }

  const normalizedStatus = params.status.trim().toLowerCase() || "updated";
  const cleanAwb = typeof params.awbCode === "string" ? params.awbCode.trim() : "";

  const message = buildSellerShipmentStatusMessage({
    businessName,
    orderId: params.orderId,
    suborderId: params.suborderId,
    status: normalizedStatus,
    courierName: params.courierName,
    awbCode: cleanAwb || null,
  });

  assertSellerWhatsappMessageHasNoCustomerPii(message, params.customerPiiGuardHints);

  return dispatchWhatsappNotification({
    eventType: "seller_shipment_status_update",
    audience: "seller",
    recipientNumber: mobile,
    message,
    idempotencyKey: `wa:seller_shipment_status:${params.suborderId}:${normalizedStatus}:${cleanAwb || "none"}`,
    orderId: params.orderId,
    suborderId: params.suborderId,
    metadata: { shipment_status: normalizedStatus, awb_code: cleanAwb || null },
    deps: params.deps,
  });
}

/**
 * Controlled Admin-only test message helper.
 * Sends ONLY to the server-configured `ADMIN_WHATSAPP_NUMBER` (never arbitrary user input
 * unless explicitly validated by the Admin API).
 */
export async function sendAdminWhatsappTestMessage(params: {
  targetNumber: string;
  actorEmail?: string | null;
  deps?: WhatsappDispatcherRuntimeDeps;
}): Promise<WhatsappDispatchOutcome> {
  const nowIso = new Date().toISOString();
  const message = buildAdminTestWhatsappMessage(nowIso);
  return dispatchWhatsappNotification({
    eventType: "admin_test_whatsapp",
    audience: "admin",
    recipientNumber: params.targetNumber,
    message,
    idempotencyKey: `wa:admin_test:${Date.now()}:${maskWhatsappNumber(params.targetNumber)}`,
    metadata: { initiated_by: params.actorEmail || "admin" },
    bypassControlsForAdminTest: true,
    deps: params.deps,
  });
}

export type WhatsappLogEntry = {
  id: string;
  event_type: string;
  audience: string | null;
  order_id: string | null;
  recipient: string;
  status: string;
  provider: string;
  task_id: string | null;
  error_code: string | null;
  error_message: string | null;
  delivery_confirmed: false;
  created_at: string;
};

/**
 * Loads recent WhatsApp notification events for Admin visibility from
 * `sf_notification_events` with automatic fallback to `sf_audit_events`.
 */
export async function listRecentWhatsappNotificationLogs(
  limit = 25
): Promise<{ logs: WhatsappLogEntry[]; source: "sf_notification_events" | "sf_audit_events" }> {
  const boundedLimit = Math.max(1, Math.min(100, limit));

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_notification_events")
      .select(
        "id, event_type, order_id, recipient, status, provider, provider_message_id, error_message, metadata, created_at"
      )
      .eq("channel", "whatsapp")
      .order("created_at", { ascending: false })
      .limit(boundedLimit);

    if (!error && Array.isArray(data)) {
      return {
        source: "sf_notification_events",
        logs: data.map((row) => {
          const r = row as Record<string, unknown>;
          const meta =
            r.metadata && typeof r.metadata === "object"
              ? (r.metadata as Record<string, unknown>)
              : {};
          return {
            id: String(r.id || ""),
            event_type: String(r.event_type || ""),
            audience: typeof meta.audience === "string" ? meta.audience : null,
            order_id: typeof r.order_id === "string" ? r.order_id : null,
            recipient: String(r.recipient || "unknown"),
            status: String(r.status || ""),
            provider: String(r.provider || "msginfo"),
            task_id:
              typeof r.provider_message_id === "string"
                ? r.provider_message_id
                : typeof meta.task_id === "string"
                  ? meta.task_id
                  : null,
            error_code: typeof meta.error_code === "string" ? meta.error_code : null,
            error_message:
              typeof r.error_message === "string" ? r.error_message : null,
            delivery_confirmed: false,
            created_at: String(r.created_at || ""),
          };
        }),
      };
    }
  } catch {
    // Fall through to sf_audit_events
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_audit_events")
      .select("id, entity_id, details, created_at")
      .eq("event_type", "whatsapp_notification_event")
      .order("created_at", { ascending: false })
      .limit(boundedLimit);

    if (!error && Array.isArray(data)) {
      return {
        source: "sf_audit_events",
        logs: data.map((row) => {
          const r = row as Record<string, unknown>;
          const details =
            r.details && typeof r.details === "object"
              ? (r.details as Record<string, unknown>)
              : {};
          return {
            id: String(r.id || ""),
            event_type: String(details.event_type || "whatsapp_notification_event"),
            audience: typeof details.audience === "string" ? details.audience : null,
            order_id:
              typeof details.order_id === "string"
                ? details.order_id
                : typeof r.entity_id === "string"
                  ? r.entity_id
                  : null,
            recipient: String(details.masked_recipient || "unknown"),
            status: String(details.status || ""),
            provider: String(details.provider || "msginfo"),
            task_id: typeof details.task_id === "string" ? details.task_id : null,
            error_code:
              typeof details.error_code === "string" ? details.error_code : null,
            error_message:
              typeof details.error_message === "string"
                ? details.error_message
                : null,
            delivery_confirmed: false,
            created_at: String(r.created_at || ""),
          };
        }),
      };
    }
  } catch {
    // Empty fallback
  }

  return { logs: [], source: "sf_audit_events" };
}
