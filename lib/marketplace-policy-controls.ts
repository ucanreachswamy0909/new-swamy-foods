/**
 * SWAMY FOODS — Database-Backed Admin Pricing & Order Notification Policy Controls
 *
 * Covers Module A4 (Pricing Modes ON/OFF) & Module C (Admin ON/OFF & Numeric Controls):
 * - Stored in `public.sf_marketplace_policy_controls` (separate from the 46 core storefront
 *   feature switches in `sf_feature_controls` so existing controls remain 100% preserved).
 * - Enforces safety invariants server-side:
 *   * `minimum_seller_payout_protection` cannot be silently bypassed without explicit confirmation.
 *   * Numeric limits (reminder frequency seconds, acceptance timeout minutes) are bounds-checked.
 * - Every Admin change is audit-logged to `public.sf_audit_events`.
 */

import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";

export type MarketplacePolicyCategory = "pricing_modes" | "commercial_models" | "order_alerts";

export type MarketplacePolicyKey =
  // Module A4 — Pricing Modes
  | "seller_suggested_price_mode"
  | "admin_final_price_list_mode"
  | "seller_approval_required"
  | "automatic_price_updates"
  | "minimum_seller_payout_protection"
  | "platform_margin_validation"
  // Module C — Pricing & Commercial Workflow Controls
  | "seller_price_submission_enabled"
  | "admin_price_review_enabled"
  | "seller_price_approval_enabled"
  | "commission_model_enabled"
  | "admin_final_price_model_enabled"
  // Module C — Order Sound, Push, Timeout & Escalation Controls
  | "new_order_sound_enabled"
  | "reminder_frequency_seconds"
  | "web_push_notifications_enabled"
  | "order_acceptance_timeout_minutes"
  | "admin_escalation_alerts_enabled";

export type MarketplacePolicyDefinition = {
  policy_key: MarketplacePolicyKey;
  category: MarketplacePolicyCategory;
  label: string;
  description: string;
  default_enabled: boolean;
  numeric_value_label?: string;
  default_numeric_value?: number | null;
  min_numeric_value?: number;
  max_numeric_value?: number;
  partner_readable?: boolean;
  safety_locked_warning?: string;
};

export type MarketplacePolicyRecord = {
  policy_key: MarketplacePolicyKey;
  category: MarketplacePolicyCategory;
  label: string;
  description: string;
  is_enabled: boolean;
  numeric_value: number | null;
  config_json: Record<string, unknown>;
  updated_by: string | null;
  updated_by_email: string | null;
  updated_at: string | null;
};

