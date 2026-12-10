/**
 * SWAMY FOODS — Offer Management & Anti-Stacking Discount Policy Engine
 *
 * Enforces clear, deterministic anti-stacking rules across:
 * 1. Product / Category / Order promotional offers (`sf_offers`)
 * 2. Coupon discounts (`sf_coupons`)
 * 3. Shipping charges (Shiprocket LIVE rates — never silently zeroed)
 */

export const OFFER_SCOPES = ["storewide", "category", "product", "banner_only"] as const;
export type OfferScope = (typeof OFFER_SCOPES)[number];

export type OfferRecord = {
  id: string;
  title: string;
  subtitle?: string | null;
  banner_message?: string | null;
  cta_label?: string | null;
  cta_href?: string | null;
  scope: OfferScope | string;
  discount_type: "percentage" | "fixed" | "none" | string;
  discount_value: number | string;
  max_discount?: number | string | null;
  min_order_amount?: number | string | null;
  min_weight_grams?: number | null;
  eligible_product_ids?: string[] | null;
  eligible_category_slugs?: string[] | null;
  priority: number;
  stackable_with_coupons: boolean;
  show_homepage_banner: boolean;
  show_checkout_banner: boolean;
  is_active: boolean;
  starts_at: string;
  expires_at?: string | null;
  usage_limit?: number | null;
  usage_count?: number;
  impressions_count?: number;
  redemptions_count?: number;
  created_at?: string;
  updated_at?: string;
};

export type OfferCartItem = {
  id: string;
  name: string;
  price: number;
  quantity: number;
  weight_grams: number;
  category?: string | null;
  category_slug?: string | null;
};

export type AppliedOfferSummary = {
  id: string;
  title: string;
  discount: number;
  stackableWithCoupons: boolean;
  priority: number;
};

export type DiscountStackingResolution = {
  finalDiscount: number;
  offerDiscount: number;
  couponDiscount: number;
  appliedOffer: AppliedOfferSummary | null;
  couponKept: boolean;
  stackingRuleApplied:
    | "none"
    | "coupon_only"
    | "offer_only"
    | "stacked"
    | "best_single_discount_coupon_won"
    | "best_single_discount_offer_won";
  customerNote: string | null;
};

function roundMoney(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isOfferCurrentlyActive(
  offer: OfferRecord,
  nowMs: number = Date.now()
): boolean {
  if (offer.is_active !== true) return false;
  const startsAt = offer.starts_at ? Date.parse(offer.starts_at) : Number.NaN;
  const expiresAt = offer.expires_at ? Date.parse(offer.expires_at) : null;
  if (Number.isFinite(startsAt) && startsAt > nowMs) return false;
  if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt <= nowMs) {
    return false;
  }
  if (
    offer.usage_limit !== null &&
    offer.usage_limit !== undefined &&
    Number(offer.usage_count || 0) >= Number(offer.usage_limit)
  ) {
    return false;
  }
  return true;
}

export function selectHighestPriorityOffer(params: {
  offers: OfferRecord[];
  items: OfferCartItem[];
  subtotal: number;
  nowMs?: number;
}): AppliedOfferSummary | null {
  const { offers, items, subtotal, nowMs = Date.now() } = params;
  const active = offers
    .filter(
      (offer) =>
        isOfferCurrentlyActive(offer, nowMs) &&
        offer.scope !== "banner_only" &&
        offer.discount_type !== "none"
    )
    .sort((a, b) => Number(a.priority || 100) - Number(b.priority || 100));

  for (const offer of active) {
    const minOrder = Number(offer.min_order_amount || 0);
    if (subtotal < minOrder) continue;

    let eligibleSubtotal = 0;
    let eligibleWeightGrams = 0;
    const allowedIds = (offer.eligible_product_ids || []).map((id) =>
      String(id).trim().toLowerCase()
    );
    const allowedCats = (offer.eligible_category_slugs || []).map((c) =>
      slugify(String(c))
    );

    for (const item of items) {
      const qty = Math.max(0, Math.floor(Number(item.quantity || 0)));
      const lineTotal = Math.max(0, Number(item.price || 0)) * qty;
      const lineWeight = Math.max(0, Math.round(Number(item.weight_grams || 0))) * qty;

      let matches = true;
      if (offer.scope === "product" && allowedIds.length > 0) {
        matches = allowedIds.includes(String(item.id).trim().toLowerCase());
      } else if (offer.scope === "category" && allowedCats.length > 0) {
        const itemCat = slugify(String(item.category_slug || item.category || ""));
        matches = allowedCats.includes(itemCat);
      }

      if (matches) {
        eligibleSubtotal += lineTotal;
        eligibleWeightGrams += lineWeight;
      }
    }

    const minWeight = Math.max(0, Math.round(Number(offer.min_weight_grams || 0)));
    if (minWeight > 0 && eligibleWeightGrams < minWeight) continue;
    if (eligibleSubtotal <= 0) continue;

    const val = Number(offer.discount_value || 0);
    if (!Number.isFinite(val) || val <= 0) continue;

    let discount = 0;
    if (offer.discount_type === "percentage") {
      if (val > 100) continue;
      discount = roundMoney((eligibleSubtotal * val) / 100);
    } else if (offer.discount_type === "fixed") {
      discount = Math.min(eligibleSubtotal, roundMoney(val));
    } else {
      continue;
    }

    if (offer.max_discount !== null && offer.max_discount !== undefined) {
      const cap = Number(offer.max_discount);
      if (Number.isFinite(cap) && cap > 0) {
        discount = Math.min(discount, cap);
      }
    }

    discount = roundMoney(Math.min(discount, subtotal));
    if (discount <= 0 || roundMoney(subtotal - discount) <= 0) continue;

    return {
      id: offer.id,
      title: offer.title,
      discount,
      stackableWithCoupons: offer.stackable_with_coupons === true,
      priority: Number(offer.priority || 100),
    };
  }

  return null;
}

