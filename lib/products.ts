import { supabase } from "./supabase";

export async function getProducts() {
  try {
    const { data, error } = await supabase
      .from("products")
      .select("*")
      .neq("is_active", false)
      .order("name", { ascending: true });
    if (error) {
      console.error("Product query failed:", error.message);
      return [];
    }
    return data ?? [];
  } catch (error) {
    console.error("Products unavailable:", error instanceof Error ? error.message : "Unknown error");
    return [];
  }
}
