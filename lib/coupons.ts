/**
 * SWAMY FOODS — Advanced Coupon & Special Welcome Campaign Engine
 *
 * CRITICAL NAMING RULE:
 * - Customer-facing display name for the special 5 kg / 10% new-customer campaign
 *   MUST ALWAYS be: "MADUGULA HALWA"
 * - Space-free internal code for API / gateway compatibility: "MADUGULAHALWA"
 * - Input normalization cleanly accepts both "MADUGULA HALWA" and "MADUGULAHALWA"
 *   (case-insensitive, collapsing whitespace).
 * - NEVER use "MADUGLA" or bare "MADUGULA" anywhere.
 */

export const WELCOME_HALWA_COUPON_CODE = "MADUGULAHALWA";
export const WELCOME_HALWA_COUPON_DISPLAY_NAME = "MADUGULA HALWA";
export const WELCOME_HALWA_MIN_WEIGHT_GRAMS = 5000;
export const WELCOME_HALWA_DISCOUNT_PERCENT = 10;

export const COUPON_CAMPAIGN_TYPES = [
  "general",
  "welcome",
  "first_order",
  "5kg_special",
  "festival",
  "diwali",
  "sankranti",
  "bulk",
  "product",
  "category",
  "limited_time",
  "loyalty",
  "referral",
  "customer_specific",
  "free_shipping",
] as const;

export type CouponCampaignType = (typeof COUPON_CAMPAIGN_TYPES)[number];