/**
 * Resolves anti-stacking between an automatic promotional offer and a customer-applied coupon.
 *
 * Policy:
 * - If both coupon and offer explicitly permit stacking, apply combined discount (capped < subtotal).
 * - Otherwise (default safe anti-stacking rule), apply strictly the SINGLE highest-value discount
 *   and never silently double-discount.
 */
export function resolveDiscountStacking(params: {
  subtotal: number;
  offer: AppliedOfferSummary | null;
  couponDiscount: number;
  couponStackableWithOffers: boolean;
  couponDisplayName?: string | null;
}): DiscountStackingResolution {
  const subtotal = roundMoney(Math.max(0, params.subtotal));
  const offer = params.offer;
  const offerDiscount = offer ? roundMoney(Math.max(0, offer.discount)) : 0;
  const couponDiscount = roundMoney(Math.max(0, params.couponDiscount));

  if (offerDiscount <= 0 && couponDiscount <= 0) {
    return {
      finalDiscount: 0,
      offerDiscount: 0,
      couponDiscount: 0,
      appliedOffer: null,
      couponKept: false,
      stackingRuleApplied: "none",
      customerNote: null,
    };
  }

  if (offerDiscount <= 0) {
    return {
      finalDiscount: Math.min(couponDiscount, roundMoney(Math.max(0, subtotal - 1))),
      offerDiscount: 0,
      couponDiscount,
      appliedOffer: null,
      couponKept: true,
      stackingRuleApplied: "coupon_only",
      customerNote: null,
    };
  }

  if (couponDiscount <= 0) {
    return {
      finalDiscount: Math.min(offerDiscount, roundMoney(Math.max(0, subtotal - 1))),
      offerDiscount,
      couponDiscount: 0,
      appliedOffer: offer,
      couponKept: false,
      stackingRuleApplied: "offer_only",
      customerNote: null,
    };
  }

  // Both offer and coupon exist — enforce explicit anti-stacking policy
  if (offer?.stackableWithCoupons && params.couponStackableWithOffers) {
    const maxSafe = roundMoney(Math.max(0, subtotal - 1));
    const combined = Math.min(roundMoney(offerDiscount + couponDiscount), maxSafe);
    return {
      finalDiscount: combined,
      offerDiscount,
      couponDiscount: roundMoney(Math.max(0, combined - offerDiscount)),
      appliedOffer: offer,
      couponKept: true,
      stackingRuleApplied: "stacked",
      customerNote: `Promotional offer (${offer.title}) and coupon ${params.couponDisplayName || ""} combined.`,
    };
  }

  if (couponDiscount >= offerDiscount) {
    return {
      finalDiscount: couponDiscount,
      offerDiscount: 0,
      couponDiscount,
      appliedOffer: null,
      couponKept: true,
      stackingRuleApplied: "best_single_discount_coupon_won",
      customerNote: `Coupons cannot be stacked with "${offer?.title}". Applied the higher coupon savings (₹${couponDiscount.toLocaleString("en-IN")}).`,
    };
  }

  return {
    finalDiscount: offerDiscount,
    offerDiscount,
    couponDiscount: 0,
    appliedOffer: offer,
    couponKept: false,
    stackingRuleApplied: "best_single_discount_offer_won",
    customerNote: `Offers and coupons cannot be combined. Applied the higher promotional offer "${offer?.title}" (₹${offerDiscount.toLocaleString("en-IN")}).`,
  };
}

