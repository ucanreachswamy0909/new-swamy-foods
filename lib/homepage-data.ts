import { isSupabaseConfigured, supabase } from "@/lib/supabase";

export type HomepageReview = {
  id: string;
  display_name: string | null;
  rating: number;
  title: string | null;
  comment: string | null;
  created_at: string | null;
};

/** Fetch only reviews explicitly approved for public display. */
export async function getHomepageReviews(): Promise<HomepageReview[]> {
  if (!isSupabaseConfigured) {
    return [];
  }

  try {
    const { data, error } = await supabase
      .from("sf_product_reviews")
      .select("id, display_name, rating, title, comment, created_at, is_visible, is_pinned")
      .eq("is_visible", true)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(6);

    if (error) {
      console.error("Homepage reviews unavailable:", error.message);
      return [];
    }

    return (data ?? []).filter((review) => Number(review.rating) >= 1 && Number(review.rating) <= 5) as HomepageReview[];
  } catch (error) {
    console.error(
      "Homepage reviews unavailable:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return [];
  }
}
