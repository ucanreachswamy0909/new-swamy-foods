/**
 * SWAMY FOODS — Website-Wide WhatsApp Automation Service (MSGINFO)
 *
 * Central orchestrator for ALL WhatsApp notifications across Swamy Foods:
 * - Respects Master Switch (`notifications_whatsapp_enabled` in feature controls)
 *   AND all 12 granular Admin WhatsApp category switches (persisted in existing
 *   `sf_audit_events` so zero new database migrations are needed and the
 *   46-control invariant in `lib/feature-controls.ts` stays untouched).
 * - Respects Customer WhatsApp notification & opt-out preferences
 *   (`sf_customer_preferences.notification_preferences`).
 * - Enforces 3-layer idempotency (in-flight lock + TTL memory cache +
 *   `sf_notification_events` + `sf_audit_events` fallback).
 * - Persists masked audit logs with honest queue semantics (`status: "queued"`,
 *   `delivery_confirmed: false`, `provider_task_id`) and NEVER logs API keys,
 *   full URLs, raw OTPs, or customer PII in seller alerts.
 */

import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getFeatureControls } from "@/lib/feature-controls";
import { sanitizeAuditDetails } from "@/lib/partner-kyc";
import {
  getConfiguredAdminWhatsappNumbers,
  maskWhatsappNumber,
  normalizeIndianWhatsappNumber,
  sendMsginfoImage,
  sendMsginfoMedia,
  sendMsginfoText,
  type MsginfoMediaType,
  type MsginfoRequestOptions,
  type MsginfoSendResult,
} from "@/lib/msginfo/client";
import {
  assertReferrerWhatsappMessageHasNoReferredPii,
  assertSellerWhatsappMessageHasNoCustomerPii,
  buildAdminAlertMessage,
  buildCustomerWelcomeMessage,
  buildForgotPasswordOtpMessage,
  buildInvoicePdfCaptionMessage,
  buildLoginConfirmationMessage,
  buildOrderConfirmationMessage,
  buildPaymentStatusMessage,
  buildReferrerFirstLoginMessage,
  buildReferrerFirstOrderMessage,
  buildReferrerRewardEarnedMessage,
  buildReferrerSignupMessage,
  buildSellerApprovalStatusMessage,
  buildSellerOrderAlertMessage,
  buildSellerRegistrationMessage,
  buildShippingStatusMessage,
  type OrderTemplateItem,
} from "@/lib/notifications/templates";
import {
  buildSignedInvoicePdfUrl,
  formatInvoiceFileName,
  formatInvoiceNumber,
} from "@/lib/invoice-pdf";

// ---------------------------------------------------------------------------
// 1. 12 GRANULAR ADMIN WHATSAPP SETTINGS (ZERO NEW DB MIGRATION NEEDED)
// ---------------------------------------------------------------------------

export type WhatsappSettingKey =
  | "customer_welcome"
  | "login_alerts"
  | "forgot_password_otp"
  | "referral_signup"
  | "referral_first_login"
  | "referral_first_order"
  | "order_confirmation"
  | "payment_updates"
  | "invoice_pdf"
  | "shipping_updates"
  | "admin_alerts"
  | "seller_alerts";

export type WhatsappCategorySettings = Record<WhatsappSettingKey, boolean>;

export const WHATSAPP_SETTING_DEFINITIONS: Array<{
  key: WhatsappSettingKey;
  label: string;
  description: string;
  defaultEnabled: boolean;
}> = [
  {
    key: "customer_welcome",
    label: "Customer Welcome Messages",
    description: "Send WhatsApp welcome message after verified customer signup.",
    defaultEnabled: true,
  },
  {
    key: "login_alerts",
    label: "Login Security Alerts",
    description: "Send WhatsApp login alerts when users enable login alerts in Account Settings.",
    defaultEnabled: true,
  },
  {
    key: "forgot_password_otp",
    label: "Forgot Password WhatsApp OTP",
    description: "Allow verified/registered users to reset passwords with a 6-digit WhatsApp OTP.",
    defaultEnabled: true,
  },
  {
    key: "referral_signup",
    label: "Referral Signup Alerts",
    description: "Notify referrer when a new user registers via their referral link/code (no PII shared).",
    defaultEnabled: true,
  },
  {
    key: "referral_first_login",
    label: "Referral First-Login Alerts",
    description: "Notify referrer once when their referred user completes their first login.",
    defaultEnabled: true,
  },
  {
    key: "referral_first_order",
    label: "Referral First-Order & Reward Alerts",
    description: "Notify referrer on referred user's first paid order and when rewards are credited.",
    defaultEnabled: true,
  },
  {
    key: "order_confirmation",
    label: "Order Confirmation Messages",
    description: "Send full itemized WhatsApp order confirmation after verified payment.",
    defaultEnabled: true,
  },
  {
    key: "payment_updates",
    label: "Payment & Refund Updates",
    description: "Send WhatsApp updates for verified payments, failures, and refund initiation/completion.",
    defaultEnabled: true,
  },
  {
    key: "invoice_pdf",
    label: "Automatic Invoice PDF",
    description: "Send official Swamy Foods PDF invoice via MSGINFO document media after paid orders.",
    defaultEnabled: true,
  },
  {
    key: "shipping_updates",
    label: "Shipping & Delivery Updates",
    description: "Send WhatsApp alerts for packed, shipped (verified AWB), out for delivery, delivered, and cancelled orders.",
    defaultEnabled: true,
  },
  {
    key: "admin_alerts",
    label: "Admin Operational Alerts",
    description: "Notify configured Admin WhatsApp numbers for paid orders, seller signups, failures, and refunds.",
    defaultEnabled: true,
  },
  {
    key: "seller_alerts",
    label: "Seller / Partner Alerts",
    description: "Notify Business Partners on registration/approval and assigned suborder updates (zero customer PII).",
    defaultEnabled: true,
  },
];

