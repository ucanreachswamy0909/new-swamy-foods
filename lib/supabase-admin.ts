import { createClient } from "@supabase/supabase-js";

if (typeof window !== "undefined") {
  throw new Error(
    "lib/supabase-admin.ts is server-only and must never be imported into client components or browser bundles."
  );
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

export const isSupabaseAdminConfigured = Boolean(supabaseUrl && serviceRoleKey);

const unconfiguredFetch: typeof fetch = async () =>
  new Response(
    JSON.stringify({
      message: "Supabase admin environment variables are not configured.",
    }),
    {
      status: 503,
      headers: { "Content-Type": "application/json" },
    }
  );

export const supabaseAdmin = isSupabaseAdminConfigured
  ? createClient(supabaseUrl!, serviceRoleKey!)
  : createClient("https://placeholder.invalid", "placeholder-service-key", {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: unconfiguredFetch },
    });