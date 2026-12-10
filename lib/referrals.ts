/**
 * SWAMY FOODS — Referral Programme & Store Credit Rewards Wallet Engine
 *
 * Pure, deterministic, integer-paise financial logic & policy engine:
 * - Zero floating-point drift (all balances & caps computed in integer paise)
 * - Supports 3 referral categories: Customer, Business Partner, Retailer
 * - Enforces immutable reward lifecycle:
 *     PAYMENT VERIFIED -> PENDING -> DELIVERED -> WAITING PERIOD COMPLETED
 *     (with no disqualifying cancel/refund/RTO) -> AVAILABLE -> REDEEMED
 * - Store credit ONLY (redeemable on SWAMY FOODS checkout; zero bank/cash/UPI payout)
 * - Platform-funded marketing expense strictly separated from Seller commission & earnings
 */

import { randomBytes } from "node:crypto";

export type ReferrerType = "customer" | "business_partner" | "retailer";

export type RewardStatus =
  | "PENDING"
  | "AVAILABLE"
  | "REDEEMED"
  | "REVERSED"
  | "EXPIRED"
  | "CANCELLED";

export type ReferralStatus =
  | "REGISTERED"
  | RewardStatus;

export type RewardLedgerEntryType =
  | "REFERRAL_BONUS"
  | "WELCOME_REWARD"
  | "CHECKOUT_REDEMPTION"
  | "REDEMPTION_RESTORE"
  | "PARTIAL_REFUND_ADJUSTMENT"
  | "REVERSAL"
  | "EXPIRY"
  | "ADMIN_CREDIT"
  | "ADMIN_DEBIT";

export type RewardLedgerDirection = "CREDIT" | "DEBIT";

export type ReferralSettings = {
  id: "default";
  customer_referral_enabled: boolean;
  partner_referral_enabled: boolean;
  retailer_referral_enabled: boolean;
  referrer_bonus_paise: number;
  partner_referrer_bonus_paise: number | null;
  retailer_referrer_bonus_paise: number | null;
  welcome_discount_paise: number;
  min_first_order_paise: number;
  max_referral_reward_paise: number;
  monthly_referral_reward_limit_paise: number;
  reward_release_waiting_days: number;
  reward_expiry_days: number;
  max_redemption_per_order_paise: number;
  max_redemption_pct_of_order: number;
  eligible_categories: string[];
  program_starts_at: string | null;
  program_ends_at: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
};

export type ReferralAccount = {
  id: string;
  user_id: string;
  referral_code: string;
  referrer_type: ReferrerType;
  is_suspended: boolean;
  suspension_reason: string | null;
  suspended_by?: string | null;
  suspended_at?: string | null;
  risk_score: number;
  risk_flags: string[];
  created_at: string;
  updated_at?: string;
};

export type ReferralRecord = {
  id: string;
  referrer_user_id: string;
  referred_user_id: string;
  referral_code: string;
  referrer_type: ReferrerType;
  status: ReferralStatus;
  first_order_id: string | null;
  first_order_amount_paise: number | null;
  first_order_eligible_paise: number | null;
  first_order_paid_at: string | null;
  delivered_at: string | null;
  eligibility_ends_at: string | null;
  reward_amount_paise: number;
  welcome_reward_paise: number;
  reversal_reason: string | null;
  risk_flags: string[];
  attribution_source: string;
  created_at: string;
  updated_at: string;
};

export type RewardLedgerEntry = {
  id: string;
  transaction_code: string;
  idempotency_key: string;
  user_id: string;
  referral_id: string | null;
  referrer_user_id: string | null;
  referred_user_id: string | null;
  order_id: string | null;
  razorpay_order_id?: string | null;
  entry_type: RewardLedgerEntryType;
  direction: RewardLedgerDirection;
  amount_paise: number;
  amount_rupees?: number;
  status: RewardStatus;
  available_at: string | null;
  redeemed_at: string | null;
  reversed_at: string | null;
  expires_at: string | null;
  reversal_reason: string | null;
  notes: string | null;
  actor_user_id?: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at?: string;
};

export type RewardReservation = {
  id: string;
  user_id: string;
  razorpay_order_id: string;
  order_id: string | null;
  reserved_paise: number;
  status: "RESERVED" | "CONFIRMED" | "RELEASED" | "EXPIRED";
  expires_at: string;
  confirmed_at?: string | null;
  released_at?: string | null;
  release_reason?: string | null;
  created_at?: string;
};

export type WalletSummary = {
  availablePaise: number;
  reservedPaise: number;
  spendableAvailablePaise: number;
  pendingPaise: number;
  totalEarnedPaise: number;
  totalRedeemedPaise: number;
  reversedPaise: number;
  expiredPaise: number;
  expiringSoonPaise: number;
  // Rupee convenience projections (exact 2-decimal conversions)
  availableRupees: number;
  reservedRupees: number;
  spendableAvailableRupees: number;
  pendingRupees: number;
  totalEarnedRupees: number;
  totalRedeemedRupees: number;
  reversedRupees: number;
  expiredRupees: number;
  expiringSoonRupees: number;
};

