import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/verify
 *
 * Dedicated server-side Admin authorization verification endpoint used by
 * AdminGuard when entering `/admin` or any `/admin/*` route directly.
 *
 * Strictly verifies the Supabase Bearer JWT and confirms `sf_profiles.role === "admin"`
 * and `sf_profiles.is_active === true` on the server.
 */
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        {
          success: false,
          authorized: false,
          error: "Authentication service is not configured.",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user || !auth.profile) {
      return NextResponse.json(
        {
          success: false,
          authorized: false,
          error: auth.error || "Admin permission required.",
        },
        { status: auth.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        authorized: true,
        role: auth.profile.role,
        isActive: auth.profile.is_active,
        userId: auth.user.id,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[ADMIN VERIFY] Unexpected error:", error);
    return NextResponse.json(
      {
        success: false,
        authorized: false,
        error: "Unable to verify admin authorization.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
