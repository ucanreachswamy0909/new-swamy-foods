import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { normalizeIndianSmsNumber } from "@/lib/notifications/sms-client";
import {
  requestMobileLoginOtp,
  verifyMobileLoginOtpAndCreateSession,
  type LoginOtpChannel,
  type LoginPortal,
} from "@/lib/mobile-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

function parseChannel(raw: unknown): LoginOtpChannel | undefined {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "sms" || val === "whatsapp") return val;
  return undefined;
}

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { ok: false, error: "Authentication service is not configured." },
        { status: 503, headers: NO_STORE }
      );
    }

    const clientIp = getRequestClientKey(request);
    const body = (await request.json().catch(() => null)) as {
      action?: string;
      phone?: string;
      channel?: string;
      portal?: string;
      challengeId?: string;
      otp?: string;
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload." },
        { status: 400, headers: NO_STORE }
      );
    }

    const action = String(body.action || "").trim();
    const phone = String(body.phone || "");
    const portal: LoginPortal = body.portal === "partner" ? "partner" : "customer";
    const normalized = normalizeIndianSmsNumber(phone);

    if (action === "request_otp") {
      const ipLimit = checkRateLimit({
        key: `mobile_login_otp_req_ip:${clientIp}`,
        limit: 5,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!ipLimit.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many OTP requests. Please try again in ${ipLimit.retryAfterSeconds}s.`,
          },
          { status: 429, headers: NO_STORE }
        );
      }

      if (normalized) {
        const phoneLimit = checkRateLimit({
          key: `mobile_login_otp_req_phone:${normalized.e164Digits}`,
          limit: 5,
          windowMs: 15 * 60_000,
          unverifiedPolicy: "aggregate",
          request,
        });
        if (!phoneLimit.allowed) {
          return NextResponse.json(
            {
              ok: false,
              error: `Too many OTP requests for this number. Please try again in ${phoneLimit.retryAfterSeconds}s.`,
            },
            { status: 429, headers: NO_STORE }
          );
        }
      }

      const res = await requestMobileLoginOtp({
        phone,
        channel: parseChannel(body.channel),
        portal,
      });

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            cooldownActive: Boolean(res.cooldownActive),
            retryAfterSeconds: res.retryAfterSeconds,
            providerUnavailable: Boolean(res.providerUnavailable),
            error: res.message,
          },
          { status: res.status || 400, headers: NO_STORE }
        );
      }

      // Strictly anti-enumeration response — NEVER includes OTP or account details
      return NextResponse.json(
        {
          ok: true,
          challengeId: res.challengeId,
          channelUsed: res.channelUsed,
          message: res.message,
        },
        { status: 200, headers: NO_STORE }
      );
    }

    if (action === "verify_otp") {
      const verifyLimit = checkRateLimit({
        key: `mobile_login_otp_verify:${clientIp}`,
        limit: 15,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!verifyLimit.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many verification attempts. Please try again in ${verifyLimit.retryAfterSeconds}s.`,
          },
          { status: 429, headers: NO_STORE }
        );
      }

      const res = await verifyMobileLoginOtpAndCreateSession({
        challengeId: String(body.challengeId || ""),
        phone,
        otp: String(body.otp || ""),
        portal,
      });

      if (!res.ok || !res.session) {
        return NextResponse.json(
          {
            ok: false,
            error: res.error || "Invalid or expired OTP.",
            remainingAttempts: res.remainingAttempts,
          },
          { status: res.status || 400, headers: NO_STORE }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          session: res.session,
          role: res.role,
          isActive: res.isActive,
        },
        { status: 200, headers: NO_STORE }
      );
    }

    return NextResponse.json(
      { ok: false, error: "Unsupported action." },
      { status: 400, headers: NO_STORE }
    );
  } catch (err) {
    console.error(
      "[API /api/auth/login/otp POST]",
      err instanceof Error ? err.message : "Error"
    );
    return NextResponse.json(
      { ok: false, error: "Unable to process OTP login right now." },
      { status: 500, headers: NO_STORE }
    );
  }
}
