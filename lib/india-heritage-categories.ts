/**
 * SWAMY FOODS — Discover India's Food Heritage (15-Category Launch System)
 *
 * Manages the 15 canonical India Food Heritage categories and supports any
 * additional dynamic categories created by Admin.
 *
 * Launch Status Rules:
 * - `live`: Visible publicly, products can be browsed & purchased (when `allow_customer_purchases` is true).
 * - `coming_soon`: Visible publicly in the Heritage showcase with a clear COMING SOON badge
 *   and "Preparing for Launch" message. NO fake products, NO prices, NO Add to Cart, NO Buy Now, NO checkout.
 * - `hidden`: Completely hidden from public storefront and blocked from purchase.
 */

export type CategoryLaunchStatus = "live" | "coming_soon" | "hidden";

export type HeritageCategoryItem = {
  id?: string;
  name: string;
  slug: string;
  description: string;
  image_url: string;
  launch_status: CategoryLaunchStatus;
  is_active: boolean;
  is_published: boolean;
  show_on_homepage: boolean;
  allow_partner_submissions: boolean;
  allow_customer_purchases: boolean;
  launch_date: string | null;
  commission_rate_pct: number | null;
  display_order: number;
  region_tag: string;
  is_heritage_category: boolean;
};

export const INDIA_FOOD_HERITAGE_CATEGORIES: readonly HeritageCategoryItem[] = [
  {
    name: "Madugula Halwa",
    slug: "madugula-halwa",
    description:
      "Authentic slow-simmered wheat-milk halwa from Madugula, Andhra Pradesh, crafted in pure desi ghee and roasted dry fruits.",
    image_url: "/madugula-halwa-original.png",
    launch_status: "live",
    is_active: true,
    is_published: true,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: true,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 1,
    region_tag: "Madugula · Andhra Pradesh",
    is_heritage_category: true,
  },
  {
    name: "Indian Traditional Sweets",
    slug: "indian-traditional-sweets",
    description:
      "Regional heirloom mithai prepared using authentic temple-town and family recipes across India.",
    image_url: "/images/heritage/indian-traditional-sweets.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 2,
    region_tag: "Pan-India Mithai Heritage",
    is_heritage_category: true,
  },
  {
    name: "Snacks & Savouries",
    slug: "snacks-and-savouries",
    description:
      "Crisp traditional Andhra and South Indian festive savouries crafted in small hygienic batches.",
    image_url: "/images/heritage/snacks-and-savouries.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 3,
    region_tag: "South Indian Karams",
    is_heritage_category: true,
  },
  {
    name: "Premium Dry Fruits",
    slug: "premium-dry-fruits",
    description:
      "Hand-selected whole cashews, almonds, pistachios, and farm-graded dry fruits.",
    image_url: "/images/heritage/premium-dry-fruits.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 4,
    region_tag: "Coastal & Orchard Selection",
    is_heritage_category: true,
  },
  {
    name: "Rare Village Pulses",
    slug: "rare-village-pulses",
    description:
      "Unpolished heirloom lentils and native village pulses sourced directly from rural farmers.",
    image_url: "/images/heritage/rare-village-pulses.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 5,
    region_tag: "Rural Farm Harvest",
    is_heritage_category: true,
  },
  {
    name: "Andhra Pickles",
    slug: "andhra-pickles",
    description:
      "Sun-cured Avakaya, Gongura, and traditional coastal Andhra pachadis crafted with cold-pressed oil.",
    image_url: "/images/heritage/andhra-pickles.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 6,
    region_tag: "Coastal Andhra",
    is_heritage_category: true,
  },
  {
    name: "Indian Regional Pickles",
    slug: "indian-regional-pickles",
    description:
      "Authentic regional pickles celebrating time-honoured preservation craft across Indian states.",
    image_url: "/images/heritage/indian-regional-pickles.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 7,
    region_tag: "Regional India",
    is_heritage_category: true,
  },
  {
    name: "Spices & Masalas",
    slug: "spices-and-masalas",
    description:
      "Single-origin whole spices and stone-ground traditional masala blends with rich aroma.",
    image_url: "/images/heritage/spices-and-masalas.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 8,
    region_tag: "Guntur · Malabar · Hills",
    is_heritage_category: true,
  },
  {
    name: "Millets & Traditional Grains",
    slug: "millets-and-traditional-grains",
    description:
      "Nutritious native Indian millets and ancient heritage grains cleaned and packed naturally.",
    image_url: "/images/heritage/millets-and-traditional-grains.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 9,
    region_tag: "Ancient Indian Grains",
    is_heritage_category: true,
  },
  {
    name: "Forest & Tribal Foods",
    slug: "forest-and-tribal-foods",
    description:
      "Wild forest honey and Eastern Ghats / Araku tribal produce harvested sustainably.",
    image_url: "/images/heritage/forest-and-tribal-foods.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 10,
    region_tag: "Eastern Ghats · Araku",
    is_heritage_category: true,
  },
  {
    name: "Traditional Rice",
    slug: "traditional-rice",
    description:
      "Heritage aromatic and unpolished traditional Indian rice varieties grown by smallholder farms.",
    image_url: "/images/heritage/traditional-rice.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 11,
    region_tag: "Heritage Paddy Fields",
    is_heritage_category: true,
  },
  {
    name: "Papad & Vadiyalu",
    slug: "papad-and-vadiyalu",
    description:
      "Sun-dried homemade appadams, minapa vadiyalu, and traditional Andhra fryums.",
    image_url: "/images/heritage/papad-and-vadiyalu.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 12,
    region_tag: "Sun-Dried Kitchen Craft",
    is_heritage_category: true,
  },
  {
    name: "Traditional Podi",
    slug: "traditional-podi",
    description:
      "Roasted karivepaku, kandhi, and kobbari spice podis crafted to pair with hot rice and desi ghee.",
    image_url: "/images/heritage/traditional-podi.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 13,
    region_tag: "Andhra Pantry Classics",
    is_heritage_category: true,
  },
  {
    name: "Organic & Natural Foods",
    slug: "organic-and-natural-foods",
    description:
      "Pure palm jaggery, organic bellam, cold-pressed oils, and chemical-free pantry staples.",
    image_url: "/images/heritage/organic-and-natural-foods.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 14,
    region_tag: "Pure Farm-to-Kitchen",
    is_heritage_category: true,
  },
  {
    name: "Festival Gift Hampers",
    slug: "festival-gift-hampers",
    description:
      "Curated heritage gift boxes for Diwali, Sankranti, weddings, and corporate gifting.",
    image_url: "/images/heritage/festival-gift-hampers.webp",
    launch_status: "coming_soon",
    is_active: true,
    is_published: false,
    show_on_homepage: true,
    allow_partner_submissions: false,
    allow_customer_purchases: false,
    launch_date: null,
    commission_rate_pct: null,
    display_order: 15,
    region_tag: "Festive Celebrations",
    is_heritage_category: true,
  },
];