export type CouponRecord = {
  id: string;
  code: string;
  display_name?: string | null;
  description?: string | null;
  campaign_type?: string | null;
  funding_source?: "platform" | "seller" | string | null;
  discount_type: string;
  discount_value: number | string;
  min_order_amount: number | string;
  max_discount: number | string | null;
  usage_limit: number | null;
  usage_count: number;
  max_uses_per_customer?: number | null;
  min_eligible_weight_grams?: number | null;
  new_customer_only?: boolean | null;
  first_order_only?: boolean | null;
  eligible_product_ids?: string[] | null;
  eligible_category_slugs?: string[] | null;
  eligible_user_ids?: string[] | null;
  auto_display?: boolean | null;
  stackable_with_offers?: boolean | null;
  view_count?: number | null;
  apply_count?: number | null;
  starts_at: string;
  expires_at: string | null;
  is_active: boolean;
  archived_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type CouponCartItem = {
  id: string;
  name: string;
  price: number;
  quantity: number;
  weight_grams: number;
  line_weight_grams?: number;
  category?: string | null;
  category_slug?: string | null;
  sf_halwa_type?: string | null;
};

export type CouponCustomerContext = {
  userId?: string | null;
  priorValidOrderCount?: number;
  customerRedemptionCount?: number;
  accountCreatedAt?: string | null;
};

export type CouponEvaluationResult =
  | {
      eligible: true;
      couponId: string;
      code: string;
      displayName: string;
      campaignType: string;
      fundingSource: "platform" | "seller";
      discountType: string;
      discountValue: number;
      discount: number;
      subtotal: number;
      eligibleSubtotal: number;
      eligibleWeightGrams: number;
      discountedSubtotal: number;
      stackableWithOffers: boolean;
      message: string;
    }
  | {
      eligible: false;
      reasonCode:
        | "INVALID_CODE"
        | "ARCHIVED"
        | "INACTIVE"
        | "NOT_STARTED"
        | "EXPIRED"
        | "USAGE_LIMIT_REACHED"
        | "PER_CUSTOMER_LIMIT_REACHED"
        | "AUTH_REQUIRED"
        | "NOT_NEW_CUSTOMER"
        | "CUSTOMER_NOT_ELIGIBLE"
        | "NO_ELIGIBLE_ITEMS"
        | "MIN_WEIGHT_NOT_MET"
        | "MIN_ORDER_NOT_MET"
        | "INVALID_CONFIG"
        | "ZERO_PAYABLE";
      error: string;
      eligibleWeightGrams?: number;
      requiredWeightGrams?: number;
    };

export type VisibleCustomerCoupon = {
  id: string;
  code: string;
  display_name: string;
  description: string | null;
  campaign_type: string;
  discount_type: string;
  discount_value: number;
  min_order_amount: number;
  max_discount: number | null;
  min_eligible_weight_grams: number;
  new_customer_only: boolean;
  first_order_only: boolean;
  expires_at: string | null;
  eligible_now: boolean;
  eligibility_note: string | null;
  remaining_weight_grams: number;
  estimated_discount: number;
};

function roundMoney(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Normalizes a customer-entered coupon code.
 * Accepts "MADUGULA HALWA", "madugula   halwa", "MADUGULAHALWA" and maps them
 * cleanly to canonical internal code "MADUGULAHALWA".
 */
export function normalizeCouponCodeInput(raw: string): string {
  const collapsed = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");

  if (!collapsed) return "";

  const compact = collapsed.replace(/\s+/g, "");
  if (
    collapsed === WELCOME_HALWA_COUPON_DISPLAY_NAME ||
    compact === WELCOME_HALWA_COUPON_CODE
  ) {
    return WELCOME_HALWA_COUPON_CODE;
  }

  return compact;
}

/**
 * Returns the exact customer-facing display label for any coupon.
 * Guarantees "MADUGULA HALWA" is always rendered for the welcome campaign.
 */
export function resolveCouponDisplayName(coupon: {
  code: string;
  display_name?: string | null;
}): string {
  const normalized = normalizeCouponCodeInput(coupon.code);
  if (normalized === WELCOME_HALWA_COUPON_CODE) {
    return WELCOME_HALWA_COUPON_DISPLAY_NAME;
  }
  const explicit = String(coupon.display_name || "").trim();
  if (explicit) return explicit;
  return normalized || String(coupon.code || "").trim().toUpperCase();
}

export function isWelcomeHalwaCoupon(coupon: {
  code: string;
  campaign_type?: string | null;
}): boolean {
  const normalized = normalizeCouponCodeInput(coupon.code);
  return (
    normalized === WELCOME_HALWA_COUPON_CODE ||
    String(coupon.campaign_type || "").toLowerCase() === "5kg_special"
  );
}

function normalizeStringArray(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => String(v ?? "").trim())
    .filter((v) => v.length > 0);
}

function slugifyCategory(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Determines whether a validated cart item counts toward a coupon's eligible
 * product/category/Madugula-Halwa weight & subtotal.
 */
export function isCartItemEligibleForCoupon(
  item: CouponCartItem,
  coupon: CouponRecord
): boolean {
  const allowedProductIds = normalizeStringArray(coupon.eligible_product_ids).map(
    (id) => id.toLowerCase()
  );
  const allowedCategorySlugs = normalizeStringArray(
    coupon.eligible_category_slugs
  ).map((slug) => slugifyCategory(slug));

  if (allowedProductIds.length > 0) {
    if (!allowedProductIds.includes(String(item.id).trim().toLowerCase())) {
      return false;
    }
  }

  if (allowedCategorySlugs.length > 0) {
    const itemCatSlug = slugifyCategory(
      String(item.category_slug || item.category || "")
    );
    const itemNameSlug = slugifyCategory(String(item.name || ""));
    const matchesCategory = allowedCategorySlugs.some(
      (slug) =>
        itemCatSlug === slug ||
        (slug.includes("halwa") &&
          (itemCatSlug.includes("halwa") ||
            itemNameSlug.includes("halwa") ||
            Boolean(item.sf_halwa_type)))
    );
    if (!matchesCategory) {
      return false;
    }
  } else if (isWelcomeHalwaCoupon(coupon)) {
    // Default safeguard for MADUGULA HALWA 5 kg campaign when explicit category list isn't populated:
    // item must be a Madugula Halwa / Halwa product (not unrelated non-halwa snacks/merch).
    const nameLower = String(item.name || "").toLowerCase();
    const catLower = String(item.category || item.category_slug || "").toLowerCase();
    const halwaType = String(item.sf_halwa_type || "").trim();
    const isHalwaProduct =
      nameLower.includes("halwa") ||
      catLower.includes("halwa") ||
      halwaType.length > 0;
    if (!isHalwaProduct) {
      return false;
    }
  }

  return true;
}

/**
 * Computes exact eligible weight in grams as sum(unit_weight_grams * quantity)
 * (NEVER package count) and eligible subtotal from server-verified cart items.
 */
export function computeEligibleCouponCartMetrics(
  items: CouponCartItem[],
  coupon: CouponRecord
): {
  totalSubtotal: number;
  eligibleSubtotal: number;
  eligibleWeightGrams: number;
  eligibleItemCount: number;
} {
  let totalSubtotal = 0;
  let eligibleSubtotal = 0;
  let eligibleWeightGrams = 0;
  let eligibleItemCount = 0;

  for (const item of items) {
    const qty = Math.max(0, Math.floor(Number(item.quantity || 0)));
    const price = Math.max(0, Number(item.price || 0));
    const lineTotal = price * qty;
    totalSubtotal += lineTotal;

    if (qty <= 0) continue;

    if (isCartItemEligibleForCoupon(item, coupon)) {
      eligibleItemCount += 1;
      eligibleSubtotal += lineTotal;

      const unitWeight = Math.max(0, Math.round(Number(item.weight_grams || 0)));
      const lineWeight =
        item.line_weight_grams !== undefined &&
        Number.isFinite(Number(item.line_weight_grams)) &&
        Number(item.line_weight_grams) > 0
          ? Math.round(Number(item.line_weight_grams))
          : unitWeight * qty;

      eligibleWeightGrams += Math.max(0, lineWeight);
    }
  }

  return {
    totalSubtotal: roundMoney(totalSubtotal),
    eligibleSubtotal: roundMoney(eligibleSubtotal),
    eligibleWeightGrams: Math.max(0, Math.round(eligibleWeightGrams)),
    eligibleItemCount,
  };
}

/**
 * Checks whether a customer is eligible to even SEE a restricted coupon
 * (e.g., MADUGULA HALWA welcome coupon must be completely hidden from
 * unauthenticated visitors and existing customers with prior valid orders).
 */
export function isCustomerEligibleToViewCoupon(params: {
  coupon: CouponRecord;
  customer?: CouponCustomerContext;
  nowMs?: number;
}): boolean {
  const { coupon, customer, nowMs = Date.now() } = params;

  if (coupon.archived_at) return false;
  if (coupon.is_active !== true) return false;
  if (coupon.auto_display === false) return false;

  const startsAt = coupon.starts_at ? Date.parse(coupon.starts_at) : Number.NaN;
  const expiresAt = coupon.expires_at ? Date.parse(coupon.expires_at) : null;

  if (Number.isFinite(startsAt) && startsAt > nowMs) return false;
  if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt <= nowMs) {
    return false;
  }

  if (
    coupon.usage_limit !== null &&
    coupon.usage_limit !== undefined &&
    Number(coupon.usage_count || 0) >= Number(coupon.usage_limit)
  ) {
    return false;
  }

  const requiresNewCustomer =
    coupon.new_customer_only === true ||
    coupon.first_order_only === true ||
    isWelcomeHalwaCoupon(coupon);

  const allowedUserIds = normalizeStringArray(coupon.eligible_user_ids);
  const userId = String(customer?.userId || "").trim();

  if (allowedUserIds.length > 0) {
    if (!userId || !allowedUserIds.includes(userId)) {
      return false;
    }
  }

  if (requiresNewCustomer) {
    // Must be an authenticated newly registered customer with ZERO prior valid orders
    if (!userId) return false;
    const priorOrders = Number(customer?.priorValidOrderCount ?? -1);
    if (!Number.isInteger(priorOrders) || priorOrders !== 0) {
      return false;
    }
  }

  const perCustomerLimit =
    coupon.max_uses_per_customer !== null &&
    coupon.max_uses_per_customer !== undefined
      ? Number(coupon.max_uses_per_customer)
      : requiresNewCustomer
        ? 1
        : null;

  if (
    perCustomerLimit !== null &&
    Number.isFinite(perCustomerLimit) &&
    perCustomerLimit > 0 &&
    userId
  ) {
    const usedByCustomer = Number(customer?.customerRedemptionCount ?? 0);
    if (usedByCustomer >= perCustomerLimit) {
      return false;
    }
  }

  return true;
}

/**
 * Authoritative server-side coupon evaluation engine.
 * Used across /api/coupons, /api/admin/coupons/validate, /api/razorpay/order, and /api/orders.
 */
export function evaluateCouponServerSide(params: {
  coupon: CouponRecord;
  subtotal: number;
  items?: CouponCartItem[];
  customer?: CouponCustomerContext;
  nowMs?: number;
}): CouponEvaluationResult {
  const { coupon, items, customer, nowMs = Date.now() } = params;
  const subtotal = roundMoney(Number(params.subtotal || 0));
  const displayName = resolveCouponDisplayName(coupon);
  const canonicalCode = normalizeCouponCodeInput(coupon.code);

  if (coupon.archived_at) {
    return {
      eligible: false,
      reasonCode: "ARCHIVED",
      error: "This coupon is no longer available.",
    };
  }

  const startsAt = coupon.starts_at ? Date.parse(coupon.starts_at) : Number.NaN;
  const expiresAt = coupon.expires_at ? Date.parse(coupon.expires_at) : null;

  if (coupon.is_active !== true) {
    return {
      eligible: false,
      reasonCode: "INACTIVE",
      error: "This coupon is not currently active.",
    };
  }

  if (Number.isFinite(startsAt) && startsAt > nowMs) {
    return {
      eligible: false,
      reasonCode: "NOT_STARTED",
      error: "This coupon is not currently active.",
    };
  }

  if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= nowMs)) {
    return {
      eligible: false,
      reasonCode: "EXPIRED",
      error: "This coupon has expired.",
    };
  }

  if (
    coupon.usage_limit !== null &&
    coupon.usage_limit !== undefined &&
    Number(coupon.usage_count || 0) >= Number(coupon.usage_limit)
  ) {
    return {
      eligible: false,
      reasonCode: "USAGE_LIMIT_REACHED",
      error: "This coupon has reached its usage limit.",
    };
  }

  const requiresNewCustomer =
    coupon.new_customer_only === true ||
    coupon.first_order_only === true ||
    isWelcomeHalwaCoupon(coupon);

  const allowedUserIds = normalizeStringArray(coupon.eligible_user_ids);
  const userId = String(customer?.userId || "").trim();

  if (allowedUserIds.length > 0) {
    if (!userId) {
      return {
        eligible: false,
        reasonCode: "AUTH_REQUIRED",
        error: "Please sign in to apply this coupon.",
      };
    }
    if (!allowedUserIds.includes(userId)) {
      return {
        eligible: false,
        reasonCode: "CUSTOMER_NOT_ELIGIBLE",
        error: "This coupon is not available for your account.",
      };
    }
  }

  if (requiresNewCustomer) {
    if (!userId) {
      return {
        eligible: false,
        reasonCode: "AUTH_REQUIRED",
        error: `Please sign in with your newly registered account to use ${displayName}.`,
      };
    }

    const priorOrders = Number(customer?.priorValidOrderCount ?? -1);
    if (!Number.isInteger(priorOrders) || priorOrders > 0) {
      return {
        eligible: false,
        reasonCode: "NOT_NEW_CUSTOMER",
        error: `The ${displayName} welcome coupon is valid only for newly registered customers on their first order.`,
      };
    }
  }

  const perCustomerLimit =
    coupon.max_uses_per_customer !== null &&
    coupon.max_uses_per_customer !== undefined
      ? Number(coupon.max_uses_per_customer)
      : requiresNewCustomer
        ? 1
        : null;

  if (
    perCustomerLimit !== null &&
    Number.isFinite(perCustomerLimit) &&
    perCustomerLimit > 0
  ) {
    if (!userId) {
      return {
        eligible: false,
        reasonCode: "AUTH_REQUIRED",
        error: "Please sign in to apply this coupon.",
      };
    }
    const usedByCustomer = Number(customer?.customerRedemptionCount ?? 0);
    if (usedByCustomer >= perCustomerLimit) {
      return {
        eligible: false,
        reasonCode: "PER_CUSTOMER_LIMIT_REACHED",
        error: "You have already used this coupon the maximum allowed number of times.",
      };
    }
  }

  // Compute eligible subtotal and exact product weight in grams when cart items are provided
  const minWeightGrams = Math.max(
    0,
    Math.round(
      Number(
        coupon.min_eligible_weight_grams ??
          (isWelcomeHalwaCoupon(coupon) ? WELCOME_HALWA_MIN_WEIGHT_GRAMS : 0)
      )
    )
  );

  const hasProductRestrictions =
    normalizeStringArray(coupon.eligible_product_ids).length > 0 ||
    normalizeStringArray(coupon.eligible_category_slugs).length > 0 ||
    isWelcomeHalwaCoupon(coupon);

  let eligibleSubtotal = subtotal;
  let eligibleWeightGrams = 0;

  if (Array.isArray(items) && items.length > 0) {
    const metrics = computeEligibleCouponCartMetrics(items, coupon);
    eligibleSubtotal = metrics.eligibleSubtotal;
    eligibleWeightGrams = metrics.eligibleWeightGrams;

    if (hasProductRestrictions && metrics.eligibleItemCount === 0) {
      return {
        eligible: false,
        reasonCode: "NO_ELIGIBLE_ITEMS",
        error: isWelcomeHalwaCoupon(coupon)
          ? `Add eligible Madugula Halwa products to apply ${displayName}.`
          : "Your cart does not contain eligible products for this coupon.",
        eligibleWeightGrams: 0,
        requiredWeightGrams: minWeightGrams,
      };
    }
  } else if (minWeightGrams > 0) {
    // Never allow bypassing weight check when items are omitted
    return {
      eligible: false,
      reasonCode: "MIN_WEIGHT_NOT_MET",
      error: `Minimum ${(minWeightGrams / 1000).toFixed(
        minWeightGrams % 1000 === 0 ? 0 : 2
      )} kg of eligible products is required for ${displayName}.`,
      eligibleWeightGrams: 0,
      requiredWeightGrams: minWeightGrams,
    };
  }

  if (minWeightGrams > 0 && eligibleWeightGrams < minWeightGrams) {
    const requiredKg = (minWeightGrams / 1000).toFixed(
      minWeightGrams % 1000 === 0 ? 0 : 2
    );
    const currentKg = (eligibleWeightGrams / 1000).toFixed(2);
    return {
      eligible: false,
      reasonCode: "MIN_WEIGHT_NOT_MET",
      error: `${displayName} requires at least ${requiredKg} kg of eligible Madugula Halwa (current eligible weight: ${currentKg} kg).`,
      eligibleWeightGrams,
      requiredWeightGrams: minWeightGrams,
    };
  }

  const minOrderAmount = Number(coupon.min_order_amount || 0);
  if (subtotal < minOrderAmount) {
    return {
      eligible: false,
      reasonCode: "MIN_ORDER_NOT_MET",
      error: `Minimum order amount for this coupon is ₹${minOrderAmount.toLocaleString(
        "en-IN"
      )}.`,
    };
  }

  const discountValue = Number(coupon.discount_value);
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    return {
      eligible: false,
      reasonCode: "INVALID_CONFIG",
      error: "Coupon discount configuration is invalid.",
    };
  }

  const discountBase = hasProductRestrictions ? eligibleSubtotal : subtotal;
  const discountType = String(coupon.discount_type || "").toLowerCase();
  let discount = 0;

  if (discountType === "percentage") {
    if (discountValue > 100) {
      return {
        eligible: false,
        reasonCode: "INVALID_CONFIG",
        error: "Coupon percentage is invalid.",
      };
    }
    discount = roundMoney((discountBase * discountValue) / 100);
  } else if (discountType === "fixed" || discountType === "flat") {
    discount = Math.min(discountBase, roundMoney(discountValue));
  } else {
    return {
      eligible: false,
      reasonCode: "INVALID_CONFIG",
      error: "This coupon uses an unsupported discount type.",
    };
  }

  if (coupon.max_discount !== null && coupon.max_discount !== undefined) {
    const maxDiscount = Number(coupon.max_discount);
    if (!Number.isFinite(maxDiscount) || maxDiscount < 0) {
      return {
        eligible: false,
        reasonCode: "INVALID_CONFIG",
        error: "Coupon maximum discount is invalid.",
      };
    }
    discount = Math.min(discount, maxDiscount);
  }

  discount = roundMoney(Math.min(discount, subtotal));
  const discountedSubtotal = roundMoney(subtotal - discount);

  if (discountedSubtotal <= 0) {
    return {
      eligible: false,
      reasonCode: "ZERO_PAYABLE",
      error: "Final payable amount must be greater than zero.",
    };
  }

  return {
    eligible: true,
    couponId: coupon.id,
    code: canonicalCode,
    displayName,
    campaignType: String(coupon.campaign_type || "general"),
    fundingSource:
      String(coupon.funding_source || "platform").toLowerCase() === "seller"
        ? "seller"
        : "platform",
    discountType,
    discountValue,
    discount,
    subtotal,
    eligibleSubtotal,
    eligibleWeightGrams,
    discountedSubtotal,
    stackableWithOffers: coupon.stackable_with_offers === true,
    message: `${displayName} applied! You saved ₹${discount.toLocaleString(
      "en-IN"
    )}.`,
  };
}

