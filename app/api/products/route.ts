
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  getVerifiedUser,
  getRole,
  requireAdmin,
  requireBusinessPartner,
} from "@/lib/sf-admin-auth";
import { canSellerUseCategory } from "@/lib/category-permissions";

export const dynamic = "force-dynamic";

const HALWA_TYPES = [
  "normal",
  "kaju",
  "badam",
  "mixed_dry_fruits",
  "organic_bellam",
] as const;

const WEIGHTS = [250, 500, 750, 1000] as const;
const PACKAGING = ["regular", "gift"] as const;

type VariantFields = {
  sf_variant_group: string | null;
  sf_halwa_type: string | null;
  sf_weight_grams: number | null;
  sf_packaging: string | null;
};

function parseVariantFields(body: any): {
  fields?: VariantFields;
  error?: string;
} {
  const rawGroup = body.sf_variant_group;
  const rawType = body.sf_halwa_type;
  const rawWeight = body.sf_weight_grams;
  const rawPackaging = body.sf_packaging;

  const group =
    typeof rawGroup === "string" ? rawGroup.trim() : "";

  const type =
    typeof rawType === "string" ? rawType.trim() : "";

  const packaging =
    typeof rawPackaging === "string"
      ? rawPackaging.trim()
      : "";

  const hasAny =
    Boolean(group) ||
    Boolean(type) ||
    rawWeight !== undefined && rawWeight !== null && rawWeight !== "" ||
    Boolean(packaging);

  if (!hasAny) {
    return {
      fields: {
        sf_variant_group: null,
        sf_halwa_type: null,
        sf_weight_grams: null,
        sf_packaging: null,
      },
    };
  }

  const weight = Number(rawWeight);

  if (
    !group ||
    group.length > 120 ||
    !HALWA_TYPES.includes(type as (typeof HALWA_TYPES)[number]) ||
    !WEIGHTS.includes(weight as (typeof WEIGHTS)[number]) ||
    !PACKAGING.includes(packaging as (typeof PACKAGING)[number])
  ) {
    return {
      error:
        "For a variant, enter a family group, valid Halwa type, weight (250/500/750/1000), and packaging (regular/gift).",
    };
  }

  return {
    fields: {
      sf_variant_group: group,
      sf_halwa_type: type,
      sf_weight_grams: weight,
      sf_packaging: packaging,
    },
  };
}

function parseOptionalBoolean(
  value: unknown,
  fieldName: string,
): { value?: boolean; error?: string } {
  if (typeof value !== "boolean") {
    return { error: `${fieldName} must be true or false.` };
  }

  return { value };
}

async function getManager(request: Request) {
  const adminAuth = await requireAdmin(request);
  const partnerAuth = adminAuth.user
    ? null
    : await requireBusinessPartner(request);

  const user = adminAuth.user || partnerAuth?.user;

  return {
    user,
    isAdmin: Boolean(adminAuth.user),
  };
}

