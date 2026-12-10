/**
 * SWAMY FOODS — TRAI DLT-Compliant SMS Template Registry
 *
 * INDIA TRAI DLT COMPLIANCE RULES:
 * - Every transactional / OTP SMS in India MUST map to a pre-approved
 *   Principal Entity (PE) ID, approved 6-character Sender ID (Header),
 *   and an approved 19-digit DLT Content Template ID.
 * - Variable segments use `{#var#}` placeholders and are sanitized + capped
 *   at 30 characters per variable (TRAI DLT variable length limit).
 * - Template IDs are read strictly from server environment variables
 *   (`MSGINFO_SMS_TEMPLATE_ID_<EVENT>`) — NEVER invented or hardcoded.
 * - Exact TRAI-approved verbatim wording can optionally be supplied per event
 *   via `MSGINFO_SMS_TEMPLATE_TEXT_<EVENT>` so production matches the DLT
 *   portal character-for-character without code edits.
 */

export type SmsEventType =
  | "otp_signup"
  | "otp_login"
  | "otp_forgot_password"
  | "order_placed"
  | "payment_success"
  | "payment_failed"
  | "order_confirmed"
  | "order_packed"
  | "order_shipped"
  | "tracking_update"
  | "out_for_delivery"
  | "order_delivered"
  | "order_cancelled"
  | "refund_initiated"
  | "refund_processed"
  | "refund_failed";

export type SmsDltCategory = "service_implicit";

export type SmsTemplateDefinition = {
  eventType: SmsEventType;
  label: string;
  dltCategory: SmsDltCategory;
  templateIdEnvVar: string;
  templateTextEnvVar: string;
  /** Whether this template carries a sensitive OTP (never logged in plain text). */
  isOtp: boolean;
  /** Variable keys expected in order for `{#var#}` substitution. */
  variableKeys: readonly string[];
  /**
   * Default TRAI-style `{#var#}` draft template.
   * Must be submitted to the TRAI DLT portal and approved (or overridden via
   * `MSGINFO_SMS_TEMPLATE_TEXT_<EVENT>`) before production SMS dispatch.
   */
  defaultTemplateText: string;
};

