
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getVerifiedUser,
  getRole,
  requireAdmin,
  requireBusinessPartner,
  verifyApprovedPartnerRecord,
} from "@/lib/sf-admin-auth";
import { canSellerUseCategory } from "@/lib/category-permissions";

import { MAX_DIMENSION_CM, roundDimensionCm } from "@/lib/shipping";
import { checkFeatureGate, getFeatureControls } from "@/lib/feature-controls";
import { normalizeBulkPriceSlabs } from "@/lib/bulk-pricing";
import { FIRST_PARTY_SELLER_NAME } from "@/lib/multi-seller-orders";

export const dynamic = "force-dynamic";

const HALWA_TYPES = [
  "normal",
  "kaju",
  "badam",
  "mixed_dry_fruits",
  "organic_bellam",
] as const;

const PACKAGING = ["regular", "gift"] as const;

type VariantFields = {
  sf_variant_group: string | null;
  sf_halwa_type: string | null;
  sf_packaging: string | null;
};

type DimensionFields = {
  sf_length_cm: number | null;
  sf_breadth_cm: number | null;
  sf_height_cm: number | null;
};

function parseWeightGramsField(rawWeight: unknown): {
  value?: number | null;
  error?: string;
} {
  if (rawWeight === undefined || rawWeight === null || rawWeight === "") {
    return { value: null };
  }
  const weight = Number(rawWeight);
  if (!Number.isInteger(weight) || weight < 1 || weight > 100000) {
    return {
      error: "Product weight must be a whole number between 1 and 100,000 grams.",
    };
  }
  return { value: weight };
}

function parseDimensionFields(body: Record<string, unknown>): {
  fields?: DimensionFields;
  error?: string;
} {
  const isProvided = (val: unknown) =>
    val !== undefined && val !== null && val !== "";

  const hasL = isProvided(body.sf_length_cm);
  const hasB = isProvided(body.sf_breadth_cm);
  const hasH = isProvided(body.sf_height_cm);

  if (!hasL && !hasB && !hasH) {
    return {
      fields: {
        sf_length_cm: null,
        sf_breadth_cm: null,
        sf_height_cm: null,
      },
    };
  }

  if (!hasL || !hasB || !hasH) {
    return {
      error:
        "Enter all three package dimensions (Length, Breadth, and Height in cm), or leave all three blank.",
    };
  }

  const l = Number(body.sf_length_cm);
  const b = Number(body.sf_breadth_cm);
  const h = Number(body.sf_height_cm);

  if (
    !Number.isFinite(l) ||
    !Number.isFinite(b) ||
    !Number.isFinite(h) ||
    l <= 0 ||
    b <= 0 ||
    h <= 0 ||
    l > MAX_DIMENSION_CM ||
    b > MAX_DIMENSION_CM ||
    h > MAX_DIMENSION_CM
  ) {
    return {
      error: `Package dimensions (Length, Breadth, Height) must each be greater than 0 and up to ${MAX_DIMENSION_CM} cm.`,
    };
  }

  return {
    fields: {
      sf_length_cm: roundDimensionCm(l),
      sf_breadth_cm: roundDimensionCm(b),
      sf_height_cm: roundDimensionCm(h),
    },
  };
}

