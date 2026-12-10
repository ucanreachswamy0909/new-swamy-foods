import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { parseDbRole, resolveDisplayName } from "@/lib/auth-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractSafeUserName(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): string {
  const fullName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
  if (fullName) return fullName.slice(0, 120);

  const oauthName =
    typeof user.user_metadata?.name === "string"
      ? user.user_metadata.name.trim()
      : "";
  if (oauthName) return oauthName.slice(0, 120);

  if (user.email && user.email.includes("@")) {
    return user.email.split("@")[0].slice(0, 120);
  }

  return "Swamy Foods Customer";
}

type ProfileRecord = {
  user_id: string;
  full_name: string | null;
  role: string | null;
  business_name: string | null;
  is_active: boolean | null;
  created_at: string | null;
  updated_at: string | null;
};

/**
 * GET /api/auth/session
 *
 * Verifies the caller's Supabase Bearer token on the server and returns their
 * authoritative `public.sf_profiles` role & status using only the verified
 * Production schema:
 *   sf_profiles(user_id, full_name, role, business_name, is_active, created_at, updated_at)
 *
 * Security rules:
 * - Roles NEVER come from email strings, frontend state, or user_metadata.
 * - Unknown or malformed `sf_profiles.role` values are NEVER silently converted to `"retail"`.
 * - Inactive accounts (`is_active !== true`) never receive Admin or Partner access.
 * - If a verified auth user (e.g. first-time Google OAuth customer) has no row in
 *   `sf_profiles`, only a least-privileged `'retail'` profile is inserted once
 *   (`onConflict: "user_id", ignoreDuplicates: true`) and never overwrites existing rows.
 * - Returns HTTP 401 only when the Bearer token is missing/invalid/expired.
 * - Returns HTTP 503 on transient database/config errors so clients do not wipe
 *   valid sessions or falsely fall back to a retail role.
 */
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Authentication service is not configured." },
        { status: 503 }
      );
    }

    const verified = await getVerifiedUser(request);
    if (!verified.user) {
      return NextResponse.json(
        { success: false, error: verified.error || "Sign in required." },
        { status: 401 }
      );
    }

    const authUser = verified.user;

    const loadProfileByUserId = async (userId: string) => {
      const primary = await supabaseAdmin
        .from("sf_profiles")
        .select(
          "user_id,full_name,role,business_name,is_active,created_at,updated_at"
        )
        .eq("user_id", userId)
        .maybeSingle();

      if (
        primary.error &&
        (primary.error.code === "42703" ||
          primary.error.code === "PGRST204" ||
          /column .* does not exist/i.test(primary.error.message || ""))
      ) {
        const fallback = await supabaseAdmin
          .from("sf_profiles")
          .select("user_id,full_name,role,business_name,is_active")
          .eq("user_id", userId)
          .maybeSingle();

        return {
          data: fallback.data
            ? ({
                ...fallback.data,
                created_at: null,
                updated_at: null,
              } as ProfileRecord)
            : null,
          error: fallback.error,
        };
      }

      return {
        data: primary.data as ProfileRecord | null,
        error: primary.error,
      };
    };

    const { data: existingProfile, error: profileError } =
      await loadProfileByUserId(authUser.id);

    if (profileError) {
      console.error("[AUTH SESSION] Profile lookup failed:", profileError.message);
      return NextResponse.json(
        { success: false, error: "Could not verify user profile." },
        { status: 503 }
      );
    }

    let profile = existingProfile as ProfileRecord | null;

    // Safely ensure a default least-privileged 'retail' profile row if completely missing
    // (for example, first-time Google OAuth retail signups). Never overwrites existing rows.
    if (!profile) {
      const derivedName = extractSafeUserName(authUser);

      const { error: upsertError } = await supabaseAdmin
        .from("sf_profiles")
        .upsert(
          {
            user_id: authUser.id,
            full_name: derivedName,
            role: "retail",
            is_active: true,
          },
          { onConflict: "user_id", ignoreDuplicates: true }
        );

      if (upsertError) {
        console.error(
          "[AUTH SESSION] Default retail profile provision failed:",
          upsertError.message
        );
        return NextResponse.json(
          { success: false, error: "Could not initialize customer profile." },
          { status: 503 }
        );
      }

      const { data: reloadedProfile, error: reloadError } =
        await loadProfileByUserId(authUser.id);

      if (reloadError || !reloadedProfile) {
        return NextResponse.json(
          { success: false, error: "Could not load initialized profile." },
          { status: 503 }
        );
      }

      profile = reloadedProfile as ProfileRecord;
    }

    const role = parseDbRole(profile.role);
    const isActive = role !== null && profile.is_active === true;
    const displayName = resolveDisplayName({
      role,
      profile,
      userEmail: authUser.email,
      userMetadataName:
        authUser.user_metadata?.full_name || authUser.user_metadata?.name,
    });

    return NextResponse.json(
      {
        success: true,
        user: {
          id: authUser.id,
          email: authUser.email || "",
          created_at: authUser.created_at || "",
        },
        profile: {
          user_id: profile.user_id,
          full_name: profile.full_name,
          business_name: profile.business_name,
          role,
          is_active: isActive,
          created_at: profile.created_at ?? null,
          updated_at: profile.updated_at ?? null,
        },
        role,
        roleRecognized: role !== null,
        isActive,
        displayName,
        ...(role === null
          ? { error: "Account role is not recognized. Please contact support." }
          : {}),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[AUTH SESSION] Unexpected error:", error);
    return NextResponse.json(
      { success: false, error: "Authentication service temporarily unavailable." },
      { status: 503 }
    );
  }
}
