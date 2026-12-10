import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import {
  completePasswordResetWithWhatsappToken,
  requestForgotPasswordWhatsappOtp,
  verifyForgotPasswordWhatsappOtp,
} from "@/lib/whatsapp-otp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { ok: false, error: "Password recovery service is not configured." },
        { status: 503 }
      );
    }

    const clientIp = getRequestClientKey(request);
    const body = (await request.json().catch(() => null)) as {
      action?: string;
      phone?: string;
      challengeId?: string;
      otp?: string;
      resetToken?: string;
      newPassword?: string;
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload." },
        { status: 400 }
      );
    }

    const action = String(body.action || "").trim();

    if (action === "request_otp") {
      const rl = checkRateLimit({
        key: `wa_forgot_req:${clientIp}`,
        limit: 5,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!rl.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many OTP requests. Please try again in ${rl.retryAfterSeconds}s or use Email Reset.`,
          },
          { status: 429 }
        );
      }

      const res = await requestForgotPasswordWhatsappOtp({
        phone: String(body.phone || ""),
      });

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            cooldownActive: Boolean(res.cooldownActive),
            retryAfterSeconds: res.retryAfterSeconds,
            error: res.message,
          },
          { status: res.cooldownActive ? 429 : 400 }
        );
      }

      // Strictly anti-enumeration response — NEVER includes OTP or account existence info
      return NextResponse.json({
        ok: true,
        challengeId: res.challengeId,
        message: res.message,
        deliveryNotice:
          "WhatsApp verification codes are queued via a QR-linked WhatsApp session. If you do not receive a code within 1 minute, use the Email Reset Link tab.",
      });
    }

    if (action === "verify_otp") {
      const rl = checkRateLimit({
        key: `wa_forgot_verify:${clientIp}`,
        limit: 15,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!rl.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many verification attempts. Try again in ${rl.retryAfterSeconds}s.`,
          },
          { status: 429 }
        );
      }

      const res = await verifyForgotPasswordWhatsappOtp({
        challengeId: String(body.challengeId || ""),
        otp: String(body.otp || ""),
      });

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: res.error || "Invalid or expired verification code.",
            remainingAttempts: res.remainingAttempts,
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        ok: true,
        resetToken: res.resetToken,
        message: "Verification code confirmed. You may now set your new password.",
      });
    }

    if (action === "reset_password") {
      const rl = checkRateLimit({
        key: `wa_forgot_reset:${clientIp}`,
        limit: 10,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!rl.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many password reset attempts. Try again in ${rl.retryAfterSeconds}s.`,
          },
          { status: 429 }
        );
      }

      const res = await completePasswordResetWithWhatsappToken({
        challengeId: String(body.challengeId || ""),
        resetToken: String(body.resetToken || ""),
        newPassword: String(body.newPassword || ""),
      });

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: res.error || "Unable to reset password.",
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        ok: true,
        message:
          "Your password has been updated successfully. You can now sign in with your new password.",
      });
    }

    return NextResponse.json(
      { ok: false, error: "Unsupported action." },
      { status: 400 }
    );
  } catch (err) {
    console.error("[API /api/auth/forgot-password/whatsapp POST]", err);
    return NextResponse.json(
      { ok: false, error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