export function getDefaultWhatsappCategorySettings(): WhatsappCategorySettings {
  return {
    customer_welcome: true,
    login_alerts: true,
    forgot_password_otp: true,
    referral_signup: true,
    referral_first_login: true,
    referral_first_order: true,
    order_confirmation: true,
    payment_updates: true,
    invoice_pdf: true,
    shipping_updates: true,
    admin_alerts: true,
    seller_alerts: true,
  };
}

let cachedSettings: { settings: WhatsappCategorySettings; loadedAt: number } | null = null;
const SETTINGS_CACHE_TTL_MS = 30_000;

export function resetWhatsappSettingsCacheForTests(): void {
  cachedSettings = null;
}

export async function getWhatsappCategorySettings(options?: {
  skipDb?: boolean;
  override?: Partial<WhatsappCategorySettings>;
}): Promise<WhatsappCategorySettings> {
  const defaults = getDefaultWhatsappCategorySettings();
  if (options?.override) {
    return { ...defaults, ...options.override };
  }
  if (options?.skipDb || !isSupabaseAdminConfigured) {
    return defaults;
  }
  if (cachedSettings && Date.now() - cachedSettings.loadedAt < SETTINGS_CACHE_TTL_MS) {
    return { ...cachedSettings.settings };
  }

  try {
    const res = await supabaseAdmin
      .from("sf_audit_events")
      .select("details")
      .eq("event_type", "whatsapp_settings_updated")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!res.error && res.data?.details && typeof res.data.details === "object") {
      const saved = (res.data.details as Record<string, unknown>).categories;
      if (saved && typeof saved === "object") {
        const merged: WhatsappCategorySettings = { ...defaults };
        for (const def of WHATSAPP_SETTING_DEFINITIONS) {
          const val = (saved as Record<string, unknown>)[def.key];
          if (typeof val === "boolean") {
            merged[def.key] = val;
          }
        }
        cachedSettings = { settings: merged, loadedAt: Date.now() };
        return { ...merged };
      }
    }
  } catch {
    // Graceful fallback to defaults
  }

  return defaults;
}

export async function saveWhatsappCategorySettings(params: {
  patch: Partial<WhatsappCategorySettings>;
  adminUserId: string;
  adminEmail?: string | null;
}): Promise<{ success: boolean; settings: WhatsappCategorySettings; error?: string }> {
  const current = await getWhatsappCategorySettings();
  const next: WhatsappCategorySettings = { ...current };
  for (const def of WHATSAPP_SETTING_DEFINITIONS) {
    if (typeof params.patch[def.key] === "boolean") {
      next[def.key] = Boolean(params.patch[def.key]);
    }
  }

  if (!isSupabaseAdminConfigured) {
    cachedSettings = { settings: next, loadedAt: Date.now() };
    return { success: true, settings: next };
  }

  try {
    const { error } = await supabaseAdmin.from("sf_audit_events").insert({
      actor_user_id: params.adminUserId,
      actor_role: "admin",
      actor_email: params.adminEmail || null,
      event_type: "whatsapp_settings_updated",
      entity_type: "whatsapp_settings",
      entity_id: "global",
      summary: "Admin updated WhatsApp automation category toggles.",
      details: { categories: next },
      route: "/api/admin/whatsapp",
    });

    if (error) {
      return { success: false, settings: current, error: error.message };
    }
    cachedSettings = { settings: next, loadedAt: Date.now() };
    return { success: true, settings: next };
  } catch (err) {
    return {
      success: false,
      settings: current,
      error: err instanceof Error ? err.message : "Unable to save WhatsApp settings.",
    };
  }
}

// ---------------------------------------------------------------------------
// 2. CUSTOMER WHATSAPP PREFERENCES LOOKUP (OPT-OUT RESPECT)
// ---------------------------------------------------------------------------

export type CustomerWhatsappPreferences = {
  whatsappOptIn: boolean;
  loginAlertsEnabled: boolean;
  referralAlertsEnabled: boolean;
  orderUpdatesEnabled: boolean;
  paymentUpdatesEnabled: boolean;
  shippingUpdatesEnabled: boolean;
  promotionalEnabled: boolean;
};

export const DEFAULT_CUSTOMER_WHATSAPP_PREFS: CustomerWhatsappPreferences = {
  whatsappOptIn: true,
  loginAlertsEnabled: false, // Login alerts strictly opt-in!
  referralAlertsEnabled: true,
  orderUpdatesEnabled: true,
  paymentUpdatesEnabled: true,
  shippingUpdatesEnabled: true,
  promotionalEnabled: false,
};

export async function getCustomerWhatsappPreferences(
  userId: string | null | undefined,
  options?: { skipDb?: boolean; override?: Partial<CustomerWhatsappPreferences> }
): Promise<CustomerWhatsappPreferences> {
  const base = { ...DEFAULT_CUSTOMER_WHATSAPP_PREFS, ...(options?.override || {}) };
  if (!userId || options?.skipDb || !isSupabaseAdminConfigured) {
    return base;
  }

  try {
    const res = await supabaseAdmin
      .from("sf_customer_preferences")
      .select("notification_preferences")
      .eq("user_id", userId)
      .maybeSingle();

    if (!res.error && res.data?.notification_preferences) {
      const prefs = res.data.notification_preferences as Record<string, unknown>;
      return {
        whatsappOptIn:
          typeof prefs.whatsapp_opt_in === "boolean" ? prefs.whatsapp_opt_in : true,
        loginAlertsEnabled:
          typeof prefs.whatsapp_login_alerts === "boolean"
            ? prefs.whatsapp_login_alerts
            : false,
        referralAlertsEnabled:
          typeof prefs.whatsapp_referral_alerts === "boolean"
            ? prefs.whatsapp_referral_alerts
            : typeof prefs.referral_rewards === "boolean"
              ? prefs.referral_rewards
              : true,
        orderUpdatesEnabled:
          typeof prefs.order_updates === "boolean" ? prefs.order_updates : true,
        paymentUpdatesEnabled:
          typeof prefs.payment_updates === "boolean" ? prefs.payment_updates : true,
        shippingUpdatesEnabled:
          typeof prefs.shipping_updates === "boolean" ? prefs.shipping_updates : true,
        promotionalEnabled:
          typeof prefs.whatsapp_promotional === "boolean"
            ? prefs.whatsapp_promotional
            : false,
      };
    }
  } catch {
    // Graceful fallback if table pending migration
  }

  return base;
}