const LEGACY_SHARED_PLACEHOLDER_IMAGES = new Set([
  "/madugula-halwa-original.png",
  "/swamy-madugula-halwa-premium.png",
  "/madugula-temple-pond-golden-hour.png",
  "/halwa-gift-boxes.webp",
]);

const CANONICAL_IMAGE_BY_SLUG = new Map<string, string>(
  INDIA_FOOD_HERITAGE_CATEGORIES.map((cat) => [cat.slug, cat.image_url])
);

export function getCanonicalHeritageCategoryImage(slug: string): string | null {
  return CANONICAL_IMAGE_BY_SLUG.get(normalizeCategorySlug(slug)) ?? null;
}

/**
 * Resolves the display image URL for an India Food Heritage category:
 * - Preserves custom Admin-uploaded/edited image URLs independently per category.
 * - Upgrades old legacy Halwa/temple placeholder paths on non-Halwa categories to their
 *   own dedicated category photograph.
 * - Never falls back to the Madugula Halwa image for unrelated categories.
 */
export function resolveHeritageCategoryImageUrl(
  slug: string,
  dbImageUrl: unknown,
  canonicalImageUrl?: string
): string {
  const normalizedSlug = normalizeCategorySlug(slug);
  const raw = typeof dbImageUrl === "string" ? dbImageUrl.trim() : "";
  const canonical =
    canonicalImageUrl ?? CANONICAL_IMAGE_BY_SLUG.get(normalizedSlug) ?? "";

  if (normalizedSlug === "madugula-halwa") {
    return raw || canonical || "/madugula-halwa-original.png";
  }

  if (raw && !LEGACY_SHARED_PLACEHOLDER_IMAGES.has(raw)) {
    return raw;
  }

  return canonical;
}

