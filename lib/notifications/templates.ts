/**
 * SWAMY FOODS — Website-Wide WhatsApp Message Templates & Privacy Guards
 *
 * Covers every customer, referrer, seller/partner, and admin workflow:
 * 1. Signup & Registration (Customer, Seller/Partner, Admin Approval/Rejection)
 * 2. Login Confirmation Alerts
 * 3. Forgot Password WhatsApp OTP
 * 4. Referral Notifications (Signup, First Login, First Paid Order, Reward Earned)
 * 5. Full Itemized Order Confirmation & Invoice PDF Caption
 * 6. Payment & Refund Updates
 * 7. Shipping & Delivery Lifecycle
 * 8. Admin Operational Alerts
 * 9. Seller Fulfillment Alerts (STRICTLY ZERO CUSTOMER PII)
 */

const BRAND = "SWAMY FOODS";

export type OrderTemplateItem = {
  name: string;
  quantity: number;
  variantLabel?: string | null;
  unitPriceRupees?: number | null;
};

function cleanLine(value: string | number | null | undefined, fallback = ""): string {
  const s = String(value ?? "").replace(/[\r\n]+/g, " ").trim();
  return s || fallback;
}

function formatInr(amount: number | null | undefined): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return "₹0.00";
  return `₹${n.toFixed(2)}`;
}

