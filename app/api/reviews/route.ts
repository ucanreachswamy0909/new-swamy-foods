
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";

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

// GET /api/reviews?product_id=PRODUCT_UUID
// Returns only admin-approved reviews for an active product.
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const productId = (url.searchParams.get("product_id") || "").trim();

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

    const { data, error } = await supabaseAdmin
      .from("sf_product_reviews")
      .select(
        "id, product_id, display_name, rating, title, comment, is_pinned, created_at"
      )
      .eq("product_id", productId)
      .eq("is_visible", true)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      console.error("Public reviews load failed:", error.message);
      return jsonError("Could not load product reviews.", 503);
    }

    const reviews = data || [];

    const averageRating = reviews.length
      ? Math.round(
          (reviews.reduce((sum, item) => sum + item.rating, 0) /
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

    const { data, error } = await supabaseAdmin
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
          updated_at: new Date().toISOString(),
        },
        { onConflict: "product_id,user_id" }
      )
      .select(
        "id, product_id, display_name, rating, title, comment, is_visible, is_pinned, created_at"
      )
      .single();

    if (error) {
      console.error("Review save failed:", error.message);
      return jsonError(
        "Could not save the review. Please try again.",
        503
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Review submitted. It will appear after admin approval.",
        review: data,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Reviews POST failed:", error);
    return jsonError("Could not submit review.", 500);
  }
}
