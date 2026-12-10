/**
 * SWAMY FOODS — Referral Programme & Store Credit Rewards Wallet Service Layer
 *
 * Server-side authoritative orchestration for:
 * - Referral settings (DB-backed, Admin audited)
 * - Unique referral accounts across Customer, Business Partner & Retailer tiers
 * - Immutable referral attribution (self-referral / duplicate / existing-customer blocked)
 * - First eligible paid order -> PENDING reward creation (never redeemable on payment alone)
 * - Delivery timestamp + Admin waiting period -> AVAILABLE release
 * - Full refund, partial refund, cancellation, failed delivery/RTO -> reversal / adjustment
 * - Atomic checkout wallet reservations (PostgreSQL row lock RPC + in-process per-user lock)
 * - Idempotent per-user in-app notifications (UNIQUE idempotency_key)
 * - Financial accounting separation (platform-funded marketing expense, NEVER reduces Seller earnings)
 *
 * Includes `createInMemoryReferralStoreAdapter()` for deterministic automated testing
 * of all 28 business, concurrency, security, and lifecycle scenarios without touching
 * production Supabase.
 */

import { randomUUID } from "node:crypto";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isFeatureEnabled } from "@/lib/feature-controls";
import {
  DEFAULT_REFERRAL_SETTINGS,
  buildReferralShareUrl,
  buildWhatsAppShareUrl,
  calculatePartialRefundRewardAdjustment,
  canReleasePendingReward,
  computeCheckoutRewardRedemption,
  computeEligibilityEndsAt,
  computeReferralFinancialReport,
  computeRewardExpiresAt,
  computeWalletSummaryFromLedger,
  evaluateFirstOrderBonus,
  evaluateReferralFraudRisk,
  generateTransactionCode,
  generateUniqueReferralCode,
  isReferralProgramActiveForType,
  isValidReferralCodeFormat,
  normalizeReferralCode,
  paiseToRupees,
  resolveReferrerBonusPaise,
  rupeesToPaise,
  validateReferralAttribution,
  type OrderLineForReferral,
  type ReferralAccount,
  type ReferralFinancialReport,
  type ReferralRecord,
  type ReferralSettings,
  type ReferralStatus,
  type ReferrerType,
  type RewardLedgerEntry,
  type RewardLedgerEntryType,
  type RewardReservation,
  type RewardStatus,
  type WalletSummary,
} from "@/lib/referrals";

// ---------------------------------------------------------------------------
// TYPES
// ---------------------------------------------------------------------------

export type UserNotificationRecord = {
  id: string;
  user_id: string;
  idempotency_key: string;
  category: string;
  event_type: string;
  title: string;
  message: string;
  action_url: string | null;
  metadata: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
};

export type ReferralProfileBrief = {
  user_id: string;
  role: string;
  full_name: string | null;
  business_name: string | null;
  email?: string | null;
  is_active: boolean;
};

export type ReferralOrderBrief = {
  id: string;
  user_id: string | null;
  order_status: string;
  payment_status: string;
  subtotal: number;
  total_amount: number;
  reward_discount_amount?: number;
  razorpay_order_id?: string | null;
  delivered_at?: string | null;
  created_at?: string | null;
};

export type AuditEventInput = {
  user_id: string | null;
  event_type: string;
  route: string;
  details: Record<string, unknown>;
};

export type AuditEventRow = {
  id: string;
  user_id: string | null;
  event_type: string;
  route: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

export interface ReferralStoreAdapter {
  isMigrationPending(): Promise<boolean>;
  isMasterSwitchEnabled(): Promise<boolean>;
  getSettings(): Promise<{ settings: ReferralSettings; migrationPending: boolean }>;
  saveSettings(
    settings: Partial<ReferralSettings>,
    updatedBy: string
  ): Promise<{ settings: ReferralSettings; migrationPending?: boolean; error?: string }>;

  getProfileBrief(userId: string): Promise<ReferralProfileBrief | null>;
  getProfilesByIds(userIds: string[]): Promise<Map<string, ReferralProfileBrief>>;

  getAccountByUserId(userId: string): Promise<ReferralAccount | null>;
  getAccountByCode(code: string): Promise<ReferralAccount | null>;
  listAllAccounts(): Promise<ReferralAccount[]>;
  insertAccount(
    account: Omit<ReferralAccount, "id" | "created_at" | "updated_at">
  ): Promise<ReferralAccount>;
  updateAccount(
    userId: string,
    patch: Partial<ReferralAccount>
  ): Promise<ReferralAccount | null>;

  getReferralByReferredUserId(referredUserId: string): Promise<ReferralRecord | null>;
  getReferralByFirstOrderId(orderId: string): Promise<ReferralRecord | null>;
  listReferralsByReferrer(referrerUserId: string): Promise<ReferralRecord[]>;
  listPendingReferralsDue(nowIso: string): Promise<ReferralRecord[]>;
  listAllReferrals(): Promise<ReferralRecord[]>;
  insertReferral(
    record: Omit<ReferralRecord, "id" | "created_at" | "updated_at">
  ): Promise<ReferralRecord>;
  updateReferral(
    referralId: string,
    patch: Partial<ReferralRecord>
  ): Promise<ReferralRecord | null>;

  countPriorPaidOrdersForUser(
    userId: string,
    excludeOrderId?: string
  ): Promise<number>;
  getOrderBrief(orderId: string): Promise<ReferralOrderBrief | null>;
  hasFullRefundForOrder(orderId: string): Promise<boolean>;
  markOrderDeliveredAt(orderId: string, deliveredAtIso: string): Promise<void>;

  listLedgerEntriesByUser(userId: string): Promise<RewardLedgerEntry[]>;
  listLedgerEntriesByReferral(referralId: string): Promise<RewardLedgerEntry[]>;
  listLedgerEntriesByOrder(orderId: string): Promise<RewardLedgerEntry[]>;
  listAllLedgerEntries(): Promise<RewardLedgerEntry[]>;
  insertLedgerEntry(
    entry: Omit<RewardLedgerEntry, "id" | "created_at" | "updated_at">
  ): Promise<{ entry: RewardLedgerEntry | null; duplicate: boolean }>;
  updateLedgerEntry(
    entryId: string,
    patch: Partial<RewardLedgerEntry>
  ): Promise<RewardLedgerEntry | null>;
  getReferrerMonthlyEarnedPaise(
    referrerUserId: string,
    monthStartIso: string
  ): Promise<number>;

  listActiveReservationsByUser(userId: string, nowIso: string): Promise<RewardReservation[]>;
  getReservationByRazorpayOrderId(razorpayOrderId: string): Promise<RewardReservation | null>;
  reserveBalanceAtomic(params: {
    userId: string;
    razorpayOrderId: string;
    amountPaise: number;
    ttlMinutes: number;
    nowIso: string;
  }): Promise<{
    success: boolean;
    duplicate?: boolean;
    reservationId?: string;
    reservedPaise?: number;
    remainingSpendablePaise?: number;
    spendablePaise?: number;
    error?: string;
  }>;
  confirmReservationAtomic(params: {
    razorpayOrderId: string;
    orderId: string;
    nowIso: string;
  }): Promise<{
    success: boolean;
    duplicate?: boolean;
    noReservation?: boolean;
    reservedPaise: number;
    userId?: string;
    error?: string;
  }>;
  releaseReservationAtomic(params: {
    razorpayOrderId: string;
    reason: string;
    nowIso: string;
  }): Promise<{
    success: boolean;
    released: boolean;
    reservedPaise?: number;
    userId?: string;
  }>;

  listNotificationsByUser(userId: string, limit?: number): Promise<UserNotificationRecord[]>;
  insertNotificationIdempotent(
    notif: Omit<UserNotificationRecord, "id" | "is_read" | "read_at" | "created_at">
  ): Promise<{ created: boolean; notification?: UserNotificationRecord }>;
  markNotificationsRead(userId: string, notificationIds?: string[]): Promise<number>;

  recordAuditEvent(event: AuditEventInput): Promise<void>;
  listReferralAuditEvents(limit?: number): Promise<AuditEventRow[]>;
}

// ---------------------------------------------------------------------------
// QUOTE META ENCODING (KEEPS RAZORPAY NOTES AT <= 15 KEYS)
// ---------------------------------------------------------------------------

export function appendRewardPaiseToQuoteMeta(
  quoteMeta: string,
  rewardPaise: number
): string {
  const safePaise = Math.max(0, Math.round(Number(rewardPaise || 0)));
  const cleaned = String(quoteMeta || "")
    .replace(/\|?rw=\d+/g, "")
    .replace(/\|+$/g, "");
  if (safePaise <= 0) return cleaned.slice(0, 250);
  const appended = cleaned ? `${cleaned}|rw=${safePaise}` : `rw=${safePaise}`;
  return appended.slice(0, 250);
}

export function parseRewardPaiseFromQuoteMeta(quoteMeta: unknown): number {
  if (typeof quoteMeta !== "string" || !quoteMeta.trim()) return 0;
  const match = quoteMeta.match(/(?:^|\|)rw=(\d+)(?:\||$)/);
  if (!match) return 0;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
}

// ---------------------------------------------------------------------------
// PER-USER IN-PROCESS MUTEX (EXTRA CONCURRENCY PROTECTION)
// ---------------------------------------------------------------------------

const userMutexChains = new Map<string, Promise<unknown>>();

async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = userMutexChains.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  userMutexChains.set(userId, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userMutexChains.get(userId) === chained) {
      userMutexChains.delete(userId);
    }
  }
}

// ---------------------------------------------------------------------------
// HELPERS
// ---------------------------------------------------------------------------

function isMissingReferralTableError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42883" ||
    (msg.includes("sf_referral") &&
      (msg.includes("does not exist") || msg.includes("could not find"))) ||
    (msg.includes("sf_reward_") &&
      (msg.includes("does not exist") || msg.includes("could not find"))) ||
    (msg.includes("sf_user_notifications") &&
      (msg.includes("does not exist") || msg.includes("could not find")))
  );
}

function normalizeSettingsRow(
  row: Record<string, unknown> | null | undefined
): ReferralSettings {
  if (!row) return { ...DEFAULT_REFERRAL_SETTINGS };
  return {
    id: "default",
    customer_referral_enabled:
      typeof row.customer_referral_enabled === "boolean"
        ? row.customer_referral_enabled
        : DEFAULT_REFERRAL_SETTINGS.customer_referral_enabled,
    partner_referral_enabled:
      typeof row.partner_referral_enabled === "boolean"
        ? row.partner_referral_enabled
        : DEFAULT_REFERRAL_SETTINGS.partner_referral_enabled,
    retailer_referral_enabled:
      typeof row.retailer_referral_enabled === "boolean"
        ? row.retailer_referral_enabled
        : DEFAULT_REFERRAL_SETTINGS.retailer_referral_enabled,
    referrer_bonus_paise: Number.isFinite(Number(row.referrer_bonus_paise))
      ? Math.max(0, Math.round(Number(row.referrer_bonus_paise)))
      : DEFAULT_REFERRAL_SETTINGS.referrer_bonus_paise,
    partner_referrer_bonus_paise:
      row.partner_referrer_bonus_paise === null ||
      row.partner_referrer_bonus_paise === undefined
        ? null
        : Math.max(0, Math.round(Number(row.partner_referrer_bonus_paise))),
    retailer_referrer_bonus_paise:
      row.retailer_referrer_bonus_paise === null ||
      row.retailer_referrer_bonus_paise === undefined
        ? null
        : Math.max(0, Math.round(Number(row.retailer_referrer_bonus_paise))),
    welcome_discount_paise: Number.isFinite(Number(row.welcome_discount_paise))
      ? Math.max(0, Math.round(Number(row.welcome_discount_paise)))
      : DEFAULT_REFERRAL_SETTINGS.welcome_discount_paise,
    min_first_order_paise: Number.isFinite(Number(row.min_first_order_paise))
      ? Math.max(0, Math.round(Number(row.min_first_order_paise)))
      : DEFAULT_REFERRAL_SETTINGS.min_first_order_paise,
    max_referral_reward_paise: Number.isFinite(Number(row.max_referral_reward_paise))
      ? Math.max(0, Math.round(Number(row.max_referral_reward_paise)))
      : DEFAULT_REFERRAL_SETTINGS.max_referral_reward_paise,
    monthly_referral_reward_limit_paise: Number.isFinite(
      Number(row.monthly_referral_reward_limit_paise)
    )
      ? Math.max(0, Math.round(Number(row.monthly_referral_reward_limit_paise)))
      : DEFAULT_REFERRAL_SETTINGS.monthly_referral_reward_limit_paise,
    reward_release_waiting_days: Number.isFinite(
      Number(row.reward_release_waiting_days)
    )
      ? Math.max(0, Math.min(90, Math.floor(Number(row.reward_release_waiting_days))))
      : DEFAULT_REFERRAL_SETTINGS.reward_release_waiting_days,
    reward_expiry_days: Number.isFinite(Number(row.reward_expiry_days))
      ? Math.max(1, Math.min(730, Math.floor(Number(row.reward_expiry_days))))
      : DEFAULT_REFERRAL_SETTINGS.reward_expiry_days,
    max_redemption_per_order_paise: Number.isFinite(
      Number(row.max_redemption_per_order_paise)
    )
      ? Math.max(0, Math.round(Number(row.max_redemption_per_order_paise)))
      : DEFAULT_REFERRAL_SETTINGS.max_redemption_per_order_paise,
    max_redemption_pct_of_order: Number.isFinite(
      Number(row.max_redemption_pct_of_order)
    )
      ? Math.max(0, Math.min(100, Number(row.max_redemption_pct_of_order)))
      : DEFAULT_REFERRAL_SETTINGS.max_redemption_pct_of_order,
    eligible_categories: Array.isArray(row.eligible_categories)
      ? row.eligible_categories.map((v) => String(v).trim()).filter(Boolean)
      : [],
    program_starts_at:
      typeof row.program_starts_at === "string" && row.program_starts_at.trim()
        ? row.program_starts_at
        : null,
    program_ends_at:
      typeof row.program_ends_at === "string" && row.program_ends_at.trim()
        ? row.program_ends_at
        : null,
    updated_by: typeof row.updated_by === "string" ? row.updated_by : null,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

export function resolveUserReferrerType(
  profile: Pick<ReferralProfileBrief, "role" | "business_name"> | null,
  requestedMode?: ReferrerType
): ReferrerType {
  const role = String(profile?.role || "").trim().toLowerCase();
  if (role === "business_partner") return "business_partner";
  if (role === "retailer") return "retailer";
  if (requestedMode === "retailer") return "retailer";
  if (profile?.business_name && profile.business_name.trim().length > 0 && role === "retail") {
    return "retailer";
  }
  return "customer";
}

function maskPublicDisplayName(profile: ReferralProfileBrief | null, type: ReferrerType): string {
  if (!profile) {
    return type === "business_partner"
      ? "SWAMY FOODS Partner"
      : type === "retailer"
        ? "SWAMY FOODS Retailer"
        : "SWAMY FOODS Member";
  }
  if ((type === "business_partner" || type === "retailer") && profile.business_name?.trim()) {
    return profile.business_name.trim().slice(0, 60);
  }
  const full = (profile.full_name || "").trim();
  if (!full) return "SWAMY FOODS Member";
  const parts = full.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 24);
  return `${parts[0].slice(0, 20)} ${parts[parts.length - 1][0]?.toUpperCase() || ""}.`;
}

function getMonthStartIso(nowMs: number): string {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0)).toISOString();
}

