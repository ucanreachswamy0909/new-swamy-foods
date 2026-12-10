import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { normalizeIndianSmsNumber } from "@/lib/notifications/sms-client";
import {
  authenticateWithMobilePassword,
  type LoginPortal,
} from "@/lib/mobile-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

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
      phone?: string;
      password?: string;
      portal?: string;
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload." },
        { status: 400, headers: NO_STORE }
      );
    }

    const phone = String(body.phone || "");
    const password = String(body.password || "");
    const portal: LoginPortal = body.portal === "partner" ? "partner" : "customer";
    const normalized = normalizeIndianSmsNumber(phone);

    // Per-IP rate limit
    const ipLimit = checkRateLimit({
      key: `mobile_pw_login_ip:${clientIp}`,
      limit: 12,
      windowMs: 15 * 60_000,
      unverifiedPolicy: "aggregate",
      request,
    });
    if (!ipLimit.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: `Too many login attempts. Please try again in ${ipLimit.retryAfterSeconds}s.`,
        },
        { status: 429, headers: NO_STORE }
      );
    }

    // Per-mobile rate limit
    if (normalized) {
      const phoneLimit = checkRateLimit({
        key: `mobile_pw_login_phone:${normalized.e164Digits}`,
        limit: 8,
        windowMs: 15 * 60_000,
        unverifiedPolicy: "aggregate",
        request,
      });
      if (!phoneLimit.allowed) {
        return NextResponse.json(
          {
            ok: false,
            error: `Too many login attempts for this mobile number. Please wait ${phoneLimit.retryAfterSeconds}s or reset your password.`,
          },
          { status: 429, headers: NO_STORE }
        );
      }
    }

    const res = await authenticateWithMobilePassword({
      phone,
      password,
      portal,
    });

    if (!res.ok || !res.session) {
      return NextResponse.json(
        { ok: false, error: res.error || "Invalid mobile number or password." },
        { status: res.status || 401, headers: NO_STORE }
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
  } catch (err) {
    console.error(
      "[API /api/auth/login/mobile-password POST]",
      err instanceof Error ? err.message : "Error"
    );
    return NextResponse.json(
      { ok: false, error: "Unable to sign in right now. Please try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
