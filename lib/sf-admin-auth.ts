import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { parseDbRole, type SfRole } from "@/lib/auth-helpers";

export type { SfRole };

export type SfProfile = {
  user_id: string;
  role: SfRole;
  is_active: boolean;
  full_name: string | null;
  business_name: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

function maskUserId(userId: string | null | undefined): string {
  if (!userId) return "unknown";
  return userId.length > 12
    ? `${userId.slice(0, 8)}...${userId.slice(-4)}`
    : userId;
}

export async function getVerifiedUser(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return {
      user: null,
      error: "Database service is not configured.",
      status: 503,
    } as const;
  }

  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7).trim()
    : "";

  if (!token) {
    return {
      user: null,
      error: "Missing login token",
      status: 401,
    } as const;
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) {
    console.warn("[SF ADMIN AUTH] Token verification failed:", {
      message: error?.message ?? "No user returned",
      status: error?.status ?? null,
    });

    return {
      user: null,
      error: "Invalid or expired login",
      status: 401,
    } as const;
  }

  return {
    user: data.user,
    error: null,
    status: 200,
  } as const;
}

export async function getRole(userId: string): Promise<SfProfile | null> {
  if (!isSupabaseAdminConfigured) {
    return null;
  }

  const { data, error } = await supabaseAdmin
    .from("sf_profiles")
    .select("user_id,full_name,role,business_name,is_active,created_at,updated_at")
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
    console.warn("[SF ADMIN AUTH] Profile not found:", maskUserId(userId));
    return null;
  }

  const parsedRole = parseDbRole(data.role);
  if (!parsedRole) {
    console.warn("[SF ADMIN AUTH] Unrecognized role:", {
      user_id: maskUserId(userId),
    });
    return null;
  }

  if (data.is_active !== true) {
    console.warn("[SF ADMIN AUTH] Account is not active:", maskUserId(userId));
    return null;
  }

  return {
    user_id: String(data.user_id),
    role: parsedRole,
    is_active: true,
    full_name: typeof data.full_name === "string" ? data.full_name : null,
    business_name:
      typeof data.business_name === "string" ? data.business_name : null,
    created_at: typeof data.created_at === "string" ? data.created_at : null,
    updated_at: typeof data.updated_at === "string" ? data.updated_at : null,
  };
}

export async function requireAdmin(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return {
      user: null,
      profile: null,
      error: "Database service is not configured.",
      status: 503,
    } as const;
  }

  const verified = await getVerifiedUser(request);

  if (!verified.user) {
    return {
      user: null,
      profile: null,
      error: verified.error || "Unauthorized",
      status: verified.status,
    } as const;
  }

  const profile = await getRole(verified.user.id);

  if (!profile) {
    console.warn("[SF ADMIN AUTH] Admin denied: profile unavailable or inactive", {
      user_id: maskUserId(verified.user.id),
    });

    return {
      user: null,
      profile: null,
      error: "Admin profile not found or inactive",
      status: 403,
    } as const;
  }

  if (profile.role !== "admin") {
    console.warn("[SF ADMIN AUTH] Admin denied: incorrect role", {
      user_id: maskUserId(verified.user.id),
      role: profile.role,
    });

    return {
      user: null,
      profile: null,
      error: "Admin permission required",
      status: 403,
    } as const;
  }

  return {
    user: verified.user,
    profile,
    error: null,
    status: 200,
  } as const;
}

export async function requireBusinessPartner(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return {
      user: null,
      profile: null,
      error: "Database service is not configured.",
      status: 503,
    } as const;
  }

  const verified = await getVerifiedUser(request);

  if (!verified.user) {
    return {
      user: null,
      profile: null,
      error: verified.error || "Unauthorized",
      status: verified.status,
    } as const;
  }

  const profile = await getRole(verified.user.id);

  if (!profile) {
    console.warn(
      "[SF ADMIN AUTH] Partner denied: profile unavailable or inactive",
      {
        user_id: maskUserId(verified.user.id),
      }
    );

    return {
      user: null,
      profile: null,
      error: "Business partner profile not found or inactive",
      status: 403,
    } as const;
  }

  if (profile.role !== "business_partner") {
    console.warn("[SF ADMIN AUTH] Partner denied: incorrect role", {
      user_id: maskUserId(verified.user.id),
      role: profile.role,
    });

    return {
      user: null,
      profile: null,
      error: "Business partner permission required",
      status: 403,
    } as const;
  }

  return {
    user: verified.user,
    profile,
    error: null,
    status: 200,
  } as const;
}

export type ApprovedPartnerRecord = {
  id: string;
  user_id: string;
  business_name: string | null;
  status: string;
  allow_login: boolean;
  allow_product_submission: boolean;
  allow_product_sales: boolean;
  allow_settlements: boolean;
  commission_rate_pct: number | null;
  pricing_model: string | null;
};

function isMissingPartnerTableError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (msg.includes("does not exist") && msg.includes("relation")) ||
    msg.includes("could not find the table")
  );
}

/**
 * Fail-closed verification of a Business Partner's `sf_partners` record.
 * - Requires `status === "approved"` and `allow_login !== false`.
 * - Fails CLOSED if the `sf_partners` row is missing or the query fails.
 * - Optionally enforces `allow_product_submission` and `allow_product_sales`.
 */
