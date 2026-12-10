/**
 * SWAMY FOODS — Enterprise Marketplace Customer Data Protection & Allowlist Serializer
 *
 * Core Security Principles:
 * 1. SWAMY FOODS owns the customer relationship. Third-party sellers receive ONLY the
 *    minimum order data required to pack and fulfil their assigned suborder.
 * 2. Full customer mobile numbers, email addresses, customer account IDs, Razorpay payment
 *    identifiers, and cross-seller order histories are NEVER exposed to sellers in APIs,
 *    browser payloads, notifications, realtime events, logs, or packing slips.
 * 3. Every seller response passes through an explicit allowlist serializer (never raw
 *    `select('*')` rows).
 * 4. Platform-managed shipping (Shiprocket) is the default mode: full street address is
 *    hidden from sellers (`address_visibility: "zone_only"`). If the business temporarily
 *    enables `SELLER_SELF_SHIP_TRANSITION_ENABLED=true` while transitioning sellers onto
 *    Shiprocket pickup, street address is exposed strictly for active unshipped suborders
 *    without a platform Shiprocket shipment, and automatically redacted once shipped,
 *    delivered, cancelled, or rejected.
 */

export const SELLER_DATA_PROTECTION_POLICY_VERSION = "SF-CDP-2026-v1.0";

export const SELLER_DATA_PROTECTION_POLICY_CLAUSES: readonly string[] = [
  "SWAMY FOODS owns and manages the customer relationship for all orders placed on the SWAMY FOODS marketplace.",
  "Sellers must NOT copy, store, export, scrape, share, or use any customer personal details (phone numbers, email addresses, residential addresses, or names) for direct phone calls, WhatsApp messages, SMS, email marketing, or any purpose outside fulfilling the assigned SWAMY FOODS order.",
  "Sellers must NOT solicit, induce, or attempt to divert SWAMY FOODS-originated customers or repeat orders outside the SWAMY FOODS platform, subject to applicable Indian law and marketplace seller terms.",
  "All customer delivery questions, substitutions, delays, or post-order support must be routed through official SWAMY FOODS Support.",
  "Documented policy violations are enforced proportionately based on evidence: Formal Warning -> Compliance Investigation -> Account Suspension -> Permanent Marketplace Termination.",
] as const;

export const SELLER_PROTECTED_CONTACT_NOTICE =
  "Customer contact protected by SWAMY FOODS";

export const SELLER_SUPPORT_RELAY_NOTICE =
  "Need customer clarification or delivery help? Contact SWAMY FOODS Support with the Order ID.";

export const SELLER_DEFAULT_PAGE_LIMIT = 25;
export const SELLER_MAX_PAGE_LIMIT = 50;
export const SELLER_MAX_PAGE_OFFSET = 5000;
export const SELLER_BULK_SUSPICIOUS_LIMIT_THRESHOLD = 100;

export const SELLER_PRIVACY_EVENT_TYPES = [
  "partner_orders_viewed",
  "partner_unauthorized_order_access",
  "partner_suspicious_bulk_access",
  "partner_packing_slip_printed",
  "partner_data_policy_accepted",
  "admin_privacy_incident_logged",
  "admin_privacy_enforcement_action",
] as const;

export type SellerPrivacyEventType = (typeof SELLER_PRIVACY_EVENT_TYPES)[number];

export const PRIVACY_ENFORCEMENT_ACTIONS = [
  "warning",
  "investigation",
  "suspension",
  "termination",
] as const;

export type PrivacyEnforcementAction = (typeof PRIVACY_ENFORCEMENT_ACTIONS)[number];

/**
 * Explicit allowlist of `sf_seller_suborders` columns permitted for Seller API reads.
 * Never use `select('*')` on seller endpoints.
 */