export const DEFAULT_REFERRAL_SETTINGS: ReferralSettings = {
  id: "default",
  customer_referral_enabled: true,
  partner_referral_enabled: true,
  retailer_referral_enabled: true,
  referrer_bonus_paise: 10000, // ₹100.00
  partner_referrer_bonus_paise: null,
  retailer_referrer_bonus_paise: null,
  welcome_discount_paise: 5000, // ₹50.00
  min_first_order_paise: 50000, // ₹500.00
  max_referral_reward_paise: 50000, // ₹500.00
  monthly_referral_reward_limit_paise: 500000, // ₹5,000.00
  reward_release_waiting_days: 7,
  reward_expiry_days: 180,
  max_redemption_per_order_paise: 50000, // ₹500.00
  max_redemption_pct_of_order: 50,
  eligible_categories: [],
  program_starts_at: null,
  program_ends_at: null,
};

// ---------------------------------------------------------------------------
// 1. SAFE INTEGER PAISE ARITHMETIC
// ---------------------------------------------------------------------------

/**
 * Converts a rupee amount into exact integer paise without binary float drift.
 * Example: rupeesToPaise(19.99) === 1999, rupeesToPaise(0.1 + 0.2) === 30
 */
export function rupeesToPaise(rupees: number | string | null | undefined): number {
  const num = Number(rupees ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Math.sign(num) * Number.EPSILON) * 100);
}

/**
 * Converts integer paise back to exact 2-decimal rupees.
 */
export function paiseToRupees(paise: number | string | null | undefined): number {
  const p = Math.round(Number(paise ?? 0));
  if (!Number.isFinite(p)) return 0;
  return Number((p / 100).toFixed(2));
}

export function roundRupees(rupees: number): number {
  return paiseToRupees(rupeesToPaise(rupees));
}

// ---------------------------------------------------------------------------
// 2. UNIQUE REFERRAL CODE GENERATION & NORMALIZATION
// ---------------------------------------------------------------------------

// Excludes visually ambiguous characters (0, O, 1, I, L)
const SAFE_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export function normalizeReferralCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 24);
}

export function isValidReferralCodeFormat(code: string): boolean {
  const clean = normalizeReferralCode(code);
  return /^[A-Z0-9][A-Z0-9_-]{3,23}$/.test(clean);
}

export function generateUniqueReferralCode(
  referrerType: ReferrerType = "customer",
  seedHint?: string | null
): string {
  const prefix =
    referrerType === "business_partner"
      ? "SWAMYP"
      : referrerType === "retailer"
        ? "SWAMYR"
        : "SWAMY";

  const cleanHint = String(seedHint || "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 2);

  const bytes = randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += SAFE_CODE_ALPHABET[bytes[i] % SAFE_CODE_ALPHABET.length];
  }

  return `${prefix}${cleanHint}${suffix}`.slice(0, 14);
}

export function buildReferralShareUrl(
  referralCode: string,
  origin = "https://www.swamyfoods.co.in"
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanCode = normalizeReferralCode(referralCode);
  return `${cleanOrigin}/register?ref=${encodeURIComponent(cleanCode)}`;
}

export function buildWhatsAppShareUrl(params: {
  referralCode: string;
  shareUrl: string;
  welcomeDiscountPaise: number;
  referrerType?: ReferrerType;
}): string {
  const welcomeText =
    params.welcomeDiscountPaise > 0
      ? ` and unlock ₹${paiseToRupees(params.welcomeDiscountPaise).toFixed(0)} welcome store credit on your first qualifying order`
      : "";
  const message =
    params.referrerType === "business_partner"
      ? `Order authentic Madugula Halwa & heritage Indian sweets on SWAMY FOODS using our partner invite code ${params.referralCode}${welcomeText}: ${params.shareUrl}`
      : `Try authentic Madugula Halwa & traditional Indian foods on SWAMY FOODS! Sign up with my referral code ${params.referralCode}${welcomeText}: ${params.shareUrl}`;

  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function generateTransactionCode(prefix: string): string {
  const hex = randomBytes(5).toString("hex").toUpperCase();
  return `SF-${prefix.toUpperCase().slice(0, 4)}-${hex}`;
}

// ---------------------------------------------------------------------------
// 3. PROGRAMME ELIGIBILITY & SETTINGS VALIDATION
// ---------------------------------------------------------------------------

export function isReferralProgramActiveForType(params: {
  masterSwitchEnabled: boolean;
  settings: ReferralSettings;
  referrerType: ReferrerType;
  nowMs?: number;
}): { active: boolean; reason?: string } {
  const { masterSwitchEnabled, settings, referrerType, nowMs = Date.now() } =
    params;

  if (!masterSwitchEnabled) {
    return {
      active: false,
      reason: "The SWAMY FOODS Referral Programme is currently paused.",
    };
  }

  if (referrerType === "customer" && !settings.customer_referral_enabled) {
    return {
      active: false,
      reason: "Customer Referral Programme is currently paused by Admin.",
    };
  }
  if (
    referrerType === "business_partner" &&
    !settings.partner_referral_enabled
  ) {
    return {
      active: false,
      reason:
        "Business Partner Referral Programme is currently paused by Admin.",
    };
  }
  if (referrerType === "retailer" && !settings.retailer_referral_enabled) {
    return {
      active: false,
      reason: "Retailer Referral Programme is currently paused by Admin.",
    };
  }

  if (settings.program_starts_at) {
    const startMs = Date.parse(settings.program_starts_at);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return {
        active: false,
        reason: "The Referral Programme has not started yet.",
      };
    }
  }

  if (settings.program_ends_at) {
    const endMs = Date.parse(settings.program_ends_at);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return {
        active: false,
        reason: "The Referral Programme period has ended.",
      };
    }
  }

  return { active: true };
}

