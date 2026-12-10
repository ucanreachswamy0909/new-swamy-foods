import { NextResponse } from "next/server";
import { loadPublishedHalwaBook } from "@/lib/halwa-book-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public read-only endpoint for HALWA CHARITHRA antique digital book.
 * - Requires NO authentication so logged-out visitors can read published pages.
 * - Returns strictly PUBLISHED chapters & pages (never draft or hidden pages).
 * - Strips internal CMS notes (`placeholderNote`, `isEditablePlaceholder`, `updatedAt`)
 *   and never exposes any Customer, Seller, or Admin private data.
 */
export async function GET() {
  try {
    const published = await loadPublishedHalwaBook();

    const publicPages = published.pages
      .filter((page) => page.status === "published")
      .map((page) => ({
        id: page.id,
        chapterId: page.chapterId,
        pageOrder: page.pageOrder,
        pageType: page.pageType,
        chapterLabelTe: page.chapterLabelTe,
        headingTe: page.headingTe,
        headingEn: page.headingEn,
        bodyTe: page.bodyTe,
        bodyEn: page.bodyEn ?? "",
        ornamentQuoteTe: page.ornamentQuoteTe ?? "",
        imageUrl: page.imageUrl ?? null,
        imageCaptionTe: page.imageCaptionTe ?? null,
        imageCaptionEn: page.imageCaptionEn ?? null,
        imageKind: page.imageKind ?? "photograph",
        status: "published" as const,
      }));

    const activeChapterIds = new Set(publicPages.map((p) => p.chapterId));
    const publicChapters = published.chapters
      .filter((ch) => activeChapterIds.has(ch.id))
      .map((ch) => ({
        id: ch.id,
        order: ch.order,
        titleTe: ch.titleTe,
        titleEn: ch.titleEn,
        ...(ch.subtitleTe ? { subtitleTe: ch.subtitleTe } : {}),
      }));

    return NextResponse.json(
      {
        success: true,
        book: {
          bookTitleTe: published.bookTitleTe,
          bookTitleEn: published.bookTitleEn,
          subtitleTe: published.subtitleTe,
          subtitleEn: published.subtitleEn,
          coverImageUrl: published.coverImageUrl,
          chapters: publicChapters,
          pages: publicPages,
          publishedAt: published.publishedAt ?? null,
          version: published.version,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err) {
    console.error("[HALWA BOOK PUBLIC GET] Unexpected error:", err);
    return NextResponse.json(
      {
        success: false,
        error: "Unable to load Halwa Charithra manuscript right now.",
      },
      { status: 500 }
    );
  }
}