// ---------------------------------------------------------------------------
// SUPABASE PRODUCTION ADAPTER
// ---------------------------------------------------------------------------

export function createSupabaseReferralStoreAdapter(): ReferralStoreAdapter {
  return {
    async isMigrationPending() {
      if (!isSupabaseAdminConfigured) return true;
      const { error } = await supabaseAdmin
        .from("sf_referral_settings")
        .select("id")
        .eq("id", "default")
        .maybeSingle();
      return isMissingReferralTableError(error);
    },

    async isMasterSwitchEnabled() {
      return isFeatureEnabled("referral_program_enabled");
    },

    async getSettings() {
      if (!isSupabaseAdminConfigured) {
        return { settings: { ...DEFAULT_REFERRAL_SETTINGS }, migrationPending: true };
      }
      const { data, error } = await supabaseAdmin
        .from("sf_referral_settings")
        .select("*")
        .eq("id", "default")
        .maybeSingle();

      if (error) {
        if (isMissingReferralTableError(error)) {
          return { settings: { ...DEFAULT_REFERRAL_SETTINGS }, migrationPending: true };
        }
        console.error("[REFERRALS] Failed to load settings:", error.message);
        return { settings: { ...DEFAULT_REFERRAL_SETTINGS }, migrationPending: false };
      }
      return {
        settings: normalizeSettingsRow(data as Record<string, unknown> | null),
        migrationPending: false,
      };
    },

    async saveSettings(patch, updatedBy) {
      if (!isSupabaseAdminConfigured) {
        return {
          settings: { ...DEFAULT_REFERRAL_SETTINGS },
          migrationPending: true,
          error: "Database service credentials are not configured.",
        };
      }
      const nowIso = new Date().toISOString();
      const payload = {
        id: "default",
        ...patch,
        updated_by: updatedBy,
        updated_at: nowIso,
      };
      const { data, error } = await supabaseAdmin
        .from("sf_referral_settings")
        .upsert(payload, { onConflict: "id" })
        .select("*")
        .single();

      if (error) {
        if (isMissingReferralTableError(error)) {
          return {
            settings: { ...DEFAULT_REFERRAL_SETTINGS },
            migrationPending: true,
            error:
              "Referral database tables are not yet installed. Apply database/migrations/20261201_referral_programme_rewards_wallet.sql in Supabase SQL Editor.",
          };
        }
        return {
          settings: { ...DEFAULT_REFERRAL_SETTINGS },
          error: error.message || "Failed to save referral settings.",
        };
      }

      return { settings: normalizeSettingsRow(data as Record<string, unknown>) };
    },

    async getProfileBrief(userId) {
      if (!isSupabaseAdminConfigured) return null;
      const { data, error } = await supabaseAdmin
        .from("sf_profiles")
        .select("user_id, role, full_name, business_name, is_active")
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return null;
      return {
        user_id: String(data.user_id),
        role: String(data.role || "retail"),
        full_name: typeof data.full_name === "string" ? data.full_name : null,
        business_name:
          typeof data.business_name === "string" ? data.business_name : null,
        is_active: data.is_active !== false,
      };
    },

    async getProfilesByIds(userIds) {
      const map = new Map<string, ReferralProfileBrief>();
      const unique = Array.from(new Set(userIds.filter(Boolean)));
      if (!isSupabaseAdminConfigured || unique.length === 0) return map;

      const { data } = await supabaseAdmin
        .from("sf_profiles")
        .select("user_id, role, full_name, business_name, is_active")
        .in("user_id", unique);

      for (const row of data || []) {
        map.set(String(row.user_id), {
          user_id: String(row.user_id),
          role: String(row.role || "retail"),
          full_name: typeof row.full_name === "string" ? row.full_name : null,
          business_name:
            typeof row.business_name === "string" ? row.business_name : null,
          is_active: row.is_active !== false,
        });
      }
      return map;
    },

    async getAccountByUserId(userId) {
      if (!isSupabaseAdminConfigured) return null;
      const { data, error } = await supabaseAdmin
        .from("sf_referral_accounts")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return null;
      return data as ReferralAccount;
    },

    async getAccountByCode(code) {
      if (!isSupabaseAdminConfigured) return null;
      const clean = normalizeReferralCode(code);
      if (!clean) return null;
      const { data, error } = await supabaseAdmin
        .from("sf_referral_accounts")
        .select("*")
        .ilike("referral_code", clean)
        .maybeSingle();
      if (error || !data) return null;
      return data as ReferralAccount;
    },

    async listAllAccounts() {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_referral_accounts")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error || !data) return [];
      return data as ReferralAccount[];
    },

    async insertAccount(account) {
      const { data, error } = await supabaseAdmin
        .from("sf_referral_accounts")
        .insert(account)
        .select("*")
        .single();
      if (error || !data) {
        throw new Error(error?.message || "Failed to create referral account.");
      }
      return data as ReferralAccount;
    },

    async updateAccount(userId, patch) {
      const { data, error } = await supabaseAdmin
        .from("sf_referral_accounts")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("user_id", userId)
        .select("*")
        .maybeSingle();
      if (error || !data) return null;
      return data as ReferralAccount;
    },

    async getReferralByReferredUserId(referredUserId) {
      if (!isSupabaseAdminConfigured) return null;
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .select("*")
        .eq("referred_user_id", referredUserId)
        .maybeSingle();
      if (error || !data) return null;
      return data as ReferralRecord;
    },

    async getReferralByFirstOrderId(orderId) {
      if (!isSupabaseAdminConfigured) return null;
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .select("*")
        .eq("first_order_id", orderId)
        .maybeSingle();
      if (error || !data) return null;
      return data as ReferralRecord;
    },

    async listReferralsByReferrer(referrerUserId) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .select("*")
        .eq("referrer_user_id", referrerUserId)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error || !data) return [];
      return data as ReferralRecord[];
    },

    async listPendingReferralsDue(nowIso) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .select("*")
        .eq("status", "PENDING")
        .not("eligibility_ends_at", "is", null)
        .lte("eligibility_ends_at", nowIso)
        .order("eligibility_ends_at", { ascending: true })
        .limit(200);
      if (error || !data) return [];
      return data as ReferralRecord[];
    },

    async listAllReferrals() {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error || !data) return [];
      return data as ReferralRecord[];
    },

    async insertReferral(record) {
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .insert(record)
        .select("*")
        .single();
      if (error || !data) {
        throw new Error(error?.message || "Failed to record referral attribution.");
      }
      return data as ReferralRecord;
    },

    async updateReferral(referralId, patch) {
      const { data, error } = await supabaseAdmin
        .from("sf_referrals")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", referralId)
        .select("*")
        .maybeSingle();
      if (error || !data) return null;
      return data as ReferralRecord;
    },

    async countPriorPaidOrdersForUser(userId, excludeOrderId) {
      if (!isSupabaseAdminConfigured) return 0;
      let query = supabaseAdmin
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .in("payment_status", ["paid", "partially_refunded"]);
      if (excludeOrderId) {
        query = query.neq("id", excludeOrderId);
      }
      const { count } = await query;
      return Number(count || 0);
    },

    async getOrderBrief(orderId) {
      if (!isSupabaseAdminConfigured) return null;
      const { data, error } = await supabaseAdmin
        .from("orders")
        .select(
          "id, user_id, order_status, payment_status, subtotal, total_amount, reward_discount_amount, razorpay_order_id, delivered_at, created_at"
        )
        .eq("id", orderId)
        .maybeSingle();
      if (error || !data) {
        // Fallback select if optional columns aren't added yet
        const fallback = await supabaseAdmin
          .from("orders")
          .select(
            "id, user_id, order_status, payment_status, subtotal, total_amount, razorpay_order_id, created_at"
          )
          .eq("id", orderId)
          .maybeSingle();
        if (fallback.error || !fallback.data) return null;
        return {
          id: String(fallback.data.id),
          user_id: fallback.data.user_id ? String(fallback.data.user_id) : null,
          order_status: String(fallback.data.order_status || ""),
          payment_status: String(fallback.data.payment_status || ""),
          subtotal: Number(fallback.data.subtotal || 0),
          total_amount: Number(fallback.data.total_amount || 0),
          reward_discount_amount: 0,
          razorpay_order_id:
            typeof fallback.data.razorpay_order_id === "string"
              ? fallback.data.razorpay_order_id
              : null,
          delivered_at: null,
          created_at:
            typeof fallback.data.created_at === "string"
              ? fallback.data.created_at
              : null,
        };
      }
      return {
        id: String(data.id),
        user_id: data.user_id ? String(data.user_id) : null,
        order_status: String(data.order_status || ""),
        payment_status: String(data.payment_status || ""),
        subtotal: Number(data.subtotal || 0),
        total_amount: Number(data.total_amount || 0),
        reward_discount_amount: Number(data.reward_discount_amount || 0),
        razorpay_order_id:
          typeof data.razorpay_order_id === "string" ? data.razorpay_order_id : null,
        delivered_at:
          typeof data.delivered_at === "string" ? data.delivered_at : null,
        created_at: typeof data.created_at === "string" ? data.created_at : null,
      };
    },

    async hasFullRefundForOrder(orderId) {
      if (!isSupabaseAdminConfigured) return false;
      const { data } = await supabaseAdmin
        .from("orders")
        .select("payment_status, order_status")
        .eq("id", orderId)
        .maybeSingle();
      if (!data) return false;
      const pay = String(data.payment_status || "").toLowerCase();
      const ord = String(data.order_status || "").toLowerCase();
      return pay === "refunded" || ord === "cancelled" || ord === "rto";
    },

    async markOrderDeliveredAt(orderId, deliveredAtIso) {
      if (!isSupabaseAdminConfigured) return;
      try {
        await supabaseAdmin
          .from("orders")
          .update({ delivered_at: deliveredAtIso })
          .eq("id", orderId)
          .is("delivered_at", null);
      } catch {
        // Optional additive column; do not crash if migration not yet applied
      }
    },

    async listLedgerEntriesByUser(userId) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_reward_ledger")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error || !data) return [];
      return data as RewardLedgerEntry[];
    },

    async listLedgerEntriesByReferral(referralId) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_reward_ledger")
        .select("*")
        .eq("referral_id", referralId)
        .order("created_at", { ascending: true });
      if (error || !data) return [];
      return data as RewardLedgerEntry[];
    },

    async listLedgerEntriesByOrder(orderId) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_reward_ledger")
        .select("*")
        .eq("order_id", orderId)
        .order("created_at", { ascending: true });
      if (error || !data) return [];
      return data as RewardLedgerEntry[];
    },

    async listAllLedgerEntries() {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_reward_ledger")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error || !data) return [];
      return data as RewardLedgerEntry[];
    },

    async insertLedgerEntry(entry) {
      const { data, error } = await supabaseAdmin
        .from("sf_reward_ledger")
        .insert(entry)
        .select("*")
        .single();

      if (error) {
        if (error.code === "23505") {
          return { entry: null, duplicate: true };
        }
        throw new Error(error.message || "Failed to insert reward ledger entry.");
      }
      return { entry: data as RewardLedgerEntry, duplicate: false };
    },

    async updateLedgerEntry(_entryId, _patch) {
      throw new Error(
        "sf_reward_ledger is strictly immutable (append-only); UPDATE operations are forbidden. Append a new reversal or adjustment ledger entry instead."
      );
    },

    async getReferrerMonthlyEarnedPaise(referrerUserId, monthStartIso) {
      if (!isSupabaseAdminConfigured) return 0;
      const { data, error } = await supabaseAdmin
        .from("sf_reward_ledger")
        .select("amount_paise, status, metadata")
        .eq("user_id", referrerUserId)
        .eq("entry_type", "REFERRAL_BONUS")
        .eq("direction", "CREDIT")
        .in("status", ["PENDING", "AVAILABLE"])
        .gte("created_at", monthStartIso);
      if (error || !data) return 0;
      return data
        .filter((row) => !(row.metadata as Record<string, unknown> | null)?.released_from_pending)
        .reduce((sum, row) => sum + Math.max(0, Number(row.amount_paise || 0)), 0);
    },

    async listActiveReservationsByUser(userId, nowIso) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_reward_reservations")
        .select("*")
        .eq("user_id", userId)
        .eq("status", "RESERVED")
        .gt("expires_at", nowIso);
      if (error || !data) return [];
      return data as RewardReservation[];
    },

    async getReservationByRazorpayOrderId(razorpayOrderId) {
      if (!isSupabaseAdminConfigured) return null;
      const { data, error } = await supabaseAdmin
        .from("sf_reward_reservations")
        .select("*")
        .eq("razorpay_order_id", razorpayOrderId)
        .maybeSingle();
      if (error || !data) return null;
      return data as RewardReservation;
    },

    async reserveBalanceAtomic({ userId, razorpayOrderId, amountPaise, ttlMinutes }) {
      const { data, error } = await supabaseAdmin.rpc("sf_reserve_reward_balance", {
        p_user_id: userId,
        p_razorpay_order_id: razorpayOrderId,
        p_amount_paise: amountPaise,
        p_ttl_minutes: ttlMinutes,
      });

      if (error) {
        return {
          success: false,
          error: isMissingReferralTableError(error)
            ? "Referral wallet database migration has not been applied yet."
            : error.message || "Failed to reserve rewards balance.",
        };
      }

      const res = (data || {}) as Record<string, unknown>;
      return {
        success: res.success === true,
        duplicate: res.duplicate === true,
        reservationId:
          typeof res.reservation_id === "string" ? res.reservation_id : undefined,
        reservedPaise: Number(res.reserved_paise || 0),
        remainingSpendablePaise: Number(res.remaining_spendable_paise || 0),
        spendablePaise: Number(res.spendable_paise || 0),
        error: typeof res.error === "string" ? res.error : undefined,
      };
    },

    async confirmReservationAtomic({ razorpayOrderId, orderId }) {
      const { data, error } = await supabaseAdmin.rpc("sf_confirm_reward_reservation", {
        p_razorpay_order_id: razorpayOrderId,
        p_order_id: orderId,
      });

      if (error) {
        if (isMissingReferralTableError(error)) {
          return { success: true, noReservation: true, reservedPaise: 0 };
        }
        return {
          success: false,
          reservedPaise: 0,
          error: error.message || "Failed to confirm reward reservation.",
        };
      }

      const res = (data || {}) as Record<string, unknown>;
      return {
        success: res.success === true,
        duplicate: res.duplicate === true,
        noReservation: res.no_reservation === true,
        reservedPaise: Number(res.reserved_paise || 0),
        userId: typeof res.user_id === "string" ? res.user_id : undefined,
        error: typeof res.error === "string" ? res.error : undefined,
      };
    },

    async releaseReservationAtomic({ razorpayOrderId, reason }) {
      const { data, error } = await supabaseAdmin.rpc("sf_release_reward_reservation", {
        p_razorpay_order_id: razorpayOrderId,
        p_reason: reason,
      });
      if (error) {
        return { success: false, released: false };
      }
      const res = (data || {}) as Record<string, unknown>;
      return {
        success: res.success === true,
        released: res.released === true,
        reservedPaise: Number(res.reserved_paise || 0),
        userId: typeof res.user_id === "string" ? res.user_id : undefined,
      };
    },

    async listNotificationsByUser(userId, limit = 30) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_user_notifications")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error || !data) return [];
      return data as UserNotificationRecord[];
    },

    async insertNotificationIdempotent(notif) {
      if (!isSupabaseAdminConfigured) return { created: false };
      const { data, error } = await supabaseAdmin
        .from("sf_user_notifications")
        .insert(notif)
        .select("*")
        .single();
      if (error) {
        if (error.code === "23505" || isMissingReferralTableError(error)) {
          return { created: false };
        }
        return { created: false };
      }
      return { created: true, notification: data as UserNotificationRecord };
    },

    async markNotificationsRead(userId, notificationIds) {
      if (!isSupabaseAdminConfigured) return 0;
      let query = supabaseAdmin
        .from("sf_user_notifications")
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("is_read", false);
      if (notificationIds && notificationIds.length > 0) {
        query = query.in("id", notificationIds);
      }
      const { data } = await query.select("id");
      return Array.isArray(data) ? data.length : 0;
    },

    async recordAuditEvent(event) {
      if (!isSupabaseAdminConfigured) return;
      try {
        await supabaseAdmin.from("sf_audit_events").insert({
          user_id: event.user_id,
          event_type: event.event_type,
          route: event.route,
          details: event.details,
        });
      } catch {
        // Never crash caller on best-effort audit write
      }
    },

    async listReferralAuditEvents(limit = 50) {
      if (!isSupabaseAdminConfigured) return [];
      const { data, error } = await supabaseAdmin
        .from("sf_audit_events")
        .select("id, user_id, event_type, route, details, created_at")
        .in("event_type", [
          "referral_settings_updated",
          "referral_account_suspended",
          "referral_account_unsuspended",
          "referral_manual_adjustment",
          "referral_lifecycle_sweep",
        ])
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error || !data) return [];
      return data as AuditEventRow[];
    },
  };
}