export function normalizeCategorySlug(value: string): string {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function resolveCategoryLaunchStatus(row: {
  launch_status?: string | null;
  is_active?: boolean | null;
  is_published?: boolean | null;
  slug?: string | null;
}): CategoryLaunchStatus {
  const raw = String(row.launch_status || "").trim().toLowerCase();
  if (raw === "live" || raw === "coming_soon" || raw === "hidden") {
    if (row.is_active === false) return "hidden";
    return raw;
  }
  if (row.is_active === false) return "hidden";
  if (row.is_published === true) return "live";
  const slug = normalizeCategorySlug(String(row.slug || ""));
  if (slug === "madugula-halwa" || slug.includes("halwa")) return "live";
  return "coming_soon";
}

export function isCategoryPurchasable(row: {
  launch_status?: string | null;
  is_active?: boolean | null;
  is_published?: boolean | null;
  allow_customer_purchases?: boolean | null;
  slug?: string | null;
}): boolean {
  const status = resolveCategoryLaunchStatus(row);
  if (status !== "live") return false;
  if (row.is_active === false) return false;
  if (row.allow_customer_purchases === false) return false;
  return true;
}

export function isCategoryOpenForPartnerSubmissions(row: {
  launch_status?: string | null;
  is_active?: boolean | null;
  allow_partner_submissions?: boolean | null;
}): boolean {
  const status = resolveCategoryLaunchStatus(row);
  if (status === "hidden" || row.is_active === false) return false;
  return row.allow_partner_submissions === true;
}

/**
 * Merges database categories with the 15 canonical India Food Heritage categories.
 * - Preserves Admin-edited names, descriptions, images, display_order, and launch_status.
 * - Excludes `hidden` categories when `includeHidden` is false (public storefront).
 * - Appends any extra Admin-created heritage categories dynamically.
 */
export function mergeHeritageCategories(
  dbRows: Array<Record<string, unknown>>,
  options?: { includeHidden?: boolean }
): HeritageCategoryItem[] {
  const includeHidden = options?.includeHidden === true;
  const dbBySlug = new Map<string, Record<string, unknown>>();
  for (const row of dbRows) {
    const slug = normalizeCategorySlug(
      String(row.slug || row.name || "")
    );
    if (slug) dbBySlug.set(slug, row);
  }

  const matchedSlugs = new Set<string>();
  const result: HeritageCategoryItem[] = [];

  for (const canonical of INDIA_FOOD_HERITAGE_CATEGORIES) {
    const dbRow = dbBySlug.get(canonical.slug);
    if (dbRow) {
      matchedSlugs.add(canonical.slug);
      const launchStatus = resolveCategoryLaunchStatus({
        launch_status: typeof dbRow.launch_status === "string" ? dbRow.launch_status : undefined,
        is_active: typeof dbRow.is_active === "boolean" ? dbRow.is_active : true,
        is_published: typeof dbRow.is_published === "boolean" ? dbRow.is_published : canonical.is_published,
        slug: canonical.slug,
      });

      const merged: HeritageCategoryItem = {
        id: typeof dbRow.id === "string" ? dbRow.id : undefined,
        name:
          typeof dbRow.name === "string" && dbRow.name.trim()
            ? dbRow.name.trim()
            : canonical.name,
        slug: canonical.slug,
        description:
          typeof dbRow.description === "string" && dbRow.description.trim()
            ? dbRow.description.trim()
            : canonical.description,
        image_url: resolveHeritageCategoryImageUrl(
          canonical.slug,
          dbRow.image_url,
          canonical.image_url
        ),
        launch_status: launchStatus,
        is_active: dbRow.is_active !== false,
        is_published: launchStatus === "live" || dbRow.is_published === true,
        show_on_homepage: dbRow.show_on_homepage !== false,
        allow_partner_submissions: dbRow.allow_partner_submissions === true,
        allow_customer_purchases:
          typeof dbRow.allow_customer_purchases === "boolean"
            ? dbRow.allow_customer_purchases
            : launchStatus === "live",
        launch_date:
          typeof dbRow.launch_date === "string" && dbRow.launch_date.trim()
            ? dbRow.launch_date.trim()
            : null,
        commission_rate_pct:
          dbRow.commission_rate_pct !== null && dbRow.commission_rate_pct !== undefined
            ? Number(dbRow.commission_rate_pct)
            : null,
        display_order: Number(dbRow.display_order ?? canonical.display_order),
        region_tag: canonical.region_tag,
        is_heritage_category: dbRow.is_heritage_category !== false,
      };

      if (includeHidden || (merged.launch_status !== "hidden" && merged.is_active)) {
        result.push(merged);
      }
    } else {
      if (includeHidden || canonical.launch_status !== "hidden") {
        result.push({ ...canonical });
      }
    }
  }

  // Append any extra Admin-created categories marked as heritage categories
  // (excluding existing Halwa sub-varieties already in Shop by Category)
  const HALWA_SUBCATEGORY_SLUGS = new Set([
    "normal-halwa",
    "kaju-halwa",
    "badam-halwa",
    "mixed-dry-fruits",
    "mixed-dry-fruits-halwa",
    "organic-bellam",
    "organic-bellam-halwa",
    "gift-boxes",
  ]);

  for (const [slug, dbRow] of dbBySlug.entries()) {
    if (matchedSlugs.has(slug) || HALWA_SUBCATEGORY_SLUGS.has(slug)) continue;
    if (dbRow.is_heritage_category === false) continue;

    const launchStatus = resolveCategoryLaunchStatus({
      launch_status: typeof dbRow.launch_status === "string" ? dbRow.launch_status : undefined,
      is_active: typeof dbRow.is_active === "boolean" ? dbRow.is_active : true,
      is_published: typeof dbRow.is_published === "boolean" ? dbRow.is_published : false,
      slug,
    });

    if (!includeHidden && (launchStatus === "hidden" || dbRow.is_active === false)) {
      continue;
    }

    result.push({
      id: typeof dbRow.id === "string" ? dbRow.id : undefined,
      name: String(dbRow.name || slug),
      slug,
      description:
        typeof dbRow.description === "string" && dbRow.description.trim()
          ? dbRow.description.trim()
          : "Traditional Indian food heritage category curated by SWAMY FOODS.",
      image_url: resolveHeritageCategoryImageUrl(slug, dbRow.image_url, ""),
      launch_status: launchStatus,
      is_active: dbRow.is_active !== false,
      is_published: launchStatus === "live" || dbRow.is_published === true,
      show_on_homepage: dbRow.show_on_homepage !== false,
      allow_partner_submissions: dbRow.allow_partner_submissions === true,
      allow_customer_purchases:
        typeof dbRow.allow_customer_purchases === "boolean"
          ? dbRow.allow_customer_purchases
          : launchStatus === "live",
      launch_date:
        typeof dbRow.launch_date === "string" && dbRow.launch_date.trim()
          ? dbRow.launch_date.trim()
          : null,
      commission_rate_pct:
        dbRow.commission_rate_pct !== null && dbRow.commission_rate_pct !== undefined
          ? Number(dbRow.commission_rate_pct)
          : null,
      display_order: Number(dbRow.display_order ?? 100),
      region_tag: "Curated Food Heritage",
      is_heritage_category: true,
    });
  }

  return result.sort((a, b) => a.display_order - b.display_order);
}

export function findHeritageCategoryBySlugOrName(
  categories: HeritageCategoryItem[],
  query: string
): HeritageCategoryItem | null {
  const normalized = normalizeCategorySlug(query);
  if (!normalized) return null;
  return (
    categories.find(
      (cat) =>
        normalizeCategorySlug(cat.slug) === normalized ||
        normalizeCategorySlug(cat.name) === normalized
    ) || null
  );
}
