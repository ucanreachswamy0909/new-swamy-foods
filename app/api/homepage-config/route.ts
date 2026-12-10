import { NextResponse } from "next/server";
import {
  getHomepageSectionsConfig,
  getPublicVideoReviews,
} from "@/lib/homepage-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [sections, videoReviews] = await Promise.all([
      getHomepageSectionsConfig(),
      getPublicVideoReviews(),
    ]);

    return NextResponse.json(
      {
        success: true,
        sections,
        videoReviews,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (error) {
    console.error("Homepage config GET failed:", error);
    return NextResponse.json(
      { success: false, error: "Could not load homepage configuration." },
      { status: 503 }
    );
  }
}