export function resolveReferrerBonusPaise(
  settings: ReferralSettings,
  referrerType: ReferrerType
): number {
  let raw = settings.referrer_bonus_paise;
  if (
    referrerType === "business_partner" &&
    settings.partner_referrer_bonus_paise !== null &&
    settings.partner_referrer_bonus_paise !== undefined
  ) {
    raw = settings.partner_referrer_bonus_paise;
  } else if (
    referrerType === "retailer" &&
    settings.retailer_referrer_bonus_paise !== null &&
    settings.retailer_referrer_bonus_paise !== undefined
  ) {
    raw = settings.retailer_referrer_bonus_paise;
  }

  const clamped = Math.max(0, Math.round(raw));
  if (settings.max_referral_reward_paise > 0) {
    return Math.min(clamped, Math.round(settings.max_referral_reward_paise));
  }
  return clamped;
}

export function validateReferralAttribution(params: {
  masterSwitchEnabled: boolean;
  settings: ReferralSettings;
  referrerAccount: ReferralAccount | null;
  referredUserId: string;
  existingReferralForUser: ReferralRecord | null;
  referredUserExistingOrderCount: number;
  nowMs?: number;
}): { ok: true; referrerAccount: ReferralAccount } | { ok: false; code: string; error: string } {
  const {
    masterSwitchEnabled,
    settings,
    referrerAccount,
    referredUserId,
    existingReferralForUser,
    referredUserExistingOrderCount,
    nowMs = Date.now(),
  } = params;

  if (!referrerAccount) {
    return {
      ok: false,
      code: "INVALID_CODE",
      error: "Invalid referral code. Please check the invite link or code.",
    };
  }

  if (referrerAccount.user_id === referredUserId) {
    return {
      ok: false,
      code: "SELF_REFERRAL",
      error: "Self-referrals are not permitted.",
    };
  }

  if (referrerAccount.is_suspended) {
    return {
      ok: false,
      code: "REFERRER_SUSPENDED",
      error: "This referral code is currently unavailable.",
    };
  }

  if (existingReferralForUser) {
    return {
      ok: false,
      code: "DUPLICATE_REFERRAL",
      error: "Your account already has a recorded referrer and cannot be changed.",
    };
  }

  if (referredUserExistingOrderCount > 0) {
    return {
      ok: false,
      code: "EXISTING_CUSTOMER",
      error:
        "Referral codes apply only to new customers before their first order.",
    };
  }

  const programCheck = isReferralProgramActiveForType({
    masterSwitchEnabled,
    settings,
    referrerType: referrerAccount.referrer_type,
    nowMs,
  });

  if (!programCheck.active) {
    return {
      ok: false,
      code: "PROGRAM_INACTIVE",
      error: programCheck.reason || "Referral Programme is currently paused.",
    };
  }

  return { ok: true, referrerAccount };
}

// ---------------------------------------------------------------------------
// 4. FIRST ELIGIBLE ORDER BONUS CALCULATION
// ---------------------------------------------------------------------------

export type OrderLineForReferral = {
  id?: string;
  name?: string;
  category?: string | null;
  price: number;
  quantity: number;
};

export function computeEligibleCategorySubtotalPaise(
  items: OrderLineForReferral[],
  eligibleCategories: string[]
): number {
  const normalizedAllowed = (eligibleCategories || [])
    .map((c) => String(c || "").trim().toLowerCase())
    .filter(Boolean);

  let totalPaise = 0;
  for (const item of items || []) {
    const linePaise = Math.max(
      0,
      rupeesToPaise(Number(item.price || 0) * Math.max(0, Number(item.quantity || 0)))
    );
    if (normalizedAllowed.length === 0) {
      totalPaise += linePaise;
      continue;
    }
    const itemCat = String(item.category || "").trim().toLowerCase();
    if (itemCat && normalizedAllowed.includes(itemCat)) {
      totalPaise += linePaise;
    }
  }
  return totalPaise;
}