/**
 * Filters active coupons for customer-facing display (checkout / cart / storefront).
 * Strictly hides MADUGULA HALWA and any restricted coupon from ineligible users.
 */
export function filterVisibleCouponsForCustomer(params: {
  coupons: CouponRecord[];
  customer?: CouponCustomerContext;
  items?: CouponCartItem[];
  subtotal?: number;
  nowMs?: number;
}): VisibleCustomerCoupon[] {
  const { coupons, customer, items = [], subtotal = 0, nowMs = Date.now() } = params;

  const visible: VisibleCustomerCoupon[] = [];

  for (const coupon of coupons) {
    if (!isCustomerEligibleToViewCoupon({ coupon, customer, nowMs })) {
      continue;
    }

    const displayName = resolveCouponDisplayName(coupon);
    const minWeightGrams = Math.max(
      0,
      Math.round(
        Number(
          coupon.min_eligible_weight_grams ??
            (isWelcomeHalwaCoupon(coupon) ? WELCOME_HALWA_MIN_WEIGHT_GRAMS : 0)
        )
      )
    );

    const metrics =
      items.length > 0
        ? computeEligibleCouponCartMetrics(items, coupon)
        : {
            totalSubtotal: roundMoney(subtotal),
            eligibleSubtotal: roundMoney(subtotal),
            eligibleWeightGrams: 0,
            eligibleItemCount: 0,
          };

    const effectiveSubtotal =
      metrics.totalSubtotal > 0 ? metrics.totalSubtotal : roundMoney(subtotal);

    const evaluation =
      items.length > 0 || effectiveSubtotal > 0
        ? evaluateCouponServerSide({
            coupon,
            subtotal: effectiveSubtotal,
            items,
            customer,
            nowMs,
          })
        : null;

    const remainingWeightGrams =
      minWeightGrams > 0
        ? Math.max(0, minWeightGrams - metrics.eligibleWeightGrams)
        : 0;

    let eligibilityNote: string | null = null;
    if (evaluation && !evaluation.eligible) {
      eligibilityNote = evaluation.error;
    } else if (minWeightGrams > 0 && remainingWeightGrams > 0) {
      const remainingKg = (remainingWeightGrams / 1000).toFixed(2);
      eligibilityNote = `Add ${remainingKg} kg more eligible Madugula Halwa to unlock ${displayName}.`;
    } else if (isWelcomeHalwaCoupon(coupon)) {
      eligibilityNote = `New-customer welcome offer: ${Number(
        coupon.discount_value
      )}% off on ${(minWeightGrams / 1000).toFixed(0)} kg+ Madugula Halwa.`;
    }

    visible.push({
      id: coupon.id,
      code: normalizeCouponCodeInput(coupon.code),
      display_name: displayName,
      description: coupon.description ? String(coupon.description) : null,
      campaign_type: String(coupon.campaign_type || "general"),
      discount_type: String(coupon.discount_type || "percentage"),
      discount_value: Number(coupon.discount_value || 0),
      min_order_amount: Number(coupon.min_order_amount || 0),
      max_discount:
        coupon.max_discount !== null && coupon.max_discount !== undefined
          ? Number(coupon.max_discount)
          : null,
      min_eligible_weight_grams: minWeightGrams,
      new_customer_only:
        coupon.new_customer_only === true || isWelcomeHalwaCoupon(coupon),
      first_order_only:
        coupon.first_order_only === true || isWelcomeHalwaCoupon(coupon),
      expires_at: coupon.expires_at ?? null,
      eligible_now: Boolean(evaluation && evaluation.eligible),
      eligibility_note: eligibilityNote,
      remaining_weight_grams: remainingWeightGrams,
      estimated_discount:
        evaluation && evaluation.eligible ? evaluation.discount : 0,
    });
  }

  return visible;
}

