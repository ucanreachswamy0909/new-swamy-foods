
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CartItem = {
  id?: unknown;
  quantity?: unknown;
};

function money(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const code = String(body.code || "")
      .trim()
      .toUpperCase();

    const items: CartItem[] = Array.isArray(body.items)
      ? body.items
      : [];

    if (!code) {
      return NextResponse.json(
        { success: false, error: "Please enter a coupon code." },
        { status: 400 }
      );
    }

    if (code.length > 100 || items.length === 0 || items.length > 50) {
      return NextResponse.json(
        { success: false, error: "Invalid coupon or cart details." },
        { status: 400 }
      );
    }

    const quantities = new Map<string, number>();

    for (const item of items) {
      const id = String(item?.id || "");
      const quantity = Number(item?.quantity ?? 1);

      if (
        !id ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 99
      ) {
        return NextResponse.json(
          { success: false, error: "Invalid cart product or quantity." },
          { status: 400 }
        );
      }

      const combined = (quantities.get(id) || 0) + quantity;

      if (combined > 99) {
        return NextResponse.json(
          { success: false, error: "Product quantity cannot exceed 99." },
          { status: 400 }
        );
      }

      quantities.set(id, combined);
    }

    const ids = [...quantities.keys()];

    const { data: products, error: productError } = await supabaseAdmin
      .from("products")
      .select("id,name,price,is_active")
      .in("id", ids);

    if (
      productError ||
      !products ||
      products.length !== ids.length
    ) {
      console.error(
        "Coupon validation product lookup failed:",
        productError?.message
      );

      return NextResponse.json(
        {
          success: false,
          error: "Some cart products are unavailable. Refresh your cart.",
        },
        { status: 409 }
      );
    }

    let subtotal = 0;

    for (const id of ids) {
      const product = products.find((p) => String(p.id) === id);
      const quantity = quantities.get(id) || 0;
      const price = Number(product?.price);

      if (
        !product ||
        product.is_active === false ||
        !Number.isFinite(price) ||
        price <= 0
      ) {
        return NextResponse.json(
          {
            success: false,
            error: "A product is unavailable or has an invalid price.",
          },
          { status: 409 }
        );
      }

      subtotal += price * quantity;
    }

    subtotal = money(subtotal);

    if (!Number.isFinite(subtotal) || subtotal <= 0) {
      return NextResponse.json(
        { success: false, error: "Invalid cart total." },
        { status: 400 }
      );
    }

    const { data: coupon, error: couponError } = await supabaseAdmin
      .from("sf_coupons")
      .select(
        "code,discount_type,discount_value,min_order_amount,max_discount,usage_limit,usage_count,starts_at,expires_at,is_active"
      )
      .ilike("code", code)
      .maybeSingle();

    if (couponError) {
      console.error("Coupon lookup failed:", couponError.message);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to verify coupon right now. Please try again.",
        },
        { status: 503 }
      );
    }

    if (!coupon) {
      return NextResponse.json(
        { success: false, error: "Invalid coupon code." },
        { status: 400 }
      );
    }

    const now = Date.now();
    const startsAt = new Date(coupon.starts_at).getTime();
    const expiresAt = coupon.expires_at
      ? new Date(coupon.expires_at).getTime()
      : null;

    if (
      coupon.is_active !== true ||
      !Number.isFinite(startsAt) ||
      startsAt > now ||
      (expiresAt !== null &&
        (!Number.isFinite(expiresAt) || expiresAt <= now))
    ) {
      return NextResponse.json(
        { success: false, error: "This coupon is not currently active." },
        { status: 400 }
      );
    }

    if (
      coupon.usage_limit !== null &&
      Number(coupon.usage_count) >= Number(coupon.usage_limit)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "This coupon has reached its usage limit.",
        },
        { status: 400 }
      );
    }

    if (subtotal < Number(coupon.min_order_amount || 0)) {
      return NextResponse.json(
        {
          success: false,
          error: `Minimum order amount is ₹${Number(
            coupon.min_order_amount
          ).toLocaleString("en-IN")}.`,
        },
        { status: 400 }
      );
    }

    const discountValue = Number(coupon.discount_value);
    let discount = 0;

    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      return NextResponse.json(
        {
          success: false,
          error: "This coupon has an invalid discount configuration.",
        },
        { status: 400 }
      );
    }

    if (coupon.discount_type.toLowerCase() === "percentage") {
      if (discountValue > 100) {
        return NextResponse.json(
          { success: false, error: "Invalid percentage discount." },
          { status: 400 }
        );
      }

      discount = money((subtotal * discountValue) / 100);

      if (coupon.max_discount !== null) {
        const maxDiscount = Number(coupon.max_discount);

        if (!Number.isFinite(maxDiscount) || maxDiscount < 0) {
          return NextResponse.json(
            { success: false, error: "Invalid maximum discount setting." },
            { status: 400 }
          );
        }

        discount = Math.min(discount, maxDiscount);
      }
    } else if (
      ["fixed", "flat"].includes(coupon.discount_type.toLowerCase())
    ) {
      discount = Math.min(subtotal, money(discountValue));

      if (coupon.max_discount !== null) {
        const maxDiscount = Number(coupon.max_discount);

        if (!Number.isFinite(maxDiscount) || maxDiscount < 0) {
          return NextResponse.json(
            { success: false, error: "Invalid maximum discount setting." },
            { status: 400 }
          );
        }

        discount = Math.min(discount, maxDiscount);
      }
    } else {
      return NextResponse.json(
        { success: false, error: "Unsupported coupon discount type." },
        { status: 400 }
      );
    }

    discount = money(discount);

    const total = money(subtotal - discount);

    if (total <= 0) {
      return NextResponse.json(
        {
          success: false,
          error: "The final payable amount must be greater than zero.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      coupon_code: String(coupon.code).toUpperCase(),
      discount_type: coupon.discount_type,
      subtotal,
      discount_amount: discount,
      total,
      message: `Coupon applied! You saved ₹${discount.toLocaleString(
        "en-IN"
      )}.`,
    });
  } catch (error) {
    console.error(
      "Coupon validation API failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { success: false, error: "Unable to validate coupon right now." },
      { status: 503 }
    );
  }
}