/**
 * Resolve a user's WhatsApp mobile & display name from Supabase Auth / sf_profiles / sf_partners.
 */
export async function resolveUserWhatsappContact(userId: string): Promise<{
  phone: string | null;
  name: string | null;
}> {
  if (!userId || !isSupabaseAdminConfigured) {
    return { phone: null, name: null };
  }

  let phone: string | null = null;
  let name: string | null = null;

  try {
    const [profileRes, authRes] = await Promise.all([
      supabaseAdmin
        .from("sf_profiles")
        .select("full_name, phone, business_name")
        .eq("user_id", userId)
        .maybeSingle(),
      supabaseAdmin.auth.admin.getUserById(userId).catch(() => null),
    ]);

    if (!profileRes.error && profileRes.data) {
      const p = profileRes.data as Record<string, unknown>;
      name = String(p.full_name || p.business_name || "").trim() || null;
      phone = normalizeIndianWhatsappNumber(p.phone as string | null);
    }

    const authUser = authRes?.data?.user;
    if (authUser) {
      if (!name) {
        name =
          String(
            authUser.user_metadata?.full_name ||
              authUser.user_metadata?.name ||
              ""
          ).trim() || null;
      }
      if (!phone) {
        phone =
          normalizeIndianWhatsappNumber(authUser.phone) ||
          normalizeIndianWhatsappNumber(authUser.user_metadata?.phone as string | null);
      }
    }

    if (!phone) {
      const partnerRes = await supabaseAdmin
        .from("sf_partners")
        .select("mobile, owner_name, business_name")
        .eq("user_id", userId)
        .maybeSingle();
      if (!partnerRes.error && partnerRes.data) {
        const pt = partnerRes.data as Record<string, unknown>;
        phone = normalizeIndianWhatsappNumber(pt.mobile as string | null);
        if (!name) {
          name = String(pt.owner_name || pt.business_name || "").trim() || null;
        }
      }
    }
  } catch {
    // Non-blocking
  }

  return { phone, name };
}

// ---------------------------------------------------------------------------
// 3. CORE DISPATCHER + 3-LAYER IDEMPOTENCY + AUDIT LOGGING
// ---------------------------------------------------------------------------

export type WhatsappDispatchStatus =
  | "queued"
  | "failed"
  | "skipped_disabled"
  | "skipped_unconfigured"
  | "skipped_duplicate"
  | "skipped_opt_out"
  | "skipped_precondition"
  | "skipped_invalid_recipient"
  | "skipped_invalid_payload";

export type WhatsappDispatchResult = {
  ok: boolean;
  channel: "whatsapp";
  provider: "msginfo";
  eventType: string;
  category: WhatsappSettingKey;
  status: WhatsappDispatchStatus;
  /** Strictly false — MSGINFO only confirms queuing. */
  deliveryConfirmed: false;
  providerTaskId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  idempotencyKey: string | null;
  recipientMasked: string | null;
  attempts: number;
  duplicate?: boolean;
};

export type WhatsappDispatchOverrides = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
  maxRetries?: number;
  masterEnabledOverride?: boolean;
  categorySettingsOverride?: Partial<WhatsappCategorySettings>;
  customerPrefsOverride?: Partial<CustomerWhatsappPreferences>;
  skipDbLookup?: boolean;
  skipDbLog?: boolean;
};

const DEDUPE_TTL_MS = 15 * 60 * 1000;
const recentQueuedKeys = new Map<string, number>();
const inFlightKeys = new Set<string>();

export function resetWhatsappDedupeForTests(): void {
  recentQueuedKeys.clear();
  inFlightKeys.clear();
  resetWhatsappSettingsCacheForTests();
}

function pruneDedupe(now: number): void {
  for (const [k, exp] of recentQueuedKeys.entries()) {
    if (exp <= now) recentQueuedKeys.delete(k);
  }
}

async function isAlreadyQueuedInDb(
  eventType: string,
  idempotencyKey: string
): Promise<string | null> {
  if (!isSupabaseAdminConfigured) return null;

  // Layer 2: sf_notification_events
  try {
    const res = await supabaseAdmin
      .from("sf_notification_events")
      .select("id, provider_message_id")
      .eq("channel", "whatsapp")
      .eq("event_type", eventType)
      .in("status", ["queued", "sent"])
      .contains("metadata", { idempotency_key: idempotencyKey })
      .limit(1)
      .maybeSingle();

    if (!res.error && res.data?.id) {
      return res.data.provider_message_id
        ? String(res.data.provider_message_id)
        : "existing";
    }
  } catch {
    // Fallback to sf_audit_events below
  }

  // Layer 3: sf_audit_events fallback
  try {
    const auditRes = await supabaseAdmin
      .from("sf_audit_events")
      .select("id, details")
      .eq("event_type", "whatsapp_notification_event")
      .contains("details", {
        whatsapp_event: eventType,
        idempotency_key: idempotencyKey,
        status: "queued",
      })
      .limit(1)
      .maybeSingle();

    if (!auditRes.error && auditRes.data?.id) {
      const details = auditRes.data.details as Record<string, unknown> | null;
      return details?.provider_task_id
        ? String(details.provider_task_id)
        : "existing";
    }
  } catch {
    // Non-blocking
  }

  return null;
}

