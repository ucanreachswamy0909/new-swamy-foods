
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const dynamic = "force-dynamic";

type ReviewAction = "approve" | "hide" | "pin" | "unpin";

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { success: false, error: message },
    { status }
  );
}

function isValidUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

async function checkAdmin(request: Request) {
  try {
    const result = await requireAdmin(request);

    if (!result?.user) {
      return {
        user: null,
        response: errorResponse(
          result?.error || "Admin permission is required.",
          result?.status || 403
        ),
      };
    }

    return {
      user: result.user,
      response: null,
    };
  } catch {
    return {
      user: null,
      response: errorResponse(
        "Unable to verify Admin access. Please sign in again.",
        401
      ),
    };
  }
}

// GET /api/admin/reviews?status=all
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return errorResponse("Database service is not configured.", 503);
  }

  const auth = await checkAdmin(request);

  if (auth.response) {
    return auth.response;
  }

  try {
    const url = new URL(request.url);
    const status = url.searchParams.get("status") || "all";

    if (!["all", "pending", "visible"].includes(status)) {
      return errorResponse("Invalid review filter.", 400);
    }

    let query = supabaseAdmin
      .from("sf_product_reviews")
      .select(
        "id, product_id, user_id, display_name, rating, title, comment, photo_url, is_verified_purchase, helpful_count, is_visible, is_pinned, created_at, updated_at"
      )
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500);

    if (status === "pending") {
      query = query.eq("is_visible", false);
    } else if (status === "visible") {
      query = query.eq("is_visible", true);
    }

    const { data, error } = await query;

    if (error && String(error.code || "") === "42703") {
      let baseQuery = supabaseAdmin
        .from("sf_product_reviews")
        .select(
          "id, product_id, user_id, display_name, rating, title, comment, is_visible, is_pinned, created_at, updated_at"
        )
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(500);

      if (status === "pending") {
        baseQuery = baseQuery.eq("is_visible", false);
      } else if (status === "visible") {
        baseQuery = baseQuery.eq("is_visible", true);
      }

      const fallbackRes = await baseQuery;
      if (fallbackRes.error) {
        console.error("Admin reviews GET fallback error:", fallbackRes.error.message);
        return errorResponse("Could not load reviews.", 500);
      }

      const reviews = (fallbackRes.data || []).map((row) => ({
        ...row,
        photo_url: null,
        is_verified_purchase: false,
        helpful_count: 0,
      }));

      return NextResponse.json({
        success: true,
        reviews,
        total: reviews.length,
      });
    }

    if (error) {
      console.error("Admin reviews GET error:", error.message);
      return errorResponse("Could not load reviews.", 500);
    }

    const reviews = data || [];

    return NextResponse.json({
      success: true,
      reviews,
      total: reviews.length,
    });
  } catch (error) {
    console.error("Admin reviews GET failed:", error);

    return errorResponse(
      "Reviews service is temporarily unavailable.",
      500
    );
  }
}

// PATCH /api/admin/reviews
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return errorResponse("Database service is not configured.", 503);
  }

  const auth = await checkAdmin(request);

  if (auth.response) {
    return auth.response;
  }

  let body: Record<string, unknown>;

  try {
    body = await request.json();
  } catch {
    return errorResponse("Invalid request data.", 400);
  }

  const reviewId =
    typeof body.review_id === "string"
      ? body.review_id.trim()
      : "";

  const action = body.action as ReviewAction;

  if (!isValidUuid(reviewId)) {
    return errorResponse("Valid review ID is required.", 400);
  }

  if (!["approve", "hide", "pin", "unpin"].includes(action)) {
    return errorResponse("Invalid review action.", 400);
  }

  try {
    const { data: existingReview, error: findError } =
      await supabaseAdmin
        .from("sf_product_reviews")
        .select("id, is_visible, is_pinned")
        .eq("id", reviewId)
        .maybeSingle();

    if (findError) {
      console.error("Review lookup error:", findError.message);
      return errorResponse("Could not find the review.", 500);
    }

    if (!existingReview) {
      return errorResponse("Review not found.", 404);
    }

    let updateValues: {
      is_visible: boolean;
      is_pinned: boolean;
      updated_at: string;
    };

    switch (action) {
      case "approve":
        updateValues = {
          is_visible: true,
          is_pinned: existingReview.is_pinned,
          updated_at: new Date().toISOString(),
        };
        break;

      case "hide":
        updateValues = {
          is_visible: false,
          is_pinned: false,
          updated_at: new Date().toISOString(),
        };
        break;

      case "pin":
        if (!existingReview.is_visible) {
          return errorResponse(
            "Approve the review before pinning it.",
            400
          );
        }

        updateValues = {
          is_visible: true,
          is_pinned: true,
          updated_at: new Date().toISOString(),
        };
        break;

      case "unpin":
        updateValues = {
          is_visible: existingReview.is_visible,
          is_pinned: false,
          updated_at: new Date().toISOString(),
        };
        break;
    }

    const { data: updatedReview, error: updateError } =
      await supabaseAdmin
        .from("sf_product_reviews")
        .update(updateValues)
        .eq("id", reviewId)
        .select(
          "id, product_id, display_name, rating, title, comment, is_visible, is_pinned, created_at, updated_at"
        )
        .single();

    if (updateError) {
      console.error("Review update error:", updateError.message);
      return errorResponse("Could not update the review.", 500);
    }

    return NextResponse.json({
      success: true,
      message: "Review updated successfully.",
      review: updatedReview,
    });
  } catch (error) {
    console.error("Admin reviews PATCH failed:", error);

    return errorResponse(
      "Review service is temporarily unavailable.",
      500
    );
  }
}
