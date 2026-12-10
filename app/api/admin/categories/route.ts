
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type CategoryInput = {
  id?: string;
  name?: unknown;
  slug?: unknown;
  description?: unknown;
  image_url?: unknown;
  is_published?: unknown;
  is_active?: unknown;
  show_on_homepage?: unknown;
  is_featured?: unknown;
  display_order?: unknown;
  seller_access_mode?: unknown;
  allowed_seller_ids?: unknown;
  sf_translations?: unknown;
  launch_status?: unknown;
  allow_partner_submissions?: unknown;
  allow_customer_purchases?: unknown;
  launch_date?: unknown;
  commission_rate_pct?: unknown;
  is_heritage_category?: unknown;
};

const OPTIONAL_CATEGORY_COLUMNS = [
  "sf_translations",
  "launch_status",
  "allow_partner_submissions",
  "allow_customer_purchases",
  "launch_date",
  "commission_rate_pct",
  "is_heritage_category",
] as const;

function stripOptionalCategoryColumns(obj: Record<string, unknown>) {
  const copy: Record<string, unknown> = { ...obj };
  for (const col of OPTIONAL_CATEGORY_COLUMNS) {
    delete copy[col];
  }
  return copy;
}

function sanitizeCategoryTranslations(
  raw: unknown
): Record<string, { name: string }> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const out: Record<string, { name: string }> = {};
  for (const locale of ["en", "te", "hi"] as const) {
    const entry = (raw as Record<string, unknown>)[locale];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const name = (entry as Record<string, unknown>).name;
    if (typeof name === "string" && name.trim()) {
      out[locale] = { name: name.trim().slice(0, 120) };
    }
  }
  return out;
}

function isMissingCategoryColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /column .* does not exist|schema cache|could not find the/i.test(
    String(error.message || "")
  );
}

async function authorizeAdmin(request: Request) {
  const auth = await requireAdmin(request);

  if (!auth.user) {
    const isAuthMissingOrInvalid =
      auth.error === "Missing login token" ||
      auth.error === "Invalid or expired login";

    return {
      user: null,
      error: auth.error || "Admin permission required.",
      status: isAuthMissingOrInvalid ? 401 : 403,
    };
  }

  return {
    user: auth.user,
    error: null,
    status: 200,
  };
}

function slugify(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

function parseCategory(body: CategoryInput) {
  const name =
    typeof body.name === "string" ? body.name.trim() : "";

  const slug = slugify(
    typeof body.slug === "string" && body.slug.trim()
      ? body.slug
      : name
  );

  const description =
    typeof body.description === "string"
      ? body.description.trim()
      : "";

  const imageUrl =
    typeof body.image_url === "string" && body.image_url.trim()
      ? body.image_url.trim()
      : null;

  const displayOrder = Number(body.display_order ?? 100);

  const sellerAccessMode =
    body.seller_access_mode === "selected" ? "selected" : "all";

  const allowedSellerIds = Array.isArray(body.allowed_seller_ids)
    ? [
        ...new Set(
          body.allowed_seller_ids.filter(
            (id): id is string =>
              typeof id === "string" &&
              /^[0-9a-f-]{36}$/i.test(id)
          )
        ),
      ]
    : [];

  if (name.length < 2 || name.length > 100) {
    return {
      error: "Category name must be 2–100 characters.",
    } as const;
  }

  if (!slug || slug.length > 100) {
    return {
      error:
        "Enter a valid category slug using English letters, numbers, and hyphens.",
    } as const;
  }

  if (description.length > 2000) {
    return {
      error: "Description must be 2,000 characters or fewer.",
    } as const;
  }

  if (imageUrl && imageUrl.length > 2000) {
    return {
      error: "Image URL is too long.",
    } as const;
  }

  if (
    !Number.isInteger(displayOrder) ||
    displayOrder < 0 ||
    displayOrder > 100000
  ) {
    return {
      error:
        "Display order must be a whole number between 0 and 100000.",
    } as const;
  }

  if (imageUrl) {
    const isRelativeLocalPath = imageUrl.startsWith("/") && !imageUrl.startsWith("//");
    if (!isRelativeLocalPath) {
      try {
        const parsed = new URL(imageUrl);

        if (!["http:", "https:"].includes(parsed.protocol)) {
          return {
            error: "Image URL must use HTTPS, HTTP, or a local /path.",
          } as const;
        }
      } catch {
        return {
          error: "Enter a valid image URL.",
        } as const;
      }
    }
  }

  const rawLaunchStatus =
    typeof body.launch_status === "string"
      ? body.launch_status.trim().toLowerCase()
      : "";
  const launchStatus: "live" | "coming_soon" | "hidden" =
    rawLaunchStatus === "live" ||
    rawLaunchStatus === "coming_soon" ||
    rawLaunchStatus === "hidden"
      ? rawLaunchStatus
      : body.is_published === true
        ? "live"
        : body.is_active === false
          ? "hidden"
          : "coming_soon";

  let commissionRatePct: number | null = null;
  if (
    body.commission_rate_pct !== undefined &&
    body.commission_rate_pct !== null &&
    body.commission_rate_pct !== ""
  ) {
    const pct = Number(body.commission_rate_pct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return {
        error: "Category commission rate must be between 0 and 100.",
      } as const;
    }
    commissionRatePct = Math.round(pct * 100) / 100;
  }

  const launchDate =
    typeof body.launch_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.launch_date.trim())
      ? body.launch_date.trim()
      : null;

  const sfTranslations = sanitizeCategoryTranslations(body.sf_translations);

  return {
    value: {
      name,
      slug,
      description: description || null,
      image_url: imageUrl,
      is_published: launchStatus === "live" || body.is_published === true,
      is_active: launchStatus !== "hidden" && body.is_active !== false,
      show_on_homepage: body.show_on_homepage === true,
      is_featured: body.is_featured === true,
      display_order: displayOrder,
      seller_access_mode: sellerAccessMode,
      launch_status: launchStatus,
      allow_partner_submissions: body.allow_partner_submissions === true,
      allow_customer_purchases:
        typeof body.allow_customer_purchases === "boolean"
          ? body.allow_customer_purchases
          : launchStatus === "live",
      launch_date: launchDate,
      commission_rate_pct: commissionRatePct,
      is_heritage_category: body.is_heritage_category !== false,
      ...(sfTranslations && Object.keys(sfTranslations).length > 0
        ? { sf_translations: sfTranslations }
        : body.sf_translations !== undefined
          ? { sf_translations: {} }
          : {}),
    },
    allowedSellerIds,
  } as const;
}