export async function GET(request: Request) {
  let role: string | null = null;
  let userId: string | null = null;

  const authorization = request.headers.get("authorization");

  if (authorization?.startsWith("Bearer ")) {
    const auth = await getVerifiedUser(request);

    if (auth.user) {
      userId = auth.user.id;
      const profile = await getRole(userId);
      role = profile?.role || null;
    }
  }

  try {
    const url = new URL(request.url);
    const showTrash = url.searchParams.get("trash") === "true";

    if (showTrash && role !== "admin") {
      return NextResponse.json(
        { success: false, error: "Only an admin can view the product trash." },
        { status: 403 },
      );
    }

    let query = supabaseAdmin
      .from("products")
      .select("*")
      .order("name", { ascending: true });

    if (showTrash) {
      query = query.not("deleted_at", "is", null) as any;
    } else {
      query = query.is("deleted_at", null) as any;
    }

    if (role === "business_partner" && userId) {
      query = query.eq("owner_id", userId) as any;
    }

    const { data, error } = await query;

    if (error) {
      return NextResponse.json(
        {
          success: false,
          error: "Unable to load products. Check the products table and database schema.",
        },
        { status: 503 },
      );
    }

    const products = (data || []).filter(
      (p: any) =>
        (showTrash ? p.deleted_at != null : p.deleted_at == null) &&
        (showTrash ||
          role === "admin" ||
          (role === "business_partner" && p.owner_id === userId) ||
          (p.is_active !== false && Number(p.stock) > 0)),
    );

    return NextResponse.json({ success: true, products });
  } catch {
    return NextResponse.json(
      { success: false, error: "Products service unavailable" },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  const manager = await getManager(request);
  const user = manager.user;

  if (!user) {
    return NextResponse.json(
      {
        success: false,
        error: "Admin or business partner login required",
      },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();

    const name = String(body.name || "").trim();
    const description = String(body.description || "").trim();
    const price = Number(body.price);
    const stock = Number(body.stock);

    const image_url =
      typeof body.image_url === "string" && body.image_url.trim()
        ? body.image_url.trim()
        : null;

    const category =
      typeof body.category === "string" && body.category.trim()
        ? body.category.trim()
        : "Halwa";

    if (
      name.length < 2 ||
      name.length > 160 ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isInteger(stock) ||
      stock < 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Enter a product name, positive price and whole-number stock (0 or more).",
        },
        { status: 400 },
      );
    }

    const variantResult = parseVariantFields(body);

    if (variantResult.error || !variantResult.fields) {
      return NextResponse.json(
        {
          success: false,
          error: variantResult.error || "Invalid product options.",
        },
        { status: 400 },
      );
    }

    let mrp: number | null = null;

    if (
      body.sf_mrp !== undefined &&
      body.sf_mrp !== null &&
      body.sf_mrp !== ""
    ) {
      mrp = Number(body.sf_mrp);

      if (!Number.isFinite(mrp) || mrp <= 0) {
        return NextResponse.json(
          { success: false, error: "MRP must be greater than zero." },
          { status: 400 },
        );
      }
    }

    let acceptingOrders = true;
    let outOfStock = false;

    if (body.sf_accepting_orders !== undefined) {
      const parsed = parseOptionalBoolean(
        body.sf_accepting_orders,
        "Accepting orders",
      );

      if (parsed.error) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 },
        );
      }

      acceptingOrders = parsed.value!;
    }

    if (body.sf_out_of_stock !== undefined) {
      const parsed = parseOptionalBoolean(
        body.sf_out_of_stock,
        "Out of stock",
      );

      if (parsed.error) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 },
        );
      }

      outOfStock = parsed.value!;
    }

    if (!manager.isAdmin) {
      const categoryPermission = await canSellerUseCategory(category, user.id);
      if (!categoryPermission.allowed) {
        return NextResponse.json(
          { success: false, error: categoryPermission.error },
          { status: 403 },
        );
      }
    }

    const productToInsert = {
      name,
      description,
      price,
      stock,
      image_url,
      category,
      is_active: true,
      owner_id: manager.isAdmin ? null : user.id,
      seller_id: manager.isAdmin ? null : user.id,
      ...variantResult.fields,
      sf_mrp: mrp,
      sf_accepting_orders: acceptingOrders,
      sf_out_of_stock: outOfStock,
    };

    const { data, error } = await supabaseAdmin
      .from("products")
      .insert(productToInsert)
      .select("*")
      .single();

    if (error) {
      console.error("Product create failed:", error.message);

      return NextResponse.json(
        {
          success: false,
          error:
            "Could not create product. Check the database constraints and products table.",
        },
        { status: 503 },
      );
    }

    return NextResponse.json(
      { success: true, product: data },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid product request" },
      { status: 400 },
    );
  }
}

