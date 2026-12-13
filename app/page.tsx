import HomeClient from "@/components/home/HomeClient";
import { getProducts } from "@/lib/products";
import { getCategories } from "@/lib/categories";
import {
  getEnhancedHomepageReviews,
  getHomepageSectionsConfig,
  getPublicVideoReviews,
} from "@/lib/homepage-config";
import { getPublicFeatureFlags } from "@/lib/feature-controls";
import { mergeHeritageCategories } from "@/lib/india-heritage-categories";

export const dynamic = "force-dynamic";

const CATEGORY_FALLBACK = [
  { name: "Normal Halwa", slug: "normal-halwa" },
  { name: "Kaju Halwa", slug: "kaju-halwa" },
  { name: "Badam Halwa", slug: "badam-halwa" },
  { name: "Mixed Dry Fruits Halwa", slug: "mixed-dry-fruits" },
  { name: "Organic Bellam Halwa", slug: "organic-bellam" },
  { name: "Gift Boxes", slug: "gift-boxes" },
];

export default async function Home() {
  const [
    products,
    categoriesFromDb,
    sections,
    videoReviews,
    enhancedReviews,
    featureFlags,
  ] = await Promise.all([
    getProducts(),
    getCategories(),
    getHomepageSectionsConfig(),
    getPublicVideoReviews(),
    getEnhancedHomepageReviews(),
    getPublicFeatureFlags(),
  ]);

  const partnerSalesAllowed =
    featureFlags.marketplace_enabled !== false &&
    featureFlags.partner_product_sales_enabled === true;

  const visibleProducts = (products ?? []).filter(
    (product: {
      is_active?: boolean | null;
      deleted_at?: string | null;
      owner_id?: string | null;
      approval_status?: string | null;
    }) => {
      if (product.is_active === false || product.deleted_at) return false;
      const approval = String(product.approval_status || "approved").toLowerCase();
      if (approval !== "approved") return false;
      if (product.owner_id && !partnerSalesAllowed) return false;
      return true;
    }
  );

  const categories = categoriesFromDb?.length
    ? [...categoriesFromDb].sort(
        (
          a: { display_order?: number | null; sort_order?: number | null },
          b: { display_order?: number | null; sort_order?: number | null }
        ) =>
          Number(a.display_order ?? a.sort_order ?? 999) -
          Number(b.display_order ?? b.sort_order ?? 999)
      )
    : CATEGORY_FALLBACK;

  const heritageCategories = mergeHeritageCategories(
    (categoriesFromDb ?? []) as Array<Record<string, unknown>>,
    { includeHidden: false }
  );

  const siteStructuredData = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": "https://www.swamyfoods.co.in/#organization", name: "SWAMY FOODS", url: "https://www.swamyfoods.co.in/", description: "SWAMY FOODS – Madugula Halwa and traditional Andhra sweets." },
      { "@type": "WebSite", "@id": "https://www.swamyfoods.co.in/#website", name: "SWAMY FOODS", url: "https://www.swamyfoods.co.in/", publisher: { "@id": "https://www.swamyfoods.co.in/#organization" }, inLanguage: ["en-IN", "te-IN", "hi-IN"] }
    ]
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(siteStructuredData).replace(/</g, "\\u003c") }} />
    <HomeClient
      visibleProducts={visibleProducts}
      categories={categories}
      heritageCategories={heritageCategories}
      sections={sections}
      videoReviews={videoReviews}
      reviews={enhancedReviews.reviews}
      productRatings={enhancedReviews.productRatings}
      featureFlags={featureFlags}
    />
    </>
  );
}