export function evaluateFirstOrderBonus(params: {
  masterSwitchEnabled: boolean;
  settings: ReferralSettings;
  referral: ReferralRecord;
  referrerAccount: ReferralAccount;
  items: OrderLineForReferral[];
  orderSubtotalPaise: number;
  buyerPriorPaidOrdersCount: number;
  referrerEarnedThisMonthPaise: number;
  nowMs?: number;
}):
  | {
      eligible: true;
      referrerBonusPaise: number;
      welcomeRewardPaise: number;
      eligibleSubtotalPaise: number;
      monthlyLimitCapped: boolean;
    }
  | {
      eligible: false;
      reason: string;
    } {
  const {
    masterSwitchEnabled,
    settings,
    referral,
    referrerAccount,
    items,
    orderSubtotalPaise,
    buyerPriorPaidOrdersCount,
    referrerEarnedThisMonthPaise,
    nowMs = Date.now(),
  } = params;

  if (referrerAccount.is_suspended) {
    return { eligible: false, reason: "Referrer account is suspended." };
  }

  if (referral.first_order_id) {
    return {
      eligible: false,
      reason: "First-order referral bonus has already been awarded for this customer.",
    };
  }

  if (buyerPriorPaidOrdersCount > 0) {
    return {
      eligible: false,
      reason: "Only a referred customer's first qualifying paid order earns a referral bonus.",
    };
  }

  const programCheck = isReferralProgramActiveForType({
    masterSwitchEnabled,
    settings,
    referrerType: referral.referrer_type,
    nowMs,
  });
  if (!programCheck.active) {
    return {
      eligible: false,
      reason: programCheck.reason || "Referral Programme is paused.",
    };
  }

  const eligibleSubtotalPaise =
    items.length > 0
      ? computeEligibleCategorySubtotalPaise(items, settings.eligible_categories)
      : Math.max(0, Math.round(orderSubtotalPaise));

  if (eligibleSubtotalPaise < settings.min_first_order_paise) {
    return {
      eligible: false,
      reason: `Eligible product subtotal (₹${paiseToRupees(eligibleSubtotalPaise).toFixed(2)}) is below minimum first order amount (₹${paiseToRupees(settings.min_first_order_paise).toFixed(2)}).`,
    };
  }

  const baseBonusPaise = resolveReferrerBonusPaise(
    settings,
    referral.referrer_type
  );

  let referrerBonusPaise = baseBonusPaise;
  let monthlyLimitCapped = false;

  if (settings.monthly_referral_reward_limit_paise > 0) {
    const remainingMonthlyPaise = Math.max(
      0,
      settings.monthly_referral_reward_limit_paise -
        Math.max(0, Math.round(referrerEarnedThisMonthPaise))
    );
    if (remainingMonthlyPaise <= 0) {
      return {
        eligible: false,
        reason: "Referrer has reached the monthly referral reward limit.",
      };
    }
    if (referrerBonusPaise > remainingMonthlyPaise) {
      referrerBonusPaise = remainingMonthlyPaise;
      monthlyLimitCapped = true;
    }
  }

  if (referrerBonusPaise <= 0 && settings.welcome_discount_paise <= 0) {
    return {
      eligible: false,
      reason: "Configured referral reward amount is zero.",
    };
  }

  const welcomeRewardPaise = Math.max(
    0,
    Math.min(
      Math.round(settings.welcome_discount_paise),
      settings.max_referral_reward_paise > 0
        ? settings.max_referral_reward_paise
        : Math.round(settings.welcome_discount_paise)
    )
  );

  return {
    eligible: true,
    referrerBonusPaise,
    welcomeRewardPaise,
    eligibleSubtotalPaise,
    monthlyLimitCapped,
  };
}

// ---------------------------------------------------------------------------
// 5. REWARD LIFECYCLE (DELIVERY -> WAITING PERIOD -> RELEASE / REVERSAL / EXPIRY)
// ---------------------------------------------------------------------------

export function computeEligibilityEndsAt(
  deliveredAtIso: string,
  waitingDays: number
): string {
  const deliveredMs = Date.parse(deliveredAtIso);
  const safeMs = Number.isFinite(deliveredMs) ? deliveredMs : Date.now();
  const safeDays = Math.max(0, Math.min(90, Math.floor(Number(waitingDays || 0))));
  return new Date(safeMs + safeDays * 86_400_000).toISOString();
}

export function computeRewardExpiresAt(
  availableAtIso: string,
  expiryDays: number
): string {
  const availMs = Date.parse(availableAtIso);
  const safeMs = Number.isFinite(availMs) ? availMs : Date.now();
  const safeDays = Math.max(1, Math.min(730, Math.floor(Number(expiryDays || 180))));
  return new Date(safeMs + safeDays * 86_400_000).toISOString();
}

export function canReleasePendingReward(params: {
  referral: ReferralRecord;
  orderStatus: string;
  paymentStatus: string;
  hasDisqualifyingFullRefund: boolean;
  referrerSuspended: boolean;
  nowMs?: number;
}): { releasable: true } | { releasable: false; reason: string } {
  const {
    referral,
    orderStatus,
    paymentStatus,
    hasDisqualifyingFullRefund,
    referrerSuspended,
    nowMs = Date.now(),
  } = params;

  if (referral.status !== "PENDING") {
    return {
      releasable: false,
      reason: `Referral status is ${referral.status}, not PENDING.`,
    };
  }

  if (referrerSuspended) {
    return {
      releasable: false,
      reason: "Referrer account is suspended pending Admin review.",
    };
  }

  const normOrder = String(orderStatus || "").trim().toLowerCase();
  const normPay = String(paymentStatus || "").trim().toLowerCase();

  if (normPay !== "paid" && normPay !== "partially_refunded") {
    return {
      releasable: false,
      reason: `Payment status (${normPay || "unknown"}) is not eligible for reward release.`,
    };
  }

  if (normOrder !== "delivered") {
    return {
      releasable: false,
      reason: `Order must be delivered before reward can be released (current: ${normOrder || "unknown"}).`,
    };
  }

  if (hasDisqualifyingFullRefund) {
    return {
      releasable: false,
      reason: "Order has a disqualifying refund.",
    };
  }

  if (!referral.delivered_at || !referral.eligibility_ends_at) {
    return {
      releasable: false,
      reason: "Delivery timestamp or return/refund eligibility window is not recorded yet.",
    };
  }

  const endsMs = Date.parse(referral.eligibility_ends_at);
  if (!Number.isFinite(endsMs) || nowMs < endsMs) {
    return {
      releasable: false,
      reason: "Return/refund eligibility waiting period has not completed yet.",
    };
  }

  return { releasable: true };
}

