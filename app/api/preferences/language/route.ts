import { NextResponse } from "next/server";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isSupportedLocale, normalizeLocale } from "@/lib/i18n/config";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: true, preferredLanguage: null },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: "Authentication required" },
      { status: 401 }
    );
  }

  const user = verified.user;
  let profileLang: string | null = null;

  try {
    const { data, error } = await supabaseAdmin
      .from("sf_profiles")
      .select("preferred_language")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!error && data && typeof data.preferred_language === "string") {
      if (isSupportedLocale(data.preferred_language)) {
        profileLang = data.preferred_language;
      }
    }
  } catch {
    // Gracefully fall back to auth user_metadata if preferred_language column is not migrated yet.
  }

  const metaLang =
    typeof user.user_metadata?.preferred_language === "string" &&
    isSupportedLocale(user.user_metadata.preferred_language)
      ? user.user_metadata.preferred_language
      : null;

  return NextResponse.json(
    {
      success: true,
      preferredLanguage: profileLang || metaLang || null,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PUT(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: true, preferredLanguage: null },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: "Authentication required" },
      { status: 401 }
    );
  }

  try {
    const body = await request.json();
    const rawLang = body?.language ?? body?.locale;

    if (!isSupportedLocale(rawLang)) {
      return NextResponse.json(
        { success: false, error: "Unsupported language code." },
        { status: 400 }
      );
    }

    const locale = normalizeLocale(rawLang);
    const user = verified.user;

    // 1. Always persist in Supabase Auth user_metadata for cross-device sync
    // even before optional SQL migrations run.
    try {
      const existingMeta =
        user.user_metadata && typeof user.user_metadata === "object"
          ? user.user_metadata
          : {};
      await supabaseAdmin.auth.admin.updateUserById(user.id, {
        user_metadata: {
          ...existingMeta,
          preferred_language: locale,
        },
      });
    } catch (metaError) {
      console.error("[i18n] Could not update auth user_metadata language:", metaError);
    }

    // 2. Also persist in sf_profiles.preferred_language if the column exists.
    try {
      await supabaseAdmin
        .from("sf_profiles")
        .update({ preferred_language: locale })
        .eq("user_id", user.id);
    } catch {
      // Optional column fallback is already handled by user_metadata above.
    }

    return NextResponse.json(
      {
        success: true,
        preferredLanguage: locale,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid language preference request." },
      { status: 400 }
    );
  }
}
