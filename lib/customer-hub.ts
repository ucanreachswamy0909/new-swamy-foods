import { isValidIndianPincode } from "@/lib/shipping";

export const SUPPORT_TICKET_CATEGORIES = [
  "Order Issue",
  "Payment Issue",
  "Refund Issue",
  "Delivery Issue",
  "Product Issue",
  "Account Issue",
  "Referral Reward Issue",
  "Other",
] as const;

export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number];

export const SUPPORT_TICKET_STATUSES = [
  "Open",
  "In Progress",
  "Waiting for Customer",
  "Resolved",
  "Closed",
] as const;

export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

export const NOTIFICATION_CATEGORIES = [
  "Order Updates",
  "Payment Updates",
  "Shipping Updates",
  "Refund Updates",
  "Referral Rewards",
  "Coupons & Offers",
  "Wishlist Alerts",
  "Account Security",
  "Support Replies",
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const ORDER_FILTER_TABS = [
  "All",
  "Pending",
  "Confirmed",
  "Processing",
  "Shipped",
  "Delivered",
  "Cancelled",
  "Refunded",
] as const;

export type OrderFilterTab = (typeof ORDER_FILTER_TABS)[number];

export type NotificationPreferenceMap = {
  order_updates: boolean;
  payment_updates: boolean;
  shipping_updates: boolean;
  refund_updates: boolean;
  referral_rewards: boolean;
  coupons_offers: boolean;
  wishlist_alerts: boolean;
  account_security: boolean;
  support_replies: boolean;
  whatsapp_opt_in?: boolean;
  whatsapp_login_alerts?: boolean;
  whatsapp_referral_alerts?: boolean;
  whatsapp_promotional?: boolean;
};

export type GiftPreferenceMap = {
  default_sender_name: string;
  default_occasion: string;
  default_gift_note: string;
};

export type CustomerPreferences = {
  preferred_language: string;
  favorite_categories: string[];
  favorite_halwa_types: string[];
  preferred_weight_grams: number | null;
  preferred_packaging: "regular" | "gift";
  personalization_enabled: boolean;
  notification_preferences: NotificationPreferenceMap;
  gift_preferences: GiftPreferenceMap;
};

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferenceMap = {
  order_updates: true,
  payment_updates: true,
  shipping_updates: true,
  refund_updates: true,
  referral_rewards: true,
  coupons_offers: true,
  wishlist_alerts: true,
  account_security: true,
  support_replies: true,
  whatsapp_opt_in: true,
  whatsapp_login_alerts: false,
  whatsapp_referral_alerts: true,
  whatsapp_promotional: false,
};

export const DEFAULT_GIFT_PREFERENCES: GiftPreferenceMap = {
  default_sender_name: "",
  default_occasion: "Festival",
  default_gift_note: "",
};

export const DEFAULT_CUSTOMER_PREFERENCES: CustomerPreferences = {
  preferred_language: "en",
  favorite_categories: [],
  favorite_halwa_types: [],
  preferred_weight_grams: null,
  preferred_packaging: "regular",
  personalization_enabled: true,
  notification_preferences: DEFAULT_NOTIFICATION_PREFERENCES,
  gift_preferences: DEFAULT_GIFT_PREFERENCES,
};

export const FORBIDDEN_PROFILE_FIELDS = [
  "role",
  "is_active",
  "business_name",
  "partner_status",
  "approval_status",
  "commission_rate",
  "user_id",
  "id",
] as const;

export type ProfileUpdateInput = Record<string, unknown>;

export type ValidatedProfileUpdate = {
  ok: true;
  fullName?: string;
  phone?: string | null;
  preferredLanguage?: string;
};

export type InvalidProfileUpdate = {
  ok: false;
  error: string;
  status: 400 | 403;
};

export function validateCustomerProfileUpdate(
  body: ProfileUpdateInput
): ValidatedProfileUpdate | InvalidProfileUpdate {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Invalid profile payload.", status: 400 };
  }

  for (const forbidden of FORBIDDEN_PROFILE_FIELDS) {
    if (forbidden in body && body[forbidden] !== undefined) {
      return {
        ok: false,
        error: `Field '${forbidden}' cannot be modified from customer profile settings.`,
        status: 403,
      };
    }
  }

  const result: ValidatedProfileUpdate = { ok: true };

  if ("full_name" in body) {
    const rawName = String(body.full_name ?? "").trim();
    if (rawName.length < 2 || rawName.length > 120) {
      return {
        ok: false,
        error: "Full name must be between 2 and 120 characters.",
        status: 400,
      };
    }
    result.fullName = rawName;
  }

  if ("phone" in body) {
    const rawPhone = String(body.phone ?? "").trim();
    if (!rawPhone) {
      result.phone = null;
    } else {
      const digits = rawPhone.replace(/\D/g, "");
      const normalized = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
      if (!/^[6-9][0-9]{9}$/.test(normalized)) {
        return {
          ok: false,
          error: "Please enter a valid 10-digit Indian mobile number.",
          status: 400,
        };
      }
      result.phone = normalized;
    }
  }

  if ("preferred_language" in body) {
    const lang = String(body.preferred_language ?? "").trim().toLowerCase();
    if (!/^[a-z]{2,5}$/.test(lang)) {
      return { ok: false, error: "Invalid language preference.", status: 400 };
    }
    result.preferredLanguage = lang;
  }

  if (
    result.fullName === undefined &&
    result.phone === undefined &&
    result.preferredLanguage === undefined
  ) {
    return { ok: false, error: "No editable profile fields provided.", status: 400 };
  }

  return result;
}