export function parseAdminCouponInput(body: Record<string, unknown>):
  | { error: string }
  | { value: Record<string, unknown>; legacyValue: Record<string, unknown> } {
  const rawCode = typeof body.code === "string" ? body.code : "";
  const code = normalizeCouponCodeInput(rawCode);

  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    return {
      error:
        "Coupon code must be 3–40 characters: letters, numbers, _ or - (or MADUGULA HALWA).",
    };
  }

  const rawDisplayName =
    typeof body.display_name === "string" ? body.display_name.trim() : "";
  const displayName =
    code === WELCOME_HALWA_COUPON_CODE
      ? WELCOME_HALWA_COUPON_DISPLAY_NAME
      : rawDisplayName || code;

  const discountType = String(body.discount_type || "").toLowerCase();
  const discountValue = Number(body.discount_value);
  const minOrderAmount = Number(body.min_order_amount ?? 0);

  const maxDiscount =
    body.max_discount === "" ||
    body.max_discount === null ||
    body.max_discount === undefined
      ? null
      : Number(body.max_discount);

  const usageLimit =
    body.usage_limit === "" ||
    body.usage_limit === null ||
    body.usage_limit === undefined
      ? null
      : Number(body.usage_limit);

  const maxUsesPerCustomer =
    body.max_uses_per_customer === "" ||
    body.max_uses_per_customer === null ||
    body.max_uses_per_customer === undefined
      ? null
      : Number(body.max_uses_per_customer);

  const minEligibleWeightGrams =
    body.min_eligible_weight_grams === "" ||
    body.min_eligible_weight_grams === null ||
    body.min_eligible_weight_grams === undefined
      ? 0
      : Math.round(Number(body.min_eligible_weight_grams));

  const startsAt =
    typeof body.starts_at === "string" && body.starts_at.trim()
      ? body.starts_at.trim()
      : new Date().toISOString();

  const expiresAt =
    typeof body.expires_at === "string" && body.expires_at.trim()
      ? body.expires_at.trim()
      : null;

  const rawCampaignType = String(body.campaign_type || "general")
    .trim()
    .toLowerCase();
  const campaignType = (COUPON_CAMPAIGN_TYPES as readonly string[]).includes(
    rawCampaignType
  )
    ? rawCampaignType
    : "general";

  if (discountType !== "percentage" && discountType !== "fixed") {
    return { error: "Choose percentage or fixed discount." };
  }

  if (
    !Number.isFinite(discountValue) ||
    discountValue <= 0 ||
    (discountType === "percentage" && discountValue > 100)
  ) {
    return {
      error:
        discountType === "percentage"
          ? "Percentage discount must be between 1 and 100."
          : "Fixed discount must be greater than zero.",
    };
  }

  if (!Number.isFinite(minOrderAmount) || minOrderAmount < 0) {
    return { error: "Minimum order amount cannot be negative." };
  }

  if (
    maxDiscount !== null &&
    (!Number.isFinite(maxDiscount) || maxDiscount <= 0)
  ) {
    return { error: "Maximum discount must be greater than zero." };
  }

  if (
    usageLimit !== null &&
    (!Number.isInteger(usageLimit) || usageLimit < 1)
  ) {
    return { error: "Usage limit must be a whole number of at least 1." };
  }

  if (
    maxUsesPerCustomer !== null &&
    (!Number.isInteger(maxUsesPerCustomer) || maxUsesPerCustomer < 1)
  ) {
    return {
      error: "Per-customer usage limit must be a whole number of at least 1.",
    };
  }

  if (!Number.isFinite(minEligibleWeightGrams) || minEligibleWeightGrams < 0) {
    return { error: "Minimum eligible weight (grams) cannot be negative." };
  }

  if (
    Number.isNaN(Date.parse(startsAt)) ||
    (expiresAt !== null && Number.isNaN(Date.parse(expiresAt)))
  ) {
    return { error: "Enter valid coupon dates." };
  }

  if (expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) {
    return { error: "Expiry date must be after the start date." };
  }

  const eligibleProductIds = normalizeStringArray(body.eligible_product_ids);
  const eligibleCategorySlugs = normalizeStringArray(
    body.eligible_category_slugs
  ).map(slugifyCategory);
  const eligibleUserIds = normalizeStringArray(body.eligible_user_ids);

  const nowIso = new Date().toISOString();

  const legacyValue = {
    code,
    discount_type: discountType,
    discount_value: discountValue,
    min_order_amount: minOrderAmount,
    max_discount: maxDiscount,
    usage_limit: usageLimit,
    starts_at: startsAt,
    expires_at: expiresAt,
    is_active: body.is_active !== false,
    updated_at: nowIso,
  };

  const extendedValue = {
    ...legacyValue,
    display_name: displayName,
    description:
      typeof body.description === "string" && body.description.trim()
        ? body.description.trim().slice(0, 500)
        : null,
    campaign_type: campaignType,
    funding_source:
      String(body.funding_source || "platform").trim().toLowerCase() === "seller"
        ? "seller"
        : "platform",
    max_uses_per_customer: maxUsesPerCustomer,
    min_eligible_weight_grams: minEligibleWeightGrams,
    new_customer_only: body.new_customer_only === true,
    first_order_only: body.first_order_only === true,
    eligible_product_ids: eligibleProductIds.length > 0 ? eligibleProductIds : null,
    eligible_category_slugs:
      eligibleCategorySlugs.length > 0 ? eligibleCategorySlugs : null,
    eligible_user_ids: eligibleUserIds.length > 0 ? eligibleUserIds : null,
    auto_display: body.auto_display !== false,
    stackable_with_offers: body.stackable_with_offers === true,
  };

  return { value: extendedValue, legacyValue };
}
