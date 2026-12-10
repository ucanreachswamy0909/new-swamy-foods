
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  getEnhancedHomepageReviews,
  sanitizeMediaUrl,
} from "@/lib/homepage-config";
import { isFeatureEnabled } from "@/lib/feature-controls";

export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { success: false, error: message },
    { status }
  );
}

function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return String(error.code || "") === "42703";
}

async function checkVerifiedPurchase(userId: string, productId: string): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("items, payment_status")
      .eq("user_id", userId)
      .eq("payment_status", "paid")
      .limit(50);

    if (error || !Array.isArray(data)) return false;

    for (const order of data) {
      const items = Array.isArray(order.items) ? order.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const itemPid = String(rec.product_id || rec.id || "").trim();
        if (itemPid === productId) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

// GET /api/reviews or GET /api/reviews?product_id=PRODUCT_UUID
// Returns approved public reviews (overall when product_id is omitted, or for an active product).
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return jsonError("Reviews service is not configured.", 503);
    }

    const reviewsEnabled = await isFeatureEnabled("reviews_enabled");
    if (!reviewsEnabled) {
      return NextResponse.json({
        success: true,
        reviews: [],
        total: 0,
        averageRating: 0,
        disabled: true,
      });
    }

    const url = new URL(request.url);
    const productId = (url.searchParams.get("product_id") || "").trim();

    if (!productId) {
      const { reviews, productRatings } = await getEnhancedHomepageReviews();
      const averageRating = reviews.length
        ? Math.round(
            (reviews.reduce((sum, item) => sum + Number(item.rating || 0), 0) /
              reviews.length) *
              10
          ) / 10
        : 0;

      return NextResponse.json({
        success: true,
        reviews,
        productRatings,
        total: reviews.length,
        averageRating,
      });
    }

    if (!validUuid(productId)) {
      return jsonError("Valid product ID is required.", 400);
    }

    const { data: product, error: productError } = await supabaseAdmin
      .from("products")
      .select("id, is_active")
      .eq("id", productId)
      .maybeSingle();

    if (productError) {
      console.error("Review product lookup failed:", productError.message);
      return jsonError("Could not load product reviews.", 503);
    }

    if (!product || product.is_active !== true) {
      return jsonError("Product not found.", 404);
    }

    const enhancedRes = await supabaseAdmin
      .from("sf_product_reviews")
      .select(
        "id, product_id, display_name, rating, title, comment, photo_url, is_verified_purchase, helpful_count, is_pinned, created_at"
      )
      .eq("product_id", productId)
      .eq("is_visible", true)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);

    let reviews: Array<Record<string, unknown>> = [];

    if (!enhancedRes.error && Array.isArray(enhancedRes.data)) {
      reviews = enhancedRes.data;
    } else if (isMissingColumnError(enhancedRes.error)) {
      const baseRes = await supabaseAdmin
        .from("sf_product_reviews")
        .select(
          "id, product_id, display_name, rating, title, comment, is_pinned, created_at"
        )
        .eq("product_id", productId)
        .eq("is_visible", true)
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(100);

      if (baseRes.error) {
        console.error("Public reviews load failed:", baseRes.error.message);
        return jsonError("Could not load product reviews.", 503);
      }

      reviews = (baseRes.data || []).map((row) => ({
        ...row,
        photo_url: null,
        is_verified_purchase: false,
        helpful_count: 0,
      }));
    } else {
      console.error("Public reviews load failed:", enhancedRes.error?.message);
      return jsonError("Could not load product reviews.", 503);
    }

    const averageRating = reviews.length
      ? Math.round(
          (reviews.reduce((sum, item) => sum + Number(item.rating || 0), 0) /
            reviews.length) *
            10
        ) / 10
      : 0;

    return NextResponse.json({
      success: true,
      reviews,
      total: reviews.length,
      averageRating,
    });
  } catch (error) {
    console.error("Reviews GET failed:", error);
    return jsonError("Reviews service is unavailable.", 503);
  }
}