export async function PATCH(request: Request) {
  const manager = await getManager(request);
  const user = manager.user;

  if (!user) {
    return NextResponse.json(
      {
        success: false,
        error: "Admin or business partner login required",
      },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();
    const id = String(body.id || "").trim();

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Product ID required" },
        { status: 400 },
      );
    }

    // Restoring a trashed product is an admin-only operation.
    if (body.action === "restore") {
      const adminAuth = await requireAdmin(request);
      if (!adminAuth.user) {
        return NextResponse.json(
          { success: false, error: "Only an admin can restore products." },
          { status: 403 },
        );
      }

      const { data: restoredProduct, error: restoreError } = await supabaseAdmin
        .from("products")
        .update({ deleted_at: null })
        .eq("id", id)
        .not("deleted_at", "is", null)
        .select("*")
        .maybeSingle();

      if (restoreError) {
        console.error("Product restore failed:", restoreError.message);
        return NextResponse.json(
          { success: false, error: "Could not restore this product." },
          { status: 503 },
        );
      }

      if (!restoredProduct) {
        return NextResponse.json(
          { success: false, error: "Trashed product not found." },
          { status: 404 },
        );
      }

      return NextResponse.json({
        success: true,
        product: restoredProduct,
        message: "Product restored successfully.",
      });
    }

    const patch: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = String(body.name).trim();

      if (name.length < 2 || name.length > 160) {
        return NextResponse.json(
          { success: false, error: "Product name must be 2–160 characters." },
          { status: 400 },
        );
      }

      patch.name = name;
    }

    if (body.description !== undefined) {
      patch.description = String(body.description).trim();
    }

    if (body.price !== undefined) {
      const price = Number(body.price);

      if (!Number.isFinite(price) || price <= 0) {
        return NextResponse.json(
          { success: false, error: "Price must be greater than zero." },
          { status: 400 },
        );
      }

      patch.price = price;
    }

    if (body.stock !== undefined) {
      const stock = Number(body.stock);

      if (!Number.isInteger(stock) || stock < 0) {
        return NextResponse.json(
          { success: false, error: "Stock must be a whole number, 0 or more." },
          { status: 400 },
        );
      }

      patch.stock = stock;
    }

    if (body.is_active !== undefined) {
      if (typeof body.is_active !== "boolean") {
        return NextResponse.json(
          { success: false, error: "Visibility must be true or false." },
          { status: 400 },
        );
      }

      patch.is_active = body.is_active;
    }

    if (body.image_url !== undefined) {
      patch.image_url =
        typeof body.image_url === "string" && body.image_url.trim()
          ? body.image_url.trim()
          : null;
    }

    if (body.category !== undefined) {
      patch.category = String(body.category || "Halwa").trim() || "Halwa";
      if (!manager.isAdmin) {
        const { data: currentProduct, error: currentProductError } = await supabaseAdmin
          .from("products")
          .select("category,owner_id")
          .eq("id", id)
          .maybeSingle();
        if (currentProductError) {
          return NextResponse.json({ success: false, error: "Could not verify product ownership before changing its category." }, { status: 503 });
        }
        if (!currentProduct || currentProduct.owner_id !== user.id) {
          return NextResponse.json({ success: false, error: "Product not found or not owned by this seller." }, { status: 404 });
        }
        if (String(currentProduct.category || "") !== String(patch.category)) {
          const categoryPermission = await canSellerUseCategory(String(patch.category), user.id);
          if (!categoryPermission.allowed) {
            return NextResponse.json(
              { success: false, error: categoryPermission.error },
              { status: 403 },
            );
          }
        }
      }
    }

    const variantKeys = [
      "sf_variant_group",
      "sf_halwa_type",
      "sf_weight_grams",
      "sf_packaging",
    ];

    const anyVariantKey = variantKeys.some(
      (key) => body[key] !== undefined,
    );

    if (anyVariantKey) {
      const allVariantKeysProvided = variantKeys.every(
        (key) => body[key] !== undefined,
      );

      if (!allVariantKeysProvided) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Send all four variant fields together, or leave all four unchanged.",
          },
          { status: 400 },
        );
      }

      const variantResult = parseVariantFields(body);

      if (variantResult.error || !variantResult.fields) {
        return NextResponse.json(
          {
            success: false,
            error: variantResult.error || "Invalid product options.",
          },
          { status: 400 },
        );
      }

      Object.assign(patch, variantResult.fields);
    }

    if (body.sf_mrp !== undefined) {
      if (body.sf_mrp === null || body.sf_mrp === "") {
        patch.sf_mrp = null;
      } else {
        const mrp = Number(body.sf_mrp);

        if (!Number.isFinite(mrp) || mrp <= 0) {
          return NextResponse.json(
            { success: false, error: "MRP must be greater than zero." },
            { status: 400 },
          );
        }

        patch.sf_mrp = mrp;
      }
    }

    if (body.sf_accepting_orders !== undefined) {
      const parsed = parseOptionalBoolean(
        body.sf_accepting_orders,
        "Accepting orders",
      );

      if (parsed.error) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 },
        );
      }

      patch.sf_accepting_orders = parsed.value!;
    }

    if (body.sf_out_of_stock !== undefined) {
      const parsed = parseOptionalBoolean(
        body.sf_out_of_stock,
        "Out of stock",
      );

      if (parsed.error) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 },
        );
      }

      patch.sf_out_of_stock = parsed.value!;
    }

    if (!Object.keys(patch).length) {
      return NextResponse.json(
        { success: false, error: "No changes provided" },
        { status: 400 },
      );
    }

    let updateQuery = supabaseAdmin
      .from("products")
      .update(patch)
      .eq("id", id)
      .is("deleted_at", null);

    if (!manager.isAdmin) {
      updateQuery = updateQuery.eq("owner_id", user.id) as any;
    }

    const { data, error } = await updateQuery.select("*").single();

    if (error) {
      console.error("Product update failed:", error.message);

      return NextResponse.json(
        {
          success: false,
          error:
            "Could not update product. Check the database constraints and products table.",
        },
        { status: 503 },
      );
    }

    return NextResponse.json({ success: true, product: data });
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid product update" },
      { status: 400 },
    );
  }
}


/**
 * Soft-delete a product by moving it to Trash.
 * Product data and historical order snapshots are preserved.
 * Only an authenticated admin may perform this operation.
 */
export async function DELETE(request: Request) {
  const adminAuth = await requireAdmin(request);

  if (!adminAuth.user) {
    return NextResponse.json(
      { success: false, error: "Only an admin can delete products." },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();
    const id = String(body.id || "").trim();

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json(
        { success: false, error: "A valid product ID is required." },
        { status: 400 },
      );
    }

    const { data, error } = await supabaseAdmin
      .from("products")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", id)
      .is("deleted_at", null)
      .select("id, name, deleted_at")
      .maybeSingle();

    if (error) {
      console.error("Product soft-delete failed:", error.message);
      return NextResponse.json(
        { success: false, error: "Could not move this product to Trash." },
        { status: 503 },
      );
    }

    if (!data) {
      return NextResponse.json(
        { success: false, error: "Product not found or already in Trash." },
        { status: 404 },
      );
    }

    return NextResponse.json({
      success: true,
      product: data,
      message: "Product moved to Trash successfully.",
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid delete request." },
      { status: 400 },
    );
  }
}