// ---------------------------------------------------------------------------
// IN-MEMORY DETERMINISTIC TEST ADAPTER (FOR ALL 28 AUTOMATED TEST SCENARIOS)
// ---------------------------------------------------------------------------

export interface InMemoryReferralState {
  masterSwitchEnabled: boolean;
  settings: ReferralSettings;
  profiles: Map<string, ReferralProfileBrief>;
  accounts: Map<string, ReferralAccount>;
  referrals: Map<string, ReferralRecord>;
  ledger: RewardLedgerEntry[];
  reservations: Map<string, RewardReservation>;
  orders: Map<string, ReferralOrderBrief>;
  notifications: UserNotificationRecord[];
  auditEvents: AuditEventRow[];
}

export function createInMemoryReferralStoreAdapter(initial?: {
  masterSwitchEnabled?: boolean;
  settings?: Partial<ReferralSettings>;
}): { adapter: ReferralStoreAdapter; state: InMemoryReferralState } {
  const state: InMemoryReferralState = {
    masterSwitchEnabled: initial?.masterSwitchEnabled ?? true,
    settings: { ...DEFAULT_REFERRAL_SETTINGS, ...(initial?.settings || {}) },
    profiles: new Map(),
    accounts: new Map(),
    referrals: new Map(),
    ledger: [],
    reservations: new Map(),
    orders: new Map(),
    notifications: [],
    auditEvents: [],
  };

  const adapter: ReferralStoreAdapter = {
    async isMigrationPending() {
      return false;
    },
    async isMasterSwitchEnabled() {
      return state.masterSwitchEnabled;
    },
    async getSettings() {
      return { settings: { ...state.settings }, migrationPending: false };
    },
    async saveSettings(patch, updatedBy) {
      state.settings = normalizeSettingsRow({
        ...state.settings,
        ...patch,
        updated_by: updatedBy,
        updated_at: new Date().toISOString(),
      });
      return { settings: { ...state.settings } };
    },
    async getProfileBrief(userId) {
      return state.profiles.get(userId) || null;
    },
    async getProfilesByIds(userIds) {
      const m = new Map<string, ReferralProfileBrief>();
      for (const id of userIds) {
        const p = state.profiles.get(id);
        if (p) m.set(id, p);
      }
      return m;
    },
    async getAccountByUserId(userId) {
      return state.accounts.get(userId) || null;
    },
    async getAccountByCode(code) {
      const clean = normalizeReferralCode(code);
      for (const acc of state.accounts.values()) {
        if (acc.referral_code.toUpperCase() === clean) return acc;
      }
      return null;
    },
    async listAllAccounts() {
      return Array.from(state.accounts.values());
    },
    async insertAccount(account) {
      const now = new Date().toISOString();
      const created: ReferralAccount = {
        ...account,
        id: randomUUID(),
        created_at: now,
        updated_at: now,
      };
      state.accounts.set(account.user_id, created);
      return created;
    },
    async updateAccount(userId, patch) {
      const cur = state.accounts.get(userId);
      if (!cur) return null;
      const next: ReferralAccount = {
        ...cur,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      state.accounts.set(userId, next);
      return next;
    },
    async getReferralByReferredUserId(referredUserId) {
      for (const r of state.referrals.values()) {
        if (r.referred_user_id === referredUserId) return r;
      }
      return null;
    },
    async getReferralByFirstOrderId(orderId) {
      for (const r of state.referrals.values()) {
        if (r.first_order_id === orderId) return r;
      }
      return null;
    },
    async listReferralsByReferrer(referrerUserId) {
      return Array.from(state.referrals.values()).filter(
        (r) => r.referrer_user_id === referrerUserId
      );
    },
    async listPendingReferralsDue(nowIso) {
      const nowMs = Date.parse(nowIso);
      return Array.from(state.referrals.values()).filter(
        (r) =>
          r.status === "PENDING" &&
          r.eligibility_ends_at !== null &&
          Date.parse(r.eligibility_ends_at) <= nowMs
      );
    },
    async listAllReferrals() {
      return Array.from(state.referrals.values());
    },
    async insertReferral(record) {
      if (record.referrer_user_id === record.referred_user_id) {
        throw new Error("Self-referral constraint violation");
      }
      for (const existing of state.referrals.values()) {
        if (existing.referred_user_id === record.referred_user_id) {
          throw new Error("Duplicate referred_user_id constraint violation");
        }
      }
      const now = new Date().toISOString();
      const created: ReferralRecord = {
        ...record,
        id: randomUUID(),
        created_at: now,
        updated_at: now,
      };
      state.referrals.set(created.id, created);
      return created;
    },
    async updateReferral(referralId, patch) {
      const cur = state.referrals.get(referralId);
      if (!cur) return null;
      const next: ReferralRecord = {
        ...cur,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      state.referrals.set(referralId, next);
      return next;
    },
    async countPriorPaidOrdersForUser(userId, excludeOrderId) {
      let count = 0;
      for (const ord of state.orders.values()) {
        if (ord.user_id !== userId) continue;
        if (excludeOrderId && ord.id === excludeOrderId) continue;
        const ps = ord.payment_status.toLowerCase();
        if (ps === "paid" || ps === "partially_refunded") count += 1;
      }
      return count;
    },
    async getOrderBrief(orderId) {
      return state.orders.get(orderId) || null;
    },
    async hasFullRefundForOrder(orderId) {
      const ord = state.orders.get(orderId);
      if (!ord) return false;
      const pay = ord.payment_status.toLowerCase();
      const st = ord.order_status.toLowerCase();
      return pay === "refunded" || st === "cancelled" || st === "rto";
    },
    async markOrderDeliveredAt(orderId, deliveredAtIso) {
      const ord = state.orders.get(orderId);
      if (ord && !ord.delivered_at) {
        ord.delivered_at = deliveredAtIso;
      }
    },
    async listLedgerEntriesByUser(userId) {
      return state.ledger
        .filter((e) => e.user_id === userId)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    },
    async listLedgerEntriesByReferral(referralId) {
      return state.ledger.filter((e) => e.referral_id === referralId);
    },
    async listLedgerEntriesByOrder(orderId) {
      return state.ledger.filter((e) => e.order_id === orderId);
    },
    async listAllLedgerEntries() {
      return [...state.ledger].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
      );
    },
    async insertLedgerEntry(entry) {
      if (state.ledger.some((e) => e.idempotency_key === entry.idempotency_key)) {
        return { entry: null, duplicate: true };
      }
      const now = new Date().toISOString();
      const created: RewardLedgerEntry = {
        ...entry,
        id: randomUUID(),
        amount_rupees: paiseToRupees(entry.amount_paise),
        created_at: now,
        updated_at: now,
      };
      state.ledger.push(created);
      return { entry: created, duplicate: false };
    },
    async updateLedgerEntry(_entryId, _patch) {
      throw new Error(
        "sf_reward_ledger is strictly immutable (append-only); UPDATE operations are forbidden."
      );
    },
    async getReferrerMonthlyEarnedPaise(referrerUserId, monthStartIso) {
      const cutoff = Date.parse(monthStartIso);
      return state.ledger
        .filter(
          (e) =>
            e.user_id === referrerUserId &&
            e.entry_type === "REFERRAL_BONUS" &&
            e.direction === "CREDIT" &&
            (e.status === "PENDING" || e.status === "AVAILABLE") &&
            !e.metadata?.released_from_pending &&
            Date.parse(e.created_at) >= cutoff
        )
        .reduce((sum, e) => sum + e.amount_paise, 0);
    },
    async listActiveReservationsByUser(userId, nowIso) {
      const nowMs = Date.parse(nowIso);
      return Array.from(state.reservations.values()).filter(
        (r) =>
          r.user_id === userId &&
          r.status === "RESERVED" &&
          Date.parse(r.expires_at) > nowMs
      );
    },
    async getReservationByRazorpayOrderId(razorpayOrderId) {
      return state.reservations.get(razorpayOrderId) || null;
    },
    async reserveBalanceAtomic({ userId, razorpayOrderId, amountPaise, ttlMinutes, nowIso }) {
      const account = state.accounts.get(userId);
      if (!account) {
        return { success: false, error: "No referral rewards wallet found for this account." };
      }
      if (account.is_suspended) {
        return { success: false, error: "Your rewards wallet is currently suspended for review." };
      }
      const existing = state.reservations.get(razorpayOrderId);
      if (existing) {
        if (
          (existing.status === "RESERVED" || existing.status === "CONFIRMED") &&
          existing.reserved_paise === amountPaise
        ) {
          return {
            success: true,
            duplicate: true,
            reservationId: existing.id,
            reservedPaise: existing.reserved_paise,
          };
        }
        return {
          success: false,
          error: "A conflicting reward reservation already exists for this checkout order.",
        };
      }

      const nowMs = Date.parse(nowIso);
      for (const r of state.reservations.values()) {
        if (r.user_id === userId && r.status === "RESERVED" && Date.parse(r.expires_at) <= nowMs) {
          r.status = "EXPIRED";
          r.released_at = nowIso;
          r.release_reason = "Checkout reservation expired";
        }
      }

      const summary = computeWalletSummaryFromLedger({
        entries: state.ledger.filter((e) => e.user_id === userId),
        reservations: Array.from(state.reservations.values()).filter(
          (r) => r.user_id === userId
        ),
        nowMs,
      });

      if (amountPaise > summary.spendableAvailablePaise) {
        return {
          success: false,
          error: "Insufficient available rewards balance.",
          spendablePaise: summary.spendableAvailablePaise,
        };
      }

      const res: RewardReservation = {
        id: randomUUID(),
        user_id: userId,
        razorpay_order_id: razorpayOrderId,
        order_id: null,
        reserved_paise: amountPaise,
        status: "RESERVED",
        expires_at: new Date(nowMs + ttlMinutes * 60_000).toISOString(),
        created_at: nowIso,
      };
      state.reservations.set(razorpayOrderId, res);
      return {
        success: true,
        duplicate: false,
        reservationId: res.id,
        reservedPaise: amountPaise,
        remainingSpendablePaise: Math.max(0, summary.spendableAvailablePaise - amountPaise),
      };
    },
    async confirmReservationAtomic({ razorpayOrderId, orderId, nowIso }) {
      const res = state.reservations.get(razorpayOrderId);
      if (!res) return { success: true, noReservation: true, reservedPaise: 0 };
      if (res.status === "CONFIRMED") {
        return {
          success: true,
          duplicate: true,
          reservedPaise: res.reserved_paise,
          userId: res.user_id,
        };
      }
      if (res.status === "RELEASED" || res.status === "EXPIRED") {
        return {
          success: false,
          reservedPaise: 0,
          error: "Reward reservation was already released or expired.",
        };
      }
      res.status = "CONFIRMED";
      res.order_id = orderId;
      res.confirmed_at = nowIso;

      const { duplicate } = await adapter.insertLedgerEntry({
        transaction_code: generateTransactionCode("RDM"),
        idempotency_key: `redeem:${razorpayOrderId}`,
        user_id: res.user_id,
        referral_id: null,
        referrer_user_id: null,
        referred_user_id: null,
        order_id: orderId,
        razorpay_order_id: razorpayOrderId,
        entry_type: "CHECKOUT_REDEMPTION",
        direction: "DEBIT",
        amount_paise: res.reserved_paise,
        status: "REDEEMED",
        available_at: null,
        redeemed_at: nowIso,
        reversed_at: null,
        expires_at: null,
        reversal_reason: null,
        notes: `Store credit redeemed on SWAMY FOODS order #${orderId}`,
        metadata: { reservation_id: res.id },
      });

      return {
        success: true,
        duplicate,
        reservedPaise: res.reserved_paise,
        userId: res.user_id,
      };
    },
    async releaseReservationAtomic({ razorpayOrderId, reason, nowIso }) {
      const res = state.reservations.get(razorpayOrderId);
      if (!res || res.status !== "RESERVED") {
        return { success: true, released: false };
      }
      res.status = "RELEASED";
      res.released_at = nowIso;
      res.release_reason = reason;
      return {
        success: true,
        released: true,
        reservedPaise: res.reserved_paise,
        userId: res.user_id,
      };
    },
    async listNotificationsByUser(userId, limit = 30) {
      return state.notifications
        .filter((n) => n.user_id === userId)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, limit);
    },
    async insertNotificationIdempotent(notif) {
      if (state.notifications.some((n) => n.idempotency_key === notif.idempotency_key)) {
        return { created: false };
      }
      const created: UserNotificationRecord = {
        ...notif,
        id: randomUUID(),
        is_read: false,
        read_at: null,
        created_at: new Date().toISOString(),
      };
      state.notifications.push(created);
      return { created: true, notification: created };
    },
    async markNotificationsRead(userId, notificationIds) {
      let updated = 0;
      const now = new Date().toISOString();
      for (const n of state.notifications) {
        if (n.user_id !== userId || n.is_read) continue;
        if (notificationIds && notificationIds.length > 0 && !notificationIds.includes(n.id)) {
          continue;
        }
        n.is_read = true;
        n.read_at = now;
        updated += 1;
      }
      return updated;
    },
    async recordAuditEvent(event) {
      state.auditEvents.unshift({
        id: randomUUID(),
        user_id: event.user_id,
        event_type: event.event_type,
        route: event.route,
        details: event.details,
        created_at: new Date().toISOString(),
      });
    },
    async listReferralAuditEvents(limit = 50) {
      return state.auditEvents.slice(0, limit);
    },
  };

  return { adapter, state };
}

const defaultAdapter = createSupabaseReferralStoreAdapter();

// ---------------------------------------------------------------------------
// 1. SETTINGS MANAGEMENT (ADMIN AUDITED)
// ---------------------------------------------------------------------------

export async function getReferralSettings(
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  settings: ReferralSettings;
  masterSwitchEnabled: boolean;
  migrationPending: boolean;
}> {
  const [{ settings, migrationPending }, masterSwitchEnabled] = await Promise.all([
    adapter.getSettings(),
    adapter.isMasterSwitchEnabled(),
  ]);
  return { settings, masterSwitchEnabled, migrationPending };
}

export async function updateReferralSettings(
  params: {
    updates: Partial<ReferralSettings>;
    adminUserId: string;
    adminEmail: string | null;
    reason?: string;
    confirmed: boolean;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  success: boolean;
  settings?: ReferralSettings;
  migrationPending?: boolean;
  error?: string;
}> {
  if (!params.confirmed) {
    return {
      success: false,
      error: "Explicit confirmation is required before updating Referral Programme settings.",
    };
  }

  const { settings: previous } = await adapter.getSettings();
  const nextPatch: Partial<ReferralSettings> = {};

  if (typeof params.updates.customer_referral_enabled === "boolean") {
    nextPatch.customer_referral_enabled = params.updates.customer_referral_enabled;
  }
  if (typeof params.updates.partner_referral_enabled === "boolean") {
    nextPatch.partner_referral_enabled = params.updates.partner_referral_enabled;
  }
  if (typeof params.updates.retailer_referral_enabled === "boolean") {
    nextPatch.retailer_referral_enabled = params.updates.retailer_referral_enabled;
  }
  if (params.updates.referrer_bonus_paise !== undefined) {
    const val = Math.round(Number(params.updates.referrer_bonus_paise));
    if (!Number.isFinite(val) || val < 0 || val > 5_000_000) {
      return { success: false, error: "Referrer bonus amount is out of valid bounds." };
    }
    nextPatch.referrer_bonus_paise = val;
  }
  if (params.updates.partner_referrer_bonus_paise !== undefined) {
    nextPatch.partner_referrer_bonus_paise =
      params.updates.partner_referrer_bonus_paise === null
        ? null
        : Math.max(0, Math.round(Number(params.updates.partner_referrer_bonus_paise)));
  }
  if (params.updates.retailer_referrer_bonus_paise !== undefined) {
    nextPatch.retailer_referrer_bonus_paise =
      params.updates.retailer_referrer_bonus_paise === null
        ? null
        : Math.max(0, Math.round(Number(params.updates.retailer_referrer_bonus_paise)));
  }
  if (params.updates.welcome_discount_paise !== undefined) {
    const val = Math.round(Number(params.updates.welcome_discount_paise));
    if (!Number.isFinite(val) || val < 0 || val > 5_000_000) {
      return { success: false, error: "Welcome reward amount is out of valid bounds." };
    }
    nextPatch.welcome_discount_paise = val;
  }
  if (params.updates.min_first_order_paise !== undefined) {
    const val = Math.round(Number(params.updates.min_first_order_paise));
    if (!Number.isFinite(val) || val < 0) {
      return { success: false, error: "Minimum first order value must be >= ₹0." };
    }
    nextPatch.min_first_order_paise = val;
  }
  if (params.updates.max_referral_reward_paise !== undefined) {
    const val = Math.round(Number(params.updates.max_referral_reward_paise));
    if (!Number.isFinite(val) || val < 0) {
      return { success: false, error: "Maximum referral reward must be >= ₹0." };
    }
    nextPatch.max_referral_reward_paise = val;
  }
  if (params.updates.monthly_referral_reward_limit_paise !== undefined) {
    const val = Math.round(Number(params.updates.monthly_referral_reward_limit_paise));
    if (!Number.isFinite(val) || val < 0) {
      return { success: false, error: "Monthly referral reward limit must be >= ₹0." };
    }
    nextPatch.monthly_referral_reward_limit_paise = val;
  }
  if (params.updates.reward_release_waiting_days !== undefined) {
    const val = Math.floor(Number(params.updates.reward_release_waiting_days));
    if (!Number.isFinite(val) || val < 0 || val > 90) {
      return { success: false, error: "Reward release waiting period must be between 0 and 90 days." };
    }
    nextPatch.reward_release_waiting_days = val;
  }
  if (params.updates.reward_expiry_days !== undefined) {
    const val = Math.floor(Number(params.updates.reward_expiry_days));
    if (!Number.isFinite(val) || val < 1 || val > 730) {
      return { success: false, error: "Reward expiry period must be between 1 and 730 days." };
    }
    nextPatch.reward_expiry_days = val;
  }
  if (params.updates.max_redemption_per_order_paise !== undefined) {
    const val = Math.round(Number(params.updates.max_redemption_per_order_paise));
    if (!Number.isFinite(val) || val < 0) {
      return { success: false, error: "Maximum reward redemption per order must be >= ₹0." };
    }
    nextPatch.max_redemption_per_order_paise = val;
  }
  if (params.updates.max_redemption_pct_of_order !== undefined) {
    const val = Number(params.updates.max_redemption_pct_of_order);
    if (!Number.isFinite(val) || val < 0 || val > 100) {
      return { success: false, error: "Maximum redemption percentage must be between 0% and 100%." };
    }
    nextPatch.max_redemption_pct_of_order = Number(val.toFixed(2));
  }
  if (Array.isArray(params.updates.eligible_categories)) {
    nextPatch.eligible_categories = params.updates.eligible_categories
      .map((c) => String(c || "").trim())
      .filter(Boolean)
      .slice(0, 50);
  }
  if (params.updates.program_starts_at !== undefined) {
    nextPatch.program_starts_at = params.updates.program_starts_at || null;
  }
  if (params.updates.program_ends_at !== undefined) {
    nextPatch.program_ends_at = params.updates.program_ends_at || null;
  }

  const saved = await adapter.saveSettings(nextPatch, params.adminUserId);
  if (saved.error) {
    return {
      success: false,
      migrationPending: saved.migrationPending,
      error: saved.error,
    };
  }

  await adapter.recordAuditEvent({
    user_id: params.adminUserId,
    event_type: "referral_settings_updated",
    route: "/api/admin/referrals",
    details: {
      actor_email: params.adminEmail,
      reason: params.reason?.trim() || "Admin updated Referral Programme settings",
      previous,
      updated: saved.settings,
      updated_at: new Date().toISOString(),
    },
  });

  return { success: true, settings: saved.settings };
}

// ---------------------------------------------------------------------------
// 2. REFERRAL ACCOUNT CREATION & PUBLIC CODE PREVIEW
// ---------------------------------------------------------------------------

export async function getOrCreateReferralAccount(
  params: {
    userId: string;
    requestedMode?: ReferrerType;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{ account: ReferralAccount | null; migrationPending: boolean }> {
  const pending = await adapter.isMigrationPending();
  if (pending) {
    return { account: null, migrationPending: true };
  }

  const existing = await adapter.getAccountByUserId(params.userId);
  const profile = await adapter.getProfileBrief(params.userId);
  const derivedType = resolveUserReferrerType(profile, params.requestedMode);

  if (existing) {
    // Upgrade customer -> business_partner/retailer cleanly if role changed
    if (
      existing.referrer_type !== derivedType &&
      (derivedType === "business_partner" ||
        (derivedType === "retailer" && existing.referrer_type === "customer"))
    ) {
      const updated = await adapter.updateAccount(params.userId, {
        referrer_type: derivedType,
      });
      return { account: updated || existing, migrationPending: false };
    }
    return { account: existing, migrationPending: false };
  }

  // Generate collision-checked unique code
  const seedHint = profile?.business_name || profile?.full_name || null;
  let code = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateUniqueReferralCode(derivedType, seedHint);
    const conflict = await adapter.getAccountByCode(candidate);
    if (!conflict) {
      code = candidate;
      break;
    }
  }
  if (!code) {
    code = generateUniqueReferralCode(derivedType);
  }

  const created = await adapter.insertAccount({
    user_id: params.userId,
    referral_code: code,
    referrer_type: derivedType,
    is_suspended: false,
    suspension_reason: null,
    suspended_by: null,
    suspended_at: null,
    risk_score: 0,
    risk_flags: [],
  });

  return { account: created, migrationPending: false };
}

export async function lookupPublicReferralCode(
  code: string,
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  valid: boolean;
  code: string;
  referrerType?: ReferrerType;
  referrerDisplayName?: string;
  welcomeDiscountRupees?: number;
  minFirstOrderRupees?: number;
  programActive: boolean;
  reason?: string;
}> {
  const cleanCode = normalizeReferralCode(code);
  if (!isValidReferralCodeFormat(cleanCode)) {
    return {
      valid: false,
      code: cleanCode,
      programActive: false,
      reason: "Invalid referral code format.",
    };
  }

  const { settings, masterSwitchEnabled, migrationPending } =
    await getReferralSettings(adapter);
  if (migrationPending) {
    return {
      valid: false,
      code: cleanCode,
      programActive: false,
      reason: "Referral Programme is initializing.",
    };
  }

  const account = await adapter.getAccountByCode(cleanCode);
  if (!account || account.is_suspended) {
    return {
      valid: false,
      code: cleanCode,
      programActive: masterSwitchEnabled,
      reason: "Referral code not found or currently inactive.",
    };
  }

  const activeCheck = isReferralProgramActiveForType({
    masterSwitchEnabled,
    settings,
    referrerType: account.referrer_type,
  });

  if (!activeCheck.active) {
    return {
      valid: false,
      code: cleanCode,
      referrerType: account.referrer_type,
      programActive: false,
      reason: activeCheck.reason,
    };
  }

  const profile = await adapter.getProfileBrief(account.user_id);

  return {
    valid: true,
    code: account.referral_code,
    referrerType: account.referrer_type,
    referrerDisplayName: maskPublicDisplayName(profile, account.referrer_type),
    welcomeDiscountRupees: paiseToRupees(settings.welcome_discount_paise),
    minFirstOrderRupees: paiseToRupees(settings.min_first_order_paise),
    programActive: true,
  };
}

// ---------------------------------------------------------------------------
// 3. IMMUTABLE REFERRAL ATTRIBUTION ON REGISTRATION / VERIFICATION
// ---------------------------------------------------------------------------

export async function captureReferralAttribution(
  params: {
    referredUserId: string;
    referralCode: string;
    attributionSource?: string;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<
  | { success: true; referral: ReferralRecord; alreadyAttributed?: boolean }
  | { success: false; code: string; error: string }
> {
  const cleanCode = normalizeReferralCode(params.referralCode);
  if (!isValidReferralCodeFormat(cleanCode)) {
    return {
      success: false,
      code: "INVALID_CODE",
      error: "Please enter a valid SWAMY FOODS referral code.",
    };
  }

  const { settings, masterSwitchEnabled, migrationPending } =
    await getReferralSettings(adapter);
  if (migrationPending) {
    return {
      success: false,
      code: "MIGRATION_PENDING",
      error: "Referral Programme database tables are pending installation.",
    };
  }

  const [referrerAccount, existingReferral, existingOrdersCount] =
    await Promise.all([
      adapter.getAccountByCode(cleanCode),
      adapter.getReferralByReferredUserId(params.referredUserId),
      adapter.countPriorPaidOrdersForUser(params.referredUserId),
    ]);

  // If the same code was already attributed to this user (e.g., callback retry), return idempotent success
  if (
    existingReferral &&
    existingReferral.referral_code.toUpperCase() === cleanCode
  ) {
    return { success: true, referral: existingReferral, alreadyAttributed: true };
  }

  const validation = validateReferralAttribution({
    masterSwitchEnabled,
    settings,
    referrerAccount,
    referredUserId: params.referredUserId,
    existingReferralForUser: existingReferral,
    referredUserExistingOrderCount: existingOrdersCount,
    nowMs: params.nowMs,
  });

  if (!validation.ok) {
    return {
      success: false,
      code: validation.code,
      error: validation.error,
    };
  }

  const validReferrer = validation.referrerAccount;

  const referral = await adapter.insertReferral({
    referrer_user_id: validReferrer.user_id,
    referred_user_id: params.referredUserId,
    referral_code: validReferrer.referral_code,
    referrer_type: validReferrer.referrer_type,
    status: "REGISTERED",
    first_order_id: null,
    first_order_amount_paise: null,
    first_order_eligible_paise: null,
    first_order_paid_at: null,
    delivered_at: null,
    eligibility_ends_at: null,
    reward_amount_paise: 0,
    welcome_reward_paise: 0,
    reversal_reason: null,
    risk_flags: [],
    attribution_source: params.attributionSource || "register_link",
  });

  // Update fraud velocity telemetry (NEVER blocks genuine referrals on IP alone)
  await recomputeReferrerRiskScore(validReferrer.user_id, adapter, params.nowMs);

  // Idempotent in-app notifications
  const bonusPreview = paiseToRupees(
    resolveReferrerBonusPaise(settings, validReferrer.referrer_type)
  );
  await adapter.insertNotificationIdempotent({
    user_id: validReferrer.user_id,
    idempotency_key: `ref_reg:${referral.id}`,
    category: "referral_rewards",
    event_type: "referral_registered",
    title: "New Referral Signed Up!",
    message: `A new customer joined SWAMY FOODS using your referral code ${validReferrer.referral_code}. You'll earn ₹${bonusPreview.toFixed(0)} pending store credit once their first qualifying order (min ₹${paiseToRupees(settings.min_first_order_paise).toFixed(0)}) is paid.`,
    action_url:
      validReferrer.referrer_type === "business_partner"
        ? "/partner#rewards-wallet"
        : validReferrer.referrer_type === "retailer"
          ? "/referrals/retailer"
          : "/account#rewards-wallet",
    metadata: { referral_id: referral.id, referral_code: validReferrer.referral_code },
  });

  if (settings.welcome_discount_paise > 0) {
    await adapter.insertNotificationIdempotent({
      user_id: params.referredUserId,
      idempotency_key: `ref_welcome_attached:${referral.id}`,
      category: "referral_rewards",
      event_type: "referral_registered",
      title: "Referral Code Applied to Your Account",
      message: `Your referral code ${validReferrer.referral_code} is linked. Complete your first qualifying order of ₹${paiseToRupees(settings.min_first_order_paise).toFixed(0)}+ to unlock ₹${paiseToRupees(settings.welcome_discount_paise).toFixed(0)} in SWAMY FOODS Store Credit (released after delivery & return window).`,
      action_url: "/account#rewards-wallet",
      metadata: { referral_id: referral.id },
    });
  }

  return { success: true, referral };
}

async function recomputeReferrerRiskScore(
  referrerUserId: string,
  adapter: ReferralStoreAdapter,
  nowMs = Date.now()
) {
  const all = await adapter.listReferralsByReferrer(referrerUserId);
  const cutoff24h = nowMs - 86_400_000;
  const referralsInLast24h = all.filter(
    (r) => Date.parse(r.created_at) >= cutoff24h
  ).length;
  const reversedOrCancelledReferrals = all.filter(
    (r) => r.status === "REVERSED" || r.status === "CANCELLED"
  ).length;

  const risk = evaluateReferralFraudRisk({
    referralsInLast24h,
    totalReferrals: all.length,
    reversedOrCancelledReferrals,
  });

  await adapter.updateAccount(referrerUserId, {
    risk_score: risk.riskScore,
    risk_flags: risk.flags,
  });
}

// ---------------------------------------------------------------------------
// 4. FIRST QUALIFYING PAID ORDER -> PENDING REWARD CREATION (IDEMPOTENT)
// ---------------------------------------------------------------------------

export async function recordPendingFirstOrderReward(
  params: {
    orderId: string;
    buyerUserId: string | null;
    items: OrderLineForReferral[];
    orderSubtotalRupees: number;
    paymentStatus: string;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  created: boolean;
  duplicate?: boolean;
  referrerBonusPaise?: number;
  welcomeRewardPaise?: number;
  reason?: string;
}> {
  if (!params.buyerUserId) {
    return { created: false, reason: "Guest order has no referred account." };
  }

  const normPay = String(params.paymentStatus || "").trim().toLowerCase();
  if (normPay !== "paid") {
    return { created: false, reason: "Payment is not verified as paid." };
  }

  const { settings, masterSwitchEnabled, migrationPending } =
    await getReferralSettings(adapter);
  if (migrationPending) {
    return { created: false, reason: "Referral tables pending migration." };
  }

  const referral = await adapter.getReferralByReferredUserId(params.buyerUserId);
  if (!referral) {
    return { created: false, reason: "Customer was not referred." };
  }

  // Idempotent on duplicate payment webhook / verify retries for the same first order
  if (referral.first_order_id === params.orderId) {
    return {
      created: false,
      duplicate: true,
      referrerBonusPaise: referral.reward_amount_paise,
      welcomeRewardPaise: referral.welcome_reward_paise,
      reason: "Pending reward already recorded for this first order.",
    };
  }

  const referrerAccount = await adapter.getAccountByUserId(referral.referrer_user_id);
  if (!referrerAccount) {
    return { created: false, reason: "Referrer account not found." };
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const [priorPaidOrders, earnedThisMonthPaise] = await Promise.all([
    adapter.countPriorPaidOrdersForUser(params.buyerUserId, params.orderId),
    adapter.getReferrerMonthlyEarnedPaise(
      referral.referrer_user_id,
      getMonthStartIso(nowMs)
    ),
  ]);

  const orderSubtotalPaise = rupeesToPaise(params.orderSubtotalRupees);
  const evaluation = evaluateFirstOrderBonus({
    masterSwitchEnabled,
    settings,
    referral,
    referrerAccount,
    items: params.items,
    orderSubtotalPaise,
    buyerPriorPaidOrdersCount: priorPaidOrders,
    referrerEarnedThisMonthPaise: earnedThisMonthPaise,
    nowMs,
  });

  if (!evaluation.eligible) {
    return { created: false, reason: evaluation.reason };
  }

  // Insert immutable PENDING referrer bonus ledger entry (idempotency_key guarantees zero duplicates)
  let bonusCreated = false;
  if (evaluation.referrerBonusPaise > 0) {
    const res = await adapter.insertLedgerEntry({
      transaction_code: generateTransactionCode("BON"),
      idempotency_key: `ref_bonus:${referral.id}`,
      user_id: referral.referrer_user_id,
      referral_id: referral.id,
      referrer_user_id: referral.referrer_user_id,
      referred_user_id: referral.referred_user_id,
      order_id: params.orderId,
      entry_type: "REFERRAL_BONUS",
      direction: "CREDIT",
      amount_paise: evaluation.referrerBonusPaise,
      status: "PENDING",
      available_at: null,
      redeemed_at: null,
      reversed_at: null,
      expires_at: null,
      reversal_reason: null,
      notes: `Pending referral bonus for first order #${params.orderId} (releases ${settings.reward_release_waiting_days} days after delivery)`,
      metadata: {
        referrer_type: referral.referrer_type,
        monthly_limit_capped: evaluation.monthlyLimitCapped,
        eligible_subtotal_paise: evaluation.eligibleSubtotalPaise,
      },
    });
    bonusCreated = !res.duplicate;
  }

  // Optional PENDING welcome reward for referred customer (also released after delivery + wait period)
  if (evaluation.welcomeRewardPaise > 0) {
    await getOrCreateReferralAccount({ userId: referral.referred_user_id }, adapter);
    await adapter.insertLedgerEntry({
      transaction_code: generateTransactionCode("WLC"),
      idempotency_key: `ref_welcome:${referral.id}`,
      user_id: referral.referred_user_id,
      referral_id: referral.id,
      referrer_user_id: referral.referrer_user_id,
      referred_user_id: referral.referred_user_id,
      order_id: params.orderId,
      entry_type: "WELCOME_REWARD",
      direction: "CREDIT",
      amount_paise: evaluation.welcomeRewardPaise,
      status: "PENDING",
      available_at: null,
      redeemed_at: null,
      reversed_at: null,
      expires_at: null,
      reversal_reason: null,
      notes: `Pending welcome store credit for first referred order #${params.orderId} (releases ${settings.reward_release_waiting_days} days after delivery)`,
      metadata: { referral_code: referral.referral_code },
    });
  }

  // Update referral attribution record -> PENDING
  await adapter.updateReferral(referral.id, {
    status: "PENDING",
    first_order_id: params.orderId,
    first_order_amount_paise: orderSubtotalPaise,
    first_order_eligible_paise: evaluation.eligibleSubtotalPaise,
    first_order_paid_at: nowIso,
    reward_amount_paise: evaluation.referrerBonusPaise,
    welcome_reward_paise: evaluation.welcomeRewardPaise,
  });

  // Idempotent notifications to referrer
  if (evaluation.referrerBonusPaise > 0) {
    await adapter.insertNotificationIdempotent({
      user_id: referral.referrer_user_id,
      idempotency_key: `pending_bonus:${referral.id}:${params.orderId}`,
      category: "referral_rewards",
      event_type: "pending_bonus_created",
      title: `₹${paiseToRupees(evaluation.referrerBonusPaise).toFixed(2)} Pending Reward Added`,
      message: `Your referred customer completed their first paid order (#${params.orderId}). Your ₹${paiseToRupees(evaluation.referrerBonusPaise).toFixed(2)} store credit is now PENDING and will become AVAILABLE ${settings.reward_release_waiting_days} days after verified delivery.`,
      action_url:
        referral.referrer_type === "business_partner"
          ? "/partner#rewards-wallet"
          : referral.referrer_type === "retailer"
            ? "/retailer/referrals"
            : "/account#rewards-wallet",
      metadata: {
        referral_id: referral.id,
        order_id: params.orderId,
        amount_paise: evaluation.referrerBonusPaise,
      },
    });
  }

  return {
    created: bonusCreated || evaluation.welcomeRewardPaise > 0,
    duplicate: !bonusCreated && evaluation.referrerBonusPaise > 0,
    referrerBonusPaise: evaluation.referrerBonusPaise,
    welcomeRewardPaise: evaluation.welcomeRewardPaise,
  };
}

// ---------------------------------------------------------------------------
// 5. DELIVERY CONFIRMATION -> START WAITING PERIOD (NEVER EARLY RELEASE)
// ---------------------------------------------------------------------------

export async function handleOrderDeliveryForReferral(
  params: {
    orderId: string;
    deliveredAtIso?: string;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  updated: boolean;
  duplicate?: boolean;
  eligibilityEndsAt?: string;
}> {
  const { settings, migrationPending } = await getReferralSettings(adapter);
  if (migrationPending) return { updated: false };

  const deliveredAtIso = params.deliveredAtIso || new Date().toISOString();
  await adapter.markOrderDeliveredAt(params.orderId, deliveredAtIso);

  const referral = await adapter.getReferralByFirstOrderId(params.orderId);
  if (!referral) return { updated: false };

  // Idempotent: duplicate delivery webhook must NOT re-shift eligibility_ends_at or duplicate notifications
  if (referral.delivered_at && referral.eligibility_ends_at) {
    return {
      updated: false,
      duplicate: true,
      eligibilityEndsAt: referral.eligibility_ends_at,
    };
  }

  if (referral.status !== "PENDING") {
    return { updated: false };
  }

  const eligibilityEndsAt = computeEligibilityEndsAt(
    deliveredAtIso,
    settings.reward_release_waiting_days
  );

  await adapter.updateReferral(referral.id, {
    delivered_at: deliveredAtIso,
    eligibility_ends_at: eligibilityEndsAt,
  });

  // Eligibility window is tracked on sf_referrals (sf_reward_ledger is strictly immutable/append-only).

  // Idempotent delivery notification
  const releaseDateStr = new Date(eligibilityEndsAt).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  await adapter.insertNotificationIdempotent({
    user_id: referral.referrer_user_id,
    idempotency_key: `order_delivered:${referral.id}:${params.orderId}`,
    category: "referral_rewards",
    event_type: "order_delivered",
    title: "Referred Order Delivered — Release Countdown Started",
    message: `Order #${params.orderId} has been delivered! Your pending ₹${paiseToRupees(referral.reward_amount_paise).toFixed(2)} reward will automatically unlock on ${releaseDateStr} after the ${settings.reward_release_waiting_days}-day return & refund eligibility period.`,
    action_url:
      referral.referrer_type === "business_partner"
        ? "/partner#rewards-wallet"
        : referral.referrer_type === "retailer"
          ? "/retailer/referrals"
          : "/account#rewards-wallet",
    metadata: {
      referral_id: referral.id,
      order_id: params.orderId,
      eligibility_ends_at: eligibilityEndsAt,
    },
  });

  return { updated: true, eligibilityEndsAt };
}

// ---------------------------------------------------------------------------
// 6. SCHEDULED / ADMIN RELEASE & EXPIRY SWEEP (IDEMPOTENT)
// ---------------------------------------------------------------------------

export async function processDueReferralReleasesAndExpiries(
  params?: { nowMs?: number; actorUserId?: string | null },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  releasedCount: number;
  skippedCount: number;
  expiredEntriesCount: number;
  expiryRemindersSent: number;
}> {
  const nowMs = params?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const { settings, migrationPending } = await getReferralSettings(adapter);
  if (migrationPending) {
    return {
      releasedCount: 0,
      skippedCount: 0,
      expiredEntriesCount: 0,
      expiryRemindersSent: 0,
    };
  }

  let releasedCount = 0;
  let skippedCount = 0;

  // A. Release PENDING referrals whose waiting window has completed
  const dueReferrals = await adapter.listPendingReferralsDue(nowIso);
  for (const referral of dueReferrals) {
    if (!referral.first_order_id) {
      skippedCount += 1;
      continue;
    }

    const [order, hasFullRefund, referrerAccount] = await Promise.all([
      adapter.getOrderBrief(referral.first_order_id),
      adapter.hasFullRefundForOrder(referral.first_order_id),
      adapter.getAccountByUserId(referral.referrer_user_id),
    ]);

    const releaseCheck = canReleasePendingReward({
      referral,
      orderStatus: order?.order_status || "",
      paymentStatus: order?.payment_status || "",
      hasDisqualifyingFullRefund: hasFullRefund,
      referrerSuspended: Boolean(referrerAccount?.is_suspended),
      nowMs,
    });

    if (!releaseCheck.releasable) {
      skippedCount += 1;
      continue;
    }

    const expiresAtIso = computeRewardExpiresAt(nowIso, settings.reward_expiry_days);
    const ledgerRows = await adapter.listLedgerEntriesByReferral(referral.id);

    let netReleasedReferrerPaise = 0;
    const pendingCreditsByUser = new Map<string, RewardLedgerEntry[]>();
    const pendingDebitsByUser = new Map<string, number>();

    for (const row of ledgerRows) {
      if (row.status === "PENDING" && row.direction === "CREDIT") {
        const list = pendingCreditsByUser.get(row.user_id) || [];
        list.push(row);
        pendingCreditsByUser.set(row.user_id, list);
      } else if (row.status === "PENDING" && row.direction === "DEBIT") {
        pendingDebitsByUser.set(
          row.user_id,
          (pendingDebitsByUser.get(row.user_id) || 0) + row.amount_paise
        );
      }
    }

    for (const [uid, creditRows] of pendingCreditsByUser.entries()) {
      let remainingDebitToOffset = pendingDebitsByUser.get(uid) || 0;
      for (const row of creditRows) {
        const offset = Math.min(row.amount_paise, remainingDebitToOffset);
        remainingDebitToOffset -= offset;
        const netReleasePaise = Math.max(0, row.amount_paise - offset);
        if (netReleasePaise <= 0) continue;

        // 1. Append-only clearing entry removes the pending amount without updating old rows
        await adapter.insertLedgerEntry({
          transaction_code: generateTransactionCode("CLR"),
          idempotency_key: `pending_release_clear:${row.id}`,
          user_id: row.user_id,
          referral_id: row.referral_id,
          referrer_user_id: row.referrer_user_id,
          referred_user_id: row.referred_user_id,
          order_id: row.order_id,
          entry_type: "REVERSAL",
          direction: "DEBIT",
          amount_paise: netReleasePaise,
          status: "PENDING",
          available_at: null,
          redeemed_at: null,
          reversed_at: null,
          expires_at: null,
          reversal_reason: null,
          notes: `Pending credit released to available (${row.transaction_code})`,
          actor_user_id: params?.actorUserId || null,
          metadata: {
            lifecycle_transition: "PENDING_TO_AVAILABLE",
            source_ledger_id: row.id,
          },
        });

        // 2. Append-only AVAILABLE credit entry unlocks the net spendable reward
        await adapter.insertLedgerEntry({
          transaction_code: generateTransactionCode("REL"),
          idempotency_key: `pending_release_credit:${row.id}`,
          user_id: row.user_id,
          referral_id: row.referral_id,
          referrer_user_id: row.referrer_user_id,
          referred_user_id: row.referred_user_id,
          order_id: row.order_id,
          entry_type: row.entry_type,
          direction: "CREDIT",
          amount_paise: netReleasePaise,
          status: "AVAILABLE",
          available_at: nowIso,
          redeemed_at: null,
          reversed_at: null,
          expires_at: expiresAtIso,
          reversal_reason: null,
          notes: `Released store credit from ${row.transaction_code}`,
          actor_user_id: params?.actorUserId || null,
          metadata: {
            lifecycle_transition: "PENDING_TO_AVAILABLE",
            released_from_pending: true,
            source_ledger_id: row.id,
          },
        });

        if (row.user_id === referral.referrer_user_id) {
          netReleasedReferrerPaise += netReleasePaise;
        }
      }
    }

    await adapter.updateReferral(referral.id, { status: "AVAILABLE" });
    releasedCount += 1;

    await adapter.insertNotificationIdempotent({
      user_id: referral.referrer_user_id,
      idempotency_key: `reward_available:${referral.id}`,
      category: "referral_rewards",
      event_type: "reward_available",
      title: `₹${paiseToRupees(netReleasedReferrerPaise).toFixed(2)} Store Credit Now Available!`,
      message: `Your referral reward for order #${referral.first_order_id} is now AVAILABLE in your SWAMY FOODS Rewards Wallet. Apply it on your next order at checkout (valid until ${new Date(expiresAtIso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}).`,
      action_url:
        referral.referrer_type === "business_partner"
          ? "/partner#rewards-wallet"
          : referral.referrer_type === "retailer"
            ? "/retailer/referrals"
            : "/account#rewards-wallet",
      metadata: {
        referral_id: referral.id,
        amount_paise: netReleasedReferrerPaise,
        expires_at: expiresAtIso,
      },
    });

    // Non-blocking WhatsApp Reward Earned notification (only for live DB sweeps, zero referred PII)
    if (netReleasedReferrerPaise > 0 && adapter === defaultAdapter) {
      void (async () => {
        try {
          const { notifyReferrerEventWhatsapp, resolveUserWhatsappContact } =
            await import("@/lib/notifications/whatsapp-service");
          const refContact = await resolveUserWhatsappContact(referral.referrer_user_id);
          await notifyReferrerEventWhatsapp({
            event: "reward_earned",
            referralId: referral.id,
            referrerUserId: referral.referrer_user_id,
            referrerPhone: refContact.phone,
            referrerName: refContact.name,
            referralCode: referral.referral_code,
            rewardRupees: paiseToRupees(netReleasedReferrerPaise),
          });
        } catch {
          // Non-blocking
        }
      })();
    }
  }

  // B. Mark expired AVAILABLE credit entries & emit 7-day expiry reminders
  let expiredEntriesCount = 0;
  let expiryRemindersSent = 0;
  const sevenDaysMs = nowMs + 7 * 86_400_000;
  const allEntries = await adapter.listAllLedgerEntries();

  const recordedExpiredIds = new Set(
    allEntries
      .filter((e) => e.entry_type === "EXPIRY")
      .map((e) => String(e.metadata?.expired_ledger_id || ""))
      .filter(Boolean)
  );

  for (const entry of allEntries) {
    if (entry.direction !== "CREDIT" || entry.status !== "AVAILABLE" || !entry.expires_at) {
      continue;
    }
    if (recordedExpiredIds.has(entry.id)) {
      continue;
    }
    const expMs = Date.parse(entry.expires_at);
    if (!Number.isFinite(expMs)) continue;

    if (expMs <= nowMs) {
      // Append-only expiry audit entry (never UPDATE old ledger rows)
      const expRes = await adapter.insertLedgerEntry({
        transaction_code: generateTransactionCode("EXP"),
        idempotency_key: `expiry_record:${entry.id}`,
        user_id: entry.user_id,
        referral_id: entry.referral_id,
        referrer_user_id: entry.referrer_user_id,
        referred_user_id: entry.referred_user_id,
        order_id: entry.order_id,
        entry_type: "EXPIRY",
        direction: "DEBIT",
        amount_paise: entry.amount_paise,
        status: "EXPIRED",
        available_at: null,
        redeemed_at: null,
        reversed_at: nowIso,
        expires_at: entry.expires_at,
        reversal_reason: "Store credit validity window ended",
        notes: `Expired store credit from ${entry.transaction_code}`,
        actor_user_id: params?.actorUserId || null,
        metadata: { expired_ledger_id: entry.id },
      });
      if (!expRes.duplicate) {
        expiredEntriesCount += 1;
      }

      if (entry.referral_id && entry.entry_type === "REFERRAL_BONUS") {
        await adapter.updateReferral(entry.referral_id, { status: "EXPIRED" });
      }

      await adapter.insertNotificationIdempotent({
        user_id: entry.user_id,
        idempotency_key: `reward_expired:${entry.id}`,
        category: "referral_rewards",
        event_type: "reward_expired",
        title: "Store Credit Reward Expired",
        message: `Store credit of ₹${paiseToRupees(entry.amount_paise).toFixed(2)} (${entry.transaction_code}) expired as its validity window ended.`,
        action_url: "/account#rewards-wallet",
        metadata: { ledger_entry_id: entry.id, amount_paise: entry.amount_paise },
      });
    } else if (expMs <= sevenDaysMs) {
      const notif = await adapter.insertNotificationIdempotent({
        user_id: entry.user_id,
        idempotency_key: `reward_expiring_soon:${entry.id}`,
        category: "referral_rewards",
        event_type: "reward_expiring_soon",
        title: "SWAMY FOODS Store Credit Expiring Soon",
        message: `Use your ₹${paiseToRupees(entry.amount_paise).toFixed(2)} SWAMY FOODS Rewards credit before ${new Date(entry.expires_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`,
        action_url: "/shop",
        metadata: { ledger_entry_id: entry.id, expires_at: entry.expires_at },
      });
      if (notif.created) expiryRemindersSent += 1;
    }
  }

  if (params?.actorUserId) {
    await adapter.recordAuditEvent({
      user_id: params.actorUserId,
      event_type: "referral_lifecycle_sweep",
      route: "/api/referrals/lifecycle",
      details: {
        releasedCount,
        skippedCount,
        expiredEntriesCount,
        expiryRemindersSent,
        executed_at: nowIso,
      },
    });
  }

  return {
    releasedCount,
    skippedCount,
    expiredEntriesCount,
    expiryRemindersSent,
  };
}

// ---------------------------------------------------------------------------
// 7. ORDER CANCELLATION / FAILED DELIVERY / FULL & PARTIAL REFUND HANDLING
// ---------------------------------------------------------------------------

export async function handleOrderRefundOrCancellationForReferral(
  params: {
    orderId: string;
    eventType: "cancelled" | "failed_delivery" | "full_refund" | "partial_refund";
    refundedRupees?: number;
    reason?: string;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  referralAction: "none" | "cancelled" | "reversed" | "partially_adjusted";
  reversedPaise: number;
  buyerRedemptionRestoredPaise: number;
}> {
  const { settings, migrationPending } = await getReferralSettings(adapter);
  if (migrationPending) {
    return {
      referralAction: "none",
      reversedPaise: 0,
      buyerRedemptionRestoredPaise: 0,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let referralAction: "none" | "cancelled" | "reversed" | "partially_adjusted" = "none";
  let reversedPaise = 0;
  let buyerRedemptionRestoredPaise = 0;

  // PART A: Handle Referrer & Welcome reward if this order was a referred customer's first order
  const referral = await adapter.getReferralByFirstOrderId(params.orderId);
  if (referral && referral.status !== "CANCELLED" && referral.status !== "REVERSED") {
    const ledgerRows = await adapter.listLedgerEntriesByReferral(referral.id);
    const reasonText =
      params.reason?.trim() ||
      (params.eventType === "cancelled"
        ? "Referred first order was cancelled"
        : params.eventType === "failed_delivery"
          ? "Referred first order failed delivery / RTO"
          : params.eventType === "full_refund"
            ? "Referred first order was fully refunded"
            : "Referred first order received a partial refund");

    if (
      params.eventType === "cancelled" ||
      params.eventType === "failed_delivery" ||
      params.eventType === "full_refund"
    ) {
      const targetStatus: RewardStatus =
        params.eventType === "cancelled" ? "CANCELLED" : "REVERSED";

      const existingPendingDebitsByUser = new Map<string, number>();
      for (const r of ledgerRows) {
        if (r.status === "PENDING" && r.direction === "DEBIT") {
          existingPendingDebitsByUser.set(
            r.user_id,
            (existingPendingDebitsByUser.get(r.user_id) || 0) + r.amount_paise
          );
        }
      }

      for (const row of ledgerRows) {
        if (row.direction !== "CREDIT") continue;

        if (row.status === "PENDING") {
          const alreadyDebited = existingPendingDebitsByUser.get(row.user_id) || 0;
          const remainingPending = Math.max(0, row.amount_paise - alreadyDebited);
          existingPendingDebitsByUser.set(
            row.user_id,
            Math.max(0, alreadyDebited - row.amount_paise)
          );
          if (remainingPending <= 0) continue;

          // Append-only reversal debit for PENDING credit (never UPDATE old rows)
          const revPending = await adapter.insertLedgerEntry({
            transaction_code: generateTransactionCode("REV"),
            idempotency_key: `rev_pending:${params.orderId}:${row.id}`,
            user_id: row.user_id,
            referral_id: referral.id,
            referrer_user_id: referral.referrer_user_id,
            referred_user_id: referral.referred_user_id,
            order_id: params.orderId,
            entry_type: "REVERSAL",
            direction: "DEBIT",
            amount_paise: remainingPending,
            status: "PENDING",
            available_at: null,
            redeemed_at: null,
            reversed_at: nowIso,
            expires_at: null,
            reversal_reason: reasonText,
            notes: `Pending reward ${targetStatus.toLowerCase()}: ${reasonText}`,
            actor_user_id: null,
            metadata: {
              event_type: params.eventType,
              target_status: targetStatus,
              original_ledger_id: row.id,
            },
          });
          if (!revPending.duplicate && row.user_id === referral.referrer_user_id) {
            reversedPaise += remainingPending;
          }
        } else if (row.status === "AVAILABLE") {
          // Ledger is immutable: append an explicit REVERSAL DEBIT row
          const revRes = await adapter.insertLedgerEntry({
            transaction_code: generateTransactionCode("REV"),
            idempotency_key: `rev_full:${params.orderId}:${row.id}`,
            user_id: row.user_id,
            referral_id: referral.id,
            referrer_user_id: referral.referrer_user_id,
            referred_user_id: referral.referred_user_id,
            order_id: params.orderId,
            entry_type: "REVERSAL",
            direction: "DEBIT",
            amount_paise: row.amount_paise,
            status: "REVERSED",
            available_at: null,
            redeemed_at: null,
            reversed_at: nowIso,
            expires_at: null,
            reversal_reason: reasonText,
            notes: `Full reward reversal for order #${params.orderId}: ${reasonText}`,
            metadata: { original_ledger_id: row.id, event_type: params.eventType },
          });
          if (!revRes.duplicate && row.user_id === referral.referrer_user_id) {
            reversedPaise += row.amount_paise;
          }
        }
      }

      await adapter.updateReferral(referral.id, {
        status: targetStatus as ReferralStatus,
        reversal_reason: reasonText,
      });
      referralAction = targetStatus === "CANCELLED" ? "cancelled" : "reversed";

      // Update referrer risk flags
      await recomputeReferrerRiskScore(referral.referrer_user_id, adapter, nowMs);

      // Idempotent reversal notification to referrer
      await adapter.insertNotificationIdempotent({
        user_id: referral.referrer_user_id,
        idempotency_key: `reward_reversed:${referral.id}:${params.eventType}`,
        category: "referral_rewards",
        event_type: "reward_reversed",
        title: "Referral Reward Reversed",
        message: `Your referral reward for order #${params.orderId} was reversed (${reasonText}).`,
        action_url:
          referral.referrer_type === "business_partner"
            ? "/partner#rewards-wallet"
            : referral.referrer_type === "retailer"
              ? "/retailer/referrals"
              : "/account#rewards-wallet",
        metadata: {
          referral_id: referral.id,
          order_id: params.orderId,
          reversed_paise: reversedPaise,
          reason: reasonText,
        },
      });
    } else if (params.eventType === "partial_refund") {
      const refundedPaise = rupeesToPaise(params.refundedRupees || 0);
      const originalOrderPaise =
        referral.first_order_eligible_paise ?? referral.first_order_amount_paise ?? 0;

      const calc = calculatePartialRefundRewardAdjustment({
        originalOrderSubtotalPaise: originalOrderPaise,
        totalRefundedPaise: refundedPaise,
        originalRewardPaise: referral.reward_amount_paise,
        minFirstOrderPaise: settings.min_first_order_paise,
      });

      if (calc.action === "full_reverse") {
        // Delegate to full reversal path
        return handleOrderRefundOrCancellationForReferral(
          {
            orderId: params.orderId,
            eventType: "full_refund",
            reason: calc.reason,
            nowMs,
          },
          adapter
        );
      }

      if (calc.action === "partial_adjust" && calc.reversalAmountPaise > 0) {
        const refBonusRow = ledgerRows.find(
          (r) =>
            r.entry_type === "REFERRAL_BONUS" &&
            r.direction === "CREDIT" &&
            (r.status === "PENDING" || r.status === "AVAILABLE")
        );

        if (refBonusRow) {
          const adjStatus: RewardStatus =
            refBonusRow.status === "PENDING" ? "PENDING" : "AVAILABLE";

          const adjRes = await adapter.insertLedgerEntry({
            transaction_code: generateTransactionCode("ADJ"),
            idempotency_key: `partial_adj:${params.orderId}:${refundedPaise}`,
            user_id: referral.referrer_user_id,
            referral_id: referral.id,
            referrer_user_id: referral.referrer_user_id,
            referred_user_id: referral.referred_user_id,
            order_id: params.orderId,
            entry_type: "PARTIAL_REFUND_ADJUSTMENT",
            direction: "DEBIT",
            amount_paise: calc.reversalAmountPaise,
            status: adjStatus,
            available_at: null,
            redeemed_at: null,
            reversed_at: nowIso,
            expires_at: null,
            reversal_reason: calc.reason,
            notes: `Proportional adjustment for partial refund on order #${params.orderId}`,
            metadata: {
              refunded_paise: refundedPaise,
              remaining_reward_paise: calc.remainingRewardPaise,
            },
          });

          if (!adjRes.duplicate) {
            reversedPaise = calc.reversalAmountPaise;
            referralAction = "partially_adjusted";

            await adapter.insertNotificationIdempotent({
              user_id: referral.referrer_user_id,
              idempotency_key: `partial_adj_notif:${referral.id}:${refundedPaise}`,
              category: "referral_rewards",
              event_type: "reward_reversed",
              title: "Referral Reward Adjusted After Partial Refund",
              message: `Order #${params.orderId} received a partial refund of ₹${paiseToRupees(refundedPaise).toFixed(2)}. Your referral reward was adjusted by ₹${paiseToRupees(calc.reversalAmountPaise).toFixed(2)} (remaining reward: ₹${paiseToRupees(calc.remainingRewardPaise).toFixed(2)}).`,
              action_url: "/account#rewards-wallet",
              metadata: {
                referral_id: referral.id,
                order_id: params.orderId,
                reversal_paise: calc.reversalAmountPaise,
                remaining_paise: calc.remainingRewardPaise,
              },
            });
          }
        }
      }
    }
  }

  // PART B: Restore buyer's own redeemed store credit if order is cancelled / failed / fully refunded
  if (
    params.eventType === "cancelled" ||
    params.eventType === "failed_delivery" ||
    params.eventType === "full_refund"
  ) {
    const orderLedger = await adapter.listLedgerEntriesByOrder(params.orderId);
    const redemptionRow = orderLedger.find(
      (r) =>
        r.entry_type === "CHECKOUT_REDEMPTION" &&
        r.direction === "DEBIT" &&
        r.status === "REDEEMED"
    );

    if (redemptionRow) {
      const expiresAtIso = computeRewardExpiresAt(nowIso, settings.reward_expiry_days);
      const restoreRes = await adapter.insertLedgerEntry({
        transaction_code: generateTransactionCode("RST"),
        idempotency_key: `restore_redemption:${params.orderId}`,
        user_id: redemptionRow.user_id,
        referral_id: null,
        referrer_user_id: null,
        referred_user_id: null,
        order_id: params.orderId,
        razorpay_order_id: redemptionRow.razorpay_order_id ?? null,
        entry_type: "REDEMPTION_RESTORE",
        direction: "CREDIT",
        amount_paise: redemptionRow.amount_paise,
        status: "AVAILABLE",
        available_at: nowIso,
        redeemed_at: null,
        reversed_at: null,
        expires_at: expiresAtIso,
        reversal_reason: null,
        notes: `Store credit restored after order #${params.orderId} (${params.eventType})`,
        metadata: { original_redemption_id: redemptionRow.id },
      });

      if (!restoreRes.duplicate) {
        buyerRedemptionRestoredPaise = redemptionRow.amount_paise;
        await adapter.insertNotificationIdempotent({
          user_id: redemptionRow.user_id,
          idempotency_key: `restore_redemption_notif:${params.orderId}`,
          category: "referral_rewards",
          event_type: "reward_available",
          title: `₹${paiseToRupees(redemptionRow.amount_paise).toFixed(2)} Store Credit Restored`,
          message: `The ₹${paiseToRupees(redemptionRow.amount_paise).toFixed(2)} store credit used on order #${params.orderId} has been restored to your SWAMY FOODS Rewards Wallet.`,
          action_url: "/account#rewards-wallet",
          metadata: { order_id: params.orderId, restored_paise: redemptionRow.amount_paise },
        });
      }
    }

    // Release any lingering reservation tied to this order
    const ordBrief = await adapter.getOrderBrief(params.orderId);
    if (ordBrief?.razorpay_order_id) {
      await adapter.releaseReservationAtomic({
        razorpayOrderId: ordBrief.razorpay_order_id,
        reason: `Order ${params.eventType}`,
        nowIso,
      });
    }
  }

  return {
    referralAction,
    reversedPaise,
    buyerRedemptionRestoredPaise,
  };
}

// ---------------------------------------------------------------------------
// 8. CHECKOUT REDEMPTION EVALUATION, RESERVATION, CONFIRMATION & RELEASE
// ---------------------------------------------------------------------------

export async function evaluateCheckoutRewardsForUser(
  params: {
    userId: string | null;
    useRewards: boolean;
    requestedRewardRupees?: number | null;
    subtotalRupees: number;
    couponAndOfferDiscountRupees: number;
    items: OrderLineForReferral[];
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  availableRupees: number;
  spendableAvailableRupees: number;
  maxRedeemableRupees: number;
  appliedPaise: number;
  appliedRupees: number;
  error?: string;
}> {
  if (!params.userId) {
    return {
      availableRupees: 0,
      spendableAvailableRupees: 0,
      maxRedeemableRupees: 0,
      appliedPaise: 0,
      appliedRupees: 0,
      error: params.useRewards
        ? "Sign in to redeem your SWAMY FOODS Rewards Wallet."
        : undefined,
    };
  }

  const { settings, migrationPending } = await getReferralSettings(adapter);
  if (migrationPending) {
    return {
      availableRupees: 0,
      spendableAvailableRupees: 0,
      maxRedeemableRupees: 0,
      appliedPaise: 0,
      appliedRupees: 0,
      error: params.useRewards ? "Rewards wallet is temporarily unavailable." : undefined,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const [account, entries, reservations] = await Promise.all([
    adapter.getAccountByUserId(params.userId),
    adapter.listLedgerEntriesByUser(params.userId),
    adapter.listActiveReservationsByUser(params.userId, nowIso),
  ]);

  const wallet = computeWalletSummaryFromLedger({
    entries,
    reservations,
    nowMs,
  });

  const calc = computeCheckoutRewardRedemption({
    useRewards: params.useRewards,
    requestedRewardRupees: params.requestedRewardRupees,
    spendableAvailablePaise: wallet.spendableAvailablePaise,
    settings,
    subtotalPaise: rupeesToPaise(params.subtotalRupees),
    couponAndOfferDiscountPaise: rupeesToPaise(params.couponAndOfferDiscountRupees),
    items: params.items,
    accountSuspended: Boolean(account?.is_suspended),
  });

  return {
    availableRupees: wallet.availableRupees,
    spendableAvailableRupees: wallet.spendableAvailableRupees,
    maxRedeemableRupees: calc.maxRedeemableRupees,
    appliedPaise: calc.appliedPaise,
    appliedRupees: calc.appliedRupees,
    error: calc.error,
  };
}

export async function reserveWalletCreditForCheckout(
  params: {
    userId: string;
    razorpayOrderId: string;
    requestedRewardRupees?: number | null;
    subtotalRupees: number;
    couponAndOfferDiscountRupees: number;
    items: OrderLineForReferral[];
    ttlMinutes?: number;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  success: boolean;
  reservedPaise: number;
  reservedRupees: number;
  duplicate?: boolean;
  error?: string;
}> {
  return withUserLock(params.userId, async () => {
    const nowMs = params.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Ensure user has a referral account anchor row before locking
    await getOrCreateReferralAccount({ userId: params.userId }, adapter);

    const evalRes = await evaluateCheckoutRewardsForUser(
      {
        userId: params.userId,
        useRewards: true,
        requestedRewardRupees: params.requestedRewardRupees,
        subtotalRupees: params.subtotalRupees,
        couponAndOfferDiscountRupees: params.couponAndOfferDiscountRupees,
        items: params.items,
        nowMs,
      },
      adapter
    );

    if (evalRes.error || evalRes.appliedPaise <= 0) {
      return {
        success: false,
        reservedPaise: 0,
        reservedRupees: 0,
        error: evalRes.error || "No spendable rewards available for this order.",
      };
    }

    const atomic = await adapter.reserveBalanceAtomic({
      userId: params.userId,
      razorpayOrderId: params.razorpayOrderId,
      amountPaise: evalRes.appliedPaise,
      ttlMinutes: params.ttlMinutes ?? 30,
      nowIso,
    });

    if (!atomic.success) {
      return {
        success: false,
        reservedPaise: 0,
        reservedRupees: 0,
        error: atomic.error || "Unable to reserve store credit for checkout.",
      };
    }

    const reservedPaise = atomic.reservedPaise ?? evalRes.appliedPaise;
    return {
      success: true,
      duplicate: atomic.duplicate,
      reservedPaise,
      reservedRupees: paiseToRupees(reservedPaise),
    };
  });
}

export async function confirmWalletReservation(
  params: {
    razorpayOrderId: string;
    orderId: string;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  success: boolean;
  reservedPaise: number;
  reservedRupees: number;
  duplicate?: boolean;
  error?: string;
}> {
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const res = await adapter.confirmReservationAtomic({
    razorpayOrderId: params.razorpayOrderId,
    orderId: params.orderId,
    nowIso,
  });

  if (res.success && !res.noReservation && res.reservedPaise > 0 && res.userId) {
    await adapter.insertNotificationIdempotent({
      user_id: res.userId,
      idempotency_key: `reward_redeemed:${params.razorpayOrderId}`,
      category: "referral_rewards",
      event_type: "reward_redeemed",
      title: `₹${paiseToRupees(res.reservedPaise).toFixed(2)} Store Credit Redeemed`,
      message: `You redeemed ₹${paiseToRupees(res.reservedPaise).toFixed(2)} from your SWAMY FOODS Rewards Wallet on order #${params.orderId}.`,
      action_url: "/account#rewards-wallet",
      metadata: {
        order_id: params.orderId,
        razorpay_order_id: params.razorpayOrderId,
        amount_paise: res.reservedPaise,
      },
    });
  }

  return {
    success: res.success,
    reservedPaise: res.reservedPaise,
    reservedRupees: paiseToRupees(res.reservedPaise),
    duplicate: res.duplicate,
    error: res.error,
  };
}

export async function releaseWalletReservation(
  params: {
    razorpayOrderId: string;
    reason?: string;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{ success: boolean; released: boolean; reservedRupees: number }> {
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const res = await adapter.releaseReservationAtomic({
    razorpayOrderId: params.razorpayOrderId,
    reason: params.reason || "Checkout cancelled or payment failed",
    nowIso,
  });
  return {
    success: res.success,
    released: res.released,
    reservedRupees: paiseToRupees(res.reservedPaise || 0),
  };
}

export async function getWalletReservationByRazorpayOrderId(
  razorpayOrderId: string,
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<RewardReservation | null> {
  return adapter.getReservationByRazorpayOrderId(razorpayOrderId);
}

// ---------------------------------------------------------------------------
// 9. USER DASHBOARD (STRICT OWNER ISOLATION)
// ---------------------------------------------------------------------------

export async function getUserReferralDashboard(
  params: {
    userId: string;
    requestedMode?: ReferrerType;
    origin?: string;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  migrationPending: boolean;
  programActive: boolean;
  programInactiveReason?: string;
  account: ReferralAccount | null;
  shareUrl: string;
  whatsappShareUrl: string;
  wallet: WalletSummary;
  rules: {
    referrerBonusRupees: number;
    welcomeDiscountRupees: number;
    minFirstOrderRupees: number;
    waitingDays: number;
    expiryDays: number;
    maxRedemptionPerOrderRupees: number;
    maxRedemptionPctOfOrder: number;
    monthlyLimitRupees: number;
    eligibleCategories: string[];
  };
  stats: {
    totalReferrals: number;
    qualifiedFirstOrders: number;
    pendingRewardsCount: number;
    availableRewardsCount: number;
  };
  referrals: Array<{
    id: string;
    referredDisplayName: string;
    referrer_type: ReferrerType;
    status: ReferralStatus;
    first_order_id: string | null;
    first_order_amount_rupees: number | null;
    delivered_at: string | null;
    eligibility_ends_at: string | null;
    reward_amount_rupees: number;
    reversal_reason: string | null;
    created_at: string;
  }>;
  ledger: Array<{
    id: string;
    transaction_code: string;
    entry_type: RewardLedgerEntryType;
    direction: "CREDIT" | "DEBIT";
    amount_rupees: number;
    status: RewardStatus;
    order_id: string | null;
    available_at: string | null;
    redeemed_at: string | null;
    reversed_at: string | null;
    expires_at: string | null;
    reversal_reason: string | null;
    notes: string | null;
    created_at: string;
  }>;
  notifications: UserNotificationRecord[];
  unreadNotificationsCount: number;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const [{ settings, masterSwitchEnabled, migrationPending }, { account }] =
    await Promise.all([
      getReferralSettings(adapter),
      getOrCreateReferralAccount(
        { userId: params.userId, requestedMode: params.requestedMode },
        adapter
      ),
    ]);

  const referrerType: ReferrerType = account?.referrer_type || params.requestedMode || "customer";
  const activeCheck = isReferralProgramActiveForType({
    masterSwitchEnabled,
    settings,
    referrerType,
    nowMs,
  });

  if (migrationPending || !account) {
    return {
      migrationPending: true,
      programActive: false,
      programInactiveReason: "Referral database migration pending.",
      account: null,
      shareUrl: "",
      whatsappShareUrl: "",
      wallet: computeWalletSummaryFromLedger({ entries: [], reservations: [], nowMs }),
      rules: {
        referrerBonusRupees: paiseToRupees(resolveReferrerBonusPaise(settings, referrerType)),
        welcomeDiscountRupees: paiseToRupees(settings.welcome_discount_paise),
        minFirstOrderRupees: paiseToRupees(settings.min_first_order_paise),
        waitingDays: settings.reward_release_waiting_days,
        expiryDays: settings.reward_expiry_days,
        maxRedemptionPerOrderRupees: paiseToRupees(settings.max_redemption_per_order_paise),
        maxRedemptionPctOfOrder: settings.max_redemption_pct_of_order,
        monthlyLimitRupees: paiseToRupees(settings.monthly_referral_reward_limit_paise),
        eligibleCategories: settings.eligible_categories,
      },
      stats: {
        totalReferrals: 0,
        qualifiedFirstOrders: 0,
        pendingRewardsCount: 0,
        availableRewardsCount: 0,
      },
      referrals: [],
      ledger: [],
      notifications: [],
      unreadNotificationsCount: 0,
    };
  }

  const [referrals, ledgerEntries, activeReservations, notifications] =
    await Promise.all([
      adapter.listReferralsByReferrer(params.userId),
      adapter.listLedgerEntriesByUser(params.userId),
      adapter.listActiveReservationsByUser(params.userId, nowIso),
      adapter.listNotificationsByUser(params.userId, 25),
    ]);

  const referredIds = referrals.map((r) => r.referred_user_id);
  const profilesMap = await adapter.getProfilesByIds(referredIds);

  const wallet = computeWalletSummaryFromLedger({
    entries: ledgerEntries,
    reservations: activeReservations,
    nowMs,
  });

  const shareUrl = buildReferralShareUrl(account.referral_code, params.origin);
  const whatsappShareUrl = buildWhatsAppShareUrl({
    referralCode: account.referral_code,
    shareUrl,
    welcomeDiscountPaise: settings.welcome_discount_paise,
    referrerType: account.referrer_type,
  });

  return {
    migrationPending: false,
    programActive: activeCheck.active,
    programInactiveReason: activeCheck.reason,
    account,
    shareUrl,
    whatsappShareUrl,
    wallet,
    rules: {
      referrerBonusRupees: paiseToRupees(
        resolveReferrerBonusPaise(settings, account.referrer_type)
      ),
      welcomeDiscountRupees: paiseToRupees(settings.welcome_discount_paise),
      minFirstOrderRupees: paiseToRupees(settings.min_first_order_paise),
      waitingDays: settings.reward_release_waiting_days,
      expiryDays: settings.reward_expiry_days,
      maxRedemptionPerOrderRupees: paiseToRupees(settings.max_redemption_per_order_paise),
      maxRedemptionPctOfOrder: settings.max_redemption_pct_of_order,
      monthlyLimitRupees: paiseToRupees(settings.monthly_referral_reward_limit_paise),
      eligibleCategories: settings.eligible_categories,
    },
    stats: {
      totalReferrals: referrals.length,
      qualifiedFirstOrders: referrals.filter((r) => Boolean(r.first_order_id)).length,
      pendingRewardsCount: referrals.filter((r) => r.status === "PENDING").length,
      availableRewardsCount: referrals.filter((r) => r.status === "AVAILABLE").length,
    },
    referrals: referrals.map((r) => ({
      id: r.id,
      referredDisplayName: maskPublicDisplayName(
        profilesMap.get(r.referred_user_id) || null,
        "customer"
      ),
      referrer_type: r.referrer_type,
      status: r.status,
      first_order_id: r.first_order_id,
      first_order_amount_rupees:
        r.first_order_amount_paise !== null
          ? paiseToRupees(r.first_order_amount_paise)
          : null,
      delivered_at: r.delivered_at,
      eligibility_ends_at: r.eligibility_ends_at,
      reward_amount_rupees: paiseToRupees(r.reward_amount_paise),
      reversal_reason: r.reversal_reason,
      created_at: r.created_at,
    })),
    ledger: ledgerEntries.map((e) => ({
      id: e.id,
      transaction_code: e.transaction_code,
      entry_type: e.entry_type,
      direction: e.direction,
      amount_rupees: paiseToRupees(e.amount_paise),
      status: e.status,
      order_id: e.order_id,
      available_at: e.available_at,
      redeemed_at: e.redeemed_at,
      reversed_at: e.reversed_at,
      expires_at: e.expires_at,
      reversal_reason: e.reversal_reason,
      notes: e.notes,
      created_at: e.created_at,
    })),
    notifications,
    unreadNotificationsCount: notifications.filter((n) => !n.is_read).length,
  };
}

export async function markUserNotificationsRead(
  userId: string,
  notificationIds?: string[],
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<number> {
  return adapter.markNotificationsRead(userId, notificationIds);
}

// ---------------------------------------------------------------------------
// 10. ADMIN OVERVIEW, FRAUD SUSPENSION & AUDITED MANUAL ADJUSTMENT
// ---------------------------------------------------------------------------

export async function getAdminReferralOverview(
  params?: {
    search?: string;
    category?: string;
    status?: string;
    flaggedOnly?: boolean;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  migrationPending: boolean;
  masterSwitchEnabled: boolean;
  settings: ReferralSettings;
  financialReport: ReferralFinancialReport;
  accounts: Array<
    ReferralAccount & {
      displayName: string;
      businessName: string | null;
      wallet: WalletSummary;
      referralsCount: number;
    }
  >;
  referrals: Array<
    ReferralRecord & {
      referrerName: string;
      referredName: string;
      rewardAmountRupees: number;
      firstOrderAmountRupees: number | null;
    }
  >;
  ledger: Array<
    RewardLedgerEntry & {
      userName: string;
      amountRupees: number;
    }
  >;
  auditEvents: AuditEventRow[];
}> {
  const nowMs = params?.nowMs ?? Date.now();
  const { settings, masterSwitchEnabled, migrationPending } =
    await getReferralSettings(adapter);

  if (migrationPending) {
    return {
      migrationPending: true,
      masterSwitchEnabled,
      settings,
      financialReport: computeReferralFinancialReport({
        referrals: [],
        ledgerEntries: [],
        nowMs,
      }),
      accounts: [],
      referrals: [],
      ledger: [],
      auditEvents: [],
    };
  }

  const [allAccounts, allReferrals, allLedger, auditEvents] = await Promise.all([
    adapter.listAllAccounts(),
    adapter.listAllReferrals(),
    adapter.listAllLedgerEntries(),
    adapter.listReferralAuditEvents(50),
  ]);

  const userIds: string[] = [];
  for (const a of allAccounts) userIds.push(a.user_id);
  for (const r of allReferrals) {
    userIds.push(r.referrer_user_id, r.referred_user_id);
  }
  for (const l of allLedger) userIds.push(l.user_id);

  const profiles = await adapter.getProfilesByIds(userIds);
  const nameOf = (uid: string) => {
    const p = profiles.get(uid);
    return p?.business_name || p?.full_name || `${uid.slice(0, 8)}...`;
  };

  const financialReport = computeReferralFinancialReport({
    referrals: allReferrals,
    ledgerEntries: allLedger,
    nowMs,
  });

  const ledgerByUser = new Map<string, RewardLedgerEntry[]>();
  for (const l of allLedger) {
    const arr = ledgerByUser.get(l.user_id) || [];
    arr.push(l);
    ledgerByUser.set(l.user_id, arr);
  }

  const refCountByReferrer = new Map<string, number>();
  for (const r of allReferrals) {
    refCountByReferrer.set(
      r.referrer_user_id,
      (refCountByReferrer.get(r.referrer_user_id) || 0) + 1
    );
  }

  const q = (params?.search || "").trim().toLowerCase();
  const catFilter = (params?.category || "").trim().toLowerCase();
  const statusFilter = (params?.status || "").trim().toUpperCase();

  let accounts = allAccounts.map((acc) => {
    const p = profiles.get(acc.user_id);
    return {
      ...acc,
      displayName: p?.full_name || p?.business_name || `${acc.user_id.slice(0, 8)}...`,
      businessName: p?.business_name || null,
      wallet: computeWalletSummaryFromLedger({
        entries: ledgerByUser.get(acc.user_id) || [],
        nowMs,
      }),
      referralsCount: refCountByReferrer.get(acc.user_id) || 0,
    };
  });

  let referrals = allReferrals.map((r) => ({
    ...r,
    referrerName: nameOf(r.referrer_user_id),
    referredName: nameOf(r.referred_user_id),
    rewardAmountRupees: paiseToRupees(r.reward_amount_paise),
    firstOrderAmountRupees:
      r.first_order_amount_paise !== null
        ? paiseToRupees(r.first_order_amount_paise)
        : null,
  }));

  let ledger = allLedger.map((l) => ({
    ...l,
    userName: nameOf(l.user_id),
    amountRupees: paiseToRupees(l.amount_paise),
  }));

  if (catFilter && catFilter !== "all") {
    accounts = accounts.filter((a) => a.referrer_type === catFilter);
    referrals = referrals.filter((r) => r.referrer_type === catFilter);
  }

  if (statusFilter && statusFilter !== "ALL") {
    referrals = referrals.filter((r) => r.status === statusFilter);
    ledger = ledger.filter((l) => l.status === statusFilter);
  }

  if (params?.flaggedOnly) {
    accounts = accounts.filter((a) => a.is_suspended || a.risk_score >= 20 || a.risk_flags.length > 0);
  }

  if (q) {
    accounts = accounts.filter(
      (a) =>
        a.referral_code.toLowerCase().includes(q) ||
        a.displayName.toLowerCase().includes(q) ||
        (a.businessName || "").toLowerCase().includes(q) ||
        a.user_id.toLowerCase().includes(q)
    );
    referrals = referrals.filter(
      (r) =>
        r.referral_code.toLowerCase().includes(q) ||
        r.referrerName.toLowerCase().includes(q) ||
        r.referredName.toLowerCase().includes(q) ||
        (r.first_order_id || "").toLowerCase().includes(q)
    );
    ledger = ledger.filter(
      (l) =>
        l.transaction_code.toLowerCase().includes(q) ||
        l.userName.toLowerCase().includes(q) ||
        (l.order_id || "").toLowerCase().includes(q) ||
        (l.notes || "").toLowerCase().includes(q)
    );
  }

  return {
    migrationPending: false,
    masterSwitchEnabled,
    settings,
    financialReport,
    accounts,
    referrals,
    ledger,
    auditEvents,
  };
}

export async function adminSuspendReferralAccount(
  params: {
    targetUserId: string;
    suspend: boolean;
    reason: string;
    adminUserId: string;
    adminEmail: string | null;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{ success: boolean; account?: ReferralAccount; error?: string }> {
  const cleanReason = String(params.reason || "").trim();
  if (cleanReason.length < 5) {
    return {
      success: false,
      error: "A clear audit reason (minimum 5 characters) is mandatory.",
    };
  }

  const existing = await adapter.getAccountByUserId(params.targetUserId);
  if (!existing) {
    return { success: false, error: "Referral account not found for the specified user." };
  }

  const nowIso = new Date().toISOString();
  const updated = await adapter.updateAccount(params.targetUserId, {
    is_suspended: params.suspend,
    suspension_reason: params.suspend ? cleanReason : null,
    suspended_by: params.suspend ? params.adminUserId : null,
    suspended_at: params.suspend ? nowIso : null,
  });

  if (!updated) {
    return { success: false, error: "Failed to update referral account suspension status." };
  }

  await adapter.recordAuditEvent({
    user_id: params.adminUserId,
    event_type: params.suspend
      ? "referral_account_suspended"
      : "referral_account_unsuspended",
    route: "/api/admin/referrals",
    details: {
      actor_email: params.adminEmail,
      target_user_id: params.targetUserId,
      referral_code: existing.referral_code,
      previous_suspended: existing.is_suspended,
      new_suspended: params.suspend,
      reason: cleanReason,
      timestamp: nowIso,
    },
  });

  return { success: true, account: updated };
}

export async function adminAdjustReward(
  params: {
    targetUserId: string;
    direction: "CREDIT" | "DEBIT";
    amountRupees: number;
    reason: string;
    adminUserId: string;
    adminEmail: string | null;
    nowMs?: number;
  },
  adapter: ReferralStoreAdapter = defaultAdapter
): Promise<{
  success: boolean;
  entry?: RewardLedgerEntry;
  wallet?: WalletSummary;
  error?: string;
}> {
  const cleanReason = String(params.reason || "").trim();
  if (cleanReason.length < 5) {
    return {
      success: false,
      error: "A mandatory audit reason (minimum 5 characters) is required for manual reward adjustments.",
    };
  }

  const amountPaise = rupeesToPaise(params.amountRupees);
  if (amountPaise <= 0 || amountPaise > 10_000_000) {
    return {
      success: false,
      error: "Adjustment amount must be greater than ₹0 and within safe bounds.",
    };
  }

  return withUserLock(params.targetUserId, async () => {
    const nowMs = params.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const { settings } = await adapter.getSettings();

    // Ensure wallet account exists
    await getOrCreateReferralAccount({ userId: params.targetUserId }, adapter);

    const [entries, activeReservations] = await Promise.all([
      adapter.listLedgerEntriesByUser(params.targetUserId),
      adapter.listActiveReservationsByUser(params.targetUserId, nowIso),
    ]);
    const currentWallet = computeWalletSummaryFromLedger({
      entries,
      reservations: activeReservations,
      nowMs,
    });

    if (
      params.direction === "DEBIT" &&
      amountPaise > currentWallet.spendableAvailablePaise
    ) {
      return {
        success: false,
        error: `Cannot debit ₹${paiseToRupees(amountPaise).toFixed(2)}: user's spendable available balance is only ₹${currentWallet.spendableAvailableRupees.toFixed(2)}.`,
      };
    }

    const entryType: RewardLedgerEntryType =
      params.direction === "CREDIT" ? "ADMIN_CREDIT" : "ADMIN_DEBIT";
    const expiresAtIso =
      params.direction === "CREDIT"
        ? computeRewardExpiresAt(nowIso, settings.reward_expiry_days)
        : null;

    const { entry } = await adapter.insertLedgerEntry({
      transaction_code: generateTransactionCode(
        params.direction === "CREDIT" ? "ACR" : "ADB"
      ),
      idempotency_key: `admin_adj:${params.targetUserId}:${randomUUID()}`,
      user_id: params.targetUserId,
      referral_id: null,
      referrer_user_id: null,
      referred_user_id: null,
      order_id: null,
      entry_type: entryType,
      direction: params.direction,
      amount_paise: amountPaise,
      status: "AVAILABLE",
      available_at: nowIso,
      redeemed_at: null,
      reversed_at: null,
      expires_at: expiresAtIso,
      reversal_reason: params.direction === "DEBIT" ? cleanReason : null,
      notes: `Admin manual ${params.direction.toLowerCase()}: ${cleanReason}`,
      actor_user_id: params.adminUserId,
      metadata: {
        actor_email: params.adminEmail,
        reason: cleanReason,
        previous_available_paise: currentWallet.availablePaise,
      },
    });

    await adapter.recordAuditEvent({
      user_id: params.adminUserId,
      event_type: "referral_manual_adjustment",
      route: "/api/admin/referrals",
      details: {
        actor_email: params.adminEmail,
        target_user_id: params.targetUserId,
        direction: params.direction,
        amount_paise: amountPaise,
        amount_rupees: paiseToRupees(amountPaise),
        reason: cleanReason,
        transaction_code: entry?.transaction_code || null,
        timestamp: nowIso,
      },
    });

    await adapter.insertNotificationIdempotent({
      user_id: params.targetUserId,
      idempotency_key: `admin_adj_notif:${entry?.id || randomUUID()}`,
      category: "referral_rewards",
      event_type:
        params.direction === "CREDIT" ? "reward_available" : "reward_reversed",
      title:
        params.direction === "CREDIT"
          ? `₹${paiseToRupees(amountPaise).toFixed(2)} Store Credit Added by SWAMY FOODS`
          : `₹${paiseToRupees(amountPaise).toFixed(2)} Store Credit Adjustment`,
      message: `${params.direction === "CREDIT" ? "Credited" : "Adjusted"} ₹${paiseToRupees(amountPaise).toFixed(2)} on your SWAMY FOODS Rewards Wallet. Reason: ${cleanReason}`,
      action_url: "/account#rewards-wallet",
      metadata: { transaction_code: entry?.transaction_code || null },
    });

    const refreshedEntries = await adapter.listLedgerEntriesByUser(params.targetUserId);
    const updatedWallet = computeWalletSummaryFromLedger({
      entries: refreshedEntries,
      reservations: activeReservations,
      nowMs,
    });

    return { success: true, entry: entry || undefined, wallet: updatedWallet };
  });
}