export type OrderTimelineStepKey =
  | "placed"
  | "payment_verified"
  | "confirmed"
  | "processing"
  | "packed"
  | "shipped"
  | "delivered";

export type OrderTimelineStep = {
  key: OrderTimelineStepKey;
  label: string;
  state: "completed" | "current" | "upcoming" | "cancelled";
};

export function normalizeOrderFilterCategory(
  orderStatus: string | null | undefined,
  paymentStatus: string | null | undefined
): Exclude<OrderFilterTab, "All"> {
  const os = String(orderStatus || "").trim().toLowerCase();
  const ps = String(paymentStatus || "").trim().toLowerCase();

  if (ps.includes("refund") || os.includes("refund")) return "Refunded";
  if (os.includes("cancel") || os === "failed" || ps === "failed") return "Cancelled";
  if (os === "delivered" || os === "completed") return "Delivered";
  if (
    os === "shipped" ||
    os === "dispatched" ||
    os === "in_transit" ||
    os === "out_for_delivery"
  ) {
    return "Shipped";
  }
  if (os === "processing" || os === "preparing" || os === "packed" || os === "ready_to_ship") {
    return "Processing";
  }
  if (os === "confirmed" || os === "paid") return "Confirmed";
  return "Pending";
}

export function buildOrderSevenStepTimeline(
  orderStatus: string | null | undefined,
  paymentStatus: string | null | undefined
): {
  steps: OrderTimelineStep[];
  isCancelledOrRefunded: boolean;
  terminalLabel: string | null;
} {
  const os = String(orderStatus || "").trim().toLowerCase();
  const ps = String(paymentStatus || "").trim().toLowerCase();

  const definitions: Array<{ key: OrderTimelineStepKey; label: string }> = [
    { key: "placed", label: "Order Placed" },
    { key: "payment_verified", label: "Payment Verified" },
    { key: "confirmed", label: "Confirmed" },
    { key: "processing", label: "Processing" },
    { key: "packed", label: "Packed" },
    { key: "shipped", label: "Shipped" },
    { key: "delivered", label: "Delivered" },
  ];

  const isCancelled = os.includes("cancel");
  const isRefunded = os.includes("refund") || ps.includes("refund");

  if (isCancelled || isRefunded) {
    const paymentDone = ps === "paid" || ps === "captured" || ps.includes("refund");
    return {
      isCancelledOrRefunded: true,
      terminalLabel: isRefunded ? "Refunded" : "Cancelled",
      steps: definitions.map((def, idx) => ({
        ...def,
        state:
          idx === 0 || (idx === 1 && paymentDone)
            ? "completed"
            : idx === 2
              ? "cancelled"
              : "upcoming",
      })),
    };
  }

  const isPaid = ps === "paid" || ps === "captured" || ps === "verified";

  let activeIndex = 0;
  if (os === "delivered" || os === "completed") {
    activeIndex = 6;
  } else if (
    os === "shipped" ||
    os === "dispatched" ||
    os === "in_transit" ||
    os === "out_for_delivery"
  ) {
    activeIndex = 5;
  } else if (os === "packed" || os === "ready_to_ship") {
    activeIndex = 4;
  } else if (os === "processing" || os === "preparing") {
    activeIndex = 3;
  } else if (os === "confirmed" || os === "paid") {
    activeIndex = 2;
  } else if (isPaid) {
    activeIndex = 1;
  }

  return {
    isCancelledOrRefunded: false,
    terminalLabel: null,
    steps: definitions.map((def, idx) => ({
      ...def,
      state:
        idx < activeIndex
          ? "completed"
          : idx === activeIndex
            ? activeIndex === 6
              ? "completed"
              : "current"
            : "upcoming",
    })),
  };
}

