import { NextResponse } from "next/server";
import { getPublicVideoReviews } from "@/lib/homepage-config";
import { isFeatureEnabled } from "@/lib/feature-controls";

export const dynamic = "force-dynamic";

// GET /api/video-reviews
// Returns approved and published customer video reviews using existing sf_video_reviews data.
export async function GET() {
  try {
    const enabled = await isFeatureEnabled("video_reviews_enabled");
    if (!enabled) {
      return NextResponse.json({
        success: true,
        videoReviews: [],
        reviews: [],
        total: 0,
        disabled: true,
      });
    }

    const videoReviews = await getPublicVideoReviews();

    return NextResponse.json({
      success: true,
      videoReviews,
      reviews: videoReviews,
      total: videoReviews.length,
    });
  } catch (error) {
    console.error("Video reviews GET failed:", error);
    return NextResponse.json(
      { success: false, error: "Could not load video reviews." },
      { status: 503 }
    );
  }
}
