/**
 * SWAMY FOODS — Centralized WhatsApp Message Templates
 *
 * Design principles:
 * - Locale-ready (`en` active now; extensible to `te` Telugu without refactoring callers).
 * - Clean, concise, production WhatsApp copy with safe currency formatting (₹).
 * - Strict secret-leakage guard: never embeds API keys, tokens, passwords, or payment secrets.
 * - Strict seller privacy guard: seller WhatsApp alerts MUST NEVER include customer mobile,
 *   email, street address, or sibling seller information.
 */

export type WhatsappLocale = "en";

export type WhatsappOrderItemSummary = {
  name: string;
  quantity?: number;
  weight?: string | null;
};

export type CustomerOrderConfirmedInput = {
  customerName?: string | null;
  orderId: string;
  items?: WhatsappOrderItemSummary[] | null;
  totalAmount?: number | null;
  paymentStatus?: string | null;
  locale?: WhatsappLocale;
};

export type CustomerPaymentSuccessfulInput = {
  customerName?: string | null;
  orderId: string;
  paidAmount?: number | null;
  paymentMethod?: string | null;
  locale?: WhatsappLocale;
};

export type CustomerOrderShippedInput = {
  customerName?: string | null;
  orderId: string;
  courierName: string;
  awbCode: string;
  trackingUrl?: string | null;
  locale?: WhatsappLocale;
};

export type CustomerOrderDeliveredInput = {
  customerName?: string | null;
  orderId: string;
  locale?: WhatsappLocale;
};

export type CustomerOrderCancelledInput = {
  customerName?: string | null;
  orderId: string;
  reason?: string | null;
  refundNote?: string | null;
  locale?: WhatsappLocale;
};

export type AdminNewPaidOrderInput = {
  orderId: string;
  customerName?: string | null;
  totalAmount?: number | null;
  itemCount?: number | null;
  paymentMethod?: string | null;
  city?: string | null;
  state?: string | null;
  locale?: WhatsappLocale;
};

export type AdminPaymentFailedInput = {
  orderId?: string | null;
  razorpayOrderId?: string | null;
  amount?: number | null;
  reason?: string | null;
  locale?: WhatsappLocale;
};

export type AdminShipmentFailedInput = {
  orderId: string;
  suborderId?: string | null;
  actorRole?: "admin" | "business_partner" | string | null;
  errorCode?: string | null;
  errorSummary?: string | null;
  locale?: WhatsappLocale;
};

export type AdminOrderProcessingErrorInput = {
  orderId?: string | null;
  stage: string;
  amount?: number | null;
  summary?: string | null;
  locale?: WhatsappLocale;
};

export type SellerNewSuborderInput = {
  businessName?: string | null;
  orderId: string;
  suborderId: string;
  items?: WhatsappOrderItemSummary[] | null;
  itemCount?: number | null;
  fulfillmentStatus?: string | null;
  locale?: WhatsappLocale;
};

export type SellerShipmentStatusInput = {
  businessName?: string | null;
  orderId: string;
  suborderId: string;
  status: string;
  courierName?: string | null;
  awbCode?: string | null;
  locale?: WhatsappLocale;
};

const STORE_NAME = "Swamy Foods";