// POST /api/reviews
// Signed-in customers can submit or update their own product review.
// New or updated reviews require admin approval before becoming public.
export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return jsonError("Reviews service is not configured.", 503);
    }

    const reviewsEnabled = await isFeatureEnabled("reviews_enabled");
    if (!reviewsEnabled) {
      return jsonError(
        "Customer reviews are currently turned off by the administrator.",
        403
      );
    }

    const auth = await getVerifiedUser(request);
    const user = auth.user;

    if (!user) {
      return jsonError("Please sign in to submit a review.", 401);
    }

    let body: Record<string, unknown>;

    try {
      body = await request.json();
    } catch {
      return jsonError("Invalid request data.", 400);
    }

    const productId =
      typeof body.product_id === "string" ? body.product_id.trim() : "";

    const displayName =
      typeof body.display_name === "string"
        ? body.display_name.trim()
        : "";

    const title =
      typeof body.title === "string" ? body.title.trim() : "";

    const comment =
      typeof body.comment === "string" ? body.comment.trim() : "";

    const rawPhotoUrl =
      typeof body.photo_url === "string" ? body.photo_url.trim() : "";

    const rating = Number(body.rating);

    if (!validUuid(productId)) {
      return jsonError("Valid product ID is required.", 400);
    }

    if (displayName.length < 1 || displayName.length > 80) {
      return jsonError("Name must contain 1 to 80 characters.", 400);
    }

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return jsonError("Choose a rating from 1 to 5 stars.", 400);
    }

    if (title.length > 100) {
      return jsonError("Review title cannot exceed 100 characters.", 400);
    }

    if (comment.length < 5 || comment.length > 1500) {
      return jsonError(
        "Comment must contain 5 to 1500 characters.",
        400
      );
    }

    let safePhotoUrl: string | null = null;
    if (rawPhotoUrl) {
      safePhotoUrl = sanitizeMediaUrl(rawPhotoUrl, { allowRelative: false });
      if (!safePhotoUrl) {
        return jsonError(
          "Review photo must be a valid https:// image link.",
          400
        );
      }
    }

    const { data: product, error: productError } = await supabaseAdmin
      .from("products")
      .select("id, is_active")
      .eq("id", productId)
      .maybeSingle();

    if (productError) {
      console.error("Review product verification failed:", productError.message);
      return jsonError("Could not verify the product.", 503);
    }

    if (!product || product.is_active !== true) {
      return jsonError(
        "This product is not available for reviews.",
        404
      );
    }

    const isVerifiedPurchase = await checkVerifiedPurchase(user.id, productId);
    const nowIso = new Date().toISOString();

    const enhancedUpsert = await supabaseAdmin
      .from("sf_product_reviews")
      .upsert(
        {
          product_id: productId,
          user_id: user.id,
          display_name: displayName,
          rating,
          title,
          comment,
          photo_url: safePhotoUrl,
          is_verified_purchase: isVerifiedPurchase,
          is_visible: false,
          is_pinned: false,
          updated_at: nowIso,
        },
        { onConflict: "product_id,user_id" }
      )
      .select(
        "id, product_id, display_name, rating, title, comment, photo_url, is_verified_purchase, helpful_count, is_visible, is_pinned, created_at"
      )
      .single();

    if (!enhancedUpsert.error) {
      return NextResponse.json(
        {
          success: true,
          message: "Review submitted. It will appear after admin approval.",
          review: enhancedUpsert.data,
        },
        { status: 200 }
      );
    }

    if (isMissingColumnError(enhancedUpsert.error)) {
      const fallbackUpsert = await supabaseAdmin
        .from("sf_product_reviews")
        .upsert(
          {
            product_id: productId,
            user_id: user.id,
            display_name: displayName,
            rating,
            title,
            comment,
            is_visible: false,
            is_pinned: false,
            updated_at: nowIso,
          },
          { onConflict: "product_id,user_id" }
        )
        .select(
          "id, product_id, display_name, rating, title, comment, is_visible, is_pinned, created_at"
        )
        .single();

      if (!fallbackUpsert.error) {
        return NextResponse.json(
          {
            success: true,
            message: "Review submitted. It will appear after admin approval.",
            review: fallbackUpsert.data,
          },
          { status: 200 }
        );
      }

      console.error("Review fallback save failed:", fallbackUpsert.error.message);
    } else {
      console.error("Review save failed:", enhancedUpsert.error.message);
    }

    return jsonError(
      "Could not save the review. Please try again.",
      503
    );
  } catch (error) {
    console.error("Reviews POST failed:", error);
    return jsonError("Could not submit review.", 500);
  }
}
