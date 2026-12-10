import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

const unconfiguredFetch: typeof fetch = async () =>
  new Response(
    JSON.stringify({
      message: "Supabase environment variables are not configured.",
    }),
    {
      status: 503,
      headers: { "Content-Type": "application/json" },
    }
  );

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce",
      },
    })
  : createClient("https://placeholder.invalid", "placeholder-key", {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: unconfiguredFetch },
    });