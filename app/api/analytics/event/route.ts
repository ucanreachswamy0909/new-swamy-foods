import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { extractTrustedClientIp } from "@/lib/security-ip";
import {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
  getRequestClientKey,
} from "@/lib/rate-limit";

const allowed = new Set([
  "login_success",
  "login_failed",
  "logout",
  "page_view",
  "product_view",
  "search",
  "add_to_cart",
  "buy_now",
]);

const AUTH_REQUIRED_EVENTS = new Set(["login_success", "logout"]);
const MAX_DETAILS_KEYS = 10;
const MAX_DETAILS_STRING_LEN = 200;
const MAX_DETAILS_BYTES = 2048;
const MAX_USER_AGENT_LEN = 300;

function sanitizeAnalyticsDetails(
  raw: unknown,
  allowlistKeys?: ReadonlySet<string>
): Record<string, string | number | boolean | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const out: Record<string, string | number | boolean | null> = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  let keyCount = 0;

  for (const [rawKey, value] of entries) {
    if (keyCount >= MAX_DETAILS_KEYS) break;
    const key = String(rawKey || "").trim().slice(0, 64);
    if (!key || key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    if (allowlistKeys && !allowlistKeys.has(key)) {
      continue;
    }

    let sanitizedValue: string | number | boolean | null;
    if (value === null) {
      sanitizedValue = null;
    } else if (typeof value === "boolean") {
      sanitizedValue = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      sanitizedValue = value;
    } else if (typeof value === "string") {
      sanitizedValue = value.trim().slice(0, MAX_DETAILS_STRING_LEN);
    } else {
      continue;
    }

    const candidate = { ...out, [key]: sanitizedValue };
    if (Buffer.byteLength(JSON.stringify(candidate), "utf8") > MAX_DETAILS_BYTES) {
      break;
    }
    out[key] = sanitizedValue;
    keyCount += 1;
  }

  return out;
}

const LOGIN_FAILED_DETAIL_KEYS = new Set(["method", "reason"]);

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Analytics storage is not configured." },
        { status: 503 }
      );
    }

    const body = await request.json();
    const eventType = String(body?.event_type || "");
    if (!allowed.has(eventType)) {
      return NextResponse.json(
        { success: false, error: "Unsupported event" },
        { status: 400 }
      );
    }

    const verified = await getVerifiedUser(request);
    const userId = verified.user?.id ?? null;

    if (AUTH_REQUIRED_EVENTS.has(eventType) && !userId) {
      return NextResponse.json(
        { success: false, error: "Authentication required for this event." },
        { status: 401 }
      );
    }

    const rateKey = userId
      ? buildAuthenticatedRateLimitKey("analytics_event", userId)
      : `analytics_event:${getRequestClientKey(request)}`;
    const rate = checkRateLimit({
      key: rateKey,
      limit: 60,
      windowMs: 60_000,
      unverifiedPolicy: "aggregate",
      request,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many analytics events." },
        { status: 429 }
      );
    }

    const trustedIp = extractTrustedClientIp(request).ip;
    const rawUserAgent = request.headers.get("user-agent");
    const userAgent = rawUserAgent ? rawUserAgent.slice(0, MAX_USER_AGENT_LEN) : null;
    const details = sanitizeAnalyticsDetails(
      body?.details,
      eventType === "login_failed" && !userId ? LOGIN_FAILED_DETAIL_KEYS : undefined
    );

    if (["product_view", "search", "add_to_cart", "buy_now"].includes(eventType)) {
      const { error: productError } = await supabaseAdmin.from("sf_product_events").insert({
        user_id: userId,
        event_type: eventType === "product_view" ? "view" : eventType,
        product_id: typeof body.product_id === "string" ? body.product_id.slice(0, 200) : null,
        product_name: typeof body.product_name === "string" ? body.product_name.slice(0, 200) : null,
        search_term: typeof body.search_term === "string" ? body.search_term.slice(0, 200) : null,
        route: typeof body.route === "string" ? body.route.slice(0, 300) : null,
      });
      if (productError) {
        console.error("Product analytics insert failed:", productError.message);
        return NextResponse.json(
          {
            success: false,
            error: "Product analytics storage is not configured. Apply database migration.",
          },
          { status: 503 }
        );
      }
    }

    const { error } = await supabaseAdmin.from("sf_audit_events").insert({
      user_id: userId,
      event_type: eventType,
      route: typeof body.route === "string" ? body.route.slice(0, 300) : null,
      details,
      ip_address: trustedIp,
      user_agent: userAgent,
      latitude: null,
      longitude: null,
      location_consent: false,
    });
    if (error) {
      console.error("Analytics insert failed:", error.message);
      return NextResponse.json(
        {
          success: false,
          error: "Analytics storage is not configured. Apply database migration.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid analytics event" },
      { status: 400 }
    );
  }
}
