import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import { isFeatureEnabled } from "@/lib/feature-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_LOCALES = new Set(["en", "te", "hi"]);
const VALID_SOURCES = new Set(["footer", "homepage", "popup", "checkout", "shop"]);

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

export async function POST(request: Request) {
  const newsletterEnabled = await isFeatureEnabled("newsletter_enabled");
  if (!newsletterEnabled) {
    return NextResponse.json(
      {
        success: false,
        error: "Newsletter signups are currently paused by the administrator.",
      },
      { status: 403 }
    );
  }

  const clientKey = getRequestClientKey(request, "newsletter");
  const rate = checkRateLimit({
    key: `newsletter:${clientKey}`,
    limit: 6,
    windowMs: 10 * 60_000,
    unverifiedPolicy: "aggregate",
    request,
  });

  if (!rate.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: "Too many subscription attempts. Please try again in a few minutes.",
      },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request data." },
      { status: 400 }
    );
  }

  const email = String(body.email || "").trim().toLowerCase();
  const localeRaw = String(body.locale || "en").trim().toLowerCase();
  const locale = VALID_LOCALES.has(localeRaw) ? localeRaw : "en";
  const sourceRaw = String(body.source || "footer").trim().toLowerCase();
  const source = VALID_SOURCES.has(sourceRaw) ? sourceRaw : "footer";

  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return NextResponse.json(
      { success: false, error: "Please enter a valid email address." },
      { status: 400 }
    );
  }

  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Newsletter service is temporarily unavailable." },
      { status: 503 }
    );
  }

  const { error } = await supabaseAdmin
    .from("sf_newsletter_subscribers")
    .upsert(
      {
        email,
        locale,
        source,
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "email" }
    );

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Newsletter signup is being activated soon. Please WhatsApp us for festival updates!",
        },
        { status: 503 }
      );
    }
    console.error("Newsletter subscription error:", error.message);
    return NextResponse.json(
      { success: false, error: "Could not complete subscription. Please try again." },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      message:
        "Thank you for subscribing! You will receive fresh Madugula Halwa batch updates and festive offers.",
    },
    { status: 201 }
  );
}