export type OrderSummarySource = {
  id: string;
  order_status?: string | null;
  payment_status?: string | null;
};

export function summarizeCustomerOrderMetrics(orders: OrderSummarySource[]) {
  let totalOrders = 0;
  let activeOrders = 0;
  let deliveredOrders = 0;
  let pendingPayments = 0;

  for (const order of orders) {
    totalOrders += 1;
    const category = normalizeOrderFilterCategory(
      order.order_status,
      order.payment_status
    );
    const ps = String(order.payment_status || "").trim().toLowerCase();

    if (category === "Delivered") {
      deliveredOrders += 1;
    } else if (
      category === "Pending" ||
      category === "Confirmed" ||
      category === "Processing" ||
      category === "Shipped"
    ) {
      activeOrders += 1;
    }

    if (
      (ps === "pending" || ps === "created" || ps === "unpaid" || ps === "awaiting_payment") &&
      category !== "Cancelled" &&
      category !== "Refunded"
    ) {
      pendingPayments += 1;
    }
  }

  return {
    totalOrders,
    activeOrders,
    deliveredOrders,
    pendingPayments,
  };
}

export type LiveCatalogProduct = {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  image_url?: string | null;
  category?: string | null;
  category_name?: string | null;
  category_slug?: string | null;
  product_type?: string | null;
  is_active?: boolean | null;
  stock?: number | null;
  owner_id?: string | null;
  seller_name?: string | null;
  is_partner_product?: boolean;
  approval_status?: string | null;
  min_order_qty?: number | null;
  max_order_qty?: number | null;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
  sf_halwa_type?: string | null;
  sf_variant_group?: string | null;
  sf_mrp?: number | null;
};

export function isProductOrderableLive(product: LiveCatalogProduct | null | undefined): boolean {
  if (!product || !product.id || !product.name) return false;
  if (product.is_active === false) return false;
  if (!Number.isFinite(Number(product.price)) || Number(product.price) <= 0) return false;
  if (product.stock !== undefined && product.stock !== null && Number(product.stock) <= 0) {
    return false;
  }
  const isPartnerOwned =
    Boolean(product.owner_id && String(product.owner_id).trim()) ||
    product.is_partner_product === true;
  if (isPartnerOwned) {
    const approval = String(product.approval_status || "approved").trim().toLowerCase();
    if (approval !== "approved") return false;
  }
  return true;
}

export type ReorderLineSource = {
  id?: string | null;
  name?: string | null;
  quantity?: number | null;
  price?: number | string | null;
};

export type ReorderEligibleItem = {
  product: LiveCatalogProduct;
  requestedQuantity: number;
  approvedQuantity: number;
  historicalUnitPrice: number | null;
  currentUnitPrice: number;
  priceChanged: boolean;
  quantityAdjusted: boolean;
};

export type ReorderUnavailableItem = {
  productId: string | null;
  name: string;
  requestedQuantity: number;
  reason: "not_found" | "inactive" | "out_of_stock" | "unapproved";
  message: string;
};

