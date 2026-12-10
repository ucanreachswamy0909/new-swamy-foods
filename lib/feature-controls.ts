/**
 * SWAMY FOODS — Centralized Admin ON/OFF Feature Control System
 *
 * Single source of truth for all 46 server-side & storefront ON/OFF switches.
 * - Primary Persistence: `public.sf_feature_controls` (service-role write, Admin RBAC).
 * - Existing-Schema DB Fallback: If `public.sf_feature_controls` is not yet created
 *   (`42P01` / `PGRST205`), reads and persists switch updates cleanly in the existing
 *   `public.sf_audit_events` ledger (`event_type = 'feature_control_updated'`).
 *   This guarantees all 46 switches persist across refreshes and sessions immediately
 *   without local-only state or duplicate tables, and migration
 *   `20261130_feature_controls_complete_46_sync.sql` automatically replays those
 *   audit states into `sf_feature_controls` when installed.
 * - Never exposes admin emails or internal metadata in `getPublicFeatureFlags()`.
 */

import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  FEATURE_CONTROL_DEFINITIONS,
  FEATURE_CONTROL_DEFINITION_MAP,
  buildDefaultFeatureControlRecords,
  getDefaultFeatureControlMap,
  isValidFeatureControlKey,
  type FeatureControlCategory,
  type FeatureControlDefinition,
  type FeatureControlKey,
  type FeatureControlRecord,
  type FeatureControlStorageMode,
  type FeatureControlUiGroup,
} from "@/lib/feature-controls-definitions";

export {
  FEATURE_CONTROL_DEFINITIONS,
  FEATURE_CONTROL_DEFINITION_MAP,
  buildDefaultFeatureControlRecords,
  getDefaultFeatureControlMap,
  isValidFeatureControlKey,
  type FeatureControlCategory,
  type FeatureControlDefinition,
  type FeatureControlKey,
  type FeatureControlRecord,
  type FeatureControlStorageMode,
  type FeatureControlUiGroup,
};

export function mergeFeatureControlsWithRows(
  rows: Array<Record<string, unknown>>
): FeatureControlRecord[] {
  const rowMap = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = String(row.control_key || "").trim();
    if (key) rowMap.set(key, row);
  }

  return FEATURE_CONTROL_DEFINITIONS.map((def) => {
    const row = rowMap.get(def.control_key);
    if (!row) {
      return {
        control_key: def.control_key,
        category: def.category,
        ui_group: def.ui_group,
        label: def.label,
        description: def.description,
        enforced_in: def.enforced_in,
        is_enabled: def.default_enabled,
        high_impact: Boolean(def.high_impact),
        impact_warning: def.impact_warning ?? null,
        config_json: {},
        updated_by: null,
        updated_by_email: null,
        updated_at: null,
      };
    }

    return {
      control_key: def.control_key,
      category: def.category,
      ui_group: def.ui_group,
      label: typeof row.label === "string" && row.label.trim() ? row.label : def.label,
      description:
        typeof row.description === "string" && row.description.trim()
          ? row.description
          : def.description,
      enforced_in: def.enforced_in,
      is_enabled: typeof row.is_enabled === "boolean" ? row.is_enabled : def.default_enabled,
      high_impact: Boolean(def.high_impact),
      impact_warning: def.impact_warning ?? null,
      config_json:
        row.config_json && typeof row.config_json === "object" && !Array.isArray(row.config_json)
          ? (row.config_json as Record<string, unknown>)
          : {},
      updated_by: typeof row.updated_by === "string" ? row.updated_by : null,
      updated_by_email: typeof row.updated_by_email === "string" ? row.updated_by_email : null,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    };
  });
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (msg.includes("sf_feature_controls") &&
      (msg.includes("does not exist") || msg.includes("could not find")))
  );
}

/**
 * Reconstructs the latest persisted state of all 46 switches from existing
 * `public.sf_audit_events` (`event_type = 'feature_control_updated'`).
 * Rows must be ordered newest-first; the first seen entry per `control_key` wins.
 */
export function reconstructFeatureControlsFromAuditEvents(
  auditRows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const latestByKey = new Map<string, Record<string, unknown>>();
  for (const row of auditRows) {
    const details =
      row.details && typeof row.details === "object" && !Array.isArray(row.details)
        ? (row.details as Record<string, unknown>)
        : null;
    if (!details) continue;

    const controlKey = String(details.control_key || details.entity_id || "").trim();
    if (!controlKey || !isValidFeatureControlKey(controlKey)) continue;
    if (latestByKey.has(controlKey)) continue;
    if (typeof details.new_value !== "boolean") continue;

    latestByKey.set(controlKey, {
      control_key: controlKey,
      is_enabled: details.new_value,
      config_json:
        details.config_json &&
        typeof details.config_json === "object" &&
        !Array.isArray(details.config_json)
          ? details.config_json
          : {},
      updated_by: typeof row.user_id === "string" ? row.user_id : null,
      updated_by_email:
        typeof details.actor_email === "string" ? details.actor_email : null,
      updated_at:
        typeof details.updated_at === "string"
          ? details.updated_at
          : typeof row.created_at === "string"
            ? row.created_at
            : null,
    });
  }
  return Array.from(latestByKey.values());
}