async function persistWhatsappAuditRecord(params: {
  eventType: string;
  category: WhatsappSettingKey;
  orderId?: string | number | null;
  userId?: string | null;
  recipientMasked: string | null;
  subject: string;
  status: WhatsappDispatchStatus;
  providerTaskId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  idempotencyKey: string | null;
  attempts: number;
  metadata?: Record<string, unknown>;
  skipDbLog?: boolean;
}): Promise<void> {
  if (params.skipDbLog || !isSupabaseAdminConfigured) return;

  const safeMeta = sanitizeAuditDetails({
    ...(params.metadata || {}),
    whatsapp_event: params.eventType,
    category: params.category,
    delivery_confirmed: false,
    idempotency_key: params.idempotencyKey,
    provider_task_id: params.providerTaskId,
    error_code: params.errorCode,
    attempts: params.attempts,
    status: params.status,
  });

  // Primary log: sf_notification_events
  let insertedPrimary = false;
  try {
    const res = await supabaseAdmin.from("sf_notification_events").insert({
      event_type: params.eventType,
      order_id: params.orderId != null ? String(params.orderId) : null,
      user_id: params.userId || null,
      channel: "whatsapp",
      recipient: params.recipientMasked,
      subject: params.subject.slice(0, 220),
      status: params.status,
      provider: "msginfo",
      provider_message_id: params.providerTaskId,
      error_message: params.errorMessage
        ? params.errorMessage.slice(0, 400)
        : null,
      metadata: safeMeta,
    });
    insertedPrimary = !res.error;
  } catch {
    insertedPrimary = false;
  }

  // Secondary / fallback audit log: sf_audit_events (always guaranteed to exist in live DB)
  if (!insertedPrimary || params.status === "queued" || params.status === "failed") {
    try {
      await supabaseAdmin.from("sf_audit_events").insert({
        actor_user_id: params.userId || null,
        actor_role: "system",
        event_type: "whatsapp_notification_event",
        entity_type: params.orderId ? "order" : "whatsapp",
        entity_id: params.orderId ? String(params.orderId) : params.eventType,
        summary: `WhatsApp [${params.eventType}] -> ${params.recipientMasked || "unmasked"}: ${params.status}`,
        details: {
          ...safeMeta,
          recipient_masked: params.recipientMasked,
          error_message: params.errorMessage
            ? params.errorMessage.slice(0, 300)
            : null,
        },
        route: "whatsapp-service",
      });
    } catch {
      // Never throw from audit logging
    }
  }
}