function cleanLine(value: string | null | undefined, maxLen = 120): string {
  if (!value) return "";
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function formatShortOrderRef(orderId: string): string {
  const cleaned = cleanLine(orderId, 64);
  if (!cleaned) return "UNKNOWN";
  return cleaned.length > 8 ? cleaned.slice(0, 8).toUpperCase() : cleaned.toUpperCase();
}

export function formatInrAmount(amount: number | null | undefined): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return "₹0";
  const rounded = Math.round(num * 100) / 100;
  return Number.isInteger(rounded)
    ? `₹${rounded.toLocaleString("en-IN")}`
    : `₹${rounded.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatProductSummary(
  items: WhatsappOrderItemSummary[] | null | undefined,
  maxItems = 4
): string {
  if (!Array.isArray(items) || items.length === 0) {
    return "Authentic Swamy Foods items";
  }

  const normalized = items
    .map((item) => {
      const name = cleanLine(item?.name, 60);
      if (!name) return null;
      const qty = Math.max(1, Math.round(Number(item?.quantity || 1)));
      const weight = cleanLine(item?.weight, 24);
      const label = weight ? `${name} (${weight})` : name;
      return qty > 1 ? `${label} x${qty}` : label;
    })
    .filter((entry): entry is string => Boolean(entry));

  if (normalized.length === 0) {
    return "Authentic Swamy Foods items";
  }

  if (normalized.length <= maxItems) {
    return normalized.join(", ");
  }

  const visible = normalized.slice(0, maxItems).join(", ");
  return `${visible} +${normalized.length - maxItems} more`;
}

function formatPaymentStatusLabel(status: string | null | undefined): string {
  const lower = cleanLine(status, 40).toLowerCase();
  if (lower === "paid" || lower === "captured") return "Paid";
  if (lower === "cod" || lower === "cash_on_delivery") return "Cash on Delivery";
  if (lower === "pending") return "Pending";
  if (lower === "refunded") return "Refunded";
  if (!lower) return "Paid";
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function formatStatusLabel(status: string | null | undefined): string {
  const cleaned = cleanLine(status, 60).toLowerCase();
  if (!cleaned) return "Updated";
  return cleaned
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function sanitizeTrackingUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Defense-in-depth secret guard: ensures no API key, JWT, service role secret,
 * Razorpay secret, or credential string is ever placed into a WhatsApp message.
 */
export function assertNoSensitiveSecretsInMessage(
  message: string,
  env: Record<string, string | undefined> = process.env
): void {
  const secretValues = [
    env.MSGINFO_API_KEY,
    env.SUPABASE_SERVICE_ROLE_KEY,
    env.RAZORPAY_KEY_SECRET,
    env.RAZORPAY_WEBHOOK_SECRET,
    env.SHIPROCKET_PASSWORD,
    env.RESEND_API_KEY,
  ]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length >= 8);

  for (const secret of secretValues) {
    if (message.includes(secret)) {
      throw new Error("Blocked WhatsApp message containing sensitive server credential.");
    }
  }

  // Block raw JWTs, Bearer tokens, or query api_key leaks
  if (
    /\bapi_key\s*=/i.test(message) ||
    /\bBearer\s+[A-Za-z0-9._-]{20,}/i.test(message) ||
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/.test(message)
  ) {
    throw new Error("Blocked WhatsApp message matching credential or token pattern.");
  }
}

/**
 * Defense-in-depth seller privacy guard: guarantees seller WhatsApp notifications
 * NEVER contain customer phone numbers, emails, or street address lines.
 */
export function assertSellerWhatsappMessageHasNoCustomerPii(
  message: string,
  customerHints?: {
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerAddress?: string | null;
  }
): void {
  // Never allow email addresses in seller WhatsApp messages
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(message)) {
    throw new Error("Blocked seller WhatsApp message containing an email address.");
  }

  // Never allow 10-digit Indian mobile numbers in seller WhatsApp messages
  if (/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/.test(message)) {
    throw new Error("Blocked seller WhatsApp message containing a customer phone number.");
  }

  if (customerHints?.customerPhone) {
    const digits = customerHints.customerPhone.replace(/\D/g, "");
    const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
    if (last10.length >= 8 && message.replace(/\D/g, "").includes(last10)) {
      throw new Error("Blocked seller WhatsApp message leaking customer mobile digits.");
    }
  }

  if (customerHints?.customerEmail) {
    const email = customerHints.customerEmail.trim().toLowerCase();
    if (email.length >= 5 && message.toLowerCase().includes(email)) {
      throw new Error("Blocked seller WhatsApp message leaking customer email.");
    }
  }

  if (customerHints?.customerAddress) {
    const addr = customerHints.customerAddress.trim().toLowerCase();
    if (addr.length >= 10 && message.toLowerCase().includes(addr)) {
      throw new Error("Blocked seller WhatsApp message leaking customer street address.");
    }
  }
}

// ============================================================================
// CUSTOMER NOTIFICATIONS (5)
// ============================================================================

export function buildCustomerOrderConfirmedMessage(
  input: CustomerOrderConfirmedInput
): string {
  const customerName = cleanLine(input.customerName, 60) || "Valued Customer";
  const orderRef = formatShortOrderRef(input.orderId);
  const products = formatProductSummary(input.items);
  const total = formatInrAmount(input.totalAmount);
  const paymentStatus = formatPaymentStatusLabel(input.paymentStatus);

  return [
    `Hello ${customerName},`,
    "",
    `Your ${STORE_NAME} order #${orderRef} is confirmed.`,
    `Items: ${products}`,
    `Total Amount: ${total}`,
    `Payment Status: ${paymentStatus}`,
    "",
    `Thank you for ordering from ${STORE_NAME}.`,
  ].join("\n");
}

