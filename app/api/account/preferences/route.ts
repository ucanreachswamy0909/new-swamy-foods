import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  DEFAULT_CUSTOMER_PREFERENCES,
  isMissingTableOrColumnError,
  type CustomerPreferences,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sanitizeNotificationPreferences(
  raw: unknown
): CustomerPreferences["notification_preferences"] {
  const defaults = DEFAULT_CUSTOMER_PREFERENCES.notification_preferences;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...defaults };
  }
  const src = raw as Record<string, unknown>;
  return {
    order_updates: typeof src.order_updates === "boolean" ? src.order_updates : defaults.order_updates,
    payment_updates: typeof src.payment_updates === "boolean" ? src.payment_updates : defaults.payment_updates,
    shipping_updates: typeof src.shipping_updates === "boolean" ? src.shipping_updates : defaults.shipping_updates,
    refund_updates: typeof src.refund_updates === "boolean" ? src.refund_updates : defaults.refund_updates,
    referral_rewards: typeof src.referral_rewards === "boolean" ? src.referral_rewards : defaults.referral_rewards,
    coupons_offers: typeof src.coupons_offers === "boolean" ? src.coupons_offers : defaults.coupons_offers,
    wishlist_alerts: typeof src.wishlist_alerts === "boolean" ? src.wishlist_alerts : defaults.wishlist_alerts,
    account_security: typeof src.account_security === "boolean" ? src.account_security : defaults.account_security,
    support_replies: typeof src.support_replies === "boolean" ? src.support_replies : defaults.support_replies,
    whatsapp_opt_in: typeof src.whatsapp_opt_in === "boolean" ? src.whatsapp_opt_in : (defaults.whatsapp_opt_in ?? true),
    whatsapp_login_alerts: typeof src.whatsapp_login_alerts === "boolean" ? src.whatsapp_login_alerts : (defaults.whatsapp_login_alerts ?? false),
    whatsapp_referral_alerts: typeof src.whatsapp_referral_alerts === "boolean" ? src.whatsapp_referral_alerts : (defaults.whatsapp_referral_alerts ?? true),
    whatsapp_promotional: typeof src.whatsapp_promotional === "boolean" ? src.whatsapp_promotional : (defaults.whatsapp_promotional ?? false),
  };
}

function sanitizeGiftPreferences(
  raw: unknown
): CustomerPreferences["gift_preferences"] {
  const defaults = DEFAULT_CUSTOMER_PREFERENCES.gift_preferences;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...defaults };
  }
  const src = raw as Record<string, unknown>;
  return {
    default_sender_name:
      typeof src.default_sender_name === "string"
        ? src.default_sender_name.trim().slice(0, 200)
        : defaults.default_sender_name,
    default_occasion:
      typeof src.default_occasion === "string"
        ? src.default_occasion.trim().slice(0, 200)
        : defaults.default_occasion,
    default_gift_note:
      typeof src.default_gift_note === "string"
        ? src.default_gift_note.trim().slice(0, 200)
        : defaults.default_gift_note,
  };
}

function sanitizePreferencesRow(raw: Record<string, unknown> | null): CustomerPreferences {
  if (!raw) return DEFAULT_CUSTOMER_PREFERENCES;

  const rawWeight =
    raw.preferred_weight_grams !== null &&
    raw.preferred_weight_grams !== undefined &&
    raw.preferred_weight_grams !== ""
      ? Number(raw.preferred_weight_grams)
      : NaN;
  const preferredWeightGrams =
    Number.isFinite(rawWeight) && rawWeight >= 50 && rawWeight <= 50000
      ? Math.round(rawWeight)
      : null;

  return {
    preferred_language:
      typeof raw.preferred_language === "string" && raw.preferred_language.trim()
        ? raw.preferred_language.trim().toLowerCase().slice(0, 16)
        : "en",
    favorite_categories: Array.isArray(raw.favorite_categories)
      ? raw.favorite_categories
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 12)
      : [],
    favorite_halwa_types: Array.isArray(raw.favorite_halwa_types)
      ? raw.favorite_halwa_types
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 8)
      : [],
    preferred_weight_grams: preferredWeightGrams,
    preferred_packaging: raw.preferred_packaging === "gift" ? "gift" : "regular",
    personalization_enabled: raw.personalization_enabled !== false,
    notification_preferences: sanitizeNotificationPreferences(raw.notification_preferences),
    gift_preferences: sanitizeGiftPreferences(raw.gift_preferences),
  };
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  const { data, error } = await supabaseAdmin
    .from("sf_customer_preferences")
    .select("*")
    .eq("user_id", verified.user.id)
    .maybeSingle();

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      return NextResponse.json(
        {
          success: true,
          preferences: DEFAULT_CUSTOMER_PREFERENCES,
          migrationPending: true,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json({ success: false, error: "Could not load preferences." }, { status: 503 });
  }

  return NextResponse.json(
    {
      success: true,
      preferences: sanitizePreferencesRow((data as Record<string, unknown> | null) ?? null),
      migrationPending: false,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const sanitized = sanitizePreferencesRow(body);

    const { data, error } = await supabaseAdmin
      .from("sf_customer_preferences")
      .upsert(
        {
          user_id: verified.user.id,
          ...sanitized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      )
      .select("*")
      .single();

    if (error) {
      if (isMissingTableOrColumnError(error)) {
        return NextResponse.json(
          {
            success: false,
            migrationPending: true,
            error: "Preferences table is not installed yet. Apply the Customer Hub SQL migration.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ success: false, error: "Could not save preferences." }, { status: 503 });
    }

    return NextResponse.json(
      {
        success: true,
        preferences: sanitizePreferencesRow(data as Record<string, unknown>),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ success: false, error: "Invalid preferences payload." }, { status: 400 });
  }
}