/**
 * Evaluates partial refund impact on a referral reward:
 * - If net remaining order subtotal drops below `min_first_order_paise` -> FULL reversal.
 * - Otherwise -> proportional clawback/adjustment using exact integer paise rounding.
 */
export function calculatePartialRefundRewardAdjustment(params: {
  originalOrderSubtotalPaise: number;
  totalRefundedPaise: number;
  originalRewardPaise: number;
  minFirstOrderPaise: number;
}): {
  action: "full_reverse" | "partial_adjust" | "no_change";
  reversalAmountPaise: number;
  remainingRewardPaise: number;
  reason: string;
} {
  const origOrder = Math.max(0, Math.round(params.originalOrderSubtotalPaise));
  const refunded = Math.max(0, Math.round(params.totalRefundedPaise));
  const origReward = Math.max(0, Math.round(params.originalRewardPaise));
  const minOrder = Math.max(0, Math.round(params.minFirstOrderPaise));

  if (origReward <= 0 || refunded <= 0 || origOrder <= 0) {
    return {
      action: "no_change",
      reversalAmountPaise: 0,
      remainingRewardPaise: origReward,
      reason: "No reward adjustment required.",
    };
  }

  const netRemainingOrder = Math.max(0, origOrder - refunded);

  if (netRemainingOrder <= 0 || netRemainingOrder < minOrder) {
    return {
      action: "full_reverse",
      reversalAmountPaise: origReward,
      remainingRewardPaise: 0,
      reason: `Net order value after refund (₹${paiseToRupees(netRemainingOrder).toFixed(2)}) fell below minimum qualifying order amount (₹${paiseToRupees(minOrder).toFixed(2)}).`,
    };
  }

  const adjustedReward = Math.round((origReward * netRemainingOrder) / origOrder);
  const reversalAmountPaise = Math.max(0, origReward - adjustedReward);

  if (reversalAmountPaise <= 0) {
    return {
      action: "no_change",
      reversalAmountPaise: 0,
      remainingRewardPaise: origReward,
      reason: "Refund proportion did not reduce reward amount.",
    };
  }

  return {
    action: "partial_adjust",
    reversalAmountPaise,
    remainingRewardPaise: adjustedReward,
    reason: `Proportional reward adjustment for partial refund of ₹${paiseToRupees(refunded).toFixed(2)}.`,
  };
}

// ---------------------------------------------------------------------------
// 6. IMMUTABLE LEDGER BALANCE COMPUTATION (NEVER TRUST MUTABLE BALANCE FIELDS)
// ---------------------------------------------------------------------------

