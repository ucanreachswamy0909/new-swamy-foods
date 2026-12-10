import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  DEFAULT_HOMEPAGE_SECTIONS,
  VALID_SECTION_KEYS,
  mergeHomepageSections,
  sanitizeInternalOrHttpsHref,
  sanitizeMediaUrl,
  type HomepageSectionKey,
} from "@/lib/homepage-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

async function logAdminAudit(
  userId: string,
  eventType: string,
  details: Record<string, unknown>
) {
  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: userId,
      event_type: eventType,
      route: "/api/admin/homepage",
      details,
    })
    .then(() => {});
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const [sectionsRes, productsRes, newsletterRes] = await Promise.all([
    supabaseAdmin
      .from("sf_homepage_sections")
      .select(
        "section_key, is_enabled, display_order, eyebrow, heading, description, cta_label, cta_url, image_url, config_json, updated_at"
      )
      .order("display_order", { ascending: true }),
    supabaseAdmin
      .from("products")
      .select("id, name, price, category, image_url, is_active, deleted_at")
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("sf_newsletter_subscribers")
      .select("id, email, locale, source, is_active, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const migrationPending = isMissingTableError(sectionsRes.error);
  const sections =
    !sectionsRes.error && Array.isArray(sectionsRes.data)
      ? mergeHomepageSections(sectionsRes.data)
      : DEFAULT_HOMEPAGE_SECTIONS;

  const products = Array.isArray(productsRes.data)
    ? productsRes.data.filter(
        (p: { is_active?: boolean | null; deleted_at?: string | null }) =>
          p.is_active !== false && !p.deleted_at
      )
    : [];

  const newsletterSubscribers =
    !newsletterRes.error && Array.isArray(newsletterRes.data)
      ? newsletterRes.data
      : [];

  return NextResponse.json(
    {
      success: true,
      sections,
      products,
      newsletterSubscribers,
      migrationPending,
      notice: migrationPending
        ? "The sf_homepage_sections table is not installed yet. Run migration 20261124_homepage_cms_video_reviews_newsletter.sql after approval to persist CMS changes."
        : null,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  if (body.action === "toggle_subscriber") {
    const subscriberId = String(body.subscriber_id || "").trim();
    const isActive = body.is_active === true;
    if (!subscriberId) {
      return NextResponse.json(
        { success: false, error: "subscriber_id is required." },
        { status: 400 }
      );
    }

    const { data: updatedSub, error: subErr } = await supabaseAdmin
      .from("sf_newsletter_subscribers")
      .update({ is_active: isActive })
      .eq("id", subscriberId)
      .select("id, email, locale, source, is_active, created_at")
      .maybeSingle();

    if (subErr) {
      if (isMissingTableError(subErr)) {
        return NextResponse.json(
          {
            success: false,
            migrationPending: true,
            error:
              "The sf_newsletter_subscribers table is not installed yet. Apply migration 20261124 or the consolidated migration first.",
          },
          { status: 503 }
        );
      }
      console.error("Admin newsletter toggle error:", subErr.message);
      return NextResponse.json(
        { success: false, error: "Unable to update subscriber status." },
        { status: 503 }
      );
    }

    if (!updatedSub) {
      return NextResponse.json(
        { success: false, error: "Subscriber not found." },
        { status: 404 }
      );
    }

    await logAdminAudit(auth.user.id, "admin_newsletter_subscriber_updated", {
      subscriber_id: updatedSub.id,
      is_active: updatedSub.is_active,
    });

    return NextResponse.json(
      {
        success: true,
        message: updatedSub.is_active
          ? "Subscriber reactivated."
          : "Subscriber unsubscribed.",
        subscriber: updatedSub,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const inputSections = Array.isArray(body.sections)
    ? (body.sections as Array<Record<string, unknown>>)
    : body.section && typeof body.section === "object"
      ? [body.section as Record<string, unknown>]
      : [];

  if (inputSections.length === 0 || inputSections.length > 30) {
    return NextResponse.json(
      { success: false, error: "Provide 1 to 30 homepage section entries." },
      { status: 400 }
    );
  }

  const rowsToUpsert: Array<Record<string, unknown>> = [];
  const nowIso = new Date().toISOString();

  for (const item of inputSections) {
    const key = String(item.section_key || "").trim() as HomepageSectionKey;
    if (!VALID_SECTION_KEYS.has(key)) {
      return NextResponse.json(
        { success: false, error: `Unknown section key: ${key}` },
        { status: 400 }
      );
    }

    const def = DEFAULT_HOMEPAGE_SECTIONS.find((s) => s.section_key === key)!;

    const isEnabled =
      typeof item.is_enabled === "boolean" ? item.is_enabled : def.is_enabled;
    const displayOrderRaw = Number(item.display_order);
    const displayOrder =
      Number.isFinite(displayOrderRaw) && displayOrderRaw >= 0 && displayOrderRaw <= 10000
        ? Math.floor(displayOrderRaw)
        : def.display_order;

    const eyebrow =
      typeof item.eyebrow === "string"
        ? item.eyebrow.trim().slice(0, 120)
        : def.eyebrow;
    const heading =
      typeof item.heading === "string" && item.heading.trim()
        ? item.heading.trim().slice(0, 180)
        : def.heading;
    const description =
      typeof item.description === "string"
        ? item.description.trim().slice(0, 600)
        : def.description;
    const ctaLabel =
      typeof item.cta_label === "string"
        ? item.cta_label.trim().slice(0, 80)
        : def.cta_label;
    const ctaUrl =
      typeof item.cta_url === "string" && item.cta_url.trim()
        ? sanitizeInternalOrHttpsHref(item.cta_url)
        : def.cta_url;

    const rawImage =
      typeof item.image_url === "string" ? item.image_url.trim() : "";
    let safeImage = "";
    if (rawImage) {
      const checked = sanitizeMediaUrl(rawImage, { allowRelative: true });
      if (!checked) {
        return NextResponse.json(
          {
            success: false,
            error: `Invalid image URL for section "${def.label}". Use a relative /path or https:// URL.`,
          },
          { status: 400 }
        );
      }
      safeImage = checked;
    }

    const safeConfig: Record<string, unknown> = {};
    if (item.config_json && typeof item.config_json === "object") {
      const rawCfg = item.config_json as Record<string, unknown>;
      if (Array.isArray(rawCfg.product_ids)) {
        safeConfig.product_ids = rawCfg.product_ids
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .map((v) => v.trim())
          .slice(0, 12);
      }
    }

    rowsToUpsert.push({
      section_key: key,
      is_enabled: isEnabled,
      display_order: displayOrder,
      eyebrow,
      heading,
      description,
      cta_label: ctaLabel,
      cta_url: ctaUrl,
      image_url: safeImage,
      config_json: safeConfig,
      updated_by: auth.user.id,
      updated_at: nowIso,
    });
  }

  const { data, error } = await supabaseAdmin
    .from("sf_homepage_sections")
    .upsert(rowsToUpsert, { onConflict: "section_key" })
    .select(
      "section_key, is_enabled, display_order, eyebrow, heading, description, cta_label, cta_url, image_url, config_json, updated_at"
    );

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          success: false,
          migrationPending: true,
          error:
            "The sf_homepage_sections table is not installed yet. Apply migration 20261124_homepage_cms_video_reviews_newsletter.sql first.",
        },
        { status: 503 }
      );
    }
    console.error("Admin homepage PATCH error:", error.message);
    return NextResponse.json(
      { success: false, error: "Unable to save homepage settings." },
      { status: 503 }
    );
  }

  await logAdminAudit(auth.user.id, "admin_homepage_sections_updated", {
    updated_keys: rowsToUpsert.map((r) => r.section_key),
  });

  // Reload all sections to return complete merged set
  const { data: allRows } = await supabaseAdmin
    .from("sf_homepage_sections")
    .select(
      "section_key, is_enabled, display_order, eyebrow, heading, description, cta_label, cta_url, image_url, config_json, updated_at"
    );

  return NextResponse.json(
    {
      success: true,
      message: "Homepage configuration saved.",
      sections: mergeHomepageSections(allRows ?? data ?? []),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