export const MARKETPLACE_POLICY_DEFINITIONS: readonly MarketplacePolicyDefinition[] = [
  // Module A4 — Pricing Modes
  {
    policy_key: "seller_suggested_price_mode",
    category: "pricing_modes",
    label: "Seller Suggested Price Mode",
    description:
      "Allow Sellers to submit suggested customer selling prices alongside manufacturing cost and minimum payout.",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "admin_final_price_list_mode",
    category: "pricing_modes",
    label: "Admin Final Price List Mode",
    description:
      "Allow SWAMY FOODS Admin to review Seller price submissions and prepare the final customer-facing price list.",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "seller_approval_required",
    category: "pricing_modes",
    label: "Seller Approval Required (Mandatory Gate)",
    description:
      "Require explicit Seller approval on proposed customer price, net payout, and deductions before publishing.",
    default_enabled: true,
    partner_readable: true,
    safety_locked_warning:
      "Published prices always require Seller approval before changing agreed payout terms.",
  },
  {
    policy_key: "automatic_price_updates",
    category: "pricing_modes",
    label: "Automatic Price Updates",
    description:
      "Recommended OFF. Even if enabled, automated price adjustments are strictly blocked from violating Seller-approved payout terms.",
    default_enabled: false,
    partner_readable: false,
  },
  {
    policy_key: "minimum_seller_payout_protection",
    category: "pricing_modes",
    label: "Minimum Seller Payout Protection",
    description:
      "Blocks publishing or proposing any selling price that yields less than the Seller's agreed minimum payout.",
    default_enabled: true,
    partner_readable: true,
    safety_locked_warning:
      "Minimum Seller Payout Protection cannot be bypassed silently without a new explicit Seller agreement.",
  },
  {
    policy_key: "platform_margin_validation",
    category: "pricing_modes",
    label: "Platform Margin Validation",
    description:
      "Blocks negative platform margins unless Admin records explicit margin override authorization and audit reason.",
    default_enabled: true,
    partner_readable: false,
  },

  // Module C — Commercial Pricing Workflow Controls
  {
    policy_key: "seller_price_submission_enabled",
    category: "commercial_models",
    label: "Seller Price Submission",
    description:
      "Allow approved Business Partners to submit and revise product price lists for Admin review.",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "admin_price_review_enabled",
    category: "commercial_models",
    label: "Admin Price Review Workflow",
    description:
      "Enable Admin price review queue, margin preview, and revised price proposals to Sellers.",
    default_enabled: true,
    partner_readable: false,
  },
  {
    policy_key: "seller_price_approval_enabled",
    category: "commercial_models",
    label: "Seller Price Approval Portal",
    description:
      "Allow Sellers to review Admin-proposed final prices and explicitly approve or reject before listing.",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "commission_model_enabled",
    category: "commercial_models",
    label: "Commission Model (Model 1)",
    description:
      "Enable Hybrid Commission Model (Seller sets price; SWAMY FOODS deducts Seller/Category/Global commission).",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "admin_final_price_model_enabled",
    category: "commercial_models",
    label: "Admin Final Price / Agreed Payout Model (Model 2)",
    description:
      "Enable Admin Final Price List Model where platform gross margin is customer price minus agreed Seller payout (no double commission).",
    default_enabled: true,
    partner_readable: true,
  },

  // Module C — Order Sound, Push, Timeout & Escalation Controls
  {
    policy_key: "new_order_sound_enabled",
    category: "order_alerts",
    label: "New Order Alert Sound",
    description:
      "Play an audible alert chime in the Partner Dashboard whenever a new order arrives pending acceptance.",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "reminder_frequency_seconds",
    category: "order_alerts",
    label: "Pending Order Reminder Frequency",
    description:
      "Repeat audible & visual order reminder at this interval (seconds) until the Seller accepts or rejects.",
    default_enabled: true,
    numeric_value_label: "Seconds between reminders",
    default_numeric_value: 30,
    min_numeric_value: 10,
    max_numeric_value: 300,
    partner_readable: true,
  },
  {
    policy_key: "web_push_notifications_enabled",
    category: "order_alerts",
    label: "Web Push / Background Notifications",
    description:
      "Send background browser Web Push notifications to Sellers when supported and permission is granted.",
    default_enabled: true,
    partner_readable: true,
  },
  {
    policy_key: "order_acceptance_timeout_minutes",
    category: "order_alerts",
    label: "Order Acceptance Timeout",
    description:
      "Maximum minutes a Seller has to accept a new order before Admin escalation triggers (never auto-accepts).",
    default_enabled: true,
    numeric_value_label: "Timeout (minutes)",
    default_numeric_value: 15,
    min_numeric_value: 5,
    max_numeric_value: 240,
    partner_readable: true,
  },
  {
    policy_key: "admin_escalation_alerts_enabled",
    category: "order_alerts",
    label: "Admin Escalation Alerts",
    description:
      "Automatically notify SWAMY FOODS Admin when a Seller misses the acceptance timeout or rejects an order.",
    default_enabled: true,
    partner_readable: false,
  },
];

export const MARKETPLACE_POLICY_MAP = new Map<
  MarketplacePolicyKey,
  MarketplacePolicyDefinition
>(MARKETPLACE_POLICY_DEFINITIONS.map((d) => [d.policy_key, d]));

export function isValidMarketplacePolicyKey(key: string): key is MarketplacePolicyKey {
  return MARKETPLACE_POLICY_MAP.has(key as MarketplacePolicyKey);
}

export function buildDefaultMarketplacePolicies(): MarketplacePolicyRecord[] {
  return MARKETPLACE_POLICY_DEFINITIONS.map((def) => ({
    policy_key: def.policy_key,
    category: def.category,
    label: def.label,
    description: def.description,
    is_enabled: def.default_enabled,
    numeric_value: def.default_numeric_value ?? null,
    config_json: {},
    updated_by: null,
    updated_by_email: null,
    updated_at: null,
  }));
}

export type MarketplacePolicySummaryMap = {
  flags: Record<MarketplacePolicyKey, boolean>;
  reminderFrequencySeconds: number;
  orderAcceptanceTimeoutMinutes: number;
};

