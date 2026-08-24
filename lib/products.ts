import { supabase } from "./supabase";

export async function getProducts() {
  const { data, error } = await supabase
    .from("products")
    .select("*");

  console.log("PRODUCT DATA =", data);
  console.log("PRODUCT ERROR =", error);

  return data ?? [];
}