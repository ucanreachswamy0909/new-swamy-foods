import { NextRequest, NextResponse } from "next/server";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
} from "@/lib/rate-limit";
import { normalizeIndianWhatsappNumber } from "@/lib/msginfo/client";
import {
  notifyAdminAlertWhatsapp,
  notifyCustomerSignupWhatsapp,
  notifyLoginAlertWhatsapp,
  notifyReferrerEventWhatsapp,
  resolveUserWhatsappContact,
} from "@/lib/notifications/whatsapp-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { ok: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await getVerifiedUser(request);
    if (!auth.user) {
      return NextResponse.json(
        { ok: false, error: auth.error || "Authentication required." },
        { status: auth.status }
      );
    }

    const userId = auth.user.id;
    const rl = checkRateLimit({
      key: buildAuthenticatedRateLimitKey("wa_auth_events", userId),
      limit: 12,
      windowMs: 5 * 60_000,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many requests." },
        { status: 429 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      phone?: string;
      whatsappOptIn?: boolean;
      referralApplied?: boolean;
      loginSessionKey?: string;
    };

    const action = String(body.action || "").trim();

    if (action === "customer_signup") {
      // Only allow saving phone to the authenticated user's OWN profile if provided at signup
      let phoneToUse = normalizeIndianWhatsappNumber(body.phone);
      const existingContact = await resolveUserWhatsappContact(userId);
      if (!phoneToUse) {
        phoneToUse = existingContact.phone;
      } else if (isSupabaseAdminConfigured && !existingContact.phone) {
        // Persist user's self-supplied WhatsApp number onto their own profile row
        await supabaseAdmin
          .from("sf_profiles")
          .upsert(
            {
              user_id: userId,
              phone: phoneToUse,
              full_name:
                existingContact.name ||
                String(auth.user.user_metadata?.full_name || "").trim() ||
                null,
            },
            { onConflict: "user_id" }
          )
          .then(() => {}, () => {});
      }

      // Respect explicit signup opt-out if unchecked
      if (body.whatsappOptIn === false && isSupabaseAdminConfigured) {
        await supabaseAdmin
          .from("sf_customer_preferences")
          .upsert(
            {
              user_id: userId,
              notification_preferences: { whatsapp_opt_in: false },
            },
            { onConflict: "user_id" }
          )
          .then(() => {}, () => {});
      }

      const displayName =
        existingContact.name ||
        String(auth.user.user_metadata?.full_name || "").trim() ||
        "Customer";

      const [welcomeRes, adminRes] = await Promise.all([
        notifyCustomerSignupWhatsapp({
          userId,
          customerPhone: phoneToUse,
          customerName: displayName,
          referralApplied: Boolean(body.referralApplied),
          overrides:
            body.whatsappOptIn === false
              ? { customerPrefsOverride: { whatsappOptIn: false } }
              : undefined,
        }),
        notifyAdminAlertWhatsapp({
          alertType: "new_customer_signup",
          summary: `New customer registered: ${displayName}`,
          idempotencyKey: `admin_new_customer:${userId}`,
        }),
      ]);

      return NextResponse.json({
        ok: true,
        welcomeStatus: welcomeRes.status,
        adminStatus: adminRes[0]?.status ?? "skipped_unconfigured",
      });
    }

    if (action === "login_success") {
      // Deduplicate per 10-minute login window or explicit session key so page refreshes never spam
      const windowBucket = Math.floor(Date.now() / (10 * 60_000));
      const sessionKey = String(body.loginSessionKey || `win_${windowBucket}`)
        .trim()
        .slice(0, 80);

      const contact = await resolveUserWhatsappContact(userId);
      const displayName =
        contact.name ||
        String(auth.user.user_metadata?.full_name || "").trim() ||
        "Customer";

      const loginRes = await notifyLoginAlertWhatsapp({
        userId,
        customerPhone: contact.phone,
        customerName: displayName,
        loginSessionKey: sessionKey,
        loginTimeIso: new Date().toISOString(),
      });

      // Check if this user was referred — notify referrer on FIRST login ONLY (strictly deduplicated by referral.id)
      let referrerFirstLoginStatus: string = "not_applicable";
      if (isSupabaseAdminConfigured) {
        try {
          const refRes = await supabaseAdmin
            .from("sf_referrals")
            .select("id, referrer_user_id, referral_code")
            .eq("referred_user_id", userId)
            .limit(1)
            .maybeSingle();

          if (!refRes.error && refRes.data) {
            const ref = refRes.data as Record<string, unknown>;
            const referrerUserId = String(ref.referrer_user_id || "");
            const referralId = String(ref.id || "");
            const referralCode = String(ref.referral_code || "");

            if (referrerUserId && referralId && referrerUserId !== userId) {
              const referrerContact = await resolveUserWhatsappContact(referrerUserId);
              const firstLoginRes = await notifyReferrerEventWhatsapp({
                event: "first_login",
                referralId,
                referrerUserId,
                referrerPhone: referrerContact.phone,
                referrerName: referrerContact.name,
                referralCode,
                referredDisplayName: displayName,
                referredPiiGuard: {
                  phone: contact.phone,
                  email: auth.user.email || null,
                },
              });
              referrerFirstLoginStatus = firstLoginRes.status;
            }
          }
        } catch {
          // Non-blocking if referral tables not yet migrated
        }
      }

      return NextResponse.json({
        ok: true,
        loginAlertStatus: loginRes.status,
        referrerFirstLoginStatus,
      });
    }

    return NextResponse.json(
      { ok: false, error: "Unsupported action." },
      { status: 400 }
    );
  } catch (err) {
    console.error("[API /api/auth/whatsapp-events POST]", err);
    return NextResponse.json(
      { ok: false, error: "Unable to process WhatsApp authentication event." },
      { status: 500 }
    );
  }
}
