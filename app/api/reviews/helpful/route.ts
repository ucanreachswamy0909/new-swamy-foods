import crypto from "crypto";
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isValidUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

function isMissingSchemaError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205" || code === "42703";
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Service unavailable." },
      { status: 503 }
    );
  }

  const clientIp = getRequestClientKey(request, "visitor");
  const rate = checkRateLimit({
    key: `review-helpful:${clientIp}`,
    limit: 25,
    windowMs: 10 * 60_000,
  });

  if (!rate.allowed) {
    return NextResponse.json(
      { success: false, error: "Too many votes. Please try again later." },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request data." },
      { status: 400 }
    );
  }

  const reviewId = String(body.review_id || "").trim();
  if (!isValidUuid(reviewId)) {
    return NextResponse.json(
      { success: false, error: "Valid review ID is required." },
      { status: 400 }
    );
  }

  // Ensure review exists and is publicly visible
  const { data: review, error: reviewError } = await supabaseAdmin
    .from("sf_product_reviews")
    .select("id, is_visible, helpful_count")
    .eq("id", reviewId)
    .maybeSingle();

  if (reviewError) {
    if (isMissingSchemaError(reviewError)) {
      return NextResponse.json(
        {
          success: false,
          error: "Helpful voting activates after the next database update.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, error: "Could not verify review." },
      { status: 503 }
    );
  }

  if (!review || review.is_visible !== true) {
    return NextResponse.json(
      { success: false, error: "Review not found." },
      { status: 404 }
    );
  }

  const ua = (request.headers.get("user-agent") || "ua").slice(0, 120);
  const voterKey = crypto
    .createHash("sha256")
    .update(`${clientIp}|${ua}`)
    .digest("hex")
    .slice(0, 48);

  const { error: voteError } = await supabaseAdmin
    .from("sf_review_helpful_votes")
    .insert({
      review_id: reviewId,
      voter_key: voterKey,
    });

  if (voteError) {
    if (String(voteError.code || "") === "23505") {
      return NextResponse.json({
        success: true,
        alreadyVoted: true,
        helpful_count: Number(review.helpful_count ?? 0),
      });
    }
    if (isMissingSchemaError(voteError)) {
      return NextResponse.json(
        {
          success: false,
          error: "Helpful voting activates after the next database update.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, error: "Could not record helpful vote." },
      { status: 503 }
    );
  }

  const nextCount = Number(review.helpful_count ?? 0) + 1;
  await supabaseAdmin
    .from("sf_product_reviews")
    .update({ helpful_count: nextCount })
    .eq("id", reviewId);

  return NextResponse.json({
    success: true,
    alreadyVoted: false,
    helpful_count: nextCount,
  });
}
