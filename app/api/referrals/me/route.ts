import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  getUserReferralDashboard,
  markUserNotificationsRead,
} from "@/lib/referrals-store";
import type { ReferrerType } from "@/lib/referrals";

const ALLOWED_MODES = new Set<ReferrerType>([
  "customer",
  "business_partner",
  "retailer",
]);

export async function GET(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await getVerifiedUser(request);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Sign in required to view your referral wallet." },
        { status: 401 }
      );
    }

    // Strict owner isolation: ALWAYS derive userId from verified Bearer JWT.
    // Never trust any client-supplied userId/accountId query parameter.
    const rawMode = request.nextUrl.searchParams.get("mode")?.trim().toLowerCase();
    const requestedMode =
      rawMode && ALLOWED_MODES.has(rawMode as ReferrerType)
        ? (rawMode as ReferrerType)
        : undefined;

    const origin =
      process.env.NEXT_PUBLIC_SITE_URL ||
      request.nextUrl.origin ||
      "https://www.swamyfoods.co.in";

    const dashboard = await getUserReferralDashboard({
      userId: auth.user.id,
      requestedMode,
      origin,
    });

    return NextResponse.json(dashboard, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[API /api/referrals/me GET]", err);
    return NextResponse.json(
      { error: "Unable to load referral rewards wallet right now." },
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

    const auth = await getVerifiedUser(request);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Sign in required." },
        { status: 401 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      notificationIds?: string[];
    };

    if (body.action === "mark_notifications_read") {
      const ids = Array.isArray(body.notificationIds)
        ? body.notificationIds.filter((id) => typeof id === "string" && id.trim())
        : undefined;
      const marked = await markUserNotificationsRead(auth.user.id, ids);
      return NextResponse.json({ success: true, marked });
    }

    return NextResponse.json(
      { error: "Unsupported action." },
      { status: 400 }
    );
  } catch (err) {
    console.error("[API /api/referrals/me PATCH]", err);
    return NextResponse.json(
      { error: "Unable to update notifications." },
      { status: 500 }
    );
  }
}
