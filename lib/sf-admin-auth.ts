
import { supabaseAdmin } from "@/lib/supabase-admin";

export type SfRole = "admin" | "retail" | "business_partner";

type SfProfile = {
  user_id: string;
  role: SfRole;
  is_active: boolean;
  full_name: string | null;
  business_name: string | null;
};

type VerifiedUserResult =
  | {
      user: NonNullable<
        Awaited<ReturnType<typeof getSupabaseUser>>
      >;
      error: null;
    }
  | {
      user: null;
      error: string;
    };

async function getSupabaseUser(token: string) {
  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) {
    return null;
  }

  return data.user;
}

export async function getVerifiedUser(request: Request) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7).trim()
    : "";

  if (!token) {
    console.error("[SF ADMIN AUTH] Missing Bearer token");

    return {
      user: null,
      error: "Missing login token",
    } as const;
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) {
    console.error("[SF ADMIN AUTH] Token verification failed:", {
      message: error?.message ?? "No user returned",
      status: error?.status ?? null,
    });

    return {
      user: null,
      error: "Invalid or expired login",
    } as const;
  }

  console.log("[SF ADMIN AUTH] Authenticated user:", {
    id: data.user.id,
    email: data.user.email,
  });

  return {
    user: data.user,
    error: null,
  } as const;
}

export async function getRole(
  userId: string
): Promise<SfProfile | null> {
  const { data, error } = await supabaseAdmin
    .from("sf_profiles")
    .select("user_id,role,is_active,full_name,business_name")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("[SF ADMIN AUTH] Profile query failed:", {
      code: error.code,
      message: error.message,
    });

    return null;
  }

  if (!data) {
    console.error("[SF ADMIN AUTH] Profile not found:", userId);
    return null;
  }

  const profile = data as SfProfile;

  console.log("[SF ADMIN AUTH] Profile retrieved:", {
    user_id: profile.user_id,
    role: profile.role,
    is_active: profile.is_active,
  });

  if (profile.is_active !== true) {
    console.error("[SF ADMIN AUTH] Account is not active:", userId);
    return null;
  }

  return profile;
}

export async function requireAdmin(request: Request) {
  const verified = await getVerifiedUser(request);

  if (!verified.user) {
    return {
      user: null,
      error: verified.error || "Unauthorized",
    } as const;
  }

  const profile = await getRole(verified.user.id);

  if (!profile) {
    console.error("[SF ADMIN AUTH] Admin denied: profile unavailable", {
      user_id: verified.user.id,
      email: verified.user.email,
    });

    return {
      user: null,
      error: "Admin profile not found or inactive",
    } as const;
  }

  if (profile.role !== "admin") {
    console.error("[SF ADMIN AUTH] Admin denied: incorrect role", {
      user_id: verified.user.id,
      email: verified.user.email,
      role: profile.role,
    });

    return {
      user: null,
      error: "Admin permission required",
    } as const;
  }

  console.log("[SF ADMIN AUTH] Admin access granted:", {
    user_id: verified.user.id,
    email: verified.user.email,
  });

  return {
    user: verified.user,
    error: null,
  } as const;
}

export async function requireBusinessPartner(request: Request) {
  const verified = await getVerifiedUser(request);

  if (!verified.user) {
    return {
      user: null,
      error: verified.error || "Unauthorized",
    } as const;
  }

  const profile = await getRole(verified.user.id);

  if (!profile) {
    console.error(
      "[SF ADMIN AUTH] Partner denied: profile unavailable",
      {
        user_id: verified.user.id,
        email: verified.user.email,
      }
    );

    return {
      user: null,
      error: "Business partner profile not found or inactive",
    } as const;
  }

  if (profile.role !== "business_partner") {
    console.error("[SF ADMIN AUTH] Partner denied: incorrect role", {
      user_id: verified.user.id,
      email: verified.user.email,
      role: profile.role,
    });

    return {
      user: null,
      error: "Business partner permission required",
    } as const;
  }

  console.log("[SF ADMIN AUTH] Partner access granted:", {
    user_id: verified.user.id,
    email: verified.user.email,
  });

  return {
    user: verified.user,
    error: null,
  } as const;
}
