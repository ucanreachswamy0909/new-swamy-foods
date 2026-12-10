import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import {
  parseVideoSource,
  sanitizeInternalOrHttpsHref,
  sanitizeMediaUrl,
  type EnhancedHomepageReview,
  type HomepageSectionConfig,
  type HomepageSectionKey,
  type ParsedVideoSource,
  type ProductRatingMap,
  type VideoReviewItem,
} from "@/lib/homepage-media";

export {
  parseVideoSource,
  sanitizeInternalOrHttpsHref,
  sanitizeMediaUrl,
  type EnhancedHomepageReview,
  type HomepageSectionConfig,
  type HomepageSectionKey,
  type ParsedVideoSource,
  type ProductRatingMap,
  type VideoReviewItem,
};

export const DEFAULT_HOMEPAGE_SECTIONS: HomepageSectionConfig[] = [
  {
    section_key: "hero",
    label: "Hero Banner",
    is_enabled: true,
    display_order: 10,
    eyebrow: "MADUGULA · ANDHRA PRADESH · EST. HERITAGE CRAFT",
    heading: "Authentic Madugula Halwa",
    description:
      "Slow-simmered wheat milk, pure desi cow ghee, and hand-roasted cashews & almonds — freshly prepared in Madugula and packed for delivery across India.",
    cta_label: "Shop Now",
    cta_url: "/shop",
    image_url: "/madugula-temple-pond-golden-hour.png",
    config_json: {},
  },
  {
    section_key: "categories",
    label: "Shop by Category",
    is_enabled: true,
    display_order: 20,
    eyebrow: "EXPLORE VARIETIES",
    heading: "Shop by Category",
    description: "Discover every authentic Madugula Halwa preparation.",
    cta_label: "View All Products",
    cta_url: "/shop",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "featured_products",
    label: "Featured Madugula Halwa",
    is_enabled: true,
    display_order: 30,
    eyebrow: "SIGNATURE COLLECTION",
    heading: "Featured Madugula Halwa",
    description:
      "Handpicked fresh batches from our Madugula kitchen — crafted with pure ghee, rich dry fruits, and traditional warmth.",
    cta_label: "Explore Full Shop",
    cta_url: "/shop",
    image_url: "",
    config_json: { product_ids: [] },
  },
  {
    section_key: "best_sellers",
    label: "Our Best Sellers",
    is_enabled: true,
    display_order: 40,
    eyebrow: "MOST ORDERED",
    heading: "Customer Favorites & Best Sellers",
    description:
      "Choose your favourite pack size with transparent pricing, real verified ratings, and direct Buy Now checkout.",
    cta_label: "View All Products",
    cta_url: "/shop",
    image_url: "",
    config_json: { product_ids: [] },
  },
  {
    section_key: "special_offers",
    label: "Special Offers & Gift Packaging",
    is_enabled: true,
    display_order: 50,
    eyebrow: "LIMITED OFFERS & GIFTING",
    heading: "Special Offers & Festive Gift Packaging",
    description:
      "Save on your first Madugula Halwa order with welcome coupon MADUGULA HALWA, or upgrade to traditional festive gift boxes.",
    cta_label: "Claim Offer & Shop",
    cta_url: "/shop",
    image_url: "/halwa-gift-boxes.webp",
    config_json: {},
  },
  {
    section_key: "why_choose",
    label: "Why Choose SWAMY FOODS?",
    is_enabled: true,
    display_order: 60,
    eyebrow: "THE SWAMY FOODS PROMISE",
    heading: "Why Families Choose SWAMY FOODS",
    description:
      "Every tray of Madugula Halwa is prepared using time-honoured coastal Andhra craftsmanship — never rushed, never mass-manufactured.",
    cta_label: "Order Fresh Batch",
    cta_url: "/shop",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "video_testimonials",
    label: "Customer Video Testimonials",
    is_enabled: true,
    display_order: 70,
    eyebrow: "REAL UNBOXINGS & TASTE TESTS",
    heading: "Customer Video Stories",
    description:
      "Watch real families and sweet lovers share their first bite of fresh Madugula Halwa.",
    cta_label: "Shop the Halwa",
    cta_url: "/shop",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "customer_reviews",
    label: "Customer Photo Reviews & Ratings",
    is_enabled: true,
    display_order: 80,
    eyebrow: "GENUINE CUSTOMER FEEDBACK",
    heading: "Verified Reviews & Customer Photos",
    description:
      "Every rating and photo published here is submitted by real SWAMY FOODS customers and moderated for authenticity.",
    cta_label: "Explore Products",
    cta_url: "/shop",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "our_story",
    label: "Our Madugula Halwa Story",
    is_enabled: true,
    display_order: 90,
    eyebrow: "HERITAGE & DEVOTION",
    heading: "Our Madugula Halwa Story",
    description:
      "Born in the historic town of Madugula under the blessings of Sri Modha Kondamma Ammavaru, SWAMY FOODS carries forward authentic craftsmanship.",
    cta_label: "Know Our Story",
    cta_url: "/shop",
    image_url: "/swamy-founder.png",
    config_json: {},
  },
  {
    section_key: "preparation_process",
    label: "Traditional Halwa Preparation Process",
    is_enabled: true,
    display_order: 100,
    eyebrow: "FROM WHEAT MILK TO GOLDEN HALWA",
    heading: "How Authentic Madugula Halwa Is Crafted",
    description:
      "Four unhurried stages of traditional slow-cooking give Madugula Halwa its signature glossy texture, aroma, and melt-in-mouth richness.",
    cta_label: "Taste the Craft",
    cta_url: "/shop",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "gift_collections",
    label: "Premium Gift Boxes & Festival Collections",
    is_enabled: true,
    display_order: 110,
    eyebrow: "FESTIVALS · WEDDINGS · CORPORATE",
    heading: "Premium Gift Boxes & Festival Collections",
    description:
      "Celebrate Sankranti, Diwali, weddings, and family milestones with ribbon-sealed Madugula Halwa gift hampers dispatched fresh from Madugula.",
    cta_label: "Explore Gift Packs",
    cta_url: "/shop",
    image_url: "/halwa-gift-boxes.webp",
    config_json: {},
  },
  {
    section_key: "india_heritage",
    label: "India Food Heritage Categories",
    is_enabled: true,
    display_order: 120,
    eyebrow: "REGIONAL TRADITIONS",
    heading: "India Food Heritage",
    description: "Celebrating authentic Indian culinary heritage.",
    cta_label: "Shop Madugula Halwa",
    cta_url: "/shop",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "faq",
    label: "Frequently Asked Questions",
    is_enabled: true,
    display_order: 130,
    eyebrow: "QUESTIONS ANSWERED",
    heading: "Frequently Asked Questions",
    description:
      "Everything you need to know about freshness, shelf life, pure ghee ingredients, gift boxes, and pan-India delivery.",
    cta_label: "View Full FAQ",
    cta_url: "/faq",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "heritage_book",
    label: "Madugula Halwa Heritage Book",
    is_enabled: true,
    display_order: 140,
    eyebrow: "INTERACTIVE CHRONICLE",
    heading: "The Madugula Halwa Heritage Book",
    description: "Flip through our heritage story.",
    cta_label: "",
    cta_url: "",
    image_url: "",
    config_json: {},
  },
  {
    section_key: "final_cta",
    label: "Final Order Call-to-Action",
    is_enabled: true,
    display_order: 150,
    eyebrow: "FRESH FROM MADUGULA",
    heading: "Order Authentic Madugula Halwa Today",
    description: "Freshly made to order and shipped securely across India.",
    cta_label: "Order Now",
    cta_url: "/shop",
    image_url: "/halwa-gift-boxes.webp",
    config_json: {},
  },
];

