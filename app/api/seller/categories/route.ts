import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getVerifiedUser,
  getRole,
  verifyApprovedPartnerRecord,
} from "@/lib/sf-admin-auth";
import { checkFeatureGate } from "@/lib/feature-controls";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Login required." },
      { status: verified.status }
    );
  }
  const profile = await getRole(verified.user.id);
  if (!profile || !["business_partner", "admin"].includes(profile.role)) {
    return NextResponse.json(
      { success: false, error: "Business partner access required." },
      { status: 403 }
    );
  }

  if (profile.role !== "admin") {
    const gate = await checkFeatureGate(
      ["marketplace_enabled", "partner_login_enabled"],
      "Partner marketplace access is currently paused by the administrator."
    );
    if (!gate.allowed) {
      return NextResponse.json({ success: false, error: gate.error }, { status: 403 });
    }

    const partnerCheck = await verifyApprovedPartnerRecord(verified.user.id);
    if (!partnerCheck.ok) {
      return NextResponse.json(
        { success: false, error: partnerCheck.error },
        { status: partnerCheck.status }
      );
    }
  }

  let { data: categories, error } = await supabaseAdmin
    .from("categories")
    .select(
      "id,name,slug,description,image_url,is_active,is_published,seller_access_mode,display_order,launch_status,allow_partner_submissions"
    )
    .eq("is_active", true)
    .order("display_order", { ascending: true });

  // Fallback if new columns are pending migration
  if (error && (error.code === "42703" || error.code === "PGRST204")) {
    const fallback = await supabaseAdmin
      .from("categories")
      .select(
        "id,name,slug,description,image_url,is_active,is_published,seller_access_mode,display_order"
      )
      .eq("is_active", true)
      .eq("is_published", true)
      .order("display_order", { ascending: true });
    categories = (fallback.data ?? []).map((row) => ({
      ...row,
      launch_status: row.is_published ? "live" : "coming_soon",
      allow_partner_submissions: true,
    }));
    error = fallback.error;
  }

  if (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Category permissions are not configured. Ask the administrator to review the category migration.",
      },
      { status: 503 }
    );
  }

  const allCategories = (categories ?? []).filter((cat) => {
    const status = String(cat.launch_status || "").toLowerCase();
    if (status === "hidden") return false;
    if (profile.role === "admin") return true;
    return cat.allow_partner_submissions !== false && (cat.is_published === true || status === "live" || cat.allow_partner_submissions === true);
  });

  if (profile.role === "admin") {
    return NextResponse.json({ success: true, categories: allCategories });
  }

  const selected = allCategories.filter(
    (category) => category.seller_access_mode !== "selected"
  );
  const restricted = allCategories.filter(
    (category) => category.seller_access_mode === "selected"
  );
  if (restricted.length === 0) {
    return NextResponse.json({ success: true, categories: selected });
  }

  const { data: accessRows, error: accessError } = await supabaseAdmin
    .from("sf_category_seller_access")
    .select("category_slug")
    .eq("seller_user_id", verified.user.id);
  if (accessError) {
    return NextResponse.json(
      { success: false, error: "Seller category access could not be checked." },
      { status: 503 }
    );
  }

  const allowedSlugs = new Set((accessRows ?? []).map((row) => row.category_slug));
  return NextResponse.json({
    success: true,
    categories: [
      ...selected,
      ...restricted.filter((category) => allowedSlugs.has(category.slug)),
    ].sort(
      (a, b) => Number(a.display_order ?? 100) - Number(b.display_order ?? 100)
    ),
  });
}