export async function dispatchWhatsappNotification(params: {
  eventType: string;
  category: WhatsappSettingKey;
  recipientNumber: string | number | null | undefined;
  userId?: string | null;
  orderId?: string | number | null;
  subject: string;
  idempotencyKey?: string | null;
  payload:
    | { kind: "text"; msg: string }
    | { kind: "image"; msg: string; imageUrl: string }
    | {
        kind: "media";
        mediaUrl: string;
        mediaType: MsginfoMediaType;
        msg?: string;
        fileName?: string;
      };
  bypassMasterOrCategory?: boolean;
  metadata?: Record<string, unknown>;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const overrides = params.overrides || {};
  const normalizedPhone = normalizeIndianWhatsappNumber(params.recipientNumber);
  const recipientMasked = maskWhatsappNumber(normalizedPhone || params.recipientNumber);
  const idempotencyKey = params.idempotencyKey
    ? String(params.idempotencyKey).trim().slice(0, 200)
    : null;

  // 1. Check Master Switch & Category Switch
  if (!params.bypassMasterOrCategory) {
    let masterEnabled: boolean;
    if (typeof overrides.masterEnabledOverride === "boolean") {
      masterEnabled = overrides.masterEnabledOverride;
    } else if (overrides.skipDbLookup) {
      masterEnabled = false;
    } else {
      const controls = await getFeatureControls();
      masterEnabled = controls.map.notifications_whatsapp_enabled === true;
    }

    const categories = await getWhatsappCategorySettings({
      skipDb: overrides.skipDbLookup,
      override: overrides.categorySettingsOverride,
    });

    if (!masterEnabled || !categories[params.category]) {
      const disabledReason = !masterEnabled
        ? 'Master switch "notifications_whatsapp_enabled" is OFF.'
        : `WhatsApp category "${params.category}" is turned OFF in Admin Settings.`;
      const res: WhatsappDispatchResult = {
        ok: false,
        channel: "whatsapp",
        provider: "msginfo",
        eventType: params.eventType,
        category: params.category,
        status: "skipped_disabled",
        deliveryConfirmed: false,
        providerTaskId: null,
        errorCode: null,
        errorMessage: disabledReason,
        idempotencyKey,
        recipientMasked,
        attempts: 0,
      };
      await persistWhatsappAuditRecord({
        ...res,
        orderId: params.orderId,
        userId: params.userId,
        subject: params.subject,
        metadata: params.metadata,
        skipDbLog: overrides.skipDbLog,
      });
      return res;
    }
  }

  // 2. Validate recipient phone
  if (!normalizedPhone) {
    const res: WhatsappDispatchResult = {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: params.eventType,
      category: params.category,
      status: "skipped_invalid_recipient",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: "INVALID_NUMBER",
      errorMessage: "Recipient WhatsApp number is missing or invalid.",
      idempotencyKey,
      recipientMasked,
      attempts: 0,
    };
    await persistWhatsappAuditRecord({
      ...res,
      orderId: params.orderId,
      userId: params.userId,
      subject: params.subject,
      metadata: params.metadata,
      skipDbLog: overrides.skipDbLog,
    });
    return res;
  }

  // 3. 3-Layer Idempotency
  let acquiredKey: string | null = null;
  if (idempotencyKey) {
    const cacheKey = `${params.eventType}::${idempotencyKey}`;
    const now = Date.now();
    pruneDedupe(now);
    if (recentQueuedKeys.has(cacheKey) || inFlightKeys.has(cacheKey)) {
      return {
        ok: false,
        channel: "whatsapp",
        provider: "msginfo",
        eventType: params.eventType,
        category: params.category,
        status: "skipped_duplicate",
        deliveryConfirmed: false,
        providerTaskId: null,
        errorCode: null,
        errorMessage: "Duplicate WhatsApp event suppressed.",
        idempotencyKey,
        recipientMasked,
        attempts: 0,
        duplicate: true,
      };
    }
    inFlightKeys.add(cacheKey);
    acquiredKey = cacheKey;

    if (!overrides.skipDbLookup) {
      const existingTask = await isAlreadyQueuedInDb(params.eventType, idempotencyKey);
      if (existingTask) {
        recentQueuedKeys.set(cacheKey, now + DEDUPE_TTL_MS);
        inFlightKeys.delete(cacheKey);
        acquiredKey = null;
        return {
          ok: false,
          channel: "whatsapp",
          provider: "msginfo",
          eventType: params.eventType,
          category: params.category,
          status: "skipped_duplicate",
          deliveryConfirmed: false,
          providerTaskId: existingTask === "existing" ? null : existingTask,
          errorCode: null,
          errorMessage: "Duplicate WhatsApp event suppressed (already queued).",
          idempotencyKey,
          recipientMasked,
          attempts: 0,
          duplicate: true,
        };
      }
    }
  }

  try {
    const reqOpts: MsginfoRequestOptions = {
      env: overrides.env,
      fetchImpl: overrides.fetchImpl,
      retryDelayMs: overrides.retryDelayMs,
      maxRetries: overrides.maxRetries,
    };

    let sendRes: MsginfoSendResult;
    if (params.payload.kind === "text") {
      sendRes = await sendMsginfoText(
        { number: normalizedPhone, msg: params.payload.msg },
        reqOpts
      );
    } else if (params.payload.kind === "image") {
      sendRes = await sendMsginfoImage(
        {
          number: normalizedPhone,
          msg: params.payload.msg,
          imageUrl: params.payload.imageUrl,
        },
        reqOpts
      );
    } else {
      sendRes = await sendMsginfoMedia(
        {
          number: normalizedPhone,
          mediaUrl: params.payload.mediaUrl,
          mediaType: params.payload.mediaType,
          msg: params.payload.msg,
          fileName: params.payload.fileName,
        },
        reqOpts
      );
    }

    if (sendRes.ok && acquiredKey) {
      recentQueuedKeys.set(acquiredKey, Date.now() + DEDUPE_TTL_MS);
    }

    const result: WhatsappDispatchResult = {
      ok: sendRes.ok,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: params.eventType,
      category: params.category,
      status: sendRes.status,
      deliveryConfirmed: false,
      providerTaskId: sendRes.providerTaskId,
      errorCode: sendRes.errorCode,
      errorMessage: sendRes.errorMessage,
      idempotencyKey,
      recipientMasked: sendRes.recipientMasked || recipientMasked,
      attempts: sendRes.attempts,
    };

    await persistWhatsappAuditRecord({
      ...result,
      orderId: params.orderId,
      userId: params.userId,
      subject: params.subject,
      metadata: {
        ...(params.metadata || {}),
        endpoint: sendRes.endpoint,
        http_status: sendRes.httpStatus,
        provider_status: sendRes.providerStatus,
      },
      skipDbLog: overrides.skipDbLog,
    });

    return result;
  } finally {
    if (acquiredKey) {
      inFlightKeys.delete(acquiredKey);
    }
  }
}

// ---------------------------------------------------------------------------
// 4. HIGH-LEVEL WEBSITE-WIDE TRIGGER FUNCTIONS
// ---------------------------------------------------------------------------

export async function notifyCustomerSignupWhatsapp(params: {
  userId: string;
  customerPhone: string | null | undefined;
  customerName?: string | null;
  referralApplied?: boolean;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const prefs = await getCustomerWhatsappPreferences(params.userId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "customer_welcome",
      category: "customer_welcome",
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Customer opted out of WhatsApp notifications.",
      idempotencyKey: `customer_welcome:${params.userId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  return dispatchWhatsappNotification({
    eventType: "customer_welcome",
    category: "customer_welcome",
    recipientNumber: params.customerPhone,
    userId: params.userId,
    subject: "Welcome to Swamy Foods",
    idempotencyKey: `customer_welcome:${params.userId}`,
    payload: {
      kind: "text",
      msg: buildCustomerWelcomeMessage({
        customerName: params.customerName,
        referralApplied: params.referralApplied,
      }),
    },
    overrides: params.overrides,
  });
}

export async function notifyLoginAlertWhatsapp(params: {
  userId: string;
  customerPhone: string | null | undefined;
  customerName?: string | null;
  loginSessionKey: string;
  loginTimeIso?: string | null;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const prefs = await getCustomerWhatsappPreferences(params.userId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn || !prefs.loginAlertsEnabled) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "login_alert",
      category: "login_alerts",
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Login WhatsApp alerts are disabled for this user.",
      idempotencyKey: `login_alert:${params.userId}:${params.loginSessionKey}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  return dispatchWhatsappNotification({
    eventType: "login_alert",
    category: "login_alerts",
    recipientNumber: params.customerPhone,
    userId: params.userId,
    subject: "Swamy Foods Login Alert",
    idempotencyKey: `login_alert:${params.userId}:${params.loginSessionKey}`,
    payload: {
      kind: "text",
      msg: buildLoginConfirmationMessage({
        customerName: params.customerName,
        loginTimeIso: params.loginTimeIso,
      }),
    },
    overrides: params.overrides,
  });
}

export async function sendForgotPasswordOtpWhatsapp(params: {
  userId: string;
  recipientPhone: string;
  otp: string;
  expiryMinutes: number;
  challengeId: string;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  // IMPORTANT: Never pass the OTP inside metadata, subject, or logs!
  return dispatchWhatsappNotification({
    eventType: "forgot_password_otp",
    category: "forgot_password_otp",
    recipientNumber: params.recipientPhone,
    userId: params.userId,
    subject: "Swamy Foods Password Reset OTP",
    idempotencyKey: `forgot_password_otp:${params.challengeId}`,
    payload: {
      kind: "text",
      msg: buildForgotPasswordOtpMessage({
        otp: params.otp,
        expiryMinutes: params.expiryMinutes,
      }),
    },
    metadata: {
      challenge_id: params.challengeId,
      expiry_minutes: params.expiryMinutes,
    },
    overrides: params.overrides,
  });
}

export async function notifySellerRegistrationWhatsapp(params: {
  partnerUserId: string;
  sellerPhone: string | null | undefined;
  ownerName?: string | null;
  businessName: string;
  sellerCode?: string | null;
  status: "pending" | "approved" | "admin_created";
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  return dispatchWhatsappNotification({
    eventType: `seller_registration_${params.status}`,
    category: "seller_alerts",
    recipientNumber: params.sellerPhone,
    userId: params.partnerUserId,
    subject: `Partner Registration (${params.status})`,
    idempotencyKey: `seller_reg:${params.partnerUserId}:${params.status}`,
    payload: {
      kind: "text",
      msg: buildSellerRegistrationMessage({
        ownerName: params.ownerName,
        businessName: params.businessName,
        sellerCode: params.sellerCode,
        status: params.status,
      }),
    },
    overrides: params.overrides,
  });
}

export async function notifySellerApprovalStatusWhatsapp(params: {
  partnerUserId: string;
  sellerPhone: string | null | undefined;
  ownerName?: string | null;
  businessName: string;
  sellerCode?: string | null;
  status: "approved" | "rejected" | "correction_required" | "suspended";
  note?: string | null;
  transitionKey?: string;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const key = params.transitionKey || new Date().toISOString().slice(0, 13);
  return dispatchWhatsappNotification({
    eventType: `seller_status_${params.status}`,
    category: "seller_alerts",
    recipientNumber: params.sellerPhone,
    userId: params.partnerUserId,
    subject: `Partner Status: ${params.status}`,
    idempotencyKey: `seller_status:${params.partnerUserId}:${params.status}:${key}`,
    payload: {
      kind: "text",
      msg: buildSellerApprovalStatusMessage({
        ownerName: params.ownerName,
        businessName: params.businessName,
        sellerCode: params.sellerCode,
        status: params.status,
        note: params.note,
      }),
    },
    overrides: params.overrides,
  });
}

export async function notifyReferrerEventWhatsapp(params: {
  event: "signup" | "first_login" | "first_paid_order" | "reward_earned";
  referralId: string;
  referrerUserId: string;
  referrerPhone: string | null | undefined;
  referrerName?: string | null;
  referralCode: string;
  referredDisplayName?: string | null;
  rewardRupees?: number | null;
  referredPiiGuard?: {
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    orderId?: string | null;
    paymentId?: string | null;
  };
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const category: WhatsappSettingKey =
    params.event === "signup"
      ? "referral_signup"
      : params.event === "first_login"
        ? "referral_first_login"
        : "referral_first_order";

  const prefs = await getCustomerWhatsappPreferences(params.referrerUserId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn || !prefs.referralAlertsEnabled) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: `referral_${params.event}`,
      category,
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Referrer opted out of referral WhatsApp alerts.",
      idempotencyKey: `referral_${params.event}:${params.referralId}`,
      recipientMasked: maskWhatsappNumber(params.referrerPhone),
      attempts: 0,
    };
  }

  let msg: string;
  if (params.event === "signup") {
    msg = buildReferrerSignupMessage({
      referrerName: params.referrerName,
      referredDisplayName: params.referredDisplayName,
      referralCode: params.referralCode,
    });
  } else if (params.event === "first_login") {
    msg = buildReferrerFirstLoginMessage({
      referrerName: params.referrerName,
      referredDisplayName: params.referredDisplayName,
      referralCode: params.referralCode,
    });
  } else if (params.event === "first_paid_order") {
    msg = buildReferrerFirstOrderMessage({
      referrerName: params.referrerName,
      referralCode: params.referralCode,
      pendingRewardRupees: params.rewardRupees,
    });
  } else {
    msg = buildReferrerRewardEarnedMessage({
      referrerName: params.referrerName,
      rewardRupees: Number(params.rewardRupees || 0),
      referralCode: params.referralCode,
    });
  }

  // Strict privacy guard — never leak referred user PII to referrer
  if (params.referredPiiGuard) {
    const check = assertReferrerWhatsappMessageHasNoReferredPii(
      msg,
      params.referredPiiGuard
    );
    if (!check.safe) {
      return {
        ok: false,
        channel: "whatsapp",
        provider: "msginfo",
        eventType: `referral_${params.event}`,
        category,
        status: "skipped_invalid_payload",
        deliveryConfirmed: false,
        providerTaskId: null,
        errorCode: "PRIVACY_GUARD",
        errorMessage: `Blocked referrer WhatsApp alert due to PII guard: ${check.violations.join(", ")}`,
        idempotencyKey: `referral_${params.event}:${params.referralId}`,
        recipientMasked: maskWhatsappNumber(params.referrerPhone),
        attempts: 0,
      };
    }
  }

  return dispatchWhatsappNotification({
    eventType: `referral_${params.event}`,
    category,
    recipientNumber: params.referrerPhone,
    userId: params.referrerUserId,
    subject: `Referral ${params.event}`,
    idempotencyKey: `referral_${params.event}:${params.referralId}`,
    payload: { kind: "text", msg },
    metadata: { referral_id: params.referralId },
    overrides: params.overrides,
  });
}

export async function notifyOrderConfirmedWhatsapp(params: {
  orderId: string;
  orderNumber: string;
  userId?: string | null;
  customerPhone: string | null | undefined;
  customerName?: string | null;
  orderDateIso?: string | null;
  items: OrderTemplateItem[];
  subtotalRupees: number;
  shippingRupees: number;
  discountRupees: number;
  finalAmountRupees: number;
  paymentStatus: string;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  if (String(params.paymentStatus || "").trim().toLowerCase() !== "paid") {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "order_confirmed",
      category: "order_confirmation",
      status: "skipped_precondition",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: "UNPAID_ORDER",
      errorMessage: "Order confirmation WhatsApp requires verified paid status.",
      idempotencyKey: `order_confirmed:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const prefs = await getCustomerWhatsappPreferences(params.userId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn || !prefs.orderUpdatesEnabled) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "order_confirmed",
      category: "order_confirmation",
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Customer opted out of order WhatsApp updates.",
      idempotencyKey: `order_confirmed:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  return dispatchWhatsappNotification({
    eventType: "order_confirmed",
    category: "order_confirmation",
    recipientNumber: params.customerPhone,
    userId: params.userId,
    orderId: params.orderId,
    subject: `Order Confirmed ${params.orderNumber}`,
    idempotencyKey: `order_confirmed:${params.orderId}`,
    payload: {
      kind: "text",
      msg: buildOrderConfirmationMessage({
        customerName: params.customerName,
        orderNumber: params.orderNumber,
        orderDateIso: params.orderDateIso,
        items: params.items,
        subtotalRupees: params.subtotalRupees,
        shippingRupees: params.shippingRupees,
        discountRupees: params.discountRupees,
        finalAmountRupees: params.finalAmountRupees,
        paymentStatus: params.paymentStatus,
      }),
    },
    overrides: params.overrides,
  });
}

export async function sendOrderInvoicePdfWhatsapp(params: {
  orderId: string;
  orderNumber: string;
  userId?: string | null;
  customerPhone: string | null | undefined;
  customerName?: string | null;
  finalAmountRupees: number;
  paymentStatus: string;
  signedPdfUrlOverride?: string | null;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  if (String(params.paymentStatus || "").trim().toLowerCase() !== "paid") {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "invoice_pdf",
      category: "invoice_pdf",
      status: "skipped_precondition",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: "UNPAID_ORDER",
      errorMessage: "Invoice PDF WhatsApp requires verified paid order status.",
      idempotencyKey: `invoice_pdf:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const prefs = await getCustomerWhatsappPreferences(params.userId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn || !prefs.orderUpdatesEnabled) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "invoice_pdf",
      category: "invoice_pdf",
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Customer opted out of invoice WhatsApp updates.",
      idempotencyKey: `invoice_pdf:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const pdfUrl =
    params.signedPdfUrlOverride ??
    buildSignedInvoicePdfUrl({
      orderId: params.orderId,
      ttlSeconds: 900,
      env: params.overrides?.env,
    });

  if (!pdfUrl) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "invoice_pdf",
      category: "invoice_pdf",
      status: "skipped_precondition",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: "INVALID_MEDIA_URL",
      errorMessage:
        "Public HTTPS site origin (NEXT_PUBLIC_SITE_URL) or invoice signing secret is unavailable.",
      idempotencyKey: `invoice_pdf:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const invoiceNumber = formatInvoiceNumber(params.orderId);
  const fileName = formatInvoiceFileName(invoiceNumber);

  return dispatchWhatsappNotification({
    eventType: "invoice_pdf",
    category: "invoice_pdf",
    recipientNumber: params.customerPhone,
    userId: params.userId,
    orderId: params.orderId,
    subject: `Invoice PDF ${invoiceNumber}`,
    idempotencyKey: `invoice_pdf:${params.orderId}`,
    payload: {
      kind: "media",
      mediaUrl: pdfUrl,
      mediaType: "document",
      fileName,
      msg: buildInvoicePdfCaptionMessage({
        customerName: params.customerName,
        orderNumber: params.orderNumber,
        invoiceNumber,
        finalAmountRupees: params.finalAmountRupees,
      }),
    },
    metadata: { invoice_number: invoiceNumber, file_name: fileName },
    overrides: params.overrides,
  });
}

export async function notifyPaymentUpdateWhatsapp(params: {
  orderId: string;
  orderNumber: string;
  userId?: string | null;
  customerPhone: string | null | undefined;
  customerName?: string | null;
  amountRupees: number;
  status: "paid" | "failed" | "pending" | "refund_initiated" | "refund_completed";
  reason?: string | null;
  refundReference?: string | null;
  idempotencySuffix?: string;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const prefs = await getCustomerWhatsappPreferences(params.userId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn || !prefs.paymentUpdatesEnabled) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: `payment_${params.status}`,
      category: "payment_updates",
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Customer opted out of payment WhatsApp updates.",
      idempotencyKey: `payment_${params.status}:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const suffix = params.idempotencySuffix ? `:${params.idempotencySuffix}` : "";
  return dispatchWhatsappNotification({
    eventType: `payment_${params.status}`,
    category: "payment_updates",
    recipientNumber: params.customerPhone,
    userId: params.userId,
    orderId: params.orderId,
    subject: `Payment ${params.status} (${params.orderNumber})`,
    idempotencyKey: `payment_${params.status}:${params.orderId}${suffix}`,
    payload: {
      kind: "text",
      msg: buildPaymentStatusMessage({
        customerName: params.customerName,
        orderNumber: params.orderNumber,
        amountRupees: params.amountRupees,
        status: params.status,
        reason: params.reason,
        refundReference: params.refundReference,
      }),
    },
    overrides: params.overrides,
  });
}

export async function notifyShippingUpdateWhatsapp(params: {
  orderId: string;
  orderNumber: string;
  userId?: string | null;
  customerPhone: string | null | undefined;
  customerName?: string | null;
  stage:
    | "packed"
    | "shipped"
    | "out_for_delivery"
    | "delivered"
    | "shipment_failed"
    | "cancelled";
  courierName?: string | null;
  awbCode?: string | null;
  trackingUrl?: string | null;
  reason?: string | null;
  verifiedStatus?: boolean;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  // Strict truthfulness preconditions:
  // - Never claim shipped without verified saved AWB/tracking code.
  // - Never claim delivered unless verifiedStatus !== false.
  if (params.stage === "shipped" && !String(params.awbCode || "").trim()) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "shipping_shipped",
      category: "shipping_updates",
      status: "skipped_precondition",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: "MISSING_AWB",
      errorMessage: "Shipped WhatsApp alert requires a verified saved AWB code.",
      idempotencyKey: `shipping_shipped:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  if (params.stage === "delivered" && params.verifiedStatus === false) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: "shipping_delivered",
      category: "shipping_updates",
      status: "skipped_precondition",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: "UNVERIFIED_DELIVERY",
      errorMessage: "Delivered WhatsApp alert requires verified delivery status.",
      idempotencyKey: `shipping_delivered:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const prefs = await getCustomerWhatsappPreferences(params.userId, {
    skipDb: params.overrides?.skipDbLookup,
    override: params.overrides?.customerPrefsOverride,
  });
  if (!prefs.whatsappOptIn || !prefs.shippingUpdatesEnabled) {
    return {
      ok: false,
      channel: "whatsapp",
      provider: "msginfo",
      eventType: `shipping_${params.stage}`,
      category: "shipping_updates",
      status: "skipped_opt_out",
      deliveryConfirmed: false,
      providerTaskId: null,
      errorCode: null,
      errorMessage: "Customer opted out of shipping WhatsApp updates.",
      idempotencyKey: `shipping_${params.stage}:${params.orderId}`,
      recipientMasked: maskWhatsappNumber(params.customerPhone),
      attempts: 0,
    };
  }

  const awbKey =
    params.stage === "shipped" && params.awbCode
      ? `:${String(params.awbCode).trim()}`
      : "";

  return dispatchWhatsappNotification({
    eventType: `shipping_${params.stage}`,
    category: "shipping_updates",
    recipientNumber: params.customerPhone,
    userId: params.userId,
    orderId: params.orderId,
    subject: `Shipping ${params.stage} (${params.orderNumber})`,
    idempotencyKey: `shipping_${params.stage}:${params.orderId}${awbKey}`,
    payload: {
      kind: "text",
      msg: buildShippingStatusMessage({
        customerName: params.customerName,
        orderNumber: params.orderNumber,
        stage: params.stage,
        courierName: params.courierName,
        awbCode: params.awbCode,
        trackingUrl: params.trackingUrl,
        reason: params.reason,
      }),
    },
    overrides: params.overrides,
  });
}

export async function notifyAdminAlertWhatsapp(params: {
  alertType:
    | "new_paid_order"
    | "new_customer_signup"
    | "new_seller_registration"
    | "payment_failed"
    | "shipment_failed"
    | "refund_event"
    | "system_error"
    | "admin_test";
  orderId?: string | number | null;
  orderNumber?: string | null;
  amountRupees?: number | null;
  summary: string;
  details?: string | null;
  idempotencyKey?: string | null;
  bypassCategoryCheck?: boolean;
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult[]> {
  const adminNumbers = getConfiguredAdminWhatsappNumbers(params.overrides?.env);
  if (adminNumbers.length === 0) {
    return [
      {
        ok: false,
        channel: "whatsapp",
        provider: "msginfo",
        eventType: `admin_${params.alertType}`,
        category: "admin_alerts",
        status: "skipped_unconfigured",
        deliveryConfirmed: false,
        providerTaskId: null,
        errorCode: "ADMIN_NUMBER_MISSING",
        errorMessage: "ADMIN_WHATSAPP_NUMBER(S) not configured on server.",
        idempotencyKey: params.idempotencyKey || null,
        recipientMasked: null,
        attempts: 0,
      },
    ];
  }

  const msg = buildAdminAlertMessage({
    alertType: params.alertType,
    orderNumber: params.orderNumber,
    amountRupees: params.amountRupees,
    summary: params.summary,
    details: params.details,
  });

  const results: WhatsappDispatchResult[] = [];
  for (const num of adminNumbers) {
    const res = await dispatchWhatsappNotification({
      eventType: `admin_${params.alertType}`,
      category: "admin_alerts",
      recipientNumber: num,
      orderId: params.orderId,
      subject: `Admin Alert: ${params.alertType}`,
      idempotencyKey: params.idempotencyKey
        ? `${params.idempotencyKey}:${num.slice(-4)}`
        : null,
      payload: { kind: "text", msg },
      bypassMasterOrCategory: params.bypassCategoryCheck,
      overrides: params.overrides,
    });
    results.push(res);
  }
  return results;
}

export async function notifySellerSuborderWhatsapp(params: {
  sellerUserId: string;
  sellerPhone: string | null | undefined;
  sellerBusinessName?: string | null;
  suborderId: string;
  suborderNumber: string;
  orderId: string;
  orderNumber: string;
  event: "new_assigned_order" | "shipment_update" | "order_cancelled" | "fulfillment_update";
  itemCount?: number;
  sellerSubtotalRupees?: number | null;
  statusLabel?: string | null;
  awbCode?: string | null;
  courierName?: string | null;
  customerPiiGuard?: {
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    customerName?: string | null;
  };
  overrides?: WhatsappDispatchOverrides;
}): Promise<WhatsappDispatchResult> {
  const msg = buildSellerOrderAlertMessage({
    sellerBusinessName: params.sellerBusinessName,
    suborderNumber: params.suborderNumber,
    orderNumber: params.orderNumber,
    event: params.event,
    itemCount: params.itemCount,
    sellerSubtotalRupees: params.sellerSubtotalRupees,
    statusLabel: params.statusLabel,
    awbCode: params.awbCode,
    courierName: params.courierName,
  });

  // Strict privacy guard — never expose customer PII to sellers!
  if (params.customerPiiGuard) {
    const check = assertSellerWhatsappMessageHasNoCustomerPii(
      msg,
      params.customerPiiGuard
    );
    if (!check.safe) {
      return {
        ok: false,
        channel: "whatsapp",
        provider: "msginfo",
        eventType: `seller_${params.event}`,
        category: "seller_alerts",
        status: "skipped_invalid_payload",
        deliveryConfirmed: false,
        providerTaskId: null,
        errorCode: "PRIVACY_GUARD",
        errorMessage: `Blocked seller WhatsApp alert due to customer PII guard: ${check.violations.join(", ")}`,
        idempotencyKey: `seller_${params.event}:${params.suborderId}`,
        recipientMasked: maskWhatsappNumber(params.sellerPhone),
        attempts: 0,
      };
    }
  }

  const suffix = params.statusLabel
    ? `:${params.statusLabel.toLowerCase().replace(/\s+/g, "_")}`
    : "";

  return dispatchWhatsappNotification({
    eventType: `seller_${params.event}`,
    category: "seller_alerts",
    recipientNumber: params.sellerPhone,
    userId: params.sellerUserId,
    orderId: params.orderId,
    subject: `Seller ${params.event} (${params.suborderNumber})`,
    idempotencyKey: `seller_${params.event}:${params.suborderId}${suffix}`,
    payload: { kind: "text", msg },
    metadata: { suborder_id: params.suborderId },
    overrides: params.overrides,
  });
}
