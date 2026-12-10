import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { normalizeIndianSmsNumber } from "@/lib/notifications/sms-client";
import {
  completePasswordResetWithSmsToken,
  requestSmsOtp,
  verifySmsOtp,
  type SmsOtpPurpose,
} from "@/lib/sms-otp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

function parsePurpose(raw: unknown): SmsOtpPurpose | null {
  const p = String(raw || "").trim();
  if (p === "signup" || p === "login" || p === "forgot_password") return p;
  return null;
}

async function resolveOptionalAuthenticatedUserId(
  request: NextRequest
): Promise<string | null> {
  if (!isSupabaseAdminConfigured) return null;
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;
  try {
    const res = await supabaseAdmin.auth.getUser(token);
    return res.data?.user?.id || null;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const clientIp = getRequestClientKey(request);
    const body = (await request.json().catch(() => null)) as {
      action?: string;
      purpose?: string;
      phone?: string;
      challengeId?: string;
      otp?: string;
      actionToken?: string;
      newPassword?: string;
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload." },
        { status: 400, headers: NO_STORE }
      );
    }

    const action = String(body.action || "").trim();
    const purpose = parsePurpose(body.purpose);
    const phone = String(body.phone || "");
    const normalizedPhone = normalizeIndianSmsNumber(phone);

    if (action === "request_otp") {
      if (!purpose) {
        return NextResponse.json(
          { ok: false, error: "A valid OTP purpose (signup, login, or forgot_password) is required." },
          { status: 400, headers: NO_STORE }
        );
      }

      // Per-IP rate limit
      const ipLimit = checkRateLimit({
        key: `sms_otp_req_ip:${purpose}:${clientIp}`,
        limit: 5,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!ipLimit.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many SMS OTP requests. Please try again in ${ipLimit.retryAfterSeconds}s.`,
          },
          { status: 429, headers: NO_STORE }
        );
      }

      // Per-phone rate limit
      if (normalizedPhone) {
        const phoneLimit = checkRateLimit({
          key: `sms_otp_req_phone:${purpose}:${normalizedPhone.e164Digits}`,
          limit: 5,
          windowMs: 15 * 60_000,
          unverifiedPolicy: "aggregate",
          request,
        });
        if (!phoneLimit.allowed) {
          return NextResponse.json(
            {
              ok: false,
              error: `Too many SMS OTP requests for this number. Please try again in ${phoneLimit.retryAfterSeconds}s.`,
            },
            { status: 429, headers: NO_STORE }
          );
        }
      }

      const authenticatedUserId =
        purpose === "signup"
          ? await resolveOptionalAuthenticatedUserId(request)
          : null;

      const res = await requestSmsOtp({
        purpose,
        phone,
        authenticatedUserId,
      });

      if (!res.ok) {
        const statusCode = res.cooldownActive
          ? 429
          : res.internalStatus === "dispatch_unconfigured"
            ? 503
            : 400;
        return NextResponse.json(
          {
            ok: false,
            phoneVerified: false,
            cooldownActive: Boolean(res.cooldownActive),
            retryAfterSeconds: res.retryAfterSeconds,
            error: res.message,
          },
          { status: statusCode, headers: NO_STORE }
        );
      }

      // Never expose OTP or account existence details
      return NextResponse.json(
        {
          ok: true,
          phoneVerified: false,
          challengeId: res.challengeId,
          message: res.message,
        },
        { headers: NO_STORE }
      );
    }

    if (action === "verify_otp") {
      if (!purpose) {
        return NextResponse.json(
          { ok: false, phoneVerified: false, error: "Invalid OTP purpose." },
          { status: 400, headers: NO_STORE }
        );
      }

      const verifyLimit = checkRateLimit({
        key: `sms_otp_verify:${purpose}:${clientIp}`,
        limit: 15,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!verifyLimit.allowed) {
        return NextResponse.json(
          {
            ok: false,
            phoneVerified: false,
            error: `Too many verification attempts. Please try again in ${verifyLimit.retryAfterSeconds}s.`,
          },
          { status: 429, headers: NO_STORE }
        );
      }

      const res = await verifySmsOtp({
        challengeId: String(body.challengeId || ""),
        purpose,
        phone,
        otp: String(body.otp || ""),
      });

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            phoneVerified: false,
            error: res.error || "Invalid or expired verification code.",
            remainingAttempts: res.remainingAttempts,
          },
          { status: 400, headers: NO_STORE }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          phoneVerified: true,
          actionToken: res.actionToken,
          message: "Mobile number verified successfully.",
        },
        { headers: NO_STORE }
      );
    }

    if (action === "reset_password") {
      const resetLimit = checkRateLimit({
        key: `sms_otp_reset:${clientIp}`,
        limit: 10,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!resetLimit.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many password reset attempts. Please try again in ${resetLimit.retryAfterSeconds}s.`,
          },
          { status: 429, headers: NO_STORE }
        );
      }

      const res = await completePasswordResetWithSmsToken({
        challengeId: String(body.challengeId || ""),
        phone,
        actionToken: String(body.actionToken || ""),
        newPassword: String(body.newPassword || ""),
      });

      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: res.error || "Unable to reset password." },
          { status: 400, headers: NO_STORE }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          message:
            "Your password has been updated successfully. You can now sign in with your new password.",
        },
        { headers: NO_STORE }
      );
    }

    return NextResponse.json(
      { ok: false, error: "Unsupported action." },
      { status: 400, headers: NO_STORE }
    );
  } catch (err) {
    console.error("[API /api/auth/otp/sms POST]", err instanceof Error ? err.message : "Error");
    return NextResponse.json(
      { ok: false, error: "Unable to process SMS verification request." },
      { status: 500, headers: NO_STORE }
    );
  }
}