export const SMS_TEMPLATE_DEFINITIONS: Record<SmsEventType, SmsTemplateDefinition> = {
  otp_signup: {
    eventType: "otp_signup",
    label: "Signup Verification OTP",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_OTP_SIGNUP",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_OTP_SIGNUP",
    isOtp: true,
    variableKeys: ["otp", "expiryMinutes"],
    defaultTemplateText:
      "Your Swamy Foods signup verification OTP is {#var#}. Valid for {#var#} minutes. Do not share this code with anyone.",
  },
  otp_login: {
    eventType: "otp_login",
    label: "Login Verification OTP",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_OTP_LOGIN",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_OTP_LOGIN",
    isOtp: true,
    variableKeys: ["otp", "expiryMinutes"],
    defaultTemplateText:
      "Your Swamy Foods login OTP is {#var#}. Valid for {#var#} minutes. Do not share this code with anyone.",
  },
  otp_forgot_password: {
    eventType: "otp_forgot_password",
    label: "Forgot Password OTP",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_OTP_FORGOT_PASSWORD",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_OTP_FORGOT_PASSWORD",
    isOtp: true,
    variableKeys: ["otp", "expiryMinutes"],
    defaultTemplateText:
      "Your Swamy Foods password reset OTP is {#var#}. Valid for {#var#} minutes. Do not share this code with anyone.",
  },
  order_placed: {
    eventType: "order_placed",
    label: "Order Placed",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_ORDER_PLACED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_ORDER_PLACED",
    isOtp: false,
    variableKeys: ["orderRef", "amount"],
    defaultTemplateText:
      "Thank you for ordering from Swamy Foods! Your order #{#var#} for Rs.{#var#} has been placed.",
  },
  payment_success: {
    eventType: "payment_success",
    label: "Payment Successful",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_PAYMENT_SUCCESS",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_PAYMENT_SUCCESS",
    isOtp: false,
    variableKeys: ["amount", "orderRef", "paymentRef"],
    defaultTemplateText:
      "Payment of Rs.{#var#} received for Swamy Foods order #{#var#}. Ref: {#var#}.",
  },
  payment_failed: {
    eventType: "payment_failed",
    label: "Payment Failed",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_PAYMENT_FAILED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_PAYMENT_FAILED",
    isOtp: false,
    variableKeys: ["amount", "orderRef"],
    defaultTemplateText:
      "Your Swamy Foods payment of Rs.{#var#} for order #{#var#} could not be completed. Please retry on swamyfoods.co.in.",
  },
  order_confirmed: {
    eventType: "order_confirmed",
    label: "Order Confirmed",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_ORDER_CONFIRMED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_ORDER_CONFIRMED",
    isOtp: false,
    variableKeys: ["orderRef", "amount"],
    defaultTemplateText:
      "Your Swamy Foods order #{#var#} (Rs.{#var#}) is confirmed and being prepared.",
  },
  order_packed: {
    eventType: "order_packed",
    label: "Order Packed",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_ORDER_PACKED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_ORDER_PACKED",
    isOtp: false,
    variableKeys: ["orderRef"],
    defaultTemplateText:
      "Your Swamy Foods order #{#var#} has been freshly packed and is ready for courier pickup.",
  },
  order_shipped: {
    eventType: "order_shipped",
    label: "Order Shipped",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_ORDER_SHIPPED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_ORDER_SHIPPED",
    isOtp: false,
    variableKeys: ["orderRef", "courier", "awb"],
    defaultTemplateText:
      "Your Swamy Foods order #{#var#} has shipped via {#var#}. AWB: {#var#}.",
  },
  tracking_update: {
    eventType: "tracking_update",
    label: "Shipment Tracking Update",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_TRACKING_UPDATE",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_TRACKING_UPDATE",
    isOtp: false,
    variableKeys: ["orderRef", "status", "awb"],
    defaultTemplateText:
      "Tracking update for Swamy Foods order #{#var#}: {#var#}. AWB: {#var#}.",
  },
  out_for_delivery: {
    eventType: "out_for_delivery",
    label: "Out For Delivery",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_OUT_FOR_DELIVERY",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_OUT_FOR_DELIVERY",
    isOtp: false,
    variableKeys: ["orderRef", "awb"],
    defaultTemplateText:
      "Your Swamy Foods order #{#var#} is out for delivery today. AWB: {#var#}.",
  },
  order_delivered: {
    eventType: "order_delivered",
    label: "Order Delivered",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_ORDER_DELIVERED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_ORDER_DELIVERED",
    isOtp: false,
    variableKeys: ["orderRef"],
    defaultTemplateText:
      "Your Swamy Foods order #{#var#} has been delivered. Thank you for choosing Swamy Foods!",
  },
  order_cancelled: {
    eventType: "order_cancelled",
    label: "Order Cancelled",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_ORDER_CANCELLED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_ORDER_CANCELLED",
    isOtp: false,
    variableKeys: ["orderRef", "reason"],
    defaultTemplateText:
      "Your Swamy Foods order #{#var#} has been cancelled. Note: {#var#}.",
  },
  refund_initiated: {
    eventType: "refund_initiated",
    label: "Refund Initiated",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_REFUND_INITIATED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_REFUND_INITIATED",
    isOtp: false,
    variableKeys: ["amount", "orderRef", "refundRef"],
    defaultTemplateText:
      "Refund of Rs.{#var#} initiated for Swamy Foods order #{#var#}. Ref: {#var#}.",
  },
  refund_processed: {
    eventType: "refund_processed",
    label: "Refund Processed",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_REFUND_PROCESSED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_REFUND_PROCESSED",
    isOtp: false,
    variableKeys: ["amount", "orderRef", "refundRef"],
    defaultTemplateText:
      "Refund of Rs.{#var#} for Swamy Foods order #{#var#} is completed. Ref: {#var#}.",
  },
  refund_failed: {
    eventType: "refund_failed",
    label: "Refund Pending Retry",
    dltCategory: "service_implicit",
    templateIdEnvVar: "MSGINFO_SMS_TEMPLATE_ID_REFUND_FAILED",
    templateTextEnvVar: "MSGINFO_SMS_TEMPLATE_TEXT_REFUND_FAILED",
    isOtp: false,
    variableKeys: ["orderRef"],
    defaultTemplateText:
      "Refund update for Swamy Foods order #{#var#}: our support team is completing your refund shortly.",
  },
};

export const ALL_SMS_EVENT_TYPES = Object.keys(
  SMS_TEMPLATE_DEFINITIONS
) as SmsEventType[];

/**
 * Validate a TRAI DLT Template ID (12 to 20 numeric digits, typically 19 digits).
 */