function parseVariantFields(body: Record<string, unknown>): {
  fields?: VariantFields;
  error?: string;
} {
  const rawGroup = body.sf_variant_group;
  const rawType = body.sf_halwa_type;
  const rawPackaging = body.sf_packaging;

  const group =
    typeof rawGroup === "string" ? rawGroup.trim() : "";

  const type =
    typeof rawType === "string" ? rawType.trim() : "";

  const packaging =
    typeof rawPackaging === "string"
      ? rawPackaging.trim()
      : "";

  const hasAny = Boolean(group) || Boolean(type) || Boolean(packaging);

  if (!hasAny) {
    return {
      fields: {
        sf_variant_group: null,
        sf_halwa_type: null,
        sf_packaging: null,
      },
    };
  }

  if (
    !group ||
    group.length > 120 ||
    !HALWA_TYPES.includes(type as (typeof HALWA_TYPES)[number]) ||
    !PACKAGING.includes(packaging as (typeof PACKAGING)[number])
  ) {
    return {
      error:
        "For a Halwa variant, enter a family group, valid Halwa type, and packaging (regular/gift).",
    };
  }

  return {
    fields: {
      sf_variant_group: group,
      sf_halwa_type: type,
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

const OPTIONAL_MIGRATION_COLUMNS = [
  "sf_translations",
  "sf_ingredients",
  "sf_product_info",
  "sf_packaging_details",
  "sf_shipping_info",
  "sf_length_cm",
  "sf_breadth_cm",
  "sf_height_cm",
  "approval_status",
  "approval_notes",
  "commission_rate_pct",
  "min_order_qty",
  "max_order_qty",
  "bulk_price_slabs",
  "mrp",
  "sku",
  "seller_business_name",
  "is_featured",
  "package_weight_grams",
  "created_by_admin_id",
  "import_batch_id",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verifies an Admin-selected Seller `user_id` against `sf_partners` / `sf_profiles`.
 * Never silently falls back to Admin or a default Seller!
 */
async function resolveVerifiedSellerForAdmin(rawSellerId: unknown): Promise<
  | { ok: true; sellerUserId: string | null; sellerBusinessName: string }
  | { ok: false; error: string; status: number }
> {
  if (rawSellerId === undefined || rawSellerId === null || rawSellerId === "" || rawSellerId === "first_party") {
    return {
      ok: true,
      sellerUserId: null,
      sellerBusinessName: FIRST_PARTY_SELLER_NAME,
    };
  }

  const candidate = String(rawSellerId).trim();
  if (!UUID_RE.test(candidate)) {
    return {
      ok: false,
      error: "Selected Seller ID is invalid. Please choose a valid Seller from the list.",
      status: 400,
    };
  }

  const [partnerRes, profileRes] = await Promise.all([
    supabaseAdmin
      .from("sf_partners")
      .select("id, user_id, business_name, status")
      .eq("user_id", candidate)
      .maybeSingle(),
    supabaseAdmin
      .from("sf_profiles")
      .select("user_id, role, business_name, full_name")
      .eq("user_id", candidate)
      .maybeSingle(),
  ]);

  if (!partnerRes.error && partnerRes.data) {
    return {
      ok: true,
      sellerUserId: candidate,
      sellerBusinessName: String(partnerRes.data.business_name || "Business Partner"),
    };
  }

  if (!profileRes.error && profileRes.data && profileRes.data.role === "business_partner") {
    return {
      ok: true,
      sellerUserId: candidate,
      sellerBusinessName: String(
        profileRes.data.business_name || profileRes.data.full_name || "Business Partner"
      ),
    };
  }

  return {
    ok: false,
    error: "Selected Seller account was not found. Products are never silently assigned to a default Seller.",
    status: 404,
  };
}

async function recordProductHistory(params: {
  productId: string;
  productName?: string | null;
  sellerUserId?: string | null;
  actorUserId?: string | null;
  actorRole: string;
  actorEmail?: string | null;
  action:
    | "created"
    | "updated"
    | "stock_updated"
    | "published"
    | "hidden"
    | "archived"
    | "restored"
    | "ownership_assigned";
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  notes?: string | null;
}): Promise<void> {
  try {
    await supabaseAdmin.from("sf_product_history").insert({
      product_id: params.productId,
      product_name: params.productName ?? null,
      seller_user_id: params.sellerUserId ?? null,
      actor_user_id: params.actorUserId ?? null,
      actor_role: params.actorRole,
      actor_email: params.actorEmail ?? null,
      action: params.action,
      before_snapshot: params.beforeSnapshot ?? null,
      after_snapshot: params.afterSnapshot ?? null,
      notes: params.notes ?? null,
    });
  } catch {
    // Best-effort when Phase 1 migration is pending; never breaks core product writes
  }
}

function isMissingSchemaColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /column .* does not exist|schema cache|could not find the/i.test(
    String(error.message || ""),
  );
}

function stripOptionalMigrationColumns<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...obj };
  for (const col of OPTIONAL_MIGRATION_COLUMNS) {
    delete copy[col];
  }
  return copy;
}

function sanitizeTranslationsMap(raw: unknown): Record<string, Record<string, string>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const allowedLocales = ["en", "te", "hi"] as const;
  const allowedFields = [
    "name",
    "description",
    "ingredients",
    "product_info",
    "packaging_details",
    "shipping_info",
  ] as const;

  const cleaned: Record<string, Record<string, string>> = {};

  for (const locale of allowedLocales) {
    const entry = (raw as Record<string, unknown>)[locale];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;

    const localeOut: Record<string, string> = {};
    for (const field of allowedFields) {
      const val = (entry as Record<string, unknown>)[field];
      if (typeof val === "string") {
        const trimmed = val.trim().slice(0, 2000);
        if (trimmed) {
          localeOut[field] = trimmed;
        }
      }
    }
    if (Object.keys(localeOut).length > 0) {
      cleaned[locale] = localeOut;
    }
  }

  return cleaned;
}