export function reconcileSmartReorderItems(
  orderItems: ReorderLineSource[],
  liveProductsById: Map<string, LiveCatalogProduct>
): {
  eligibleItems: ReorderEligibleItem[];
  unavailableItems: ReorderUnavailableItem[];
} {
  const eligibleItems: ReorderEligibleItem[] = [];
  const unavailableItems: ReorderUnavailableItem[] = [];

  for (const raw of orderItems) {
    const productId = raw.id ? String(raw.id).trim() : "";
    const fallbackName = String(raw.name || "Product").trim() || "Product";
    const requestedQuantity = Math.max(1, Math.min(99, Math.floor(Number(raw.quantity || 1))));
    const historicalPrice =
      raw.price !== undefined && raw.price !== null && Number.isFinite(Number(raw.price))
        ? Number(raw.price)
        : null;

    if (!productId || !liveProductsById.has(productId)) {
      unavailableItems.push({
        productId: productId || null,
        name: fallbackName,
        requestedQuantity,
        reason: "not_found",
        message: "This item is no longer listed in the live catalogue.",
      });
      continue;
    }

    const live = liveProductsById.get(productId)!;

    if (live.is_active === false) {
      unavailableItems.push({
        productId: live.id,
        name: live.name || fallbackName,
        requestedQuantity,
        reason: "inactive",
        message: "Currently paused by seller.",
      });
      continue;
    }

    const isPartnerOwned =
      Boolean(live.owner_id && String(live.owner_id).trim()) || live.is_partner_product === true;
    if (
      isPartnerOwned &&
      String(live.approval_status || "approved").trim().toLowerCase() !== "approved"
    ) {
      unavailableItems.push({
        productId: live.id,
        name: live.name || fallbackName,
        requestedQuantity,
        reason: "unapproved",
        message: "Item is currently under quality review.",
      });
      continue;
    }

    const liveStock =
      live.stock !== undefined && live.stock !== null ? Math.floor(Number(live.stock)) : null;
    if (liveStock !== null && liveStock <= 0) {
      unavailableItems.push({
        productId: live.id,
        name: live.name || fallbackName,
        requestedQuantity,
        reason: "out_of_stock",
        message: "Currently out of stock.",
      });
      continue;
    }

    const maxAllowed = Math.min(
      liveStock !== null ? liveStock : 99,
      live.max_order_qty && Number(live.max_order_qty) > 0
        ? Math.floor(Number(live.max_order_qty))
        : 99
    );
    const minAllowed = Math.max(1, Math.floor(Number(live.min_order_qty || 1)));
    const approvedQuantity = Math.max(minAllowed, Math.min(maxAllowed, requestedQuantity));
    const currentUnitPrice = Number(live.price);

    eligibleItems.push({
      product: live,
      requestedQuantity,
      approvedQuantity,
      historicalUnitPrice: historicalPrice,
      currentUnitPrice,
      priceChanged:
        historicalPrice !== null && Math.abs(currentUnitPrice - historicalPrice) >= 0.01,
      quantityAdjusted: approvedQuantity !== requestedQuantity,
    });
  }

  return { eligibleItems, unavailableItems };
}

export function rankPersonalizedRecommendations(params: {
  liveProducts: LiveCatalogProduct[];
  preferences: CustomerPreferences;
  orderedProductIds: Set<string>;
  wishlistProductIds: Set<string>;
  limit?: number;
}): LiveCatalogProduct[] {
  const { liveProducts, preferences, orderedProductIds, wishlistProductIds, limit = 8 } = params;
  const orderable = liveProducts.filter(isProductOrderableLive);

  if (!preferences.personalization_enabled) {
    return orderable.slice(0, limit);
  }

  const favCats = new Set(preferences.favorite_categories.map((c) => c.toLowerCase()));
  const favHalwa = new Set(preferences.favorite_halwa_types.map((h) => h.toLowerCase()));

  const scored = orderable.map((product) => {
    let score = 0;
    const cat = String(product.category || product.category_name || "").toLowerCase();
    const halwa = String(product.sf_halwa_type || "").toLowerCase();
    const pkg = String(product.sf_packaging || "regular").toLowerCase();

    if (favCats.size > 0 && favCats.has(cat)) score += 30;
    if (favHalwa.size > 0 && favHalwa.has(halwa)) score += 35;
    if (
      preferences.preferred_weight_grams &&
      Number(product.sf_weight_grams) === preferences.preferred_weight_grams
    ) {
      score += 20;
    }
    if (preferences.preferred_packaging && pkg === preferences.preferred_packaging) {
      score += 12;
    }
    if (wishlistProductIds.has(product.id)) score += 10;
    if (!orderedProductIds.has(product.id)) score += 5; // gentle discovery nudge

    return { product, score };
  });

  scored.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return scored.slice(0, limit).map((entry) => entry.product);
}