export const VALID_SECTION_KEYS = new Set<HomepageSectionKey>(
  DEFAULT_HOMEPAGE_SECTIONS.map((s) => s.section_key)
);

export function mergeHomepageSections(
  dbRows: Array<Partial<HomepageSectionConfig>> | null | undefined
): HomepageSectionConfig[] {
  const byKey = new Map<string, Partial<HomepageSectionConfig>>();
  for (const row of dbRows ?? []) {
    if (row.section_key && VALID_SECTION_KEYS.has(row.section_key)) {
      byKey.set(row.section_key, row);
    }
  }

  return DEFAULT_HOMEPAGE_SECTIONS.map((def) => {
    const saved = byKey.get(def.section_key);
    if (!saved) return { ...def };
    return {
      ...def,
      is_enabled:
        typeof saved.is_enabled === "boolean"
          ? saved.is_enabled
          : def.is_enabled,
      display_order:
        typeof saved.display_order === "number" &&
        Number.isFinite(saved.display_order)
          ? saved.display_order
          : def.display_order,
      eyebrow:
        typeof saved.eyebrow === "string" ? saved.eyebrow : def.eyebrow,
      heading:
        typeof saved.heading === "string" && saved.heading.trim()
          ? saved.heading
          : def.heading,
      description:
        typeof saved.description === "string"
          ? saved.description
          : def.description,
      cta_label:
        typeof saved.cta_label === "string" ? saved.cta_label : def.cta_label,
      cta_url:
        typeof saved.cta_url === "string" && saved.cta_url.trim()
          ? sanitizeInternalOrHttpsHref(saved.cta_url)
          : def.cta_url,
      image_url:
        typeof saved.image_url === "string"
          ? sanitizeMediaUrl(saved.image_url) || def.image_url
          : def.image_url,
      config_json:
        saved.config_json && typeof saved.config_json === "object"
          ? (saved.config_json as Record<string, unknown>)
          : def.config_json,
      updated_at: saved.updated_at ?? null,
    };
  }).sort((a, b) => a.display_order - b.display_order);
}

