"use client";

import { useState } from "react";
import Link from "next/link";
import { Play, X } from "lucide-react";
import { parseVideoSource, type VideoReviewItem } from "@/lib/homepage-media";

export default function VideoReviewsSection({
  videos,
  productNameById,
  eyebrow = "Customer Video Reviews",
  heading = "Watch Real Families Unbox SWAMY FOODS",
  description = "Genuine approved video stories shared by customers enjoying fresh Madugula Halwa.",
}: {
  videos: VideoReviewItem[];
  productNameById: Record<string, string>;
  eyebrow?: string;
  heading?: string;
  description?: string;
}) {
  const [activeVideo, setActiveVideo] = useState<VideoReviewItem | null>(null);

  const playableVideos = videos.filter(
    (v) =>
      v.status === "approved" &&
      v.is_published === true &&
      parseVideoSource(v.video_url).kind !== "invalid"
  );

  const activeSource = activeVideo
    ? parseVideoSource(activeVideo.video_url)
    : null;

  // Hide section gracefully when no genuine approved videos exist
  if (playableVideos.length === 0) {
    return null;
  }

  return (
    <section
      id="video-reviews"
      className="bg-[#fffaf0] py-10 sm:py-12 dark:bg-[#071711]"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
              {eyebrow}
            </p>
            <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
              {heading}
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-[#5c4632] sm:text-base dark:text-[#c4d6cc]">
              {description}
            </p>
          </div>

          <Link
            href="/shop"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-[#064531] px-5 text-xs font-extrabold text-[#064531] transition hover:bg-[#064531] hover:text-white sm:text-sm dark:border-[#f4bd45] dark:text-[#f4bd45] dark:hover:bg-[#f4bd45] dark:hover:text-[#140e04]"
          >
            Shop Madugula Halwa →
          </Link>
        </div>

        <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {playableVideos.map((video) => {
              const source = parseVideoSource(video.video_url);
              const poster =
                video.thumbnail_url ||
                (source.kind === "youtube" ? source.posterUrl : null) ||
                "/madugula-halwa-original.png";
              const productLabel =
                video.product_name ||
                (video.product_id ? productNameById[video.product_id] : null);

              return (
                <article
                  key={video.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-[#e7d3a7] bg-white shadow-sm transition-all hover:-translate-y-1 hover:shadow-xl dark:border-[#244e3c] dark:bg-[#0e261d]"
                >
                  <button
                    type="button"
                    onClick={() => setActiveVideo(video)}
                    aria-label={`Play customer video review: ${video.title}`}
                    className="relative aspect-video w-full overflow-hidden bg-[#071f16] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45]"
                  >
                    <img
                      src={poster}
                      alt={video.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                    <span className="absolute left-1/2 top-1/2 grid h-14 w-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#f4bd45] bg-[#064531]/90 text-[#f4bd45] shadow-xl transition group-hover:scale-110">
                      <Play className="ml-0.5 h-6 w-6 fill-current" aria-hidden="true" />
                    </span>
                    <span className="absolute bottom-3 left-3 text-xs font-bold text-[#fff8e7]">
                      Click to play with controls
                    </span>
                  </button>

                  <div className="flex flex-1 flex-col p-5">
                    {productLabel && (
                      <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#b45309] dark:text-[#f4bd45]">
                        {productLabel}
                      </p>
                    )}
                    <h3 className="mt-1 text-base font-extrabold text-[#064531] dark:text-[#fff3dc]">
                      {video.title}
                    </h3>
                    {video.description && (
                      <p className="mt-2 line-clamp-3 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
                        {video.description}
                      </p>
                    )}
                    <p className="mt-auto pt-4 text-xs font-bold text-[#07513a] dark:text-[#8be6be]">
                      — {video.customer_name}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
      </div>

      {/* Controlled Video Lightbox Modal — never autoplays with sound */}
      {activeVideo && activeSource && activeSource.kind !== "invalid" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeVideo.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setActiveVideo(null)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-3xl border border-[#cfa53d]/50 bg-[#071c14] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-white/10 px-5 py-4">
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold text-[#fff3dc]">
                  {activeVideo.title}
                </p>
                <p className="text-xs text-[#f4bd45]">
                  Shared by {activeVideo.customer_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveVideo(null)}
                aria-label="Close video player"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/20 text-white hover:bg-white/10"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="aspect-video w-full bg-black">
              {activeSource.kind === "direct" ? (
                <video
                  src={activeSource.src}
                  controls
                  playsInline
                  preload="metadata"
                  poster={activeVideo.thumbnail_url || undefined}
                  className="h-full w-full"
                />
              ) : (
                <iframe
                  src={activeSource.embedUrl}
                  title={activeVideo.title}
                  allow="encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