export function computeWalletSummaryFromLedger(params: {
  entries: RewardLedgerEntry[];
  reservations?: RewardReservation[];
  nowMs?: number;
  expiringSoonWindowDays?: number;
}): WalletSummary {
  const {
    entries,
    reservations = [],
    nowMs = Date.now(),
    expiringSoonWindowDays = 7,
  } = params;

  let availableCreditsPaise = 0;
  let totalDebitsPaise = 0;
  let pendingCreditsPaise = 0;
  let pendingDebitsPaise = 0;
  let totalEarnedPaise = 0;
  let totalRedeemedPaise = 0;
  let reversedPaise = 0;
  let expiredPaise = 0;
  let expiringSoonPaise = 0;

  const soonCutoffMs = nowMs + expiringSoonWindowDays * 86_400_000;

  for (const entry of entries || []) {
    const amount = Math.max(0, Math.round(Number(entry.amount_paise || 0)));
    if (amount <= 0) continue;

    const expMs = entry.expires_at ? Date.parse(entry.expires_at) : Number.NaN;
    const isPastExpiry =
      entry.status === "AVAILABLE" &&
      entry.direction === "CREDIT" &&
      Number.isFinite(expMs) &&
      expMs <= nowMs;

    if (entry.direction === "CREDIT") {
      if (entry.status === "PENDING") {
        pendingCreditsPaise += amount;
      } else if (entry.status === "AVAILABLE") {
        if (isPastExpiry) {
          expiredPaise += amount;
        } else {
          availableCreditsPaise += amount;
          if (entry.entry_type !== "REDEMPTION_RESTORE") {
            totalEarnedPaise += amount;
          }
          if (Number.isFinite(expMs) && expMs <= soonCutoffMs) {
            expiringSoonPaise += amount;
          }
        }
      } else if (entry.status === "REVERSED" || entry.status === "CANCELLED") {
        reversedPaise += amount;
      } else if (entry.status === "EXPIRED") {
        expiredPaise += amount;
      }
    } else if (entry.direction === "DEBIT") {
      if (entry.status === "REDEEMED") {
        totalDebitsPaise += amount;
        if (entry.entry_type === "CHECKOUT_REDEMPTION") {
          totalRedeemedPaise += amount;
        }
      } else if (
        entry.status === "PENDING" &&
        (entry.entry_type === "PARTIAL_REFUND_ADJUSTMENT" ||
          entry.entry_type === "REVERSAL")
      ) {
        pendingDebitsPaise += amount;
        if (!entry.metadata?.lifecycle_transition) {
          reversedPaise += amount;
        }
      } else if (
        entry.status === "AVAILABLE" ||
        entry.status === "REVERSED"
      ) {
        // Reversal/partial-refund/admin debits reduce available balance
        if (
          entry.entry_type === "PARTIAL_REFUND_ADJUSTMENT" ||
          entry.entry_type === "REVERSAL" ||
          entry.entry_type === "ADMIN_DEBIT"
        ) {
          totalDebitsPaise += amount;
          if (
            entry.entry_type === "PARTIAL_REFUND_ADJUSTMENT" ||
            entry.entry_type === "REVERSAL"
          ) {
            reversedPaise += amount;
          }
        } else if (entry.entry_type === "EXPIRY") {
          totalDebitsPaise += amount;
          expiredPaise += amount;
        }
      }
    }
  }

  let reservedPaise = 0;
  for (const r of reservations || []) {
    if (r.status !== "RESERVED") continue;
    const expMs = Date.parse(r.expires_at);
    if (Number.isFinite(expMs) && expMs <= nowMs) continue;
    reservedPaise += Math.max(0, Math.round(Number(r.reserved_paise || 0)));
  }

  const pendingPaise = Math.max(0, pendingCreditsPaise - pendingDebitsPaise);
  const availablePaise = Math.max(0, availableCreditsPaise - totalDebitsPaise);
  const spendableAvailablePaise = Math.max(0, availablePaise - reservedPaise);
  const cappedExpiringSoonPaise = Math.min(expiringSoonPaise, availablePaise);

  return {
    availablePaise,
    reservedPaise,
    spendableAvailablePaise,
    pendingPaise,
    totalEarnedPaise,
    totalRedeemedPaise,
    reversedPaise,
    expiredPaise,
    expiringSoonPaise: cappedExpiringSoonPaise,
    availableRupees: paiseToRupees(availablePaise),
    reservedRupees: paiseToRupees(reservedPaise),
    spendableAvailableRupees: paiseToRupees(spendableAvailablePaise),
    pendingRupees: paiseToRupees(pendingPaise),
    totalEarnedRupees: paiseToRupees(totalEarnedPaise),
    totalRedeemedRupees: paiseToRupees(totalRedeemedPaise),
    reversedRupees: paiseToRupees(reversedPaise),
    expiredRupees: paiseToRupees(expiredPaise),
    expiringSoonRupees: paiseToRupees(cappedExpiringSoonPaise),
  };
}

// ---------------------------------------------------------------------------
// 7. CHECKOUT REWARD REDEMPTION CALCULATOR (OPT-IN ONLY, STORE CREDIT ONLY)
// ---------------------------------------------------------------------------

export function computeCheckoutRewardRedemption(params: {
  useRewards: boolean;
  requestedRewardRupees?: number | null;
  spendableAvailablePaise: number;
  settings: ReferralSettings;
  subtotalPaise: number;
  couponAndOfferDiscountPaise: number;
  items: OrderLineForReferral[];
  accountSuspended?: boolean;
}): {
  appliedPaise: number;
  appliedRupees: number;
  maxRedeemablePaise: number;
  maxRedeemableRupees: number;
  error?: string;
} {
  const {
    useRewards,
    requestedRewardRupees,
    spendableAvailablePaise,
    settings,
    subtotalPaise,
    couponAndOfferDiscountPaise,
    items,
    accountSuspended = false,
  } = params;

  const eligibleProductsPaise =
    items.length > 0
      ? computeEligibleCategorySubtotalPaise(items, settings.eligible_categories)
      : Math.max(0, Math.round(subtotalPaise));

  const remainingProductAfterCouponsPaise = Math.max(
    0,
    Math.min(
      eligibleProductsPaise,
      Math.max(0, subtotalPaise - Math.max(0, couponAndOfferDiscountPaise))
    )
  );

  const pctCapPaise =
    settings.max_redemption_pct_of_order > 0
      ? Math.floor(
          (remainingProductAfterCouponsPaise *
            Math.min(100, settings.max_redemption_pct_of_order)) /
            100
        )
      : remainingProductAfterCouponsPaise;

  const fixedCapPaise =
    settings.max_redemption_per_order_paise > 0
      ? Math.round(settings.max_redemption_per_order_paise)
      : remainingProductAfterCouponsPaise;

  const maxRedeemablePaise = accountSuspended
    ? 0
    : Math.max(
        0,
        Math.min(
          Math.max(0, Math.round(spendableAvailablePaise)),
          remainingProductAfterCouponsPaise,
          pctCapPaise,
          fixedCapPaise
        )
      );

  // Never silently apply rewards without explicit customer opt-in
  if (!useRewards) {
    return {
      appliedPaise: 0,
      appliedRupees: 0,
      maxRedeemablePaise,
      maxRedeemableRupees: paiseToRupees(maxRedeemablePaise),
    };
  }

  if (accountSuspended) {
    return {
      appliedPaise: 0,
      appliedRupees: 0,
      maxRedeemablePaise: 0,
      maxRedeemableRupees: 0,
      error: "Your rewards wallet is currently suspended for Admin review.",
    };
  }

  const requestedPaise =
    requestedRewardRupees !== undefined &&
    requestedRewardRupees !== null &&
    String(requestedRewardRupees).trim() !== ""
      ? rupeesToPaise(requestedRewardRupees)
      : maxRedeemablePaise;

  if (requestedPaise <= 0) {
    return {
      appliedPaise: 0,
      appliedRupees: 0,
      maxRedeemablePaise,
      maxRedeemableRupees: paiseToRupees(maxRedeemablePaise),
      error: "Reward redemption amount must be greater than ₹0.",
    };
  }

  if (requestedPaise > Math.max(0, Math.round(spendableAvailablePaise))) {
    return {
      appliedPaise: 0,
      appliedRupees: 0,
      maxRedeemablePaise,
      maxRedeemableRupees: paiseToRupees(maxRedeemablePaise),
      error: `Requested reward (₹${paiseToRupees(requestedPaise).toFixed(2)}) exceeds your available balance (₹${paiseToRupees(spendableAvailablePaise).toFixed(2)}).`,
    };
  }

  if (requestedPaise > maxRedeemablePaise) {
    return {
      appliedPaise: 0,
      appliedRupees: 0,
      maxRedeemablePaise,
      maxRedeemableRupees: paiseToRupees(maxRedeemablePaise),
      error: `Maximum redeemable rewards for this order is ₹${paiseToRupees(maxRedeemablePaise).toFixed(2)}.`,
    };
  }

  return {
    appliedPaise: requestedPaise,
    appliedRupees: paiseToRupees(requestedPaise),
    maxRedeemablePaise,
    maxRedeemableRupees: paiseToRupees(maxRedeemablePaise),
  };
}

