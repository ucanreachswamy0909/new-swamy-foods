import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  captureReferralAttribution,
  lookupPublicReferralCode,
} from "@/lib/referrals-store";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import {
  notifyReferrerEventWhatsapp,
  resolveUserWhatsappContact,
} from "@/lib/notifications/whatsapp-service";

export async function GET(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { valid: false, programActive: false, error: "Database service is not configured." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }

    const rate = checkRateLimit({
      key: `referral_lookup:${getRequestClientKey(request)}`,
      limit: 30,
      windowMs: 60_000,
      unverifiedPolicy: "aggregate",
      request,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          valid: false,
          programActive: false,
          reason: `Too many referral lookups. Please wait ${rate.retryAfterSeconds} seconds.`,
        },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      );
    }

    const code = request.nextUrl.searchParams.get("code") || "";
    if (!code.trim()) {
      return NextResponse.json(
        { valid: false, programActive: false, reason: "Referral code is required." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const preview = await lookupPublicReferralCode(code);
    return NextResponse.json(preview, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[API /api/referrals/attribute GET]", err);
    return NextResponse.json(
      { valid: false, programActive: false, reason: "Could not verify referral code." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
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

    const auth = await getVerifiedUser(request);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Sign in required to apply a referral code." },
        { status: 401 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      referralCode?: string;
      source?: string;
    };

    const code = String(body.referralCode || "").trim();
    if (!code) {
      return NextResponse.json(
        { error: "Referral code is required." },
        { status: 400 }
      );
    }

    const source =
      typeof body.source === "string" && body.source.trim()
        ? body.source.trim().slice(0, 40)
        : "register_link";

    const result = await captureReferralAttribution({
      referredUserId: auth.user.id,
      referralCode: code,
      attributionSource: source,
    });

    if (!result.success) {
      const status =
        result.code === "SELF_REFERRAL" ||
        result.code === "DUPLICATE_REFERRAL" ||
        result.code === "EXISTING_CUSTOMER"
          ? 409
          : 400;
      return NextResponse.json(
        { error: result.error, code: result.code },
        { status }
      );
    }

    // Non-blocking privacy-safe Referrer Signup WhatsApp alert (ONLY on fresh attribution)
    if (
      !result.alreadyAttributed &&
      result.referral.referrer_user_id &&
      result.referral.referrer_user_id !== auth.user.id
    ) {
      void (async () => {
        try {
          const [referrerContact, referredContact] = await Promise.all([
            resolveUserWhatsappContact(result.referral.referrer_user_id),
            resolveUserWhatsappContact(auth.user.id),
          ]);
          await notifyReferrerEventWhatsapp({
            event: "signup",
            referralId: result.referral.id,
            referrerUserId: result.referral.referrer_user_id,
            referrerPhone: referrerContact.phone,
            referrerName: referrerContact.name,
            referralCode: result.referral.referral_code,
            referredDisplayName:
              referredContact.name ||
              String(auth.user.user_metadata?.full_name || "").trim() ||
              "A new member",
            referredPiiGuard: {
              phone: referredContact.phone,
              email: auth.user.email || null,
            },
          });
        } catch {
          // Non-blocking
        }
      })();
    }

    return NextResponse.json(
      {
        success: true,
        alreadyAttributed: Boolean(result.alreadyAttributed),
        referral: {
          id: result.referral.id,
          referral_code: result.referral.referral_code,
          referrer_type: result.referral.referrer_type,
          status: result.referral.status,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[API /api/referrals/attribute POST]", err);
    return NextResponse.json(
      { error: "Unable to attach referral code right now." },
      { status: 500 }
    );
  }
}
