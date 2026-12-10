import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getRole,
  getVerifiedUser,
  requireAdmin,
  verifyApprovedPartnerRecord,
} from "@/lib/sf-admin-auth";
import {
  getMarketplacePolicies,
  isValidMarketplacePolicyKey,
  MARKETPLACE_POLICY_DEFINITIONS,
  updateMarketplacePolicy,
  type MarketplacePolicyKey,
} from "@/lib/marketplace-policy-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/marketplace-controls
 * - With `?scope=partner`: requires authenticated approved Business Partner or Admin and returns only
 *   partner-safe pricing/alert configuration (sound enabled, reminder frequency, timeout, pricing modes).
 * - Otherwise: requires active DB-verified Admin and returns all 16 policy controls + audit trail.
 */
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const url = new URL(request.url);
    if (url.searchParams.get("scope") === "partner") {
      const verified = await getVerifiedUser(request);
      if (!verified.user) {
        return NextResponse.json(
          { success: false, error: verified.error || "Sign in required." },
          { status: verified.status }
        );
      }
      const profile = await getRole(verified.user.id);
      if (!profile || !["business_partner", "admin"].includes(profile.role)) {
        return NextResponse.json(
          { success: false, error: "Business partner account required." },
          { status: 403 }
        );
      }
      if (profile.role !== "admin") {
        const partnerCheck = await verifyApprovedPartnerRecord(verified.user.id);
        if (!partnerCheck.ok) {
          return NextResponse.json(
            { success: false, error: partnerCheck.error },
            { status: partnerCheck.status }
          );
        }
      }

      const { records, summary, migrationPending } = await getMarketplacePolicies();
      const partnerSafeKeys = new Set(
        MARKETPLACE_POLICY_DEFINITIONS.filter((d) => d.partner_readable).map((d) => d.policy_key)
      );
      const partnerPolicies = records.filter((r) => partnerSafeKeys.has(r.policy_key));
      return NextResponse.json(
        {
          success: true,
          policies: partnerPolicies,
          settings: {
            new_order_sound_enabled: summary.flags.new_order_sound_enabled,
            reminder_frequency_seconds: summary.reminderFrequencySeconds,
            web_push_notifications_enabled: summary.flags.web_push_notifications_enabled,
            order_acceptance_timeout_minutes: summary.orderAcceptanceTimeoutMinutes,
            seller_price_submission_enabled: summary.flags.seller_price_submission_enabled,
            seller_price_approval_enabled: summary.flags.seller_price_approval_enabled,
            seller_suggested_price_mode: summary.flags.seller_suggested_price_mode,
            admin_final_price_list_mode: summary.flags.admin_final_price_list_mode,
            seller_approval_required: summary.flags.seller_approval_required,
            minimum_seller_payout_protection: summary.flags.minimum_seller_payout_protection,
          },
          migrationPending,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status || 403 }
      );
    }

    const { records, summary, migrationPending } = await getMarketplacePolicies({
      bypassCache: true,
    });

    let auditLogs: Array<Record<string, unknown>> = [];
    if (isSupabaseAdminConfigured) {
      const { data: logs } = await supabaseAdmin
        .from("sf_audit_events")
        .select("id, user_id, event_type, route, details, created_at")
        .eq("event_type", "marketplace_policy_updated")
        .order("created_at", { ascending: false })
        .limit(40);
      if (Array.isArray(logs)) {
        auditLogs = logs.map((row) => {
          const d =
            row.details && typeof row.details === "object"
              ? (row.details as Record<string, unknown>)
              : {};
          return {
            id: String(row.id),
            actor_email: typeof d.actor_email === "string" ? d.actor_email : null,
            policy_key: typeof d.policy_key === "string" ? d.policy_key : "",
            label: typeof d.label === "string" ? d.label : "",
            previous_enabled: d.previous_enabled,
            new_enabled: d.new_enabled,
            previous_numeric_value: d.previous_numeric_value ?? null,
            new_numeric_value: d.new_numeric_value ?? null,
            created_at: row.created_at,
          };
        });
      }
    }

    return NextResponse.json(
      {
        success: true,
        policies: records,
        summary,
        migrationPending,
        auditLogs,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("ADMIN MARKETPLACE CONTROLS GET ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to load marketplace policy controls." },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/admin/marketplace-controls
 * Updates one or more database-backed Admin pricing mode / alert / escalation controls.
 */
export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status || 403 }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json(
        { success: false, error: "Invalid request payload." },
        { status: 400 }
      );
    }

    const updatesInput: Array<{
      policy_key: string;
      is_enabled: boolean;
      numeric_value?: number | null;
      confirm_safety_override?: boolean;
    }> = Array.isArray(body.updates)
      ? (body.updates as Array<{
          policy_key: string;
          is_enabled: boolean;
          numeric_value?: number | null;
          confirm_safety_override?: boolean;
        }>)
      : [
          {
            policy_key: String(body.policy_key || ""),
            is_enabled: Boolean(body.is_enabled),
            numeric_value:
              body.numeric_value !== undefined && body.numeric_value !== null && body.numeric_value !== ""
                ? Number(body.numeric_value)
                : undefined,
            confirm_safety_override: body.confirm_safety_override === true,
          },
        ];

    if (updatesInput.length === 0 || updatesInput.length > 25) {
      return NextResponse.json(
        { success: false, error: "Provide between 1 and 25 policy updates." },
        { status: 400 }
      );
    }

    for (const item of updatesInput) {
      if (!isValidMarketplacePolicyKey(String(item.policy_key || ""))) {
        return NextResponse.json(
          { success: false, error: `Invalid policy key: ${String(item.policy_key || "(empty)")}` },
          { status: 400 }
        );
      }
      if (typeof item.is_enabled !== "boolean") {
        return NextResponse.json(
          { success: false, error: `Policy "${item.policy_key}" requires a boolean is_enabled value.` },
          { status: 400 }
        );
      }
    }

    const updated = [];
    for (const item of updatesInput) {
      const res = await updateMarketplacePolicy({
        policyKey: item.policy_key as MarketplacePolicyKey,
        isEnabled: item.is_enabled,
        numericValue: item.numeric_value,
        confirmSafetyOverride: item.confirm_safety_override === true,
        adminUserId: auth.user.id,
        adminEmail: auth.user.email ?? null,
      });

      if (!res.success) {
        return NextResponse.json(
          {
            success: false,
            error: res.error || "Unable to update policy control.",
            migrationPending: Boolean(res.migrationPending),
          },
          { status: res.migrationPending ? 503 : 400 }
        );
      }
      if (res.record) updated.push(res.record);
    }

    const { records, summary } = await getMarketplacePolicies({ bypassCache: true });

    return NextResponse.json(
      {
        success: true,
        updated,
        policies: records,
        summary,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("ADMIN MARKETPLACE CONTROLS PATCH ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to save policy controls." },
      { status: 500 }
    );
  }
}
