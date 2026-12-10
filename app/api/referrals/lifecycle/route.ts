import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { timingSafeEqualStrings } from "@/lib/security-compare";
import {
  handleOrderDeliveryForReferral,
  processDueReferralReleasesAndExpiries,
} from "@/lib/referrals-store";

function hasValidCronSecret(request: NextRequest): boolean {
  const configured = (process.env.REFERRAL_LIFECYCLE_SECRET || "").trim();
  if (!configured) return false;
  const header = (request.headers.get("x-referral-cron-secret") || "").trim();
  return timingSafeEqualStrings(configured, header);
}

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    let actorUserId: string | null = null;
    if (!hasValidCronSecret(request)) {
      const admin = await requireAdmin(request);
      if (!admin.user) {
        return NextResponse.json(
          { error: admin.error || "Admin permission required." },
          { status: admin.status }
        );
      }
      actorUserId = admin.user.id;
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      orderId?: string;
      deliveredAtIso?: string;
    };

    if (body.action === "mark_delivered" && body.orderId) {
      const res = await handleOrderDeliveryForReferral({
        orderId: String(body.orderId).trim(),
        deliveredAtIso: body.deliveredAtIso,
      });
      return NextResponse.json({ success: true, ...res });
    }

    const sweep = await processDueReferralReleasesAndExpiries({ actorUserId });
    return NextResponse.json({ success: true, ...sweep });
  } catch (err) {
    console.error("[API /api/referrals/lifecycle POST]", err);
    return NextResponse.json(
      { error: "Unable to process referral lifecycle sweep." },
      { status: 500 }
    );
  }
}
