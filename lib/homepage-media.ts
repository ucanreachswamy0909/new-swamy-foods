/**
 * SWAMY FOODS — Client-Safe Homepage Types & Media URL/Video Helpers
 *
 * Strictly client-safe: MUST NEVER import `lib/supabase-admin.ts` or any server-only module.
 */

export type HomepageSectionKey =
  | "hero"
  | "categories"
  | "featured_products"
  | "best_sellers"
  | "special_offers"
  | "why_choose"
  | "video_testimonials"
  | "customer_reviews"
  | "our_story"
  | "preparation_process"
  | "gift_collections"
  | "india_heritage"
  | "faq"
  | "heritage_book"
  | "final_cta";

export type HomepageSectionConfig = {
  section_key: HomepageSectionKey;
  label: string;
  is_enabled: boolean;
  display_order: number;
  eyebrow: string;
  heading: string;
  description: string;
  cta_label: string;
  cta_url: string;
  image_url: string;
  config_json: Record<string, unknown>;
  updated_at?: string | null;
};

export type VideoReviewItem = {
  id: string;
  customer_name: string;
  title: string;
  description: string;
  video_url: string;
  thumbnail_url: string | null;
  product_id: string | null;
  product_name?: string | null;
  status: "pending" | "approved" | "rejected";
  is_published: boolean;
  display_order: number;
  created_at?: string | null;
  updated_at?: string | null;
};

export type EnhancedHomepageReview = {
  id: string;
  product_id?: string | null;
  product_name?: string | null;
  display_name: string | null;
  rating: number;
  title: string | null;
  comment: string | null;
  photo_url?: string | null;
  is_verified_purchase?: boolean;
  helpful_count?: number;
  is_pinned?: boolean;
  created_at: string | null;
};

export type ProductRatingMap = Record<
  string,
  { average: number; count: number }
>;

/**
 * Safely validates image/video URLs to prevent XSS/SSRF schemes.
 * Allows relative paths starting with `/` (not `//`) or `https://` URLs.
 */
export function sanitizeMediaUrl(
  raw: unknown,
  { allowRelative = true }: { allowRelative?: boolean } = {}
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (allowRelative && trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed.slice(0, 500);
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("169.254.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === "::1"
    ) {
      return null;
    }
    return parsed.toString().slice(0, 1000);
  } catch {
    return null;
  }
}

export function sanitizeInternalOrHttpsHref(raw: unknown): string {
  if (typeof raw !== "string") return "/shop";
  const trimmed = raw.trim();
  if (!trimmed) return "/shop";
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed.slice(0, 300);
  }
  const safe = sanitizeMediaUrl(trimmed, { allowRelative: false });
  return safe || "/shop";
}

export type ParsedVideoSource =
  | { kind: "direct"; src: string }
  | { kind: "youtube"; embedUrl: string; videoId: string; posterUrl: string }
  | { kind: "vimeo"; embedUrl: string; videoId: string }
  | { kind: "invalid" };

/**
 * Parses a validated video URL into either direct HTML5 `<video>` playback
 * or a strictly allowlisted privacy-enhanced YouTube / Vimeo embed URL.
 * Never autoplays with sound.
 */
export function parseVideoSource(rawUrl: string): ParsedVideoSource {
  const safe = sanitizeMediaUrl(rawUrl, { allowRelative: true });
  if (!safe) return { kind: "invalid" };

  if (safe.startsWith("/")) {
    return { kind: "direct", src: safe };
  }

  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");

    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      let videoId = parsed.searchParams.get("v") || "";
      if (!videoId && parsed.pathname.startsWith("/shorts/")) {
        videoId = parsed.pathname.split("/")[2] || "";
      } else if (!videoId && parsed.pathname.startsWith("/embed/")) {
        videoId = parsed.pathname.split("/")[2] || "";
      }
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return {
          kind: "youtube",
          videoId,
          embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`,
          posterUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        };
      }
      return { kind: "invalid" };
    }

    if (host === "youtu.be") {
      const videoId = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return {
          kind: "youtube",
          videoId,
          embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`,
          posterUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        };
      }
      return { kind: "invalid" };
    }

    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const match = parsed.pathname.match(/\/(?:video\/)?(\d{5,15})/);
      if (match?.[1]) {
        return {
          kind: "vimeo",
          videoId: match[1],
          embedUrl: `https://player.vimeo.com/video/${match[1]}?dnt=1`,
        };
      }
      return { kind: "invalid" };
    }

    return { kind: "direct", src: safe };
  } catch {
    return { kind: "invalid" };
  }
}