// ---------------------------------------------------------------------------
// 8. MULTI-SIGNAL FRAUD RISK SCORING (NEVER REJECTS GENUINE REFERRALS BY IP ALONE)
// ---------------------------------------------------------------------------

export function evaluateReferralFraudRisk(params: {
  referralsInLast24h: number;
  totalReferrals: number;
  reversedOrCancelledReferrals: number;
  sameDeviceOrPatternHint?: boolean;
}): { riskScore: number; flags: string[]; needsAdminReview: boolean } {
  const flags: string[] = [];
  let score = 0;

  if (params.referralsInLast24h >= 10) {
    score += 45;
    flags.push("High 24h referral velocity (10+ signups in 24 hours)");
  } else if (params.referralsInLast24h >= 5) {
    score += 20;
    flags.push("Elevated 24h referral velocity (5+ signups in 24 hours)");
  }

  if (params.totalReferrals >= 3) {
    const reversalRatio =
      params.reversedOrCancelledReferrals / params.totalReferrals;
    if (reversalRatio >= 0.5) {
      score += 40;
      flags.push("High cancellation/refund reversal rate (>= 50%)");
    } else if (reversalRatio >= 0.3) {
      score += 20;
      flags.push("Elevated cancellation/refund reversal rate (>= 30%)");
    }
  }

  if (params.sameDeviceOrPatternHint) {
    score += 15;
    flags.push("Shared contact/address pattern observed — flagged for manual review");
  }

  const clamped = Math.min(100, score);
  return {
    riskScore: clamped,
    flags,
    needsAdminReview: clamped >= 40,
  };
}

// ---------------------------------------------------------------------------
// 9. FINANCIAL ACCOUNTING AGGREGATION (SEPARATED FROM SELLER COMMISSION)
// ---------------------------------------------------------------------------

export type ReferralFinancialReport = {
  totalRewardsCreatedPaise: number;
  pendingLiabilityPaise: number;
  availableLiabilityPaise: number;
  redeemedRewardsPaise: number;
  reversedRewardsPaise: number;
  expiredRewardsPaise: number;
  referralMarketingExpensePaise: number;
  referralAttributedSalesPaise: number;
  netReferralContributionPaise: number;
  // Rupees
  totalRewardsCreatedRupees: number;
  pendingLiabilityRupees: number;
  availableLiabilityRupees: number;
  redeemedRewardsRupees: number;
  reversedRewardsRupees: number;
  expiredRewardsRupees: number;
  referralMarketingExpenseRupees: number;
  referralAttributedSalesRupees: number;
  netReferralContributionRupees: number;
  byCategory: Record<
    ReferrerType,
    {
      referralsCount: number;
      qualifiedOrdersCount: number;
      attributedSalesRupees: number;
      rewardsCreatedRupees: number;
    }
  >;
};