export async function getHomepageSectionsConfig(): Promise<HomepageSectionConfig[]> {
  if (!isSupabaseAdminConfigured && !isSupabaseConfigured) {
    return DEFAULT_HOMEPAGE_SECTIONS;
  }

  try {
    const client = isSupabaseAdminConfigured ? supabaseAdmin : supabase;
    const { data, error } = await client
      .from("sf_homepage_sections")
      .select(
        "section_key, is_enabled, display_order, eyebrow, heading, description, cta_label, cta_url, image_url, config_json, updated_at"
      )
      .order("display_order", { ascending: true });

    if (error || !Array.isArray(data)) {
      return DEFAULT_HOMEPAGE_SECTIONS;
    }

    return mergeHomepageSections(data as Array<Partial<HomepageSectionConfig>>);
  } catch {
    return DEFAULT_HOMEPAGE_SECTIONS;
  }
}

export async function getPublicVideoReviews(): Promise<VideoReviewItem[]> {
  if (!isSupabaseAdminConfigured && !isSupabaseConfigured) {
    return [];
  }

  try {
    const client = isSupabaseAdminConfigured ? supabaseAdmin : supabase;
    const { data, error } = await client
      .from("sf_video_reviews")
      .select(
        "id, customer_name, title, description, video_url, thumbnail_url, product_id, status, is_published, display_order, created_at"
      )
      .eq("status", "approved")
      .eq("is_published", true)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(12);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data.filter(
      (row) => parseVideoSource(String(row.video_url || "")).kind !== "invalid"
    ) as VideoReviewItem[];
  } catch {
    return [];
  }
}

export async function getEnhancedHomepageReviews(): Promise<{
  reviews: EnhancedHomepageReview[];
  productRatings: ProductRatingMap;
}> {
  if (!isSupabaseAdminConfigured && !isSupabaseConfigured) {
    return { reviews: [], productRatings: {} };
  }

  const client = isSupabaseAdminConfigured ? supabaseAdmin : supabase;

  try {
    // Try enhanced columns first; fall back cleanly to base schema if migration 20261124 isn't applied yet.
    const enhancedQuery = await client
      .from("sf_product_reviews")
      .select(
        "id, product_id, display_name, rating, title, comment, photo_url, is_verified_purchase, helpful_count, is_pinned, created_at"
      )
      .eq("is_visible", true)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50);

    let rows: EnhancedHomepageReview[] = [];

    if (!enhancedQuery.error && Array.isArray(enhancedQuery.data)) {
      rows = enhancedQuery.data as EnhancedHomepageReview[];
    } else {
      const baseQuery = await client
        .from("sf_product_reviews")
        .select(
          "id, product_id, display_name, rating, title, comment, is_pinned, created_at"
        )
        .eq("is_visible", true)
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(50);

      if (!baseQuery.error && Array.isArray(baseQuery.data)) {
        rows = baseQuery.data.map((r) => ({
          ...(r as EnhancedHomepageReview),
          photo_url: null,
          is_verified_purchase: false,
          helpful_count: 0,
        }));
      }
    }

    const validRows = rows.filter(
      (r) => Number(r.rating) >= 1 && Number(r.rating) <= 5
    );

    const agg: Record<string, { sum: number; count: number }> = {};
    for (const r of validRows) {
      if (!r.product_id) continue;
      if (!agg[r.product_id]) agg[r.product_id] = { sum: 0, count: 0 };
      agg[r.product_id].sum += Number(r.rating);
      agg[r.product_id].count += 1;
    }

    const productRatings: ProductRatingMap = {};
    for (const [pid, stats] of Object.entries(agg)) {
      productRatings[pid] = {
        average: Math.round((stats.sum / stats.count) * 10) / 10,
        count: stats.count,
      };
    }

    return {
      reviews: validRows.slice(0, 9),
      productRatings,
    };
  } catch {
    return { reviews: [], productRatings: {} };
  }
}
