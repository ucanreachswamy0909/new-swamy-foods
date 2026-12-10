import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  parseAdminCouponInput,
  resolveCouponDisplayName,
} from "@/lib/coupons";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getToken(request: Request) {
  const header = request.headers.get("authorization");
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

function isMissingColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    (msg.includes("column") && msg.includes("does not exist")) ||
    msg.includes("could not find")
  );
}

async function authorizeAdmin(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return {
      ok: false as const,
      status: 503,
      error: "Database service is not configured.",
    };
  }

  const token = getToken(request);

  if (!token) {
    return {
      ok: false as const,
      status: 401,
      error: "Admin login required.",
    };
  }

  const {
    data: { user },
    error: authError,
  } = await supabaseAdmin.auth.getUser(token);

  if (authError || !user) {
    return {
      ok: false as const,
      status: 401,
      error: "Session expired. Please sign in again.",
    };
  }

  const { data: profile, error } = await supabaseAdmin
    .from("sf_profiles")
    .select("role, is_active")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("COUPON ADMIN AUTH ERROR:", error.message);
    return {
      ok: false as const,
      status: 503,
      error: "Unable to verify admin permissions.",
    };
  }

  if (profile?.role !== "admin" || profile.is_active !== true) {
    return {
      ok: false as const,
      status: 403,
      error: "Admin permission required.",
    };
  }

  return { ok: true as const, user };
}

async function logAdminAudit(
  userId: string,
  eventType: string,
  details: Record<string, unknown>
) {
  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: userId,
      event_type: eventType,
      route: "/api/admin/coupons",
      details,
    })
    .then(() => {});
}

// GET /api/admin/coupons — List all coupons with analytics metrics (viewed / applied / redeemed)
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const [{ data, error }, eventsRes, redemptionsRes] = await Promise.all([
      supabaseAdmin
        .from("sf_coupons")
        .select("*")
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("sf_coupon_events")
        .select("coupon_id, event_type")
        .limit(5000),
      supabaseAdmin
        .from("sf_coupon_redemptions")
        .select("coupon_id, discount_amount, status")
        .limit(5000),
    ]);

    if (error) {
      console.error("COUPONS GET ERROR:", error.message);
      return NextResponse.json(
        { success: false, error: "Unable to load coupons." },
        { status: 503 }
      );
    }

    const metricsMap = new Map<
      string,
      { views: number; applies: number; redemptions: number; totalDiscount: number }
    >();

    if (!eventsRes.error && Array.isArray(eventsRes.data)) {
      for (const ev of eventsRes.data) {
        const cid = String(ev.coupon_id || "");
        if (!cid) continue;
        const curr = metricsMap.get(cid) || {
          views: 0,
          applies: 0,
          redemptions: 0,
          totalDiscount: 0,
        };
        if (ev.event_type === "viewed") curr.views += 1;
        if (ev.event_type === "applied") curr.applies += 1;
        metricsMap.set(cid, curr);
      }
    }

    if (!redemptionsRes.error && Array.isArray(redemptionsRes.data)) {
      for (const red of redemptionsRes.data) {
        if (red.status !== "redeemed") continue;
        const cid = String(red.coupon_id || "");
        if (!cid) continue;
        const curr = metricsMap.get(cid) || {
          views: 0,
          applies: 0,
          redemptions: 0,
          totalDiscount: 0,
        };
        curr.redemptions += 1;
        curr.totalDiscount += Number(red.discount_amount || 0);
        metricsMap.set(cid, curr);
      }
    }

    const enriched = (data || []).map((row) => {
      const m = metricsMap.get(String(row.id)) || {
        views: Number(row.view_count || 0),
        applies: Number(row.apply_count || 0),
        redemptions: Number(row.usage_count || 0),
        totalDiscount: 0,
      };
      return {
        ...row,
        display_name: resolveCouponDisplayName({
          code: String(row.code || ""),
          display_name: row.display_name ? String(row.display_name) : null,
        }),
        metrics: {
          views: Math.max(m.views, Number(row.view_count || 0)),
          applies: Math.max(m.applies, Number(row.apply_count || 0)),
          redemptions: Math.max(m.redemptions, Number(row.usage_count || 0)),
          totalDiscount: Math.round(m.totalDiscount * 100) / 100,
        },
      };
    });

    return NextResponse.json({
      success: true,
      coupons: enriched,
    });
  } catch (error) {
    console.error("COUPONS GET ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Coupon service unavailable." },
      { status: 500 }
    );
  }
}