export function computeReferralFinancialReport(params: {
  referrals: ReferralRecord[];
  ledgerEntries: RewardLedgerEntry[];
  nowMs?: number;
}): ReferralFinancialReport {
  const { referrals, ledgerEntries, nowMs = Date.now() } = params;

  let totalRewardsCreatedPaise = 0;
  let pendingLiabilityCreditsPaise = 0;
  let pendingLiabilityDebitsPaise = 0;
  let availableCreditsPaise = 0;
  let redeemedRewardsPaise = 0;
  let reversedRewardsPaise = 0;
  let expiredRewardsPaise = 0;
  let otherDebitsPaise = 0;

  for (const entry of ledgerEntries || []) {
    const amt = Math.max(0, Math.round(Number(entry.amount_paise || 0)));
    if (amt <= 0) continue;

    if (entry.direction === "CREDIT") {
      if (
        (entry.entry_type === "REFERRAL_BONUS" ||
          entry.entry_type === "WELCOME_REWARD" ||
          entry.entry_type === "ADMIN_CREDIT") &&
        !entry.metadata?.released_from_pending
      ) {
        totalRewardsCreatedPaise += amt;
      }

      const expMs = entry.expires_at ? Date.parse(entry.expires_at) : Number.NaN;
      const isExpiredNow =
        entry.status === "AVAILABLE" &&
        Number.isFinite(expMs) &&
        expMs <= nowMs;

      if (entry.status === "PENDING") {
        pendingLiabilityCreditsPaise += amt;
      } else if (entry.status === "AVAILABLE") {
        if (isExpiredNow) {
          expiredRewardsPaise += amt;
        } else {
          availableCreditsPaise += amt;
        }
      } else if (entry.status === "REVERSED" || entry.status === "CANCELLED") {
        reversedRewardsPaise += amt;
      } else if (entry.status === "EXPIRED") {
        expiredRewardsPaise += amt;
      }
    } else if (entry.direction === "DEBIT") {
      if (entry.entry_type === "CHECKOUT_REDEMPTION" && entry.status === "REDEEMED") {
        redeemedRewardsPaise += amt;
      } else if (
        entry.status === "PENDING" &&
        (entry.entry_type === "PARTIAL_REFUND_ADJUSTMENT" ||
          entry.entry_type === "REVERSAL")
      ) {
        pendingLiabilityDebitsPaise += amt;
        if (!entry.metadata?.lifecycle_transition) {
          reversedRewardsPaise += amt;
        }
      } else if (
        entry.entry_type === "PARTIAL_REFUND_ADJUSTMENT" ||
        entry.entry_type === "REVERSAL"
      ) {
        reversedRewardsPaise += amt;
        otherDebitsPaise += amt;
      } else if (entry.entry_type === "EXPIRY") {
        if (!entry.metadata?.expired_ledger_id) {
          expiredRewardsPaise += amt;
          otherDebitsPaise += amt;
        }
      } else if (entry.entry_type === "ADMIN_DEBIT") {
        otherDebitsPaise += amt;
      }
    }
  }

  const pendingLiabilityPaise = Math.max(
    0,
    pendingLiabilityCreditsPaise - pendingLiabilityDebitsPaise
  );
  const availableLiabilityPaise = Math.max(
    0,
    availableCreditsPaise - redeemedRewardsPaise - otherDebitsPaise
  );

  // Platform marketing expense = Redeemed rewards + remaining Available liability
  const referralMarketingExpensePaise =
    redeemedRewardsPaise + availableLiabilityPaise;

  const byCategory: ReferralFinancialReport["byCategory"] = {
    customer: {
      referralsCount: 0,
      qualifiedOrdersCount: 0,
      attributedSalesRupees: 0,
      rewardsCreatedRupees: 0,
    },
    business_partner: {
      referralsCount: 0,
      qualifiedOrdersCount: 0,
      attributedSalesRupees: 0,
      rewardsCreatedRupees: 0,
    },
    retailer: {
      referralsCount: 0,
      qualifiedOrdersCount: 0,
      attributedSalesRupees: 0,
      rewardsCreatedRupees: 0,
    },
  };

  let referralAttributedSalesPaise = 0;

  for (const ref of referrals || []) {
    const bucket = byCategory[ref.referrer_type] || byCategory.customer;
    bucket.referralsCount += 1;

    if (
      ref.first_order_id &&
      ref.status !== "CANCELLED" &&
      ref.status !== "REVERSED"
    ) {
      const orderAmt = Math.max(0, Math.round(Number(ref.first_order_amount_paise || 0)));
      referralAttributedSalesPaise += orderAmt;
      bucket.qualifiedOrdersCount += 1;
      bucket.attributedSalesRupees = roundRupees(
        bucket.attributedSalesRupees + paiseToRupees(orderAmt)
      );
      bucket.rewardsCreatedRupees = roundRupees(
        bucket.rewardsCreatedRupees +
          paiseToRupees(
            Number(ref.reward_amount_paise || 0) +
              Number(ref.welcome_reward_paise || 0)
          )
      );
    }
  }

  const netReferralContributionPaise =
    referralAttributedSalesPaise - referralMarketingExpensePaise;

  return {
    totalRewardsCreatedPaise,
    pendingLiabilityPaise,
    availableLiabilityPaise,
    redeemedRewardsPaise,
    reversedRewardsPaise,
    expiredRewardsPaise,
    referralMarketingExpensePaise,
    referralAttributedSalesPaise,
    netReferralContributionPaise,
    totalRewardsCreatedRupees: paiseToRupees(totalRewardsCreatedPaise),
    pendingLiabilityRupees: paiseToRupees(pendingLiabilityPaise),
    availableLiabilityRupees: paiseToRupees(availableLiabilityPaise),
    redeemedRewardsRupees: paiseToRupees(redeemedRewardsPaise),
    reversedRewardsRupees: paiseToRupees(reversedRewardsPaise),
    expiredRewardsRupees: paiseToRupees(expiredRewardsPaise),
    referralMarketingExpenseRupees: paiseToRupees(referralMarketingExpensePaise),
    referralAttributedSalesRupees: paiseToRupees(referralAttributedSalesPaise),
    netReferralContributionRupees: paiseToRupees(netReferralContributionPaise),
    byCategory,
  };
}