export async function verifyApprovedPartnerRecord(
  userId: string,
  options?: {
    requireProductSubmission?: boolean;
    requireProductSales?: boolean;
  }
): Promise<
  | {
      ok: true;
      partner: ApprovedPartnerRecord;
      error: null;
      status: 200;
      partnerStatus: "approved";
    }
  | {
      ok: false;
      partner: null;
      error: string;
      status: 403 | 503;
      partnerStatus: string | null;
    }
> {
  if (!isSupabaseAdminConfigured) {
    return {
      ok: false,
      partner: null,
      error: "Database service is not configured.",
      status: 503,
      partnerStatus: null,
    };
  }

  const { data: partnerRec, error: partnerErr } = await supabaseAdmin
    .from("sf_partners")
    .select(
      "id, user_id, business_name, status, allow_login, allow_product_submission, allow_product_sales, allow_settlements, commission_rate_pct, pricing_model"
    )
    .eq("user_id", userId)
    .maybeSingle();

  if (partnerErr) {
    if (isMissingPartnerTableError(partnerErr)) {
      return {
        ok: false,
        partner: null,
        error: "Business Partner directory is temporarily unavailable.",
        status: 503,
        partnerStatus: null,
      };
    }
    console.error("[SF ADMIN AUTH] Partner record lookup failed:", {
      user_id: maskUserId(userId),
      code: partnerErr.code,
    });
    return {
      ok: false,
      partner: null,
      error: "Unable to verify Business Partner account status.",
      status: 503,
      partnerStatus: null,
    };
  }

  if (!partnerRec) {
    return {
      ok: false,
      partner: null,
      error:
        "Business Partner account record not found or not yet approved. Please contact Swamy Foods support.",
      status: 403,
      partnerStatus: "missing",
    };
  }

  const pStatus = String(partnerRec.status || "").trim().toLowerCase();
  if (partnerRec.allow_login === false || ["suspended", "terminated", "rejected"].includes(pStatus)) {
    return {
      ok: false,
      partner: null,
      error:
        pStatus === "terminated"
          ? "Your Business Partner account has been terminated."
          : pStatus === "rejected"
            ? "Your Business Partner application was not approved."
            : "Your Business Partner account is currently suspended or login is disabled.",
      status: 403,
      partnerStatus: pStatus || "suspended",
    };
  }

  if (pStatus !== "approved") {
    return {
      ok: false,
      partner: null,
      error:
        pStatus === "correction_required"
          ? "Your Business Partner account requires document corrections before portal access is enabled."
          : "Your Business Partner account is pending Admin approval.",
      status: 403,
      partnerStatus: pStatus || "pending_approval",
    };
  }

  if (options?.requireProductSubmission && partnerRec.allow_product_submission === false) {
    return {
      ok: false,
      partner: null,
      error: "Product submission is currently disabled for your Business Partner account.",
      status: 403,
      partnerStatus: pStatus,
    };
  }

  if (options?.requireProductSales && partnerRec.allow_product_sales === false) {
    return {
      ok: false,
      partner: null,
      error: "Product sales are currently disabled for your Business Partner account.",
      status: 403,
      partnerStatus: pStatus,
    };
  }

  return {
    ok: true,
    partner: {
      id: String(partnerRec.id),
      user_id: String(partnerRec.user_id),
      business_name:
        typeof partnerRec.business_name === "string" ? partnerRec.business_name : null,
      status: pStatus,
      allow_login: partnerRec.allow_login !== false,
      allow_product_submission: partnerRec.allow_product_submission !== false,
      allow_product_sales: partnerRec.allow_product_sales !== false,
      allow_settlements: partnerRec.allow_settlements !== false,
      commission_rate_pct:
        partnerRec.commission_rate_pct != null &&
        Number.isFinite(Number(partnerRec.commission_rate_pct))
          ? Number(partnerRec.commission_rate_pct)
          : null,
      pricing_model:
        typeof partnerRec.pricing_model === "string" ? partnerRec.pricing_model : null,
    },
    error: null,
    status: 200,
    partnerStatus: "approved",
  };
}

/**
 * Full fail-closed Business Partner guard:
 * 1) Verifies Supabase JWT
 * 2) Verifies `sf_profiles` (`role === "business_partner"` & `is_active === true`)
 * 3) Verifies `sf_partners` (`status === "approved"` & `allow_login !== false` + optional capability flags)
 */
export async function requireApprovedBusinessPartner(
  request: Request,
  options?: {
    requireProductSubmission?: boolean;
    requireProductSales?: boolean;
  }
) {
  if (!isSupabaseAdminConfigured) {
    return {
      user: null,
      profile: null,
      partner: null,
      error: "Database service is not configured.",
      status: 503,
      partnerStatus: null as string | null,
    } as const;
  }

  const baseAuth = await requireBusinessPartner(request);
  if (!baseAuth.user || !baseAuth.profile) {
    return {
      user: null,
      profile: null,
      partner: null,
      error: baseAuth.error,
      status: baseAuth.status,
      partnerStatus: null as string | null,
    } as const;
  }

  const check = await verifyApprovedPartnerRecord(baseAuth.user.id, options);
  if (!check.ok) {
    return {
      user: null,
      profile: null,
      partner: null,
      error: check.error,
      status: check.status,
      partnerStatus: check.partnerStatus,
    } as const;
  }

  return {
    user: baseAuth.user,
    profile: baseAuth.profile,
    partner: check.partner,
    error: null,
    status: 200,
    partnerStatus: "approved" as const,
  } as const;
}