export function parseAdminOfferInput(
  body: Record<string, unknown>
): { error: string } | { value: Record<string, unknown> } {
  const title = String(body.title || "").trim();
  if (title.length < 2 || title.length > 120) {
    return { error: "Offer title must be between 2 and 120 characters." };
  }

  const scope = String(body.scope || "storewide").trim().toLowerCase();
  if (!(OFFER_SCOPES as readonly string[]).includes(scope)) {
    return { error: "Invalid offer scope." };
  }

  const discountType = String(body.discount_type || "none").trim().toLowerCase();
  if (!["percentage", "fixed", "none"].includes(discountType)) {
    return { error: "Discount type must be percentage, fixed, or none." };
  }

  const discountValue =
    discountType === "none" ? 0 : Number(body.discount_value ?? 0);
  if (discountType !== "none") {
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
  }

  const minOrderAmount = Number(body.min_order_amount ?? 0);
  if (!Number.isFinite(minOrderAmount) || minOrderAmount < 0) {
    return { error: "Minimum order amount cannot be negative." };
  }

  const minWeightGrams = Math.round(Number(body.min_weight_grams ?? 0));
  if (!Number.isFinite(minWeightGrams) || minWeightGrams < 0) {
    return { error: "Minimum weight (grams) cannot be negative." };
  }

  const maxDiscount =
    body.max_discount === "" ||
    body.max_discount === null ||
    body.max_discount === undefined
      ? null
      : Number(body.max_discount);
  if (
    maxDiscount !== null &&
    (!Number.isFinite(maxDiscount) || maxDiscount <= 0)
  ) {
    return { error: "Maximum discount must be greater than zero." };
  }

  const priority = Math.round(Number(body.priority ?? 100));
  if (!Number.isInteger(priority) || priority < 1 || priority > 9999) {
    return { error: "Priority must be a number between 1 and 9999." };
  }

  const startsAt =
    typeof body.starts_at === "string" && body.starts_at.trim()
      ? body.starts_at.trim()
      : new Date().toISOString();
  const expiresAt =
    typeof body.expires_at === "string" && body.expires_at.trim()
      ? body.expires_at.trim()
      : null;

  if (
    Number.isNaN(Date.parse(startsAt)) ||
    (expiresAt !== null && Number.isNaN(Date.parse(expiresAt)))
  ) {
    return { error: "Enter valid offer start and expiry dates." };
  }
  if (expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) {
    return { error: "Offer expiry date must be after the start date." };
  }

  const usageLimit =
    body.usage_limit === "" ||
    body.usage_limit === null ||
    body.usage_limit === undefined
      ? null
      : Number(body.usage_limit);
  if (
    usageLimit !== null &&
    (!Number.isInteger(usageLimit) || usageLimit < 1)
  ) {
    return { error: "Usage limit must be a whole number of at least 1." };
  }

  const eligibleProductIds = Array.isArray(body.eligible_product_ids)
    ? body.eligible_product_ids
        .map((v) => String(v || "").trim())
        .filter(Boolean)
    : [];
  const eligibleCategorySlugs = Array.isArray(body.eligible_category_slugs)
    ? body.eligible_category_slugs
        .map((v) => slugify(String(v || "")))
        .filter(Boolean)
    : [];

  return {
    value: {
      title,
      subtitle:
        typeof body.subtitle === "string" && body.subtitle.trim()
          ? body.subtitle.trim().slice(0, 240)
          : null,
      banner_message:
        typeof body.banner_message === "string" && body.banner_message.trim()
          ? body.banner_message.trim().slice(0, 300)
          : null,
      cta_label:
        typeof body.cta_label === "string" && body.cta_label.trim()
          ? body.cta_label.trim().slice(0, 60)
          : null,
      cta_href: (() => {
        if (typeof body.cta_href !== "string") return "/shop";
        const trimmed = body.cta_href.trim();
        if (
          !trimmed.startsWith("/") ||
          trimmed.startsWith("//") ||
          trimmed.startsWith("/\\") ||
          /[\r\n\t\0]/.test(trimmed)
        ) {
          return "/shop";
        }
        return trimmed.slice(0, 160);
      })(),
      scope,
      discount_type: discountType,
      discount_value: discountValue,
      max_discount: maxDiscount,
      min_order_amount: minOrderAmount,
      min_weight_grams: minWeightGrams,
      eligible_product_ids:
        eligibleProductIds.length > 0 ? eligibleProductIds : null,
      eligible_category_slugs:
        eligibleCategorySlugs.length > 0 ? eligibleCategorySlugs : null,
      priority,
      stackable_with_coupons: body.stackable_with_coupons === true,
      show_homepage_banner: body.show_homepage_banner === true,
      show_checkout_banner: body.show_checkout_banner === true,
      is_active: body.is_active !== false,
      starts_at: startsAt,
      expires_at: expiresAt,
      usage_limit: usageLimit,
      updated_at: new Date().toISOString(),
    },
  };
}