// Short server-side cache (3 seconds) invalidated immediately on Admin update
let cachedControls: {
  expiresAt: number;
  records: FeatureControlRecord[];
  map: Record<FeatureControlKey, boolean>;
  migrationPending: boolean;
  storageMode: FeatureControlStorageMode;
  dedicatedTablePending: boolean;
} | null = null;

export function clearFeatureControlsCache() {
  cachedControls = null;
}

async function readControlsFromAuditLedger(): Promise<{
  ok: boolean;
  records: FeatureControlRecord[];
  map: Record<FeatureControlKey, boolean>;
}> {
  const { data, error } = await supabaseAdmin
    .from("sf_audit_events")
    .select("id, user_id, event_type, details, created_at")
    .eq("event_type", "feature_control_updated")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    return {
      ok: false,
      records: buildDefaultFeatureControlRecords(),
      map: getDefaultFeatureControlMap(),
    };
  }

  const reconstructed = reconstructFeatureControlsFromAuditEvents(
    (data || []) as Array<Record<string, unknown>>
  );
  const records = mergeFeatureControlsWithRows(reconstructed);
  const map = getDefaultFeatureControlMap();
  for (const rec of records) {
    map[rec.control_key] = rec.is_enabled;
  }
  return { ok: true, records, map };
}

export async function getFeatureControls(options?: {
  bypassCache?: boolean;
}): Promise<{
  records: FeatureControlRecord[];
  map: Record<FeatureControlKey, boolean>;
  migrationPending: boolean;
  storageMode: FeatureControlStorageMode;
  dedicatedTablePending: boolean;
}> {
  if (!options?.bypassCache && cachedControls && cachedControls.expiresAt > Date.now()) {
    return {
      records: cachedControls.records,
      map: cachedControls.map,
      migrationPending: cachedControls.migrationPending,
      storageMode: cachedControls.storageMode,
      dedicatedTablePending: cachedControls.dedicatedTablePending,
    };
  }

  if (!isSupabaseAdminConfigured) {
    const records = buildDefaultFeatureControlRecords();
    const map = getDefaultFeatureControlMap();
    return {
      records,
      map,
      migrationPending: false,
      storageMode: "unconfigured",
      dedicatedTablePending: false,
    };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_feature_controls")
      .select(
        "control_key, category, label, description, is_enabled, config_json, updated_by, updated_by_email, updated_at"
      )
      .order("category", { ascending: true });

    if (error) {
      if (isMissingTableError(error)) {
        // Primary table `sf_feature_controls` is not installed yet — automatically use
        // existing `public.sf_audit_events` PostgreSQL ledger so all 46 switches persist live.
        const fallback = await readControlsFromAuditLedger();
        if (fallback.ok) {
          cachedControls = {
            expiresAt: Date.now() + 3_000,
            records: fallback.records,
            map: fallback.map,
            migrationPending: false,
            storageMode: "audit_ledger",
            dedicatedTablePending: true,
          };
          return {
            records: fallback.records,
            map: fallback.map,
            migrationPending: false,
            storageMode: "audit_ledger",
            dedicatedTablePending: true,
          };
        }
        return {
          records: buildDefaultFeatureControlRecords(),
          map: getDefaultFeatureControlMap(),
          migrationPending: true,
          storageMode: "unconfigured",
          dedicatedTablePending: true,
        };
      }

      console.error("Feature controls load failed:", error.message);
      return {
        records: buildDefaultFeatureControlRecords(),
        map: getDefaultFeatureControlMap(),
        migrationPending: false,
        storageMode: "unconfigured",
        dedicatedTablePending: false,
      };
    }

    const records = mergeFeatureControlsWithRows(
      (data || []) as Array<Record<string, unknown>>
    );
    const map = getDefaultFeatureControlMap();
    for (const rec of records) {
      map[rec.control_key] = rec.is_enabled;
    }

    cachedControls = {
      expiresAt: Date.now() + 3_000,
      records,
      map,
      migrationPending: false,
      storageMode: "primary_table",
      dedicatedTablePending: false,
    };

    return {
      records,
      map,
      migrationPending: false,
      storageMode: "primary_table",
      dedicatedTablePending: false,
    };
  } catch (err) {
    console.error("Feature controls exception:", err);
    return {
      records: buildDefaultFeatureControlRecords(),
      map: getDefaultFeatureControlMap(),
      migrationPending: false,
      storageMode: "unconfigured",
      dedicatedTablePending: false,
    };
  }
}

export async function isFeatureEnabled(key: FeatureControlKey): Promise<boolean> {
  const { map } = await getFeatureControls();
  return map[key] === true;
}