function parseOptionalTextField(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 2000);
  return trimmed || null;
}

function parseTranslationFieldsForCreate(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (body.sf_translations !== undefined) {
    const map = sanitizeTranslationsMap(body.sf_translations);
    if (map && Object.keys(map).length > 0) {
      out.sf_translations = map;
    }
  }
  if (body.sf_ingredients !== undefined) {
    const v = parseOptionalTextField(body.sf_ingredients);
    if (v !== null) out.sf_ingredients = v;
  }
  if (body.sf_product_info !== undefined) {
    const v = parseOptionalTextField(body.sf_product_info);
    if (v !== null) out.sf_product_info = v;
  }
  if (body.sf_packaging_details !== undefined) {
    const v = parseOptionalTextField(body.sf_packaging_details);
    if (v !== null) out.sf_packaging_details = v;
  }
  if (body.sf_shipping_info !== undefined) {
    const v = parseOptionalTextField(body.sf_shipping_info);
    if (v !== null) out.sf_shipping_info = v;
  }
  return out;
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
  const url = new URL(request.url);
  const showTrash = url.searchParams.get("trash") === "true";

  if (!isSupabaseAdminConfigured) {
    if (showTrash) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 },
      );
    }
    return NextResponse.json({ success: true, products: [] });
  }

  let role: string | null = null;
  let userId: string | null = null;

  const authorization = request.headers.get("authorization");

  if (authorization?.startsWith("Bearer ")) {
    const auth = await getVerifiedUser(request);

    if (auth.user) {
      userId = auth.user.id;
      const profile = await getRole(userId);
      role = profile?.role || null;
      if (role === "business_partner") {
        const partnerCheck = await verifyApprovedPartnerRecord(userId);
        if (!partnerCheck.ok) {
          role = null;
          userId = null;
        }
      }
    }
  }

  try {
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
      query = query.not("deleted_at", "is", null);
    } else {
      query = query.is("deleted_at", null);
    }

    if (role === "business_partner" && userId) {
      query = query.eq("owner_id", userId);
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

    const { map: controls } = await getFeatureControls();
    const partnerSalesAllowed =
      controls.marketplace_enabled === true &&
      controls.partner_product_sales_enabled === true;

    const filteredProducts = (data || []).filter(
      (p: {
        deleted_at?: string | null;
        owner_id?: string | null;
        is_active?: boolean | null;
        approval_status?: string | null;
        stock?: number | string | null;
      }) => {
        if (showTrash ? p.deleted_at == null : p.deleted_at != null) return false;
        if (showTrash || role === "admin") return true;
        if (role === "business_partner" && p.owner_id === userId) return true;

        // Public storefront filtering
        const approvalStatus = String(p.approval_status || "approved").toLowerCase();
        if (approvalStatus !== "approved") return false;
        if (p.owner_id && !partnerSalesAllowed) return false;
        return p.is_active !== false && Number(p.stock) > 0;
      }
    );

    // Enrich products with verified Business Partner seller name and normalized bulk slabs
    const ownerIds = Array.from(
      new Set(
        filteredProducts
          .map((p: Record<string, unknown>) =>
            typeof p.owner_id === "string" && p.owner_id.trim() ? p.owner_id.trim() : null
          )
          .filter((v): v is string => Boolean(v))
      )
    );

    const sellerNameByOwnerId = new Map<string, string>();
    if (ownerIds.length > 0) {
      const { data: partnerRows } = await supabaseAdmin
        .from("sf_partners")
        .select("user_id, business_name")
        .in("user_id", ownerIds);
      if (Array.isArray(partnerRows)) {
        for (const pr of partnerRows as Array<Record<string, unknown>>) {
          if (pr.user_id && typeof pr.business_name === "string" && pr.business_name.trim()) {
            sellerNameByOwnerId.set(String(pr.user_id), pr.business_name.trim());
          }
        }
      }
    }

    const products = filteredProducts.map((p: Record<string, unknown>) => {
      const ownerId =
        typeof p.owner_id === "string" && p.owner_id.trim() ? p.owner_id.trim() : null;
      const sellerName = ownerId
        ? sellerNameByOwnerId.get(ownerId) ||
          (typeof p.seller_business_name === "string" && p.seller_business_name.trim()
            ? p.seller_business_name.trim()
            : "Verified Business Partner")
        : FIRST_PARTY_SELLER_NAME;

      return {
        ...p,
        seller_name: sellerName,
        is_partner_product: Boolean(ownerId),
        bulk_price_slabs: normalizeBulkPriceSlabs(p.bulk_price_slabs),
      };
    });

    return NextResponse.json({ success: true, products });
  } catch {
    return NextResponse.json(
      { success: false, error: "Products service unavailable" },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 },
    );
  }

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

    const weightResult = parseWeightGramsField(body.sf_weight_grams);
    if (weightResult.error) {
      return NextResponse.json(
        { success: false, error: weightResult.error },
        { status: 400 },
      );
    }

    const dimensionResult = parseDimensionFields(body);
    if (dimensionResult.error || !dimensionResult.fields) {
      return NextResponse.json(
        {
          success: false,
          error: dimensionResult.error || "Invalid package dimensions.",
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
      const gate = await checkFeatureGate(
        ["marketplace_enabled", "partner_product_submission_enabled"],
        "Partner product submissions are currently paused by the administrator."
      );
      if (!gate.allowed) {
        return NextResponse.json(
          { success: false, error: gate.error },
          { status: 403 }
        );
      }

      // Fail-closed check: partner must exist, be approved, have allow_login !== false, and allow_product_submission !== false
      const partnerCheck = await verifyApprovedPartnerRecord(user.id, {
        requireProductSubmission: true,
      });

      if (!partnerCheck.ok) {
        return NextResponse.json(
          {
            success: false,
            error: partnerCheck.error,
          },
          { status: partnerCheck.status }
        );
      }

      const categoryPermission = await canSellerUseCategory(category, user.id);
      if (!categoryPermission.allowed) {
        return NextResponse.json(
          { success: false, error: categoryPermission.error },
          { status: 403 },
        );
      }
    }

    const translationFields = parseTranslationFieldsForCreate(
      body as Record<string, unknown>,
    );

    const { map: postControls } = await getFeatureControls();
    const requiresPartnerApproval =
      postControls.partner_product_approval_required !== false;

    const minOrderQty =
      body.min_order_qty !== undefined &&
      body.min_order_qty !== null &&
      body.min_order_qty !== "" &&
      Number.isInteger(Number(body.min_order_qty)) &&
      Number(body.min_order_qty) >= 1
        ? Number(body.min_order_qty)
        : 1;

    const maxOrderQty =
      body.max_order_qty !== undefined &&
      body.max_order_qty !== null &&
      body.max_order_qty !== "" &&
      Number.isInteger(Number(body.max_order_qty)) &&
      Number(body.max_order_qty) >= minOrderQty
        ? Number(body.max_order_qty)
        : null;

    const normalizedBulkSlabs = normalizeBulkPriceSlabs(body.bulk_price_slabs);
    const sku =
      typeof body.sku === "string" && body.sku.trim()
        ? body.sku.trim().slice(0, 64)
        : null;

    // Strict Ownership Resolution:
    // - Admin: may explicitly assign a verified Seller (`seller_user_id` / `owner_id`), or SWAMY FOODS official (`first_party` / null).
    // - Seller: ALWAYS forced to own `user.id` (never trusts client-supplied seller_user_id / owner_id).
    let resolvedOwnerId: string | null = manager.isAdmin ? null : user.id;
    let resolvedSellerBusinessName: string | null = null;

    if (manager.isAdmin) {
      const requestedSeller =
        body.seller_user_id !== undefined ? body.seller_user_id : body.owner_id;
      const sellerCheck = await resolveVerifiedSellerForAdmin(requestedSeller);
      if (!sellerCheck.ok) {
        return NextResponse.json(
          { success: false, error: sellerCheck.error },
          { status: sellerCheck.status },
        );
      }
      resolvedOwnerId = sellerCheck.sellerUserId;
      resolvedSellerBusinessName = sellerCheck.sellerBusinessName;
    }

    // Partner-submitted products start in pending_approval & inactive until Admin approves
    // (controlled by `partner_product_approval_required`, default ON).
    const startApproved = manager.isAdmin || !requiresPartnerApproval;
    const requestedActive =
      manager.isAdmin && typeof body.is_active === "boolean"
        ? body.is_active
        : startApproved;

    const productToInsert: Record<string, unknown> = {
      name,
      description,
      price,
      stock,
      image_url,
      category,
      is_active: requestedActive,
      approval_status: startApproved ? "approved" : "pending_approval",
      owner_id: resolvedOwnerId,
      seller_id: resolvedOwnerId,
      ...(resolvedSellerBusinessName
        ? { seller_business_name: resolvedSellerBusinessName }
        : {}),
      ...(manager.isAdmin ? { created_by_admin_id: user.id } : {}),
      min_order_qty: minOrderQty,
      max_order_qty: maxOrderQty,
      bulk_price_slabs: normalizedBulkSlabs,
      sku,
      ...variantResult.fields,
      sf_weight_grams: weightResult.value ?? null,
      sf_mrp: mrp,
      sf_accepting_orders: acceptingOrders,
      sf_out_of_stock: outOfStock,
      ...translationFields,
      ...(dimensionResult.fields.sf_length_cm !== null
        ? dimensionResult.fields
        : {}),
    };

    let { data, error } = await supabaseAdmin
      .from("products")
      .insert(productToInsert)
      .select("*")
      .single();

    let schemaWarning: string | undefined;
    if (error && isMissingSchemaColumnError(error)) {
      const strippedInsert = stripOptionalMigrationColumns(productToInsert);
      const fallback = await supabaseAdmin
        .from("products")
        .insert(strippedInsert)
        .select("*")
        .single();
      data = fallback.data;
      error = fallback.error;
      if (!error) {
        schemaWarning =
          "Product created, but optional translation or dimension columns are pending database migration.";
      }
    }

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

    if (data?.id) {
      await recordProductHistory({
        productId: String(data.id),
        productName: String(data.name || name),
        sellerUserId: resolvedOwnerId,
        actorUserId: user.id,
        actorRole: manager.isAdmin ? "admin" : "business_partner",
        actorEmail: user.email ?? null,
        action: "created",
        afterSnapshot: {
          name: data.name,
          price: data.price,
          sf_mrp: data.sf_mrp ?? null,
          stock: data.stock,
          category: data.category,
          owner_id: resolvedOwnerId,
          seller_business_name: resolvedSellerBusinessName,
          is_active: data.is_active,
        },
        notes: manager.isAdmin && resolvedOwnerId
          ? `Admin created product on behalf of seller ${resolvedSellerBusinessName}`
          : null,
      });
    }

    return NextResponse.json(
      { success: true, product: data, warning: schemaWarning },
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
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 },
    );
  }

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

  if (!manager.isAdmin) {
    const partnerCheck = await verifyApprovedPartnerRecord(user.id);
    if (!partnerCheck.ok) {
      return NextResponse.json(
        {
          success: false,
          error: partnerCheck.error,
        },
        { status: partnerCheck.status },
      );
    }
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

      await recordProductHistory({
        productId: String(restoredProduct.id),
        productName: String(restoredProduct.name || ""),
        sellerUserId: restoredProduct.owner_id ? String(restoredProduct.owner_id) : null,
        actorUserId: adminAuth.user.id,
        actorRole: "admin",
        actorEmail: adminAuth.user.email ?? null,
        action: "restored",
        afterSnapshot: { deleted_at: null, is_active: restoredProduct.is_active },
      });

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
              "Send family group, Halwa type, and packaging together, or leave all three unchanged.",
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

    if (body.sf_weight_grams !== undefined) {
      const weightResult = parseWeightGramsField(body.sf_weight_grams);
      if (weightResult.error) {
        return NextResponse.json(
          { success: false, error: weightResult.error },
          { status: 400 },
        );
      }
      patch.sf_weight_grams = weightResult.value ?? null;
    }

    const dimKeys = ["sf_length_cm", "sf_breadth_cm", "sf_height_cm"] as const;
    if (dimKeys.some((key) => body[key] !== undefined)) {
      const dimensionResult = parseDimensionFields(body);
      if (dimensionResult.error || !dimensionResult.fields) {
        return NextResponse.json(
          {
            success: false,
            error: dimensionResult.error || "Invalid package dimensions.",
          },
          { status: 400 },
        );
      }
      Object.assign(patch, dimensionResult.fields);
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

    if (body.sf_translations !== undefined) {
      patch.sf_translations = sanitizeTranslationsMap(body.sf_translations) || {};
    }

    if (body.sf_ingredients !== undefined) {
      patch.sf_ingredients = parseOptionalTextField(body.sf_ingredients);
    }

    if (body.sf_product_info !== undefined) {
      patch.sf_product_info = parseOptionalTextField(body.sf_product_info);
    }

    if (body.sf_packaging_details !== undefined) {
      patch.sf_packaging_details = parseOptionalTextField(body.sf_packaging_details);
    }

    if (body.sf_shipping_info !== undefined) {
      patch.sf_shipping_info = parseOptionalTextField(body.sf_shipping_info);
    }

    if (body.sku !== undefined) {
      patch.sku =
        typeof body.sku === "string" && body.sku.trim()
          ? body.sku.trim().slice(0, 64)
          : null;
    }

    // Only Admin may assign/reassign a product's Seller ownership (verified strictly on server)
    if (manager.isAdmin && (body.seller_user_id !== undefined || body.owner_id !== undefined)) {
      const requestedSeller =
        body.seller_user_id !== undefined ? body.seller_user_id : body.owner_id;
      const sellerCheck = await resolveVerifiedSellerForAdmin(requestedSeller);
      if (!sellerCheck.ok) {
        return NextResponse.json(
          { success: false, error: sellerCheck.error },
          { status: sellerCheck.status },
        );
      }
      patch.owner_id = sellerCheck.sellerUserId;
      patch.seller_id = sellerCheck.sellerUserId;
      patch.seller_business_name = sellerCheck.sellerBusinessName;
    }

    if (!Object.keys(patch).length) {
      return NextResponse.json(
        { success: false, error: "No changes provided" },
        { status: 400 },
      );
    }

    // Load before snapshot (and enforce strict Seller ownership before update)
    const { data: beforeProduct } = await supabaseAdmin
      .from("products")
      .select("id, name, price, sf_mrp, stock, category, owner_id, seller_id, is_active, sf_out_of_stock, sku")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle();

    if (!beforeProduct) {
      return NextResponse.json(
        { success: false, error: "Product not found." },
        { status: 404 },
      );
    }

    if (!manager.isAdmin && beforeProduct.owner_id !== user.id) {
      return NextResponse.json(
        { success: false, error: "Access denied: you can only edit your own products." },
        { status: 403 },
      );
    }

    let updateQuery = supabaseAdmin
      .from("products")
      .update(patch)
      .eq("id", id)
      .is("deleted_at", null);

    if (!manager.isAdmin) {
      updateQuery = updateQuery.eq("owner_id", user.id);
    }

    let { data, error } = await updateQuery.select("*").single();

    let schemaWarning: string | undefined;
    if (error && isMissingSchemaColumnError(error)) {
      const strippedPatch = stripOptionalMigrationColumns(patch);
      if (Object.keys(strippedPatch).length > 0) {
        let fallbackQuery = supabaseAdmin
          .from("products")
          .update(strippedPatch)
          .eq("id", id)
          .is("deleted_at", null);

        if (!manager.isAdmin) {
          fallbackQuery = fallbackQuery.eq("owner_id", user.id);
        }

        const fallback = await fallbackQuery.select("*").single();
        data = fallback.data;
        error = fallback.error;
        if (!error) {
          schemaWarning =
            "Product updated, but optional translation or dimension columns are pending database migration.";
        }
      } else {
        return NextResponse.json(
          {
            success: false,
            error:
              "Optional translation or package dimension columns are not yet enabled in Supabase. Run the pending SQL migrations first.",
          },
          { status: 503 },
        );
      }
    }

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

    if (data?.id) {
      const historyAction =
        patch.owner_id !== undefined && patch.owner_id !== beforeProduct.owner_id
          ? "ownership_assigned"
          : Object.keys(patch).length === 1 && patch.stock !== undefined
            ? "stock_updated"
            : Object.keys(patch).length === 1 && patch.is_active === true
              ? "published"
              : Object.keys(patch).length === 1 && patch.is_active === false
                ? "hidden"
                : "updated";

      await recordProductHistory({
        productId: String(data.id),
        productName: String(data.name || beforeProduct.name || ""),
        sellerUserId: data.owner_id ? String(data.owner_id) : null,
        actorUserId: user.id,
        actorRole: manager.isAdmin ? "admin" : "business_partner",
        actorEmail: user.email ?? null,
        action: historyAction,
        beforeSnapshot: beforeProduct as Record<string, unknown>,
        afterSnapshot: {
          name: data.name,
          price: data.price,
          sf_mrp: data.sf_mrp ?? null,
          stock: data.stock,
          category: data.category,
          owner_id: data.owner_id ?? null,
          is_active: data.is_active,
          sf_out_of_stock: data.sf_out_of_stock ?? false,
          sku: data.sku ?? null,
        },
      });
    }

    return NextResponse.json({ success: true, product: data, warning: schemaWarning });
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
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 },
    );
  }

  const adminAuth = await requireAdmin(request);

  if (!adminAuth.user) {
    return NextResponse.json(
      { success: false, error: adminAuth.error || "Only an admin can delete products." },
      { status: adminAuth.status === 503 ? 503 : 403 },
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
      .select("id, name, owner_id, deleted_at")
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

    await recordProductHistory({
      productId: String(data.id),
      productName: String(data.name || ""),
      sellerUserId: data.owner_id ? String(data.owner_id) : null,
      actorUserId: adminAuth.user.id,
      actorRole: "admin",
      actorEmail: adminAuth.user.email ?? null,
      action: "archived",
      afterSnapshot: { deleted_at: data.deleted_at },
    });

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