export function buildPolicySummaryMap(
  records: MarketplacePolicyRecord[]
): MarketplacePolicySummaryMap {
  const flags = {} as Record<MarketplacePolicyKey, boolean>;
  let reminderFrequencySeconds = 30;
  let orderAcceptanceTimeoutMinutes = 15;

  for (const def of MARKETPLACE_POLICY_DEFINITIONS) {
    flags[def.policy_key] = def.default_enabled;
  }

  for (const rec of records) {
    flags[rec.policy_key] = rec.is_enabled === true;
    if (
      rec.policy_key === "reminder_frequency_seconds" &&
      rec.numeric_value !== null &&
      Number.isFinite(rec.numeric_value)
    ) {
      reminderFrequencySeconds = Math.min(300, Math.max(10, Math.round(rec.numeric_value)));
    }
    if (
      rec.policy_key === "order_acceptance_timeout_minutes" &&
      rec.numeric_value !== null &&
      Number.isFinite(rec.numeric_value)
    ) {
      orderAcceptanceTimeoutMinutes = Math.min(240, Math.max(5, Math.round(rec.numeric_value)));
    }
  }

  return {
    flags,
    reminderFrequencySeconds,
    orderAcceptanceTimeoutMinutes,
  };
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return code === "42P01" || code === "PGRST205" || msg.includes("does not exist");
}

let cachedPolicies: {
  expiresAt: number;
  records: MarketplacePolicyRecord[];
  summary: MarketplacePolicySummaryMap;
  migrationPending: boolean;
} | null = null;

export function clearMarketplacePoliciesCache() {
  cachedPolicies = null;
}

export async function getMarketplacePolicies(options?: {
  bypassCache?: boolean;
}): Promise<{
  records: MarketplacePolicyRecord[];
  summary: MarketplacePolicySummaryMap;
  migrationPending: boolean;
}> {
  if (!options?.bypassCache && cachedPolicies && cachedPolicies.expiresAt > Date.now()) {
    return {
      records: cachedPolicies.records,
      summary: cachedPolicies.summary,
      migrationPending: cachedPolicies.migrationPending,
    };
  }

  const defaults = buildDefaultMarketplacePolicies();
  if (!isSupabaseAdminConfigured) {
    return {
      records: defaults,
      summary: buildPolicySummaryMap(defaults),
      migrationPending: true,
    };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_marketplace_policy_controls")
      .select(
        "policy_key, category, label, description, is_enabled, numeric_value, config_json, updated_by, updated_by_email, updated_at"
      );

    if (error) {
      return {
        records: defaults,
        summary: buildPolicySummaryMap(defaults),
        migrationPending: isMissingTableError(error),
      };
    }

    const rowByKey = new Map<string, Record<string, unknown>>();
    for (const row of (data || []) as Array<Record<string, unknown>>) {
      const k = String(row.policy_key || "").trim();
      if (k) rowByKey.set(k, row);
    }

    const merged: MarketplacePolicyRecord[] = MARKETPLACE_POLICY_DEFINITIONS.map((def) => {
      const row = rowByKey.get(def.policy_key);
      if (!row) {
        return {
          policy_key: def.policy_key,
          category: def.category,
          label: def.label,
          description: def.description,
          is_enabled: def.default_enabled,
          numeric_value: def.default_numeric_value ?? null,
          config_json: {},
          updated_by: null,
          updated_by_email: null,
          updated_at: null,
        };
      }
      return {
        policy_key: def.policy_key,
        category: def.category,
        label: def.label,
        description: def.description,
        is_enabled: typeof row.is_enabled === "boolean" ? row.is_enabled : def.default_enabled,
        numeric_value:
          row.numeric_value !== null && row.numeric_value !== undefined
            ? Number(row.numeric_value)
            : def.default_numeric_value ?? null,
        config_json:
          row.config_json && typeof row.config_json === "object" && !Array.isArray(row.config_json)
            ? (row.config_json as Record<string, unknown>)
            : {},
        updated_by: typeof row.updated_by === "string" ? row.updated_by : null,
        updated_by_email: typeof row.updated_by_email === "string" ? row.updated_by_email : null,
        updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
      };
    });

    const summary = buildPolicySummaryMap(merged);
    cachedPolicies = {
      expiresAt: Date.now() + 3_000,
      records: merged,
      summary,
      migrationPending: false,
    };

    return { records: merged, summary, migrationPending: false };
  } catch {
    return {
      records: defaults,
      summary: buildPolicySummaryMap(defaults),
      migrationPending: true,
    };
  }
}