export type PublicFeatureFlags = Record<string, boolean>;

export async function getPublicFeatureFlags(): Promise<PublicFeatureFlags> {
  const { map } = await getFeatureControls();
  const flags: PublicFeatureFlags = {};
  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    if (def.public_exposed) {
      flags[def.control_key] = map[def.control_key] === true;
    }
  }
  return flags;
}

/**
 * Pure helper for unit tests & server-side enforcement.
 * Checks required feature switches (e.g. marketplace_enabled + partner_registration_enabled).
 */
export function evaluateFeatureGate(
  controlMap: Record<FeatureControlKey, boolean>,
  requiredKeys: FeatureControlKey[],
  disabledMessage: string
): { allowed: true } | { allowed: false; blockedBy: FeatureControlKey; error: string } {
  for (const key of requiredKeys) {
    if (controlMap[key] !== true) {
      return {
        allowed: false,
        blockedBy: key,
        error: disabledMessage,
      };
    }
  }
  return { allowed: true };
}

export async function checkFeatureGate(
  requiredKeys: FeatureControlKey[],
  disabledMessage: string
): Promise<{ allowed: true } | { allowed: false; blockedBy: FeatureControlKey; error: string }> {
  const { map } = await getFeatureControls();
  return evaluateFeatureGate(map, requiredKeys, disabledMessage);
}

export async function updateFeatureControl(params: {
  controlKey: FeatureControlKey;
  isEnabled: boolean;
  adminUserId: string;
  adminEmail: string | null;
  configJson?: Record<string, unknown>;
}): Promise<{
  success: boolean;
  record?: FeatureControlRecord;
  error?: string;
  migrationPending?: boolean;
  storageMode?: FeatureControlStorageMode;
}> {
  if (!isSupabaseAdminConfigured) {
    return {
      success: false,
      error: "Database service credentials are not configured on the server.",
      storageMode: "unconfigured",
    };
  }

  const def = FEATURE_CONTROL_DEFINITION_MAP.get(params.controlKey);
  if (!def) {
    return { success: false, error: `Unknown feature control: ${params.controlKey}` };
  }

  const { map: beforeMap } = await getFeatureControls({ bypassCache: true });
  const previousValue = beforeMap[params.controlKey];
  const nowIso = new Date().toISOString();
  const nextValue = params.isEnabled === true;
  const safeConfig = params.configJson ?? {};

  const payload = {
    control_key: def.control_key,
    category: def.category,
    label: def.label,
    description: def.description,
    is_enabled: nextValue,
    config_json: safeConfig,
    updated_by: params.adminUserId,
    updated_by_email: params.adminEmail,
    updated_at: nowIso,
  };

  const auditDetails = {
    actor_email: params.adminEmail,
    entity_type: "sf_feature_controls",
    entity_id: def.control_key,
    control_key: def.control_key,
    category: def.category,
    ui_group: def.ui_group,
    label: def.label,
    previous_value: previousValue,
    new_value: nextValue,
    config_json: safeConfig,
    updated_at: nowIso,
  };

  const { data, error } = await supabaseAdmin
    .from("sf_feature_controls")
    .upsert(payload, { onConflict: "control_key" })
    .select(
      "control_key, category, label, description, is_enabled, config_json, updated_by, updated_by_email, updated_at"
    )
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      // Primary table not yet created — persist authoritatively to existing `sf_audit_events`
      const { error: auditErr } = await supabaseAdmin.from("sf_audit_events").insert({
        user_id: params.adminUserId,
        event_type: "feature_control_updated",
        route: "/api/admin/controls",
        details: {
          ...auditDetails,
          storage_mode: "audit_ledger",
        },
      });

      if (auditErr) {
        return {
          success: false,
          migrationPending: true,
          storageMode: "unconfigured",
          error:
            "Neither sf_feature_controls nor sf_audit_events could be written. Apply database/migrations/20261130_feature_controls_complete_46_sync.sql in Supabase SQL Editor.",
        };
      }

      clearFeatureControlsCache();
      const [merged] = mergeFeatureControlsWithRows([payload]);
      return {
        success: true,
        record: merged,
        storageMode: "audit_ledger",
      };
    }

    return {
      success: false,
      error: error.message || "Failed to update feature control.",
    };
  }

  clearFeatureControlsCache();

  // Record audit trail in `sf_audit_events` (best-effort if table exists)
  try {
    await supabaseAdmin.from("sf_audit_events").insert({
      user_id: params.adminUserId,
      event_type: "feature_control_updated",
      route: "/api/admin/controls",
      details: {
        ...auditDetails,
        storage_mode: "primary_table",
      },
    });
  } catch {
    // Do not block successful toggle if audit table schema differs
  }

  const [merged] = mergeFeatureControlsWithRows([data as Record<string, unknown>]);
  return { success: true, record: merged, storageMode: "primary_table" };
}
