import { isSupabaseConfigured, supabase } from "./supabase";

/**
 * Reads categories from Supabase without assuming that every optional display
 * column exists in the current schema. Category management migrations are not
 * executed by this helper.
 */
export async function getCategories() {
  if (!isSupabaseConfigured) {
    return [];
  }

  try {
    const { data, error } = await supabase.from("categories").select("*");

    if (error) {
      console.error("Categories unavailable:", error.message);
      return [];
    }

    return (data ?? []).filter((category: Record<string, unknown>) => {
      if (category.is_active === false) return false;
      if (category.is_published === false) return false;
      if (category.show_on_homepage === false) return false;
      if (category.is_visible === false) return false;
      return true;
    });
  } catch (error) {
    console.error(
      "Categories unavailable:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return [];
  }
}