export function classifyNotificationCategory(
  eventType: string | null | undefined,
  explicitCategory?: string | null
): NotificationCategory {
  if (
    explicitCategory &&
    (NOTIFICATION_CATEGORIES as readonly string[]).includes(explicitCategory)
  ) {
    return explicitCategory as NotificationCategory;
  }

  const evt = String(eventType || "").toLowerCase();
  if (evt.includes("refund")) return "Refund Updates";
  if (evt.includes("ship") || evt.includes("awb") || evt.includes("deliver") || evt.includes("track")) {
    return "Shipping Updates";
  }
  if (evt.includes("payment") || evt.includes("razorpay") || evt.includes("paid")) {
    return "Payment Updates";
  }
  if (evt.includes("referral") || evt.includes("reward") || evt.includes("wallet")) {
    return "Referral Rewards";
  }
  if (evt.includes("coupon") || evt.includes("offer") || evt.includes("promo")) {
    return "Coupons & Offers";
  }
  if (evt.includes("wishlist") || evt.includes("stock") || evt.includes("price_drop")) {
    return "Wishlist Alerts";
  }
  if (evt.includes("security") || evt.includes("password") || evt.includes("login")) {
    return "Account Security";
  }
  if (evt.includes("support") || evt.includes("ticket")) {
    return "Support Replies";
  }
  return "Order Updates";
}

export function generateSupportTicketNumber(): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = Math.floor(10000 + Math.random() * 90000);
  return `SF-TKT-${y}${m}${d}-${rand}`;
}

export function validateSupportTicketInput(body: Record<string, unknown>):
  | {
      ok: true;
      category: SupportTicketCategory;
      subject: string;
      description: string;
      orderId: string | null;
      source: "customer_hub" | "ai_escalation" | "orders_page";
    }
  | { ok: false; error: string } {
  const category = String(body.category || "").trim();
  if (!(SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(category)) {
    return { ok: false, error: "Please select a valid support category." };
  }

  const subject = String(body.subject || "").trim();
  if (subject.length < 4 || subject.length > 160) {
    return { ok: false, error: "Subject must be between 4 and 160 characters." };
  }

  const description = String(body.description || "").trim();
  if (description.length < 10 || description.length > 3000) {
    return { ok: false, error: "Please provide a clear description (10–3000 characters)." };
  }

  const orderId = body.order_id ? String(body.order_id).trim().slice(0, 80) : null;
  const rawSource = String(body.source || "customer_hub").trim();
  const source =
    rawSource === "ai_escalation" || rawSource === "orders_page"
      ? rawSource
      : "customer_hub";

  return {
    ok: true,
    category: category as SupportTicketCategory,
    subject,
    description,
    orderId: orderId || null,
    source,
  };
}

export function validateGiftProfileInput(body: Record<string, unknown>):
  | {
      ok: true;
      label: string;
      recipient_name: string;
      recipient_mobile: string;
      address: string;
      city: string;
      state: string;
      pincode: string;
      default_gift_message: string;
      preferred_packaging: "regular" | "gift";
    }
  | { ok: false; error: string } {
  const label = String(body.label || "Family Gift").trim().slice(0, 60) || "Family Gift";
  const recipient_name = String(body.recipient_name || "").trim().slice(0, 120);
  const recipient_mobile = String(body.recipient_mobile || "").replace(/\D/g, "").slice(-10);
  const address = String(body.address || "").trim().slice(0, 400);
  const city = String(body.city || "").trim().slice(0, 80);
  const state = String(body.state || "").trim().slice(0, 80);
  const pincode = String(body.pincode || "").trim();
  const default_gift_message = String(body.default_gift_message || "").trim().slice(0, 300);
  const preferred_packaging = body.preferred_packaging === "regular" ? "regular" : "gift";

  if (!recipient_name || !address || !city || !state) {
    return { ok: false, error: "Recipient name, address, city, and state are required." };
  }
  if (!/^[6-9][0-9]{9}$/.test(recipient_mobile)) {
    return { ok: false, error: "Please enter a valid 10-digit recipient mobile number." };
  }
  if (!isValidIndianPincode(pincode)) {
    return { ok: false, error: "Please enter a valid 6-digit Indian PIN code." };
  }

  return {
    ok: true,
    label,
    recipient_name,
    recipient_mobile,
    address,
    city,
    state,
    pincode,
    default_gift_message,
    preferred_packaging,
  };
}

export function isMissingTableOrColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}
