import { supabaseAdmin } from "@/lib/supabase-admin";

function slugify(value: string) {
  return value.normalize("NFKD").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * Server-side seller category authorization. Admin callers should bypass this helper.
 * Existing product records are not changed by this check.
 */
export async function canSellerUseCategory(categoryName: string, sellerUserId: string) {
  const name = categoryName.trim();
  if (!name) return { allowed: false, error: "Choose a category before saving this product." };

  const expectedSlug = slugify(name);
  let { data: category, error } = await supabaseAdmin
    .from("categories")
    .select("id,name,slug,is_active,is_published,seller_access_mode")
    .eq("slug", expectedSlug)
    .maybeSingle();

  if (!error && !category) {
    const nameResult = await supabaseAdmin
      .from("categories")
      .select("id,name,slug,is_active,is_published,seller_access_mode")
      .eq("name", name)
      .maybeSingle();
    category = nameResult.data;
    error = nameResult.error;
  }

  if (error) return { allowed: false, error: "Category permissions are not configured. Ask the administrator to review the dynamic-category migration." };
  if (!category) return { allowed: false, error: "This category is not configured by the administrator yet." };
  if (category.is_active === false || category.is_published === false) return { allowed: false, error: "This category is currently unavailable." };

  if (category.seller_access_mode !== "selected") return { allowed: true as const };

  const { data: assignment, error: assignmentError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .select("id")
    .eq("category_slug", category.slug)
    .eq("seller_user_id", sellerUserId)
    .maybeSingle();

  if (assignmentError) return { allowed: false, error: "Seller category permissions could not be checked. Try again after the admin reviews the migration." };
  return assignment
    ? { allowed: true as const }
    : { allowed: false, error: "Your account is not authorized to use this category. Ask the administrator for access." };
}