export async function updateMarketplacePolicy(params: {
  policyKey: MarketplacePolicyKey;
  isEnabled: boolean;
  numericValue?: number | null;
  confirmSafetyOverride?: boolean;
  adminUserId: string;
  adminEmail: string | null;
}): Promise<{
  success: boolean;
  record?: MarketplacePolicyRecord;
  error?: string;
  migrationPending?: boolean;
}> {
  const def = MARKETPLACE_POLICY_MAP.get(params.policyKey);
  if (!def) {
    return { success: false, error: `Unknown policy key: ${params.policyKey}` };
  }

  // Safety rule: Minimum Seller Payout Protection can NEVER be disabled silently.
  if (
    params.policyKey === "minimum_seller_payout_protection" &&
    params.isEnabled === false
  ) {
    return {
      success: false,
      error:
        "Minimum Seller Payout Protection cannot be disabled. Seller-approved payouts are permanently protected by platform policy.",
    };
  }

  // Safety rule: Seller Approval Required cannot be disabled without explicit confirmation
  if (
    params.policyKey === "seller_approval_required" &&
    params.isEnabled === false &&
    params.confirmSafetyOverride !== true
  ) {
    return {
      success: false,
      error:
        "Turning off Seller Approval Required needs explicit Admin safety confirmation and still never allows reducing Seller-approved payout terms.",
    };
  }

  let validatedNumeric: number | null = def.default_numeric_value ?? null;
  if (def.min_numeric_value !== undefined && def.max_numeric_value !== undefined) {
    const rawNum =
      params.numericValue !== undefined && params.numericValue !== null
        ? Number(params.numericValue)
        : def.default_numeric_value ?? def.min_numeric_value;

    if (
      !Number.isFinite(rawNum) ||
      rawNum < def.min_numeric_value ||
      rawNum > def.max_numeric_value
    ) {
      return {
        success: false,
        error: `${def.label} must be between ${def.min_numeric_value} and ${def.max_numeric_value}.`,
      };
    }
    validatedNumeric = Math.round(rawNum);
  }

  if (!isSupabaseAdminConfigured) {
    return { success: false, error: "Database is not configured." };
  }

  const { records: beforeRecords } = await getMarketplacePolicies({ bypassCache: true });
  const before = beforeRecords.find((r) => r.policy_key === params.policyKey);
  const nowIso = new Date().toISOString();

  const payload = {
    policy_key: def.policy_key,
    category: def.category,
    label: def.label,
    description: def.description,
    is_enabled: params.isEnabled === true,
    numeric_value: validatedNumeric,
    updated_by: params.adminUserId,
    updated_by_email: params.adminEmail,
    updated_at: nowIso,
  };

  const { data, error } = await supabaseAdmin
    .from("sf_marketplace_policy_controls")
    .upsert(payload, { onConflict: "policy_key" })
    .select("*")
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return {
        success: false,
        migrationPending: true,
        error:
          "Marketplace policy controls table is pending migration 20261128_hybrid_commission_pricing_order_alerts.sql.",
      };
    }
    return { success: false, error: error.message || "Failed to update policy control." };
  }

  clearMarketplacePoliciesCache();

  try {
    await supabaseAdmin.from("sf_audit_events").insert({
      user_id: params.adminUserId,
      event_type: "marketplace_policy_updated",
      route: "/api/admin/marketplace-controls",
      details: {
        actor_email: params.adminEmail,
        policy_key: def.policy_key,
        label: def.label,
        previous_enabled: before?.is_enabled ?? def.default_enabled,
        new_enabled: params.isEnabled === true,
        previous_numeric_value: before?.numeric_value ?? def.default_numeric_value ?? null,
        new_numeric_value: validatedNumeric,
        updated_at: nowIso,
      },
    });
  } catch {
    // Non-blocking audit
  }

  return {
    success: true,
    record: {
      policy_key: def.policy_key,
      category: def.category,
      label: def.label,
      description: def.description,
      is_enabled: Boolean(data.is_enabled),
      numeric_value:
        data.numeric_value !== null && data.numeric_value !== undefined
          ? Number(data.numeric_value)
          : null,
      config_json:
        data.config_json && typeof data.config_json === "object"
          ? (data.config_json as Record<string, unknown>)
          : {},
      updated_by: typeof data.updated_by === "string" ? data.updated_by : null,
      updated_by_email: typeof data.updated_by_email === "string" ? data.updated_by_email : null,
      updated_at: typeof data.updated_at === "string" ? data.updated_at : null,
    },
  };
}
