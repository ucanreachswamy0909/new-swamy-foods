import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser, getRole } from "@/lib/sf-admin-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const verified = await getVerifiedUser(request);
  if (!verified.user) return NextResponse.json({ success: false, error: verified.error || "Login required." }, { status: 401 });
  const profile = await getRole(verified.user.id);
  if (!profile || !["business_partner", "retail", "admin"].includes(profile.role)) {
    return NextResponse.json({ success: false, error: "Seller or retailer access required." }, { status: 403 });
  }

  const { data: categories, error } = await supabaseAdmin
    .from("categories")
    .select("id,name,slug,description,image_url,is_active,is_published,seller_access_mode,display_order")
    .eq("is_active", true)
    .eq("is_published", true)
    .order("display_order", { ascending: true });

  if (error) return NextResponse.json({ success: false, error: "Category permissions are not configured. Ask the administrator to review the category migration." }, { status: 503 });

  const allCategories = categories ?? [];
  const selected = allCategories.filter((category) => category.seller_access_mode !== "selected");
  const restricted = allCategories.filter((category) => category.seller_access_mode === "selected");
  if (profile.role === "admin") return NextResponse.json({ success: true, categories: allCategories });
  if (restricted.length === 0) return NextResponse.json({ success: true, categories: selected });

  const { data: accessRows, error: accessError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .select("category_slug")
    .eq("seller_user_id", verified.user.id);
  if (accessError) return NextResponse.json({ success: false, error: "Seller category access could not be checked." }, { status: 503 });

  const allowedSlugs = new Set((accessRows ?? []).map((row) => row.category_slug));
  return NextResponse.json({ success: true, categories: [...selected, ...restricted.filter((category) => allowedSlugs.has(category.slug))].sort((a, b) => Number(a.display_order ?? 100) - Number(b.display_order ?? 100)) });
}
