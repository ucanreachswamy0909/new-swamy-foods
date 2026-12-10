import { isSupabaseConfigured, supabase } from "./supabase";

export async function getProducts() {
  if (!isSupabaseConfigured) {
    return [];
  }

  try {
    let { data, error } = await supabase
      .from("products")
      .select("*")
      .is("deleted_at", null)
      .neq("is_active", false)
      .order("name", { ascending: true });

    if (
      error &&
      (error.code === "42703" || /deleted_at/i.test(error.message || ""))
    ) {
      const legacyRes = await supabase
        .from("products")
        .select("*")
        .neq("is_active", false)
        .order("name", { ascending: true });
      data = legacyRes.data;
      error = legacyRes.error;
    }

    if (error) {
      console.error("Product query failed:", error.message);
      return [];
    }

    return (data ?? []).filter(
      (product: { deleted_at?: string | null }) => !product.deleted_at
    );
  } catch (error) {
    console.error("Products unavailable:", error instanceof Error ? error.message : "Unknown error");
    return [];
  }
}