export function validateDltTemplateId(
  raw: string | null | undefined
): string | null {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return null;
  if (!/^\d{12,20}$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Sanitize a single DLT variable value:
 * - Strips control characters & collapses whitespace
 * - Strips `{#var#}` injection sequences
 * - Caps length at 30 chars (India TRAI DLT per-variable max length)
 */
export function sanitizeDltVariable(
  value: string | number | null | undefined,
  maxLength = 30
): string {
  const cleaned = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\x00-\x1F\x7F]/g, "")
    .replace(/\{#var#\}/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "N/A";
  const limit = Math.max(1, Math.min(30, maxLength));
  return cleaned.slice(0, limit);
}

/**
 * Format an order reference cleanly within DLT's 30-char variable ceiling.
 */
export function formatSmsOrderRef(
  orderNumberOrId: string | number | null | undefined
): string {
  const raw = String(orderNumberOrId || "").trim();
  if (!raw) return "ORDER";
  if (raw.length <= 16) return raw.toUpperCase();
  return raw.slice(0, 12).toUpperCase();
}

export function formatSmsAmount(amountRupees: number | null | undefined): string {
  const num = Number(amountRupees);
  if (!Number.isFinite(num) || num < 0) return "0.00";
  return num.toFixed(2);
}

export type RenderedSmsTemplate =
  | {
      ok: true;
      eventType: SmsEventType;
      dltTemplateId: string;
      messageText: string;
      /** Safe non-PII, non-OTP log description for sf_notification_events. */
      safeSummary: string;
      isOtp: boolean;
      dltCategory: SmsDltCategory;
    }
  | {
      ok: false;
      eventType: SmsEventType;
      errorCode: "MISSING_DLT_TEMPLATE_ID" | "INVALID_DLT_TEMPLATE_ID" | "INVALID_TEMPLATE_VARIABLES";
      errorMessage: string;
      requiredEnvVar: string;
    };

/**
 * Resolve & render an approved DLT SMS template for the given event.
 * Fails closed whenever the approved DLT Template ID env var is missing or malformed.
 */
export function renderSmsTemplate(params: {
  eventType: SmsEventType;
  variables: Record<string, string | number | null | undefined>;
  env?: Record<string, string | undefined>;
}): RenderedSmsTemplate {
  const env = params.env ?? process.env;
  const def = SMS_TEMPLATE_DEFINITIONS[params.eventType];

  const rawTemplateId = String(env[def.templateIdEnvVar] || "").trim();
  if (!rawTemplateId) {
    return {
      ok: false,
      eventType: params.eventType,
      errorCode: "MISSING_DLT_TEMPLATE_ID",
      errorMessage: `Approved TRAI DLT Template ID (${def.templateIdEnvVar}) is not configured on the server.`,
      requiredEnvVar: def.templateIdEnvVar,
    };
  }

  const validTemplateId = validateDltTemplateId(rawTemplateId);
  if (!validTemplateId) {
    return {
      ok: false,
      eventType: params.eventType,
      errorCode: "INVALID_DLT_TEMPLATE_ID",
      errorMessage: `TRAI DLT Template ID in ${def.templateIdEnvVar} must be a 12-20 digit numeric ID.`,
      requiredEnvVar: def.templateIdEnvVar,
    };
  }

  const overrideText = String(env[def.templateTextEnvVar] || "").trim();
  const baseTemplate = overrideText || def.defaultTemplateText;

  const placeholderMatches = baseTemplate.match(/\{#var#\}/gi) || [];
  if (placeholderMatches.length > def.variableKeys.length) {
    return {
      ok: false,
      eventType: params.eventType,
      errorCode: "INVALID_TEMPLATE_VARIABLES",
      errorMessage: `Template ${def.templateTextEnvVar} has more {#var#} placeholders than supported variables.`,
      requiredEnvVar: def.templateTextEnvVar,
    };
  }

  let idx = 0;
  const rendered = baseTemplate.replace(/\{#var#\}/gi, () => {
    const key = def.variableKeys[idx];
    idx += 1;
    return sanitizeDltVariable(params.variables[key]);
  });

  // Never include raw OTP values or sensitive data in safeSummary
  const safeSummary = def.isOtp
    ? `Swamy Foods ${def.label} SMS (OTP redacted)`
    : `Swamy Foods ${def.label} SMS${
        params.variables.orderRef
          ? ` (#${sanitizeDltVariable(params.variables.orderRef, 20)})`
          : ""
      }`;

  return {
    ok: true,
    eventType: params.eventType,
    dltTemplateId: validTemplateId,
    messageText: rendered.trim(),
    safeSummary,
    isOtp: def.isOtp,
    dltCategory: def.dltCategory,
  };
}

/**
 * Inspect which DLT template IDs are configured in server environment variables.
 * Never returns secret values.
 */
export function getSmsTemplateConfigSummary(
  env: Record<string, string | undefined> = process.env
): {
  totalTemplates: number;
  configuredCount: number;
  configuredEvents: SmsEventType[];
  missingEnvVars: string[];
} {
  const configuredEvents: SmsEventType[] = [];
  const missingEnvVars: string[] = [];

  for (const eventType of ALL_SMS_EVENT_TYPES) {
    const def = SMS_TEMPLATE_DEFINITIONS[eventType];
    const valid = validateDltTemplateId(env[def.templateIdEnvVar]);
    if (valid) {
      configuredEvents.push(eventType);
    } else {
      missingEnvVars.push(def.templateIdEnvVar);
    }
  }

  return {
    totalTemplates: ALL_SMS_EVENT_TYPES.length,
    configuredCount: configuredEvents.length,
    configuredEvents,
    missingEnvVars,
  };
}