// POST /api/admin/coupons — Create a new coupon (supports all advanced campaign rules)
export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const parsed = parseAdminCouponInput(body);

    if ("error" in parsed) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    let { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .insert(parsed.value)
      .select("*")
      .single();

    // Graceful fallback if extended coupon columns migration has not yet been executed
    if (error && isMissingColumnError(error)) {
      const fallback = await supabaseAdmin
        .from("sf_coupons")
        .insert(parsed.legacyValue)
        .select("*")
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      console.error("COUPONS CREATE ERROR:", error.message);
      if (error.code === "23505") {
        return NextResponse.json(
          { success: false, error: "This coupon code already exists." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to create coupon." },
        { status: 503 }
      );
    }

    await logAdminAudit(auth.user.id, "admin_coupon_created", {
      coupon_id: data.id,
      code: data.code,
      display_name: data.display_name || data.code,
    });

    return NextResponse.json(
      { success: true, coupon: data },
      { status: 201 }
    );
  } catch (error) {
    console.error("COUPONS CREATE ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid coupon request." },
      { status: 400 }
    );
  }
}

// PATCH /api/admin/coupons — Update coupon details, toggle ON/OFF, or archive/restore
export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id.trim() : "";

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Coupon ID is required." },
        { status: 400 }
      );
    }

    let updateData: Record<string, unknown>;
    let legacyFallback: Record<string, unknown> | null = null;

    const keys = Object.keys(body);
    if (
      typeof body.is_active === "boolean" &&
      keys.every((k) => k === "id" || k === "is_active")
    ) {
      updateData = {
        is_active: body.is_active,
        updated_at: new Date().toISOString(),
      };
    } else if (
      typeof body.archived === "boolean" &&
      keys.every((k) => k === "id" || k === "archived")
    ) {
      updateData = {
        is_active: body.archived ? false : true,
        archived_at: body.archived ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      };
      legacyFallback = {
        is_active: body.archived ? false : true,
        updated_at: new Date().toISOString(),
      };
    } else {
      const parsed = parseAdminCouponInput(body);
      if ("error" in parsed) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 }
        );
      }
      updateData = parsed.value;
      legacyFallback = parsed.legacyValue;
    }

    let { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .update(updateData)
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error && isMissingColumnError(error) && legacyFallback) {
      const fallback = await supabaseAdmin
        .from("sf_coupons")
        .update(legacyFallback)
        .eq("id", id)
        .select("*")
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      console.error("COUPONS UPDATE ERROR:", error.message);
      if (error.code === "23505") {
        return NextResponse.json(
          { success: false, error: "This coupon code already exists." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to update coupon." },
        { status: 503 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { success: false, error: "Coupon not found." },
        { status: 404 }
      );
    }

    await logAdminAudit(auth.user.id, "admin_coupon_updated", {
      coupon_id: data.id,
      code: data.code,
      is_active: data.is_active,
    });

    return NextResponse.json({
      success: true,
      coupon: data,
    });
  } catch (error) {
    console.error("COUPONS UPDATE ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid coupon update request." },
      { status: 400 }
    );
  }
}

// DELETE /api/admin/coupons — Soft-archive a coupon (never destroys historical redemption audit data)
export async function DELETE(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await authorizeAdmin(request);
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const url = new URL(request.url);
    const id = String(url.searchParams.get("id") || "").trim();
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Coupon ID is required." },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    let { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .update({
        is_active: false,
        archived_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const fallback = await supabaseAdmin
        .from("sf_coupons")
        .update({ is_active: false, updated_at: nowIso })
        .eq("id", id)
        .select("*")
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    if (error || !data) {
      return NextResponse.json(
        { success: false, error: error ? "Unable to archive coupon." : "Coupon not found." },
        { status: error ? 503 : 404 }
      );
    }

    await logAdminAudit(auth.user.id, "admin_coupon_archived", {
      coupon_id: data.id,
      code: data.code,
    });

    return NextResponse.json({
      success: true,
      archived: true,
      coupon: data,
    });
  } catch (error) {
    console.error("COUPONS ARCHIVE ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Unable to archive coupon." },
      { status: 500 }
    );
  }
}
