
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getToken(request: Request) {
  const header = request.headers.get("authorization");
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

async function authorizeAdmin(request: Request) {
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
    console.error("COUPON ADMIN AUTH ERROR:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });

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

function parseCoupon(body: Record<string, unknown>) {
  const code =
    typeof body.code === "string"
      ? body.code.trim().toUpperCase()
      : "";

  const discountType = body.discount_type;
  const discountValue = Number(body.discount_value);
  const minOrderAmount = Number(body.min_order_amount ?? 0);

  const maxDiscount =
    body.max_discount === "" ||
    body.max_discount === null ||
    body.max_discount === undefined
      ? null
      : Number(body.max_discount);

  const usageLimit =
    body.usage_limit === "" ||
    body.usage_limit === null ||
    body.usage_limit === undefined
      ? null
      : Number(body.usage_limit);

  const startsAt =
    typeof body.starts_at === "string" && body.starts_at
      ? body.starts_at
      : new Date().toISOString();

  const expiresAt =
    typeof body.expires_at === "string" && body.expires_at
      ? body.expires_at
      : null;

  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    return {
      error:
        "Coupon code must be 3–40 characters: letters, numbers, _ or -.",
    };
  }

  if (discountType !== "percentage" && discountType !== "fixed") {
    return { error: "Choose percentage or fixed discount." };
  }

  if (
    !Number.isFinite(discountValue) ||
    discountValue <= 0 ||
    (discountType === "percentage" && discountValue > 100)
  ) {
    return {
      error:
        discountType === "percentage"
          ? "Percentage discount must be between 1 and 100."
          : "Fixed discount must be greater than zero.",
    };
  }

  if (!Number.isFinite(minOrderAmount) || minOrderAmount < 0) {
    return { error: "Minimum order amount cannot be negative." };
  }

  if (
    maxDiscount !== null &&
    (!Number.isFinite(maxDiscount) || maxDiscount <= 0)
  ) {
    return { error: "Maximum discount must be greater than zero." };
  }

  if (
    usageLimit !== null &&
    (!Number.isInteger(usageLimit) || usageLimit < 1)
  ) {
    return {
      error: "Usage limit must be a whole number of at least 1.",
    };
  }

  if (
    Number.isNaN(Date.parse(startsAt)) ||
    (expiresAt !== null && Number.isNaN(Date.parse(expiresAt)))
  ) {
    return { error: "Enter valid coupon dates." };
  }

  if (expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) {
    return { error: "Expiry date must be after the start date." };
  }

  return {
    value: {
      code,
      discount_type: discountType,
      discount_value: discountValue,
      min_order_amount: minOrderAmount,
      max_discount: maxDiscount,
      usage_limit: usageLimit,
      starts_at: startsAt,
      expires_at: expiresAt,
      is_active: body.is_active !== false,
      updated_at: new Date().toISOString(),
    },
  };
}

// GET: Admin కూపన్లన్నింటినీ చూడటానికి
export async function GET(request: Request) {
  console.log("COUPONS GET ROUTE HIT");

  try {
    const auth = await authorizeAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("COUPONS GET ERROR:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });

      return NextResponse.json(
        {
          success: false,
          error: "Unable to load coupons.",
          diagnostic: {
            code: error.code ?? null,
            message: error.message,
            details: error.details ?? null,
            hint: error.hint ?? null,
          },
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      coupons: data || [],
    });
  } catch (error) {
    console.error("COUPONS GET ERROR:", error);

    return NextResponse.json(
      { success: false, error: "Coupon service unavailable." },
      { status: 500 }
    );
  }
}

// POST: కొత్త కూపన్ సృష్టించడానికి
export async function POST(request: Request) {
  try {
    const auth = await authorizeAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = await request.json();
    const parsed = parseCoupon(body);

    if ("error" in parsed) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .insert(parsed.value)
      .select("*")
      .single();

    if (error) {
      console.error("COUPONS CREATE ERROR:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });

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

// PATCH: కూపన్ వివరాలు మార్చడానికి లేదా ఆన్/ఆఫ్ చేయడానికి
export async function PATCH(request: Request) {
  try {
    const auth = await authorizeAdmin(request);

    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = await request.json();
    const id = typeof body.id === "string" ? body.id : "";

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Coupon ID is required." },
        { status: 400 }
      );
    }

    let updateData: Record<string, unknown>;

    if (
      typeof body.is_active === "boolean" &&
      Object.keys(body).every(
        (key) => key === "id" || key === "is_active"
      )
    ) {
      updateData = {
        is_active: body.is_active,
        updated_at: new Date().toISOString(),
      };
    } else {
      const parsed = parseCoupon(body);

      if ("error" in parsed) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 }
        );
      }

      updateData = parsed.value;
    }

    const { data, error } = await supabaseAdmin
      .from("sf_coupons")
      .update(updateData)
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) {
      console.error("COUPONS UPDATE ERROR:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });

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
