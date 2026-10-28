
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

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
};

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function authorizeAdmin(request: Request) {
  const token = getBearerToken(request);

  if (!token) {
    return {
      user: null,
      error: "Admin login required. Please sign in again.",
      status: 401,
    };
  }

  const {
    data: { user },
    error: userError,
  } = await supabaseAdmin.auth.getUser(token);

  if (userError || !user) {
    return {
      user: null,
      error: "Your session is invalid. Please sign in again.",
      status: 401,
    };
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("sf_profiles")
    .select("role, is_active")
    .eq("user_id", user.id)
    .maybeSingle();

  if (profileError) {
    console.error(
      "[CATEGORIES AUTH] Profile check failed:",
      profileError.message
    );

    return {
      user: null,
      error: "Unable to verify Admin permissions.",
      status: 503,
    };
  }

  if (profile?.role !== "admin" || profile?.is_active !== true) {
    console.error("[CATEGORIES AUTH] Admin access denied:", {
      user_id: user.id,
      role: profile?.role ?? null,
      is_active: profile?.is_active ?? null,
    });

    return {
      user: null,
      error: "Admin permission required.",
      status: 403,
    };
  }

  return {
    user,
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
    try {
      const parsed = new URL(imageUrl);

      if (!["http:", "https:"].includes(parsed.protocol)) {
        return {
          error: "Image URL must use HTTPS or HTTP.",
        } as const;
      }
    } catch {
      return {
        error: "Enter a valid image URL.",
      } as const;
    }
  }

  return {
    value: {
      name,
      slug,
      description: description || null,
      image_url: imageUrl,
      is_published: body.is_published === true,
      is_active: body.is_active !== false,
      show_on_homepage: body.show_on_homepage === true,
      is_featured: body.is_featured === true,
      display_order: displayOrder,
      seller_access_mode: sellerAccessMode,
    },
    allowedSellerIds,
  } as const;
}

async function replaceSellerAccess(
  categorySlug: string,
  sellerIds: string[]
) {
  const { error: deleteError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .delete()
    .eq("category_slug", categorySlug);

  if (deleteError) return deleteError;
  if (!sellerIds.length) return null;

  const { error } = await supabaseAdmin
    .from("sf_category_seller_access")
    .insert(
      sellerIds.map((sellerUserId) => ({
        category_slug: categorySlug,
        seller_user_id: sellerUserId,
      }))
    );

  return error ?? null;
}

export async function GET(request: Request) {
  try {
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
        .in("role", ["business_partner", "retail"])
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

    const { data, error } = await supabaseAdmin
      .from("categories")
      .insert({
        ...parsed.value,
        created_by: auth.user.id,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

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

    const { data, error } = await supabaseAdmin
      .from("categories")
      .update({
        ...parsed.value,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("*")
      .single();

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