async function replaceSellerAccess(
  categorySlug: string,
  sellerIds: string[]
) {
  const uniqueIds = Array.from(new Set(sellerIds));

  // Verify candidate seller IDs exist before modifying current permissions
  if (uniqueIds.length > 0) {
    const { data: validProfiles, error: verifyError } = await supabaseAdmin
      .from("sf_profiles")
      .select("user_id")
      .in("user_id", uniqueIds);

    if (verifyError) return verifyError;

    const validSet = new Set(
      (validProfiles ?? []).map((p: { user_id: string }) => p.user_id)
    );
    const missing = uniqueIds.filter((id) => !validSet.has(id));
    if (missing.length > 0) {
      return {
        message: "One or more selected sellers do not exist in user profiles.",
      };
    }
  }

  const { data: previousRows, error: snapshotError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .select("seller_user_id")
    .eq("category_slug", categorySlug);

  if (snapshotError) return snapshotError;

  const previousIds = (previousRows ?? []).map(
    (row: { seller_user_id: string }) => row.seller_user_id
  );

  const { error: deleteError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .delete()
    .eq("category_slug", categorySlug);

  if (deleteError) return deleteError;
  if (!uniqueIds.length) return null;

  const { error: insertError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .insert(
      uniqueIds.map((sellerUserId) => ({
        category_slug: categorySlug,
        seller_user_id: sellerUserId,
      }))
    );

  if (insertError) {
    // Best-effort restore of previous seller access rows so transient errors never wipe access
    if (previousIds.length > 0) {
      await supabaseAdmin
        .from("sf_category_seller_access")
        .insert(
          previousIds.map((sellerUserId) => ({
            category_slug: categorySlug,
            seller_user_id: sellerUserId,
          }))
        )
        .then(() => {});
    }
    return insertError;
  }

  return null;
}

export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);

    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const [
      { data: categories, error },
      { data: profiles, error: profilesError },
    ] = await Promise.all([
      supabaseAdmin
        .from("categories")
        .select("*")
        .order("display_order", { ascending: true }),

      supabaseAdmin
        .from("sf_profiles")
        .select(
          "user_id,full_name,business_name,role,is_active"
        )
        .eq("role", "business_partner")
        .order("full_name", { ascending: true }),
    ]);

    if (error) {
      console.error("[CATEGORIES GET] Failed:", error.message);

      return NextResponse.json(
        {
          success: false,
          error:
            "Categories table is not ready. Review and apply database/migrations/20261023_dynamic_categories.sql first.",
        },
        { status: 503 }
      );
    }

    if (profilesError) {
      console.error(
        "Could not load seller profiles:",
        profilesError.message
      );
    }

    const {
      data: accessRows,
      error: accessError,
    } = await supabaseAdmin
      .from("sf_category_seller_access")
      .select("category_slug,seller_user_id");

    if (accessError) {
      console.error(
        "Could not load category seller access:",
        accessError.message
      );
    }

    const accessBySlug: Record<string, string[]> = {};

    for (const row of accessRows ?? []) {
      (accessBySlug[row.category_slug] ??= []).push(
        row.seller_user_id
      );
    }

    return NextResponse.json({
      success: true,
      categories: categories ?? [],
      sellers: profiles ?? [],
      access_by_slug: accessBySlug,
    });
  } catch (error) {
    console.error("[CATEGORIES GET] Unexpected error:", error);

    return NextResponse.json(
      { success: false, error: "Unable to load categories." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);

    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as CategoryInput;
    const parsed = parseCategory(body);

    if ("error" in parsed) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    const insertPayload = {
      ...parsed.value,
      created_by: auth.user.id,
      updated_at: new Date().toISOString(),
    };

    let { data, error } = await supabaseAdmin
      .from("categories")
      .insert(insertPayload)
      .select("*")
      .single();

    if (error && isMissingCategoryColumnError(error)) {
      const legacyPayload = stripOptionalCategoryColumns(
        insertPayload as Record<string, unknown>
      );
      const fallback = await supabaseAdmin
        .from("categories")
        .insert(legacyPayload)
        .select("*")
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      console.error("[CATEGORIES POST] Insert failed:", error.message);

      const duplicate = error.code === "23505";

      return NextResponse.json(
        {
          success: false,
          error: duplicate
            ? "A category with this slug already exists. Choose another slug."
            : "Category could not be saved. Check the migration and current category schema.",
        },
        { status: duplicate ? 409 : 503 }
      );
    }

    if (parsed.value.seller_access_mode === "selected") {
      const accessError = await replaceSellerAccess(
        parsed.value.slug,
        parsed.allowedSellerIds
      );

      if (accessError) {
        console.error(
          "[CATEGORIES POST] Seller access save failed:",
          accessError.message
        );

        return NextResponse.json(
          {
            success: true,
            category: data,
            warning:
              "Category saved, but seller access could not be saved. Review the category-access migration.",
          },
          { status: 201 }
        );
      }
    }

    return NextResponse.json(
      { success: true, category: data },
      { status: 201 }
    );
  } catch (error) {
    console.error("[CATEGORIES POST] Unexpected error:", error);

    return NextResponse.json(
      { success: false, error: "Invalid category request." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);

    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as CategoryInput;
    const id = typeof body.id === "string" ? body.id.trim() : "";

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Category ID is required." },
        { status: 400 }
      );
    }

    const parsed = parseCategory(body);

    if ("error" in parsed) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    const {
      data: existing,
      error: existingError,
    } = await supabaseAdmin
      .from("categories")
      .select("slug")
      .eq("id", id)
      .maybeSingle();

    if (existingError || !existing) {
      return NextResponse.json(
        {
          success: false,
          error: "Category not found or schema unavailable.",
        },
        { status: existingError ? 503 : 404 }
      );
    }

    const updatePayload = {
      ...parsed.value,
      updated_at: new Date().toISOString(),
    };

    let { data, error } = await supabaseAdmin
      .from("categories")
      .update(updatePayload)
      .eq("id", id)
      .select("*")
      .single();

    if (error && isMissingCategoryColumnError(error)) {
      const legacyPayload = stripOptionalCategoryColumns(
        updatePayload as Record<string, unknown>
      );
      const fallback = await supabaseAdmin
        .from("categories")
        .update(legacyPayload)
        .eq("id", id)
        .select("*")
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      console.error("[CATEGORIES PATCH] Update failed:", error.message);

      const duplicate = error.code === "23505";

      return NextResponse.json(
        {
          success: false,
          error: duplicate
            ? "A category with this slug already exists."
            : "Category could not be updated. Check the database migration.",
        },
        { status: duplicate ? 409 : 503 }
      );
    }

    if (existing.slug !== parsed.value.slug) {
      const {
        error: accessRenameError,
      } = await supabaseAdmin
        .from("sf_category_seller_access")
        .update({ category_slug: parsed.value.slug })
        .eq("category_slug", existing.slug);

      if (accessRenameError) {
        console.error(
          "[CATEGORIES PATCH] Seller mapping rename failed:",
          accessRenameError.message
        );

        return NextResponse.json({
          success: true,
          category: data,
          warning:
            "Category updated, but seller-access mapping could not be migrated to the new slug.",
        });
      }
    }

    if (parsed.value.seller_access_mode === "selected") {
      const accessError = await replaceSellerAccess(
        parsed.value.slug,
        parsed.allowedSellerIds
      );

      if (accessError) {
        console.error(
          "[CATEGORIES PATCH] Seller access save failed:",
          accessError.message
        );

        return NextResponse.json({
          success: true,
          category: data,
          warning:
            "Category updated, but seller access could not be saved.",
        });
      }
    } else {
      const { error: deleteError } = await supabaseAdmin
        .from("sf_category_seller_access")
        .delete()
        .eq("category_slug", parsed.value.slug);

      if (deleteError) {
        console.error(
          "[CATEGORIES PATCH] Seller access cleanup failed:",
          deleteError.message
        );
      }
    }

    return NextResponse.json({
      success: true,
      category: data,
    });
  } catch (error) {
    console.error("[CATEGORIES PATCH] Unexpected error:", error);

    return NextResponse.json(
      { success: false, error: "Invalid category update." },
      { status: 400 }
    );
  }
}
