import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { updateFeatureControl } from "@/lib/feature-controls";
import {
  adminAdjustReward,
  adminSuspendReferralAccount,
  getAdminReferralOverview,
  processDueReferralReleasesAndExpiries,
  updateReferralSettings,
} from "@/lib/referrals-store";
import { rupeesToPaise, type ReferralSettings } from "@/lib/referrals";

export async function GET(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const admin = await requireAdmin(request);
    if (!admin.user) {
      return NextResponse.json(
        { error: admin.error || "Admin permission required." },
        { status: admin.status }
      );
    }

    const search = request.nextUrl.searchParams.get("search") || "";
    const category = request.nextUrl.searchParams.get("category") || "all";
    const status = request.nextUrl.searchParams.get("status") || "ALL";
    const flaggedOnly = request.nextUrl.searchParams.get("flaggedOnly") === "1";

    const overview = await getAdminReferralOverview({
      search,
      category,
      status,
      flaggedOnly,
    });

    return NextResponse.json(overview, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[API /api/admin/referrals GET]", err);
    return NextResponse.json(
      { error: "Unable to load Admin Referral Programme overview." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const admin = await requireAdmin(request);
    if (!admin.user) {
      return NextResponse.json(
        { error: admin.error || "Admin permission required." },
        { status: admin.status }
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "update_settings");

    if (action === "toggle_master_switch") {
      if (body.confirmed !== true) {
        return NextResponse.json(
          { error: "Explicit confirmation is required before toggling the master referral switch." },
          { status: 400 }
        );
      }
      const isEnabled = body.isEnabled === true;
      const res = await updateFeatureControl({
        controlKey: "referral_program_enabled",
        isEnabled,
        adminUserId: admin.user.id,
        adminEmail: admin.user.email || null,
      });
      if (!res.success) {
        return NextResponse.json(
          { error: res.error || "Failed to update master referral switch." },
          { status: 500 }
        );
      }
      return NextResponse.json({
        success: true,
        masterSwitchEnabled: isEnabled,
        storageMode: res.storageMode,
      });
    }

    if (action === "suspend_account" || action === "unsuspend_account") {
      const targetUserId = String(body.targetUserId || "").trim();
      const reason = String(body.reason || "").trim();
      if (!targetUserId) {
        return NextResponse.json(
          { error: "targetUserId is required." },
          { status: 400 }
        );
      }
      const res = await adminSuspendReferralAccount({
        targetUserId,
        suspend: action === "suspend_account",
        reason,
        adminUserId: admin.user.id,
        adminEmail: admin.user.email || null,
      });
      if (!res.success) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json({ success: true, account: res.account });
    }

    // Default action: update Referral Programme settings (requires confirmation + audit)
    const rawSettings = (body.settings || {}) as Record<string, unknown>;
    const updates: Partial<ReferralSettings> = {};

    if (typeof rawSettings.customer_referral_enabled === "boolean") {
      updates.customer_referral_enabled = rawSettings.customer_referral_enabled;
    }
    if (typeof rawSettings.partner_referral_enabled === "boolean") {
      updates.partner_referral_enabled = rawSettings.partner_referral_enabled;
    }
    if (typeof rawSettings.retailer_referral_enabled === "boolean") {
      updates.retailer_referral_enabled = rawSettings.retailer_referral_enabled;
    }

    // Accept either rupee convenience fields OR paise fields safely
    if (rawSettings.referrer_bonus_rupees !== undefined) {
      updates.referrer_bonus_paise = rupeesToPaise(Number(rawSettings.referrer_bonus_rupees));
    } else if (rawSettings.referrer_bonus_paise !== undefined) {
      updates.referrer_bonus_paise = Math.round(Number(rawSettings.referrer_bonus_paise));
    }

    if (rawSettings.partner_referrer_bonus_rupees !== undefined) {
      updates.partner_referrer_bonus_paise =
        rawSettings.partner_referrer_bonus_rupees === null ||
        rawSettings.partner_referrer_bonus_rupees === ""
          ? null
          : rupeesToPaise(Number(rawSettings.partner_referrer_bonus_rupees));
    } else if (rawSettings.partner_referrer_bonus_paise !== undefined) {
      updates.partner_referrer_bonus_paise =
        rawSettings.partner_referrer_bonus_paise === null
          ? null
          : Math.round(Number(rawSettings.partner_referrer_bonus_paise));
    }

    if (rawSettings.retailer_referrer_bonus_rupees !== undefined) {
      updates.retailer_referrer_bonus_paise =
        rawSettings.retailer_referrer_bonus_rupees === null ||
        rawSettings.retailer_referrer_bonus_rupees === ""
          ? null
          : rupeesToPaise(Number(rawSettings.retailer_referrer_bonus_rupees));
    } else if (rawSettings.retailer_referrer_bonus_paise !== undefined) {
      updates.retailer_referrer_bonus_paise =
        rawSettings.retailer_referrer_bonus_paise === null
          ? null
          : Math.round(Number(rawSettings.retailer_referrer_bonus_paise));
    }

    if (rawSettings.welcome_discount_rupees !== undefined) {
      updates.welcome_discount_paise = rupeesToPaise(Number(rawSettings.welcome_discount_rupees));
    } else if (rawSettings.welcome_discount_paise !== undefined) {
      updates.welcome_discount_paise = Math.round(Number(rawSettings.welcome_discount_paise));
    }

    if (rawSettings.min_first_order_rupees !== undefined) {
      updates.min_first_order_paise = rupeesToPaise(Number(rawSettings.min_first_order_rupees));
    } else if (rawSettings.min_first_order_paise !== undefined) {
      updates.min_first_order_paise = Math.round(Number(rawSettings.min_first_order_paise));
    }

    if (rawSettings.max_referral_reward_rupees !== undefined) {
      updates.max_referral_reward_paise = rupeesToPaise(Number(rawSettings.max_referral_reward_rupees));
    } else if (rawSettings.max_referral_reward_paise !== undefined) {
      updates.max_referral_reward_paise = Math.round(Number(rawSettings.max_referral_reward_paise));
    }

    if (rawSettings.monthly_referral_reward_limit_rupees !== undefined) {
      updates.monthly_referral_reward_limit_paise = rupeesToPaise(
        Number(rawSettings.monthly_referral_reward_limit_rupees)
      );
    } else if (rawSettings.monthly_referral_reward_limit_paise !== undefined) {
      updates.monthly_referral_reward_limit_paise = Math.round(
        Number(rawSettings.monthly_referral_reward_limit_paise)
      );
    }

    if (rawSettings.reward_release_waiting_days !== undefined) {
      updates.reward_release_waiting_days = Number(rawSettings.reward_release_waiting_days);
    }
    if (rawSettings.reward_expiry_days !== undefined) {
      updates.reward_expiry_days = Number(rawSettings.reward_expiry_days);
    }

    if (rawSettings.max_redemption_per_order_rupees !== undefined) {
      updates.max_redemption_per_order_paise = rupeesToPaise(
        Number(rawSettings.max_redemption_per_order_rupees)
      );
    } else if (rawSettings.max_redemption_per_order_paise !== undefined) {
      updates.max_redemption_per_order_paise = Math.round(
        Number(rawSettings.max_redemption_per_order_paise)
      );
    }

    if (rawSettings.max_redemption_pct_of_order !== undefined) {
      updates.max_redemption_pct_of_order = Number(rawSettings.max_redemption_pct_of_order);
    }
    if (Array.isArray(rawSettings.eligible_categories)) {
      updates.eligible_categories = rawSettings.eligible_categories.map(String);
    }
    if (rawSettings.program_starts_at !== undefined) {
      updates.program_starts_at = rawSettings.program_starts_at
        ? String(rawSettings.program_starts_at)
        : null;
    }
    if (rawSettings.program_ends_at !== undefined) {
      updates.program_ends_at = rawSettings.program_ends_at
        ? String(rawSettings.program_ends_at)
        : null;
    }

    const res = await updateReferralSettings({
      updates,
      adminUserId: admin.user.id,
      adminEmail: admin.user.email || null,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      confirmed: body.confirmed === true,
    });

    if (!res.success) {
      return NextResponse.json(
        { error: res.error, migrationPending: res.migrationPending },
        { status: res.migrationPending ? 503 : 400 }
      );
    }

    return NextResponse.json({ success: true, settings: res.settings });
  } catch (err) {
    console.error("[API /api/admin/referrals PATCH]", err);
    return NextResponse.json(
      { error: "Unable to update referral programme settings." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const admin = await requireAdmin(request);
    if (!admin.user) {
      return NextResponse.json(
        { error: admin.error || "Admin permission required." },
        { status: admin.status }
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "run_lifecycle_sweep") {
      const sweep = await processDueReferralReleasesAndExpiries({
        actorUserId: admin.user.id,
      });
      return NextResponse.json({ success: true, ...sweep });
    }

    if (action === "manual_adjust") {
      const targetUserId = String(body.targetUserId || "").trim();
      const direction = String(body.direction || "").toUpperCase();
      const amountRupees = Number(body.amountRupees || 0);
      const reason = String(body.reason || "").trim();

      if (!targetUserId || (direction !== "CREDIT" && direction !== "DEBIT")) {
        return NextResponse.json(
          { error: "targetUserId and direction (CREDIT or DEBIT) are required." },
          { status: 400 }
        );
      }

      const res = await adminAdjustReward({
        targetUserId,
        direction,
        amountRupees,
        reason,
        adminUserId: admin.user.id,
        adminEmail: admin.user.email || null,
      });

      if (!res.success) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }

      return NextResponse.json({
        success: true,
        entry: res.entry,
        wallet: res.wallet,
      });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (err) {
    console.error("[API /api/admin/referrals POST]", err);
    return NextResponse.json(
      { error: "Unable to execute Admin referral action." },
      { status: 500 }
    );
  }
}