function formatOrderDate(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatItemsSummary(items: OrderTemplateItem[] | undefined): string {
  if (!Array.isArray(items) || items.length === 0) {
    return "- Swamy Foods Order Items";
  }
  const shown = items.slice(0, 8).map((item) => {
    const qty = Math.max(1, Number(item.quantity || 1));
    const name = cleanLine(item.name, "Product");
    const variant = cleanLine(item.variantLabel);
    const label = variant ? `${name} (${variant})` : name;
    return `- ${label} x ${qty}`;
  });
  if (items.length > 8) {
    shown.push(`- +${items.length - 8} more item(s)`);
  }
  return shown.join("\n");
}

function firstDisplayName(fullName?: string | null): string {
  const cleaned = cleanLine(fullName);
  if (!cleaned) return "A new member";
  // Strip any accidental email or phone pattern from display name
  if (cleaned.includes("@")) {
    return cleaned.split("@")[0].slice(0, 24) || "A new member";
  }
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  return tokens[0].slice(0, 30) || "A new member";
}

// ---------------------------------------------------------------------------
// 1. SIGNUP & REGISTRATION TEMPLATES
// ---------------------------------------------------------------------------

export function buildCustomerWelcomeMessage(params: {
  customerName?: string | null;
  referralApplied?: boolean;
}): string {
  const name = cleanLine(params.customerName, "Customer");
  const lines = [
    `Welcome to ${BRAND}, ${name}!`,
    "Your customer account has been created successfully.",
    params.referralApplied
      ? "Your referral code is linked to your account."
      : null,
    "Explore authentic Madugula Halwa & traditional sweets at swamyfoods.co.in.",
    "You can manage your WhatsApp notification preferences anytime in My Account.",
  ].filter(Boolean);
  return lines.join("\n");
}

export function buildSellerRegistrationMessage(params: {
  ownerName?: string | null;
  businessName: string;
  sellerCode?: string | null;
  status: "pending" | "approved" | "admin_created";
}): string {
  const owner = cleanLine(params.ownerName, "Partner");
  const biz = cleanLine(params.businessName, "Your Business");
  const codeLine = params.sellerCode
    ? `Seller Code: ${cleanLine(params.sellerCode)}`
    : null;

  if (params.status === "admin_created") {
    return [
      `${BRAND} — Partner Account Created`,
      `Hello ${owner}, your Business Partner account for ${biz} has been created by Admin.`,
      codeLine,
      "Next step: Sign in to the Partner Portal at swamyfoods.co.in/partner to complete your onboarding.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.status === "approved") {
    return [
      `${BRAND} — Partner Registration Confirmed`,
      `Hello ${owner}, your Business Partner application for ${biz} has been received and pre-approved for Partner Portal onboarding.`,
      codeLine,
      "Note: Live customer sales & settlements unlock after final Admin KYC verification.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `${BRAND} — Partner Registration Received`,
    `Hello ${owner}, we received your Business Partner registration for ${biz}.`,
    codeLine,
    "Status: Pending Admin verification.",
    "We will notify you on WhatsApp once your verification is reviewed.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildSellerApprovalStatusMessage(params: {
  ownerName?: string | null;
  businessName: string;
  sellerCode?: string | null;
  status: "approved" | "rejected" | "correction_required" | "suspended";
  note?: string | null;
}): string {
  const owner = cleanLine(params.ownerName, "Partner");
  const biz = cleanLine(params.businessName, "Your Business");
  const codeLine = params.sellerCode
    ? `Seller Code: ${cleanLine(params.sellerCode)}`
    : null;
  const noteLine = cleanLine(params.note)
    ? `Note: ${cleanLine(params.note).slice(0, 220)}`
    : null;

  if (params.status === "approved") {
    return [
      `${BRAND} — Partner Account Approved`,
      `Congratulations ${owner}! Your Business Partner account for ${biz} is now approved.`,
      codeLine,
      "Sign in at swamyfoods.co.in/partner to manage catalog & fulfillment.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.status === "rejected") {
    return [
      `${BRAND} — Partner Application Update`,
      `Hello ${owner}, your Business Partner application for ${biz} was not approved at this time.`,
      noteLine,
      "Contact support@swamyfoods.co.in if you need clarification.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.status === "correction_required") {
    return [
      `${BRAND} — KYC Correction Required`,
      `Hello ${owner}, please update your KYC documents for ${biz} in the Partner Portal.`,
      noteLine,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `${BRAND} — Partner Account Suspended`,
    `Hello ${owner}, portal access for ${biz} has been temporarily suspended.`,
    noteLine,
    "Contact support@swamyfoods.co.in for assistance.",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 2. LOGIN CONFIRMATION TEMPLATE
// ---------------------------------------------------------------------------

export function buildLoginConfirmationMessage(params: {
  customerName?: string | null;
  loginTimeIso?: string | null;
}): string {
  const name = cleanLine(params.customerName, "Customer");
  const when = formatOrderDate(params.loginTimeIso);
  return [
    `${BRAND} — Login Alert`,
    `Hello ${name}, a new sign-in to your Swamy Foods account was recorded on ${when} IST.`,
    "If this was you, no action is needed.",
    "If you did not sign in, reset your password immediately at swamyfoods.co.in/forgot-password.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 3. FORGOT PASSWORD WHATSAPP OTP TEMPLATE
// ---------------------------------------------------------------------------

export function buildForgotPasswordOtpMessage(params: {
  otp: string;
  expiryMinutes: number;
}): string {
  const mins = Math.max(1, Math.round(params.expiryMinutes));
  return [
    `${BRAND} — Password Reset Verification Code`,
    `Your one-time verification code is: ${params.otp}`,
    `Valid for ${mins} minutes. Do NOT share this code with anyone, including Swamy Foods staff.`,
    "If you did not request a password reset, please ignore this message.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 4. REFERRAL TEMPLATES (STRICTLY ZERO REFERRED USER PII)
// ---------------------------------------------------------------------------

export function buildReferrerSignupMessage(params: {
  referrerName?: string | null;
  referredDisplayName?: string | null;
  referralCode: string;
}): string {
  const refName = cleanLine(params.referrerName, "Partner");
  const friendName = firstDisplayName(params.referredDisplayName);
  return [
    `${BRAND} — New Referral Registration`,
    `Hello ${refName}, ${friendName} has successfully registered using your referral code (${cleanLine(params.referralCode)}).`,
    "Track your referral status anytime in your Rewards Wallet on swamyfoods.co.in.",
  ].join("\n");
}

export function buildReferrerFirstLoginMessage(params: {
  referrerName?: string | null;
  referredDisplayName?: string | null;
  referralCode: string;
}): string {
  const refName = cleanLine(params.referrerName, "Partner");
  const friendName = firstDisplayName(params.referredDisplayName);
  return [
    `${BRAND} — Referral Activity Update`,
    `Hello ${refName}, ${friendName} (referred via ${cleanLine(params.referralCode)}) has completed their first login on Swamy Foods.`,
  ].join("\n");
}

export function buildReferrerFirstOrderMessage(params: {
  referrerName?: string | null;
  referralCode: string;
  pendingRewardRupees?: number | null;
}): string {
  const refName = cleanLine(params.referrerName, "Partner");
  const rewardLine =
    params.pendingRewardRupees && params.pendingRewardRupees > 0
      ? `Pending Referral Credit: ${formatInr(params.pendingRewardRupees)} (releases after order delivery & verification window).`
      : "Your referral's first qualifying paid order has been recorded.";
  return [
    `${BRAND} — Referral First Order Completed`,
    `Hello ${refName}, a customer referred via your code (${cleanLine(params.referralCode)}) completed their first paid order.`,
    rewardLine,
  ].join("\n");
}

export function buildReferrerRewardEarnedMessage(params: {
  referrerName?: string | null;
  rewardRupees: number;
  referralCode?: string | null;
}): string {
  const refName = cleanLine(params.referrerName, "Partner");
  return [
    `${BRAND} — Referral Reward Credited!`,
    `Hello ${refName}, ${formatInr(params.rewardRupees)} in Swamy Foods Store Credit has been released to your Rewards Wallet${
      params.referralCode ? ` (${cleanLine(params.referralCode)})` : ""
    }.`,
    "Use your available balance on your next order at swamyfoods.co.in.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 5. FULL ORDER CONFIRMATION & INVOICE PDF TEMPLATES
// ---------------------------------------------------------------------------

export function buildOrderConfirmationMessage(params: {
  customerName?: string | null;
  orderNumber: string;
  orderDateIso?: string | null;
  items: OrderTemplateItem[];
  subtotalRupees: number;
  shippingRupees: number;
  discountRupees: number;
  finalAmountRupees: number;
  paymentStatus: string;
}): string {
  const name = cleanLine(params.customerName, "Customer");
  const lines = [
    `${BRAND} — Order Confirmed!`,
    `Hello ${name}, thank you for your order.`,
    `Order ID: ${cleanLine(params.orderNumber)}`,
    `Order Date: ${formatOrderDate(params.orderDateIso)} IST`,
    "Items:",
    formatItemsSummary(params.items),
    `Subtotal: ${formatInr(params.subtotalRupees)}`,
    `Shipping: ${formatInr(params.shippingRupees)}`,
    params.discountRupees > 0
      ? `Discount: -${formatInr(params.discountRupees)}`
      : "Discount: ₹0.00",
    `Final Paid Amount: ${formatInr(params.finalAmountRupees)}`,
    `Payment Status: ${cleanLine(params.paymentStatus, "PAID").toUpperCase()}`,
    "We are preparing your fresh Madugula Halwa order and will share your invoice & tracking updates here.",
  ];
  return lines.join("\n");
}

export function buildInvoicePdfCaptionMessage(params: {
  customerName?: string | null;
  orderNumber: string;
  invoiceNumber: string;
  finalAmountRupees: number;
}): string {
  return [
    `${BRAND} — Official Order Invoice`,
    `Hello ${cleanLine(params.customerName, "Customer")}, please find your invoice PDF attached.`,
    `Invoice No: ${cleanLine(params.invoiceNumber)}`,
    `Order ID: ${cleanLine(params.orderNumber)}`,
    `Paid Amount: ${formatInr(params.finalAmountRupees)}`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 6. PAYMENT & REFUND TEMPLATES
// ---------------------------------------------------------------------------

export function buildPaymentStatusMessage(params: {
  customerName?: string | null;
  orderNumber: string;
  amountRupees: number;
  status: "paid" | "failed" | "pending" | "refund_initiated" | "refund_completed";
  reason?: string | null;
  refundReference?: string | null;
}): string {
  const name = cleanLine(params.customerName, "Customer");
  const orderId = cleanLine(params.orderNumber);
  const amount = formatInr(params.amountRupees);

  if (params.status === "paid") {
    return [
      `${BRAND} — Payment Received`,
      `Hello ${name}, your payment of ${amount} for Order ${orderId} was verified successfully.`,
    ].join("\n");
  }

  if (params.status === "failed") {
    return [
      `${BRAND} — Payment Failed`,
      `Hello ${name}, your payment attempt of ${amount} for Order ${orderId} did not complete.`,
      cleanLine(params.reason) ? `Reason: ${cleanLine(params.reason)}` : null,
      "If any amount was debited by your bank, it is automatically reversed by Razorpay/your bank. You can retry checkout anytime.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.status === "pending") {
    return [
      `${BRAND} — Payment Verification Pending`,
      `Hello ${name}, we are awaiting final payment confirmation for Order ${orderId} (${amount}). We will update you shortly.`,
    ].join("\n");
  }

  if (params.status === "refund_initiated") {
    return [
      `${BRAND} — Refund Initiated`,
      `Hello ${name}, a refund of ${amount} for Order ${orderId} has been initiated.`,
      params.refundReference
        ? `Refund Ref: ${cleanLine(params.refundReference)}`
        : null,
      "Refunds typically reflect in 5-7 business days depending on your bank/UPI provider.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `${BRAND} — Refund Completed`,
    `Hello ${name}, your refund of ${amount} for Order ${orderId} has been processed.`,
    params.refundReference
      ? `Refund Ref: ${cleanLine(params.refundReference)}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 7. SHIPPING & DELIVERY TEMPLATES
// ---------------------------------------------------------------------------

export function buildShippingStatusMessage(params: {
  customerName?: string | null;
  orderNumber: string;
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
}): string {
  const name = cleanLine(params.customerName, "Customer");
  const orderId = cleanLine(params.orderNumber);

  if (params.stage === "packed") {
    return [
      `${BRAND} — Order Packed`,
      `Hello ${name}, your Order ${orderId} has been freshly packed and is ready for courier dispatch.`,
    ].join("\n");
  }

  if (params.stage === "shipped") {
    return [
      `${BRAND} — Order Shipped!`,
      `Hello ${name}, your Order ${orderId} has been dispatched.`,
      params.courierName ? `Courier: ${cleanLine(params.courierName)}` : null,
      params.awbCode ? `AWB / Tracking No: ${cleanLine(params.awbCode)}` : null,
      params.trackingUrl ? `Track here: ${cleanLine(params.trackingUrl)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.stage === "out_for_delivery") {
    return [
      `${BRAND} — Out for Delivery`,
      `Hello ${name}, your Order ${orderId} is out for delivery today.`,
      params.courierName ? `Courier: ${cleanLine(params.courierName)}` : null,
      params.awbCode ? `AWB: ${cleanLine(params.awbCode)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.stage === "delivered") {
    return [
      `${BRAND} — Order Delivered`,
      `Hello ${name}, your Order ${orderId} has been delivered. Enjoy your authentic Madugula Halwa!`,
      "Need help? Contact support@swamyfoods.co.in.",
    ].join("\n");
  }

  if (params.stage === "shipment_failed") {
    return [
      `${BRAND} — Dispatch Update`,
      `Hello ${name}, there was a temporary courier dispatch delay for Order ${orderId}. Our fulfillment team is resolving it and will share tracking shortly.`,
    ].join("\n");
  }

  return [
    `${BRAND} — Order Cancelled`,
    `Hello ${name}, your Order ${orderId} has been cancelled.`,
    cleanLine(params.reason) ? `Reason: ${cleanLine(params.reason)}` : null,
    "If your order was prepaid, your refund is initiated as per policy.",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 8. ADMIN OPERATIONAL ALERT TEMPLATES
// ---------------------------------------------------------------------------

export function buildAdminAlertMessage(params: {
  alertType:
    | "new_paid_order"
    | "new_customer_signup"
    | "new_seller_registration"
    | "payment_failed"
    | "shipment_failed"
    | "refund_event"
    | "system_error"
    | "admin_test";
  orderNumber?: string | null;
  amountRupees?: number | null;
  summary: string;
  details?: string | null;
}): string {
  const titles: Record<typeof params.alertType, string> = {
    new_paid_order: "New Paid Order Received",
    new_customer_signup: "New Customer Registration",
    new_seller_registration: "New Seller / Partner Registration",
    payment_failed: "Payment Failure Alert",
    shipment_failed: "Shipment Creation Failure Alert",
    refund_event: "Refund Update Alert",
    system_error: "Order / System Processing Alert",
    admin_test: "MSGINFO Configuration Test",
  };

  return [
    `${BRAND} ADMIN — ${titles[params.alertType]}`,
    params.orderNumber ? `Order ID: ${cleanLine(params.orderNumber)}` : null,
    params.amountRupees !== null && params.amountRupees !== undefined
      ? `Amount: ${formatInr(params.amountRupees)}`
      : null,
    cleanLine(params.summary),
    cleanLine(params.details) ? `Details: ${cleanLine(params.details).slice(0, 260)}` : null,
    `Time: ${formatOrderDate()} IST`,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 9. SELLER FULFILLMENT TEMPLATES (STRICTLY ZERO CUSTOMER PII)
// ---------------------------------------------------------------------------

export function buildSellerOrderAlertMessage(params: {
  sellerBusinessName?: string | null;
  suborderNumber: string;
  orderNumber: string;
  event: "new_assigned_order" | "shipment_update" | "order_cancelled" | "fulfillment_update";
  itemCount?: number;
  sellerSubtotalRupees?: number | null;
  statusLabel?: string | null;
  awbCode?: string | null;
  courierName?: string | null;
}): string {
  const biz = cleanLine(params.sellerBusinessName, "Partner");
  const subNo = cleanLine(params.suborderNumber);
  const ordNo = cleanLine(params.orderNumber);

  if (params.event === "new_assigned_order") {
    return [
      `${BRAND} PARTNER — New Order Assigned`,
      `Partner: ${biz}`,
      `Suborder: ${subNo} (Order ${ordNo})`,
      params.itemCount ? `Items: ${params.itemCount}` : null,
      params.sellerSubtotalRupees !== null && params.sellerSubtotalRupees !== undefined
        ? `Suborder Value: ${formatInr(params.sellerSubtotalRupees)}`
        : null,
      "Please review and pack this order in your Partner Portal: swamyfoods.co.in/partner",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (params.event === "order_cancelled") {
    return [
      `${BRAND} PARTNER — Assigned Order Cancelled`,
      `Partner: ${biz}`,
      `Suborder: ${subNo} (Order ${ordNo}) has been cancelled. Please halt packing/dispatch.`,
    ].join("\n");
  }

  if (params.event === "shipment_update") {
    return [
      `${BRAND} PARTNER — Shipment Update`,
      `Partner: ${biz}`,
      `Suborder: ${subNo} (Order ${ordNo})`,
      params.statusLabel ? `Status: ${cleanLine(params.statusLabel)}` : null,
      params.courierName ? `Courier: ${cleanLine(params.courierName)}` : null,
      params.awbCode ? `AWB: ${cleanLine(params.awbCode)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `${BRAND} PARTNER — Fulfillment Status Update`,
    `Partner: ${biz}`,
    `Suborder: ${subNo} (Order ${ordNo})`,
    params.statusLabel ? `Status: ${cleanLine(params.statusLabel)}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 10. PRIVACY & SECRET ASSERTION HELPERS
// ---------------------------------------------------------------------------

/**
 * Verify a seller-bound WhatsApp message contains ZERO customer PII
 * (customer phone, customer email, street address, or full customer name).
 */
export function assertSellerWhatsappMessageHasNoCustomerPii(
  message: string,
  customerPii: {
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    customerName?: string | null;
  }
): { safe: boolean; violations: string[] } {
  const violations: string[] = [];
  const lower = message.toLowerCase();

  const phoneDigits = String(customerPii.phone || "").replace(/\D/g, "");
  if (phoneDigits.length >= 10) {
    const last10 = phoneDigits.slice(-10);
    if (message.replace(/\D/g, "").includes(last10)) {
      violations.push("customer_phone");
    }
  }

  const email = String(customerPii.email || "").trim().toLowerCase();
  if (email && lower.includes(email)) {
    violations.push("customer_email");
  }

  const address = String(customerPii.address || "").trim().toLowerCase();
  if (address.length >= 6 && lower.includes(address)) {
    violations.push("customer_address");
  }

  const name = String(customerPii.customerName || "").trim().toLowerCase();
  if (name.length >= 4 && lower.includes(name)) {
    violations.push("customer_name");
  }

  return { safe: violations.length === 0, violations };
}

/**
 * Verify a referrer-bound WhatsApp message contains ZERO referred user sensitive PII
 * (referred user phone, email, address, order ID, or payment details).
 */
export function assertReferrerWhatsappMessageHasNoReferredPii(
  message: string,
  referredPii: {
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    orderId?: string | null;
    paymentId?: string | null;
  }
): { safe: boolean; violations: string[] } {
  const violations: string[] = [];
  const lower = message.toLowerCase();

  const phoneDigits = String(referredPii.phone || "").replace(/\D/g, "");
  if (phoneDigits.length >= 10 && message.replace(/\D/g, "").includes(phoneDigits.slice(-10))) {
    violations.push("referred_phone");
  }
  const email = String(referredPii.email || "").trim().toLowerCase();
  if (email && lower.includes(email)) {
    violations.push("referred_email");
  }
  const address = String(referredPii.address || "").trim().toLowerCase();
  if (address.length >= 6 && lower.includes(address)) {
    violations.push("referred_address");
  }
  const orderId = String(referredPii.orderId || "").trim().toLowerCase();
  if (orderId.length >= 6 && lower.includes(orderId)) {
    violations.push("referred_order_id");
  }
  const paymentId = String(referredPii.paymentId || "").trim().toLowerCase();
  if (paymentId.length >= 6 && lower.includes(paymentId)) {
    violations.push("referred_payment_id");
  }

  return { safe: violations.length === 0, violations };
}