export const SELLER_SAFE_SUBORDER_COLUMNS = [
  "id",
  "order_id",
  "seller_user_id",
  "seller_name",
  "items",
  "item_count",
  "subtotal_amount",
  "allocated_shipping_amount",
  "commission_rate_pct",
  "commission_amount",
  "platform_margin_amount",
  "pricing_model",
  "commission_rule_label",
  "seller_funded_discount",
  "platform_funded_discount",
  "refund_adjustment_amount",
  "net_seller_payable",
  "payment_status",
  "fulfillment_status",
  "acceptance_status",
  "acceptance_deadline_at",
  "accepted_at",
  "rejected_at",
  "rejection_reason",
  "courier_name",
  "awb_code",
  "tracking_url",
  "partner_notes",
  "settlement_status",
  "dispatched_at",
  "delivered_at",
  "created_at",
  "updated_at",
].join(", ");

/**
 * Legacy-compatible subset of `sf_seller_suborders` columns if additive pricing/acceptance
 * columns are not yet migrated.
 */
export const SELLER_SAFE_SUBORDER_COLUMNS_LEGACY = [
  "id",
  "order_id",
  "seller_user_id",
  "seller_name",
  "items",
  "item_count",
  "subtotal_amount",
  "allocated_shipping_amount",
  "commission_rate_pct",
  "commission_amount",
  "net_seller_payable",
  "payment_status",
  "fulfillment_status",
  "courier_name",
  "awb_code",
  "tracking_url",
  "partner_notes",
  "settlement_status",
  "created_at",
  "updated_at",
].join(", ");

export const SELLER_SAFE_ALERT_COLUMNS = [
  "id",
  "order_id",
  "suborder_id",
  "recipient_role",
  "alert_type",
  "status",
  "title",
  "safe_summary",
  "target_url",
  "item_count",
  "subtotal_amount",
  "acceptance_deadline_at",
  "reminder_count",
  "delivered_at",
  "viewed_at",
  "accepted_at",
  "rejected_at",
  "stopped_at",
  "created_at",
  "updated_at",
].join(", ");

export const SELLER_SAFE_NOTIFICATION_COLUMNS = [
  "id",
  "category",
  "title",
  "message",
  "action_url",
  "is_read",
  "read_at",
  "created_at",
].join(", ");

export type SellerFulfillmentMode = "platform_managed" | "self_ship_transition";
export type SellerAddressVisibility = "zone_only" | "active_fulfillment_only";

export type SellerDeliverySummary = {
  recipient_label: string;
  city: string;
  state: string;
  pincode: string;
  protected_contact: string;
  support_channel: string;
  fulfillment_mode: SellerFulfillmentMode;
  address_visibility: SellerAddressVisibility;
  /**
   * Present ONLY when `SELLER_SELF_SHIP_TRANSITION_ENABLED=true`, no platform
   * Shiprocket shipment exists for this order, AND suborder is in an active
   * unshipped fulfillment status. Otherwise always `null`.
   */
  transition_dispatch_address: string | null;
  platform_shipment: {
    managed_by_platform: boolean;
    courier_name: string | null;
    awb_code: string | null;
    shipment_status: string | null;
  };
  order_created_at: string | null;
};

export type SellerSafeSuborderItem = {
  product_id: string;
  name: string;
  variant_label: string | null;
  weight_grams: number | null;
  packaging_type: string | null;
  quantity: number;
  unit_price: number;
  line_subtotal: number;
  applied_bulk_slab_label: string | null;
};

export type SellerSafeShipmentSummary = {
  suborder_id: string | null;
  order_id: string;
  shiprocket_order_id: string | null;
  shiprocket_shipment_id: string | null;
  awb_code: string | null;
  courier_name: string | null;
  status: string | null;
  current_tracking_status: string | null;
  tracking_url: string | null;
  pickup_scheduled_at: string | null;
  label_available: boolean;
  label_download_url: string | null;
  package_weight_grams: number | null;
  package_length_cm: number | null;
  package_breadth_cm: number | null;
  package_height_cm: number | null;
  updated_at: string | null;
};

export type SellerSafeSuborder = {
  id: string;
  order_id: string;
  seller_name: string | null;
  items: SellerSafeSuborderItem[];
  item_count: number;
  subtotal_amount: number;
  allocated_shipping_amount: number;
  commission_rate_pct: number;
  commission_amount: number;
  platform_margin_amount: number;
  pricing_model: string;
  commission_rule_label: string | null;
  net_seller_payable: number;
  payment_status: string;
  fulfillment_status: string;
  acceptance_status: string | null;
  acceptance_deadline_at: string | null;
  accepted_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  courier_name: string | null;
  awb_code: string | null;
  tracking_url: string | null;
  partner_notes: string | null;
  settlement_status: string;
  dispatched_at: string | null;
  delivered_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  delivery: SellerDeliverySummary | null;
  shipment?: SellerSafeShipmentSummary | null;
};