export function buildCustomerPaymentSuccessfulMessage(
  input: CustomerPaymentSuccessfulInput
): string {
  const customerName = cleanLine(input.customerName, 60) || "Valued Customer";
  const orderRef = formatShortOrderRef(input.orderId);
  const amount = formatInrAmount(input.paidAmount);
  const method = cleanLine(input.paymentMethod, 40) || "Online Payment";

  return [
    `Hello ${customerName},`,
    "",
    `We have received your payment of ${amount} for ${STORE_NAME} order #${orderRef}.`,
    `Payment Mode: ${method}`,
    `Status: Payment Confirmed`,
    "",
    `We are preparing your order for dispatch.`,
  ].join("\n");
}

export function buildCustomerOrderShippedMessage(
  input: CustomerOrderShippedInput
): string {
  const customerName = cleanLine(input.customerName, 60) || "Valued Customer";
  const orderRef = formatShortOrderRef(input.orderId);
  const courier = cleanLine(input.courierName, 80) || "Courier Partner";
  const awb = cleanLine(input.awbCode, 64);
  const trackingUrl = sanitizeTrackingUrl(input.trackingUrl);

  const lines = [
    `Hello ${customerName},`,
    "",
    `Your ${STORE_NAME} order #${orderRef} has been shipped.`,
    `Courier: ${courier}`,
    `AWB: ${awb}`,
  ];

  if (trackingUrl) {
    lines.push(`Track here: ${trackingUrl}`);
  }

  lines.push("", `Thank you for shopping with ${STORE_NAME}.`);
  return lines.join("\n");
}

export function buildCustomerOrderDeliveredMessage(
  input: CustomerOrderDeliveredInput
): string {
  const customerName = cleanLine(input.customerName, 60) || "Valued Customer";
  const orderRef = formatShortOrderRef(input.orderId);

  return [
    `Hello ${customerName},`,
    "",
    `Your ${STORE_NAME} order #${orderRef} has been delivered.`,
    `We hope you enjoy the authentic taste of Madugula Halwa and traditional Andhra delicacies.`,
    "",
    `Thank you for choosing ${STORE_NAME}.`,
  ].join("\n");
}

export function buildCustomerOrderCancelledMessage(
  input: CustomerOrderCancelledInput
): string {
  const customerName = cleanLine(input.customerName, 60) || "Valued Customer";
  const orderRef = formatShortOrderRef(input.orderId);
  const reason = cleanLine(input.reason, 120);
  const refundNote = cleanLine(input.refundNote, 160);

  const lines = [
    `Hello ${customerName},`,
    "",
    `Your ${STORE_NAME} order #${orderRef} has been cancelled.`,
  ];

  if (reason) {
    lines.push(`Reason: ${reason}`);
  }
  if (refundNote) {
    lines.push(refundNote);
  }

  lines.push("", `If you need assistance, please contact ${STORE_NAME} support.`);
  return lines.join("\n");
}

// ============================================================================
// ADMIN ALERTS (4)
// ============================================================================

export function buildAdminNewPaidOrderMessage(
  input: AdminNewPaidOrderInput
): string {
  const orderRef = formatShortOrderRef(input.orderId);
  const customerName = cleanLine(input.customerName, 60) || "Customer";
  const total = formatInrAmount(input.totalAmount);
  const itemCount =
    typeof input.itemCount === "number" && input.itemCount > 0
      ? `${input.itemCount} item${input.itemCount === 1 ? "" : "s"}`
      : null;
  const location = [cleanLine(input.city, 40), cleanLine(input.state, 40)]
    .filter(Boolean)
    .join(", ");

  const lines = [
    `[${STORE_NAME} Admin] New Paid Order #${orderRef}`,
    `Customer: ${customerName}`,
    `Amount: ${total} (${formatPaymentStatusLabel(input.paymentMethod || "paid")})`,
  ];
  if (itemCount) lines.push(`Items: ${itemCount}`);
  if (location) lines.push(`Destination: ${location}`);
  lines.push(`Action: Open Admin Orders to verify and fulfill.`);
  return lines.join("\n");
}

export function buildAdminPaymentFailedMessage(
  input: AdminPaymentFailedInput
): string {
  const ref = input.orderId
    ? `Order #${formatShortOrderRef(input.orderId)}`
    : input.razorpayOrderId
      ? `Razorpay Order ${cleanLine(input.razorpayOrderId, 48)}`
      : "Checkout Payment";
  const reason = cleanLine(input.reason, 140) || "Payment failed at gateway";

  const lines = [
    `[${STORE_NAME} Admin] Payment Failed Alert`,
    `Reference: ${ref}`,
  ];
  if (typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount > 0) {
    lines.push(`Amount: ${formatInrAmount(input.amount)}`);
  }
  lines.push(`Reason: ${reason}`);
  return lines.join("\n");
}

