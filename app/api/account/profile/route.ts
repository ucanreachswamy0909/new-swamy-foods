import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { getRoleDisplayLabel, parseDbRole } from "@/lib/auth-helpers";
import {
  isMissingTableOrColumnError,
  validateCustomerProfileUpdate,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Profile service is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: "Sign in required." },
      { status: 401 }
    );
  }

  const user = verified.user;

  let profileRow: Record<string, unknown> | null = null;
  const primary = await supabaseAdmin
    .from("sf_profiles")
    .select("user_id,full_name,role,is_active,phone,preferred_language,created_at,updated_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (primary.error && isMissingTableOrColumnError(primary.error)) {
    const fallback = await supabaseAdmin
      .from("sf_profiles")
      .select("user_id,full_name,role,is_active,created_at,updated_at")
      .eq("user_id", user.id)
      .maybeSingle();
    profileRow = (fallback.data as Record<string, unknown> | null) ?? null;
  } else {
    profileRow = (primary.data as Record<string, unknown> | null) ?? null;
  }

  const meta =
    user.user_metadata && typeof user.user_metadata === "object"
      ? (user.user_metadata as Record<string, unknown>)
      : {};

  const parsedRole = parseDbRole(
    typeof profileRow?.role === "string" ? profileRow.role : null
  );

  const phone =
    (typeof profileRow?.phone === "string" && profileRow.phone.trim()) ||
    (typeof meta.phone === "string" && meta.phone.trim()) ||
    (typeof user.phone === "string" && user.phone.trim()) ||
    null;

  const preferredLanguage =
    (typeof profileRow?.preferred_language === "string" &&
      profileRow.preferred_language.trim()) ||
    (typeof meta.preferred_language === "string" &&
      meta.preferred_language.trim()) ||
    "en";

  return NextResponse.json(
    {
      success: true,
      profile: {
        user_id: user.id,
        full_name:
          (typeof profileRow?.full_name === "string" && profileRow.full_name.trim()) ||
          (typeof meta.full_name === "string" && meta.full_name.trim()) ||
          (user.email ? user.email.split("@")[0] : "Swamy Foods Customer"),
        email: user.email || "",
        email_verified: Boolean(user.email_confirmed_at),
        phone,
        phone_verified: Boolean(user.phone_confirmed_at),
        preferred_language: preferredLanguage,
        role: parsedRole,
        account_type_label: getRoleDisplayLabel(parsedRole),
        member_since:
          (typeof profileRow?.created_at === "string" && profileRow.created_at) ||
          user.created_at ||
          null,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Profile service is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: "Sign in required." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const validation = validateCustomerProfileUpdate(body);
    if (!validation.ok) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: validation.status }
      );
    }

    const user = verified.user;
    const nowIso = new Date().toISOString();

    // Update sf_profiles with strictly allowlisted columns only (NEVER role or is_active).
    const profileUpdates: Record<string, unknown> = { updated_at: nowIso };
    if (validation.fullName !== undefined) profileUpdates.full_name = validation.fullName;
    if (validation.phone !== undefined) profileUpdates.phone = validation.phone;
    if (validation.preferredLanguage !== undefined) {
      profileUpdates.preferred_language = validation.preferredLanguage;
    }

    const updateRes = await supabaseAdmin
      .from("sf_profiles")
      .update(profileUpdates)
      .eq("user_id", user.id);

    if (updateRes.error && isMissingTableOrColumnError(updateRes.error)) {
      // Retry with guaranteed base column full_name when additive columns are pending migration.
      if (validation.fullName !== undefined) {
        const retry = await supabaseAdmin
          .from("sf_profiles")
          .update({ full_name: validation.fullName, updated_at: nowIso })
          .eq("user_id", user.id);
        if (retry.error) {
          return NextResponse.json(
            { success: false, error: "Could not save profile changes." },
            { status: 503 }
          );
        }
      }
    } else if (updateRes.error) {
      return NextResponse.json(
        { success: false, error: "Could not save profile changes." },
        { status: 503 }
      );
    }

    // Sync safe display metadata to Supabase Auth so phone & language remain consistent even pre-migration.
    const existingMeta =
      user.user_metadata && typeof user.user_metadata === "object"
        ? (user.user_metadata as Record<string, unknown>)
        : {};
    const nextMeta: Record<string, unknown> = { ...existingMeta };
    if (validation.fullName !== undefined) nextMeta.full_name = validation.fullName;
    if (validation.phone !== undefined) nextMeta.phone = validation.phone;
    if (validation.preferredLanguage !== undefined) {
      nextMeta.preferred_language = validation.preferredLanguage;
    }

    await supabaseAdmin.auth.admin
      .updateUserById(user.id, { user_metadata: nextMeta })
      .catch(() => {});

    return NextResponse.json(
      {
        success: true,
        profile: {
          full_name: validation.fullName,
          phone: validation.phone,
          preferred_language: validation.preferredLanguage,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid profile update request." },
      { status: 400 }
    );
  }
}