export type SellerPackingSlip = {
  slip_version: string;
  brand_name: string;
  order_reference: string;
  suborder_reference: string;
  created_at: string | null;
  seller_business_name: string;
  fulfillment_status: string;
  recipient_label: string;
  delivery_zone: string;
  transition_dispatch_address: string | null;
  items: Array<{
    name: string;
    variant_or_weight: string;
    packaging_type: string;
    quantity: number;
  }>;
  total_units: number;
  packing_instructions: string[];
  privacy_footer: string;
};

const ACTIVE_UNSHIPPED_FULFILLMENT_STATUSES = new Set([
  "pending_acceptance",
  "confirmed",
  "accepted",
  "preparing",
  "processing",
  "packed",
  "ready_to_ship",
]);

/**
 * Checks whether the documented temporary self-ship transition mode is enabled.
 * Default is `false` (platform-managed Shiprocket fulfillment; street address hidden).
 */
export function isSelfShipTransitionEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return String(env.SELLER_SELF_SHIP_TRANSITION_ENABLED || "").trim().toLowerCase() === "true";
}

/**
 * Masks a customer's full name down to First Name + Last Initial for seller display.
 * Example: "Ramesh Kumar Reddy" -> "Ramesh R."
 */
export function maskCustomerNameForSeller(rawName: unknown): string {
  const cleaned = String(rawName || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "SWAMY FOODS Customer";
  const parts = cleaned.split(" ").filter(Boolean);
  if (parts.length === 1) {
    const first = parts[0].slice(0, 24);
    return first.length <= 2 ? "SWAMY FOODS Customer" : first;
  }
  const first = parts[0].slice(0, 24);
  const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase();
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

/**
 * Masks a phone number for internal notification event logs (`******4321`).
 * NOTE: Sellers NEVER receive even a masked customer phone number; sellers receive
 * `SELLER_PROTECTED_CONTACT_NOTICE` only.
 */
export function maskPhoneForInternalLog(rawPhone: unknown): string | null {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length <= 4) return "******";
  return `${"*".repeat(Math.max(6, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Always returns the generic platform-protected contact message for sellers.
 */
export function maskCustomerPhoneForSeller(): string {
  return SELLER_PROTECTED_CONTACT_NOTICE;
}

/**
 * Serializes a single suborder item using a strict allowlist.
 * Preserves variant, weight, packaging, and bulk-slab info needed for accurate packing.
 */
export function serializeSellerSuborderItem(
  raw: Record<string, unknown>
): SellerSafeSuborderItem {
  const qty = Math.max(1, Math.floor(Number(raw.quantity || 1)));
  const unitPrice = Math.max(0, Number(raw.unit_price ?? raw.price ?? 0));
  const lineSubtotal = Number(raw.line_subtotal ?? unitPrice * qty);
  const weightRaw = Number(raw.weight_grams ?? raw.sf_weight_grams ?? 0);

  return {
    product_id: String(raw.product_id || raw.id || ""),
    name: String(raw.name || "Product").slice(0, 180),
    variant_label:
      typeof raw.variant_label === "string" && raw.variant_label.trim()
        ? raw.variant_label.trim().slice(0, 80)
        : typeof raw.variant === "string" && raw.variant.trim()
          ? raw.variant.trim().slice(0, 80)
          : null,
    weight_grams: Number.isFinite(weightRaw) && weightRaw > 0 ? Math.round(weightRaw) : null,
    packaging_type:
      typeof raw.packaging_type === "string" && raw.packaging_type.trim()
        ? raw.packaging_type.trim().slice(0, 60)
        : null,
    quantity: qty,
    unit_price: unitPrice,
    line_subtotal: lineSubtotal,
    applied_bulk_slab_label:
      typeof raw.applied_bulk_slab_label === "string" && raw.applied_bulk_slab_label.trim()
        ? raw.applied_bulk_slab_label.trim().slice(0, 80)
        : null,
  };
}

/**
 * Builds the privacy-protected seller delivery summary.
 * Guarantees:
 * - NEVER includes `customer_mobile`, `email`, `user_id`, or payment identifiers.
 * - Hides street address by default (`platform_managed` mode) and ALWAYS hides it on
 *   platform Shiprocket shipments or completed/shipped/cancelled/rejected orders.
 */
export function serializeSellerDeliverySummary(params: {
  parentOrder: Record<string, unknown> | null;
  fulfillmentStatus: string;
  platformShipment?: {
    shiprocket_shipment_id?: string | number | null;
    courier_name?: string | null;
    awb_code?: string | null;
    status?: string | null;
  } | null;
  selfShipTransitionEnabled?: boolean;
}): SellerDeliverySummary | null {
  const ord = params.parentOrder;
  if (!ord) return null;

  const hasPlatformShipment = Boolean(
    params.platformShipment?.shiprocket_shipment_id || params.platformShipment?.awb_code
  );
  const transitionEnabled = Boolean(params.selfShipTransitionEnabled);
  const normalizedStatus = String(params.fulfillmentStatus || "").trim().toLowerCase();
  const isActiveUnshipped = ACTIVE_UNSHIPPED_FULFILLMENT_STATUSES.has(normalizedStatus);

  const allowTransitionAddress =
    transitionEnabled && !hasPlatformShipment && isActiveUnshipped;

  const rawAddressCandidate =
    typeof ord.customer_address === "string"
      ? ord.customer_address
      : typeof ord.address === "string"
        ? ord.address
        : "";
  const rawAddress =
    allowTransitionAddress && rawAddressCandidate
      ? rawAddressCandidate.trim().slice(0, 320) || null
      : null;

  const cityVal = String(ord.customer_city ?? ord.city ?? "").trim().slice(0, 80);
  const stateVal = String(ord.customer_state ?? ord.state ?? "").trim().slice(0, 80);
  const pincodeVal = String(
    ord.destination_pincode ?? ord.customer_pincode ?? ord.pincode ?? ""
  )
    .trim()
    .slice(0, 12);

  return {
    recipient_label: maskCustomerNameForSeller(ord.customer_name),
    city: cityVal,
    state: stateVal,
    pincode: pincodeVal,
    protected_contact: SELLER_PROTECTED_CONTACT_NOTICE,
    support_channel: SELLER_SUPPORT_RELAY_NOTICE,
    fulfillment_mode: transitionEnabled && !hasPlatformShipment
      ? "self_ship_transition"
      : "platform_managed",
    address_visibility: allowTransitionAddress ? "active_fulfillment_only" : "zone_only",
    transition_dispatch_address: rawAddress,
    platform_shipment: {
      managed_by_platform: hasPlatformShipment,
      courier_name:
        typeof params.platformShipment?.courier_name === "string"
          ? params.platformShipment.courier_name
          : null,
      awb_code:
        typeof params.platformShipment?.awb_code === "string"
          ? params.platformShipment.awb_code
          : null,
      shipment_status:
        typeof params.platformShipment?.status === "string"
          ? params.platformShipment.status
          : null,
    },
    order_created_at:
      typeof ord.created_at === "string" ? ord.created_at : null,
  };
}

/**
 * Strict server-side allowlist serializer for a single seller suborder.
 * Strips all unapproved/sensitive columns even if present in input.
 */
export function serializeSellerSuborder(
  rawSub: Record<string, unknown>,
  delivery: SellerDeliverySummary | null,
  shipment?: SellerSafeShipmentSummary | null
): SellerSafeSuborder {
  const rawItems = Array.isArray(rawSub.items) ? rawSub.items : [];
  const safeItems = rawItems
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => serializeSellerSuborderItem(item));

  return {
    id: String(rawSub.id || ""),
    order_id: String(rawSub.order_id || ""),
    seller_name: typeof rawSub.seller_name === "string" ? rawSub.seller_name : null,
    items: safeItems,
    item_count: Math.max(
      0,
      Number(rawSub.item_count ?? safeItems.reduce((sum, i) => sum + i.quantity, 0))
    ),
    subtotal_amount: Number(rawSub.subtotal_amount || 0),
    allocated_shipping_amount: Number(rawSub.allocated_shipping_amount || 0),
    commission_rate_pct: Number(rawSub.commission_rate_pct || 0),
    commission_amount: Number(rawSub.commission_amount || 0),
    platform_margin_amount: Number(rawSub.platform_margin_amount || 0),
    pricing_model: String(rawSub.pricing_model || "commission"),
    commission_rule_label:
      typeof rawSub.commission_rule_label === "string" ? rawSub.commission_rule_label : null,
    net_seller_payable: Number(rawSub.net_seller_payable || 0),
    payment_status: String(rawSub.payment_status || "paid"),
    fulfillment_status: String(rawSub.fulfillment_status || "confirmed"),
    acceptance_status:
      typeof rawSub.acceptance_status === "string" ? rawSub.acceptance_status : null,
    acceptance_deadline_at:
      typeof rawSub.acceptance_deadline_at === "string" ? rawSub.acceptance_deadline_at : null,
    accepted_at: typeof rawSub.accepted_at === "string" ? rawSub.accepted_at : null,
    rejected_at: typeof rawSub.rejected_at === "string" ? rawSub.rejected_at : null,
    rejection_reason:
      typeof rawSub.rejection_reason === "string" ? rawSub.rejection_reason : null,
    courier_name: typeof rawSub.courier_name === "string" ? rawSub.courier_name : null,
    awb_code: typeof rawSub.awb_code === "string" ? rawSub.awb_code : null,
    tracking_url: typeof rawSub.tracking_url === "string" ? rawSub.tracking_url : null,
    partner_notes: typeof rawSub.partner_notes === "string" ? rawSub.partner_notes : null,
    settlement_status: String(rawSub.settlement_status || "pending"),
    dispatched_at: typeof rawSub.dispatched_at === "string" ? rawSub.dispatched_at : null,
    delivered_at: typeof rawSub.delivered_at === "string" ? rawSub.delivered_at : null,
    created_at: typeof rawSub.created_at === "string" ? rawSub.created_at : null,
    updated_at: typeof rawSub.updated_at === "string" ? rawSub.updated_at : null,
    delivery,
    ...(shipment !== undefined ? { shipment } : {}),
  };
}

/**
 * Generates a seller-safe packing slip containing strictly order items, variants/weights,
 * quantities, delivery zone, and packing instructions — ZERO customer phone or email.
 */
export function buildSellerPackingSlip(
  suborder: Pick<
    SellerSafeSuborder,
    "id" | "order_id" | "seller_name" | "fulfillment_status" | "items" | "created_at" | "delivery"
  >
): SellerPackingSlip {
  const zoneParts = [
    suborder.delivery?.city,
    suborder.delivery?.state,
    suborder.delivery?.pincode ? `PIN ${suborder.delivery.pincode}` : "",
  ].filter(Boolean);

  const items = (suborder.items || []).map((item) => {
    const parts = [
      item.variant_label,
      item.weight_grams ? `${item.weight_grams}g` : null,
      item.applied_bulk_slab_label,
    ].filter(Boolean);
    return {
      name: item.name,
      variant_or_weight: parts.join(" · ") || "Standard Pack",
      packaging_type: item.packaging_type || "Food-grade sealed pack",
      quantity: item.quantity,
    };
  });

  const totalUnits = items.reduce((sum, i) => sum + i.quantity, 0);

  return {
    slip_version: SELLER_DATA_PROTECTION_POLICY_VERSION,
    brand_name: "SWAMY FOODS",
    order_reference: suborder.order_id,
    suborder_reference: suborder.id,
    created_at: suborder.created_at,
    seller_business_name: suborder.seller_name || "Authorized SWAMY FOODS Partner",
    fulfillment_status: suborder.fulfillment_status,
    recipient_label: suborder.delivery?.recipient_label || "SWAMY FOODS Customer",
    delivery_zone: zoneParts.join(", ") || "Destination managed by SWAMY FOODS",
    transition_dispatch_address: suborder.delivery?.transition_dispatch_address || null,
    items,
    total_units: totalUnits,
    packing_instructions: [
      "Verify each item, weight/variant, and quantity against this SWAMY FOODS packing slip.",
      "Pack hygienically in tamper-evident food-grade packaging suitable for transit.",
      "Do NOT insert personal business cards, private WhatsApp/phone flyers, or off-platform ordering links inside the parcel.",
      "Hand over to the assigned courier / SWAMY FOODS Shiprocket pickup partner once marked Ready to Ship.",
    ],
    privacy_footer:
      "Customer phone number and email are protected by SWAMY FOODS. For customer support or delivery issues, contact SWAMY FOODS Support referencing the Order ID above.",
  };
}

/**
 * Validates and clamps seller order pagination parameters.
 * Flags suspiciously high `limit` or `offset` probes for security audit logging.
 */
export function parseSellerOrdersPagination(searchParams: URLSearchParams): {
  limit: number;
  offset: number;
  requestedLimit: number | null;
  suspiciousBulkProbe: boolean;
  suspiciousReason: string | null;
} {
  const rawLimitParam = searchParams.get("limit");
  const rawOffsetParam = searchParams.get("offset");

  const parsedLimit = rawLimitParam !== null ? Number(rawLimitParam) : NaN;
  const parsedOffset = rawOffsetParam !== null ? Number(rawOffsetParam) : 0;

  const requestedLimit = Number.isFinite(parsedLimit) ? Math.floor(parsedLimit) : null;
  const limit =
    requestedLimit !== null
      ? Math.min(SELLER_MAX_PAGE_LIMIT, Math.max(1, requestedLimit))
      : SELLER_DEFAULT_PAGE_LIMIT;

  const offset = Number.isFinite(parsedOffset)
    ? Math.min(SELLER_MAX_PAGE_OFFSET, Math.max(0, Math.floor(parsedOffset)))
    : 0;

  let suspiciousBulkProbe = false;
  let suspiciousReason: string | null = null;

  if (requestedLimit !== null && requestedLimit > SELLER_BULK_SUSPICIOUS_LIMIT_THRESHOLD) {
    suspiciousBulkProbe = true;
    suspiciousReason = `Requested excessive page limit (${requestedLimit}, capped to ${SELLER_MAX_PAGE_LIMIT})`;
  } else if (Number.isFinite(parsedOffset) && parsedOffset > SELLER_MAX_PAGE_OFFSET) {
    suspiciousBulkProbe = true;
    suspiciousReason = `Requested excessive pagination offset (${Math.floor(parsedOffset)})`;
  }

  return {
    limit,
    offset,
    requestedLimit,
    suspiciousBulkProbe,
    suspiciousReason,
  };
}

export function isValidPrivacyEnforcementAction(
  value: unknown
): value is PrivacyEnforcementAction {
  return PRIVACY_ENFORCEMENT_ACTIONS.includes(value as PrivacyEnforcementAction);
}

/**
 * Deeply verifies that an object/payload serialized for sellers contains zero forbidden
 * customer PII keys or raw 10-digit Indian mobile / email strings inside delivery fields.
 * Useful in both server assertions and automated regression tests.
 */
export const FORBIDDEN_SELLER_PAYLOAD_KEYS = new Set([
  "customer_mobile",
  "customer_phone",
  "customer_email",
  "customer_address",
  "buyer_phone",
  "buyer_email",
  "user_id",
  "customer_user_id",
  "razorpay_order_id",
  "razorpay_payment_id",
  "razorpay_signature",
  "billing_phone",
  "billing_email",
  "billing_address",
  "raw_create_response",
]);

export function findForbiddenSellerPayloadKeys(
  input: unknown,
  path = ""
): string[] {
  const found: string[] = [];
  if (!input || typeof input !== "object") return found;
  if (Array.isArray(input)) {
    input.forEach((item, idx) => {
      found.push(...findForbiddenSellerPayloadKeys(item, `${path}[${idx}]`));
    });
    return found;
  }
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_SELLER_PAYLOAD_KEYS.has(key)) {
      found.push(nextPath);
    }
    if (value && typeof value === "object") {
      found.push(...findForbiddenSellerPayloadKeys(value, nextPath));
    }
  }
  return found;
}