export function buildAdminShipmentFailedMessage(
  input: AdminShipmentFailedInput
): string {
  const orderRef = formatShortOrderRef(input.orderId);
  const actorLabel =
    input.actorRole === "business_partner" ? "Seller Portal" : "Admin Portal";
  const code = cleanLine(input.errorCode, 60);
  const summary =
    cleanLine(input.errorSummary, 160) || "Shipment creation failed at Shiprocket.";

  const lines = [
    `[${STORE_NAME} Admin] Shipment Creation Failed`,
    `Order: #${orderRef}${input.suborderId ? ` (Suborder #${formatShortOrderRef(input.suborderId)})` : ""}`,
    `Initiated By: ${actorLabel}`,
  ];
  if (code) lines.push(`Error Code: ${code}`);
  lines.push(`Details: ${summary}`);
  return lines.join("\n");
}

export function buildAdminOrderProcessingErrorMessage(
  input: AdminOrderProcessingErrorInput
): string {
  const stage = cleanLine(input.stage, 80) || "order_processing";
  const summary =
    cleanLine(input.summary, 180) || "An unexpected order processing error occurred.";
  const lines = [
    `[${STORE_NAME} Admin] Order Processing Error`,
    `Stage: ${stage}`,
  ];
  if (input.orderId) {
    lines.push(`Reference: #${formatShortOrderRef(input.orderId)}`);
  }
  if (typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount > 0) {
    lines.push(`Amount: ${formatInrAmount(input.amount)}`);
  }
  lines.push(`Details: ${summary}`);
  lines.push(`Action: Review Admin Orders & Audit Logs immediately.`);
  return lines.join("\n");
}

// ============================================================================
// SELLER ALERTS (2) — STRICTLY ZERO CUSTOMER PII
// ============================================================================

export function buildSellerNewSuborderMessage(
  input: SellerNewSuborderInput
): string {
  const sellerName = cleanLine(input.businessName, 60) || "Swamy Foods Partner";
  const orderRef = formatShortOrderRef(input.orderId);
  const subRef = formatShortOrderRef(input.suborderId);
  const itemsText = formatProductSummary(input.items, 3);
  const countLine =
    typeof input.itemCount === "number" && input.itemCount > 0
      ? `Total Units: ${input.itemCount}`
      : null;

  const lines = [
    `Hello ${sellerName},`,
    "",
    `New order assigned in your ${STORE_NAME} Partner Dashboard.`,
    `Order Ref: #${orderRef} | Suborder: #${subRef}`,
    `Products: ${itemsText}`,
  ];
  if (countLine) lines.push(countLine);
  lines.push(
    `Status: ${formatStatusLabel(input.fulfillmentStatus || "pending")}`,
    "",
    `Please sign in to your Partner Dashboard to accept and pack this order.`
  );

  const message = lines.join("\n");
  assertSellerWhatsappMessageHasNoCustomerPii(message);
  return message;
}

export function buildSellerShipmentStatusMessage(
  input: SellerShipmentStatusInput
): string {
  const sellerName = cleanLine(input.businessName, 60) || "Swamy Foods Partner";
  const orderRef = formatShortOrderRef(input.orderId);
  const subRef = formatShortOrderRef(input.suborderId);
  const statusLabel = formatStatusLabel(input.status);
  const courier = cleanLine(input.courierName, 60);
  const awb = cleanLine(input.awbCode, 60);

  const lines = [
    `Hello ${sellerName},`,
    "",
    `Shipment update for your ${STORE_NAME} order #${orderRef} (Suborder #${subRef}).`,
    `Status: ${statusLabel}`,
  ];
  if (courier) lines.push(`Courier: ${courier}`);
  if (awb) lines.push(`AWB: ${awb}`);
  lines.push("", `View full operational details in your Partner Dashboard.`);

  const message = lines.join("\n");
  assertSellerWhatsappMessageHasNoCustomerPii(message);
  return message;
}

export function buildAdminTestWhatsappMessage(timestampIso?: string): string {
  const stamp = cleanLine(timestampIso || new Date().toISOString(), 40);
  return [
    `[${STORE_NAME} Admin] WhatsApp Integration Test`,
    `Provider: MSGINFO`,
    `Timestamp (UTC): ${stamp}`,
    `Note: Receiving this message confirms end-to-end WhatsApp delivery from your connected MSGINFO session.`,
  ].join("\n");
}
