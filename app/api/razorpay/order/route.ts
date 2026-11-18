import { NextResponse } from "next/server";
import Razorpay from "razorpay";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CartItem = {
  id: string;
  quantity?: number;
};

type Coupon = {
  id: string;
  code: string;
  discount_type: string;
  discount_value: number | string;
  min_order_amount: number | string;
  max_discount: number | string | null;
  usage_limit: number | null;
  usage_count: number;
  starts_at: string;
  expires_at: string | null;
  is_active: boolean;
};

type ProductSnapshot = {
  id: string;
  name: string;
  price: number;
  quantity: number;
  image_url?: string | null;
};

function client() {
  const key_id = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_id || !key_secret) {
    throw new Error("Razorpay keys are not configured.");
  }

  return new Razorpay({ key_id, key_secret });
}

function money(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function calculateCart(items: CartItem[]) {
  if (items.length === 0 || items.length > 50) {
    throw new Error("Cart items are required.");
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
      throw new Error("Cart contains an invalid product or quantity.");
    }

    const combined = (quantities.get(id) || 0) + quantity;

    if (combined > 99) {
      throw new Error("Total quantity for a product cannot exceed 99.");
    }

    quantities.set(id, combined);
  }

  const ids = [...quantities.keys()];

  const { data: products, error } = await supabaseAdmin
    .from("products")
    .select(
      "id,name,price,stock,is_active,sf_accepting_orders,sf_out_of_stock,image_url,deleted_at"
    )
    .in("id", ids);

  if (error || !products || products.length !== ids.length) {
    console.error("Cart product lookup failed:", error?.message);

    throw new Error(
      "Some products are unavailable. Please refresh your cart."
    );
  }

  let subtotal = 0;
  const snapshots: ProductSnapshot[] = [];

  for (const id of ids) {
    const product = products.find((item) => String(item.id) === id);
    const quantity = quantities.get(id) || 1;

    if (
      !product ||
      product.deleted_at !== null ||
      product.is_active === false ||
      product.sf_accepting_orders === false ||
      product.sf_out_of_stock === true ||
      Number(product.stock) === 0
    ) {
      throw new Error(
        `${product?.name || "A product"} is unavailable.`
      );
    }

    if (
      product.stock !== null &&
      product.stock !== undefined &&
      Number(product.stock) < quantity
    ) {
      throw new Error(`Not enough stock for ${product.name}.`);
    }

    const price = Number(product.price);

    if (!Number.isFinite(price) || price <= 0) {
      throw new Error(`Invalid price for ${product.name}.`);
    }

    subtotal += price * quantity;

    snapshots.push({
      id: product.id,
      name: product.name,
      price,
      quantity,
      image_url: product.image_url || null,
    });
  }

  subtotal = money(subtotal);

  if (
    !Number.isFinite(subtotal) ||
    subtotal <= 0 ||
    subtotal > 10000000
  ) {
    throw new Error("Invalid cart total.");
  }

  return { subtotal, snapshots };
}

async function calculateCoupon(
  couponCode: string,
  subtotal: number
) {
  const normalizedCode = couponCode.trim().toUpperCase();

  if (!normalizedCode) {
    return {
      couponCode: null as string | null,
      discount: 0,
      payable: subtotal,
    };
  }

  const { data, error } = await supabaseAdmin
    .from("sf_coupons")
    .select(
      "id,code,discount_type,discount_value,min_order_amount,max_discount,usage_limit,usage_count,starts_at,expires_at,is_active"
    )
    .ilike("code", normalizedCode)
    .limit(2);

  if (error) {
    console.error("Coupon lookup failed:", error.message);
    throw new Error("Unable to verify coupon right now.");
  }

  if (!data || data.length !== 1) {
    throw new Error(
      data && data.length > 1
        ? "Duplicate coupon codes need to be corrected by the administrator."
        : "Invalid coupon code."
    );
  }

  const coupon = data[0] as Coupon;
  const now = Date.now();

  if (
    coupon.is_active !== true ||
    new Date(coupon.starts_at).getTime() > now ||
    (coupon.expires_at &&
      new Date(coupon.expires_at).getTime() <= now)
  ) {
    throw new Error("This coupon is not currently active.");
  }

  if (
    coupon.usage_limit !== null &&
    Number(coupon.usage_count) >= Number(coupon.usage_limit)
  ) {
    throw new Error("This coupon has reached its usage limit.");
  }

  if (subtotal < Number(coupon.min_order_amount)) {
    throw new Error(
      `Minimum order amount for this coupon is ₹${Number(
        coupon.min_order_amount
      ).toLocaleString("en-IN")}.`
    );
  }

  const value = Number(coupon.discount_value);

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Coupon discount configuration is invalid.");
  }

  let discount = 0;

  if (coupon.discount_type.toLowerCase() === "percentage") {
    if (value > 100) {
      throw new Error("Coupon percentage is invalid.");
    }

    discount = money((subtotal * value) / 100);

    if (coupon.max_discount !== null) {
      const maximum = Number(coupon.max_discount);

      if (!Number.isFinite(maximum) || maximum < 0) {
        throw new Error("Coupon maximum discount is invalid.");
      }

      discount = Math.min(discount, maximum);
    }
  } else if (
    ["fixed", "flat"].includes(coupon.discount_type.toLowerCase())
  ) {
    discount = Math.min(subtotal, money(value));

    if (coupon.max_discount !== null) {
      const maximum = Number(coupon.max_discount);

      if (!Number.isFinite(maximum) || maximum < 0) {
        throw new Error("Coupon maximum discount is invalid.");
      }

      discount = Math.min(discount, maximum);
    }
  } else {
    throw new Error("This coupon uses an unsupported discount type.");
  }

  discount = money(discount);
  const payable = money(subtotal - discount);

  if (payable <= 0) {
    throw new Error("Final payable amount must be greater than zero.");
  }

  return {
    couponCode: coupon.code,
    discount,
    payable,
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const items: CartItem[] = Array.isArray(body.items)
      ? body.items
      : [];

    const { subtotal, snapshots } = await calculateCart(items);

    const couponCode =
      typeof body.couponCode === "string"
        ? body.couponCode
        : "";

    const coupon = await calculateCoupon(couponCode, subtotal);

    // Used by the Checkout page to check a coupon before payment.
    // This action does not create a Razorpay order.
    if (body.action === "validate_coupon") {
      return NextResponse.json({
        success: true,
        subtotal,
        discount: coupon.discount,
        payableTotal: coupon.payable,
        couponCode: coupon.couponCode,
      });
    }

    const razorpay = client();

    const order = await razorpay.orders.create({
      amount: Math.round(coupon.payable * 100),
      currency: "INR",
      receipt: `swamy_${Date.now()}`,
      notes: {
        item_count: String(snapshots.length),
        source: "swamyfoods.co.in",
        subtotal: String(subtotal),
        discount: String(coupon.discount),
        coupon_code: coupon.couponCode || "",
      },
    });

    return NextResponse.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      serverTotal: subtotal,
      subtotal,
      discount: coupon.discount,
      payableTotal: coupon.payable,
      couponCode: coupon.couponCode,
      items: snapshots,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unable to create payment order.";

    console.error("RAZORPAY ORDER ERROR:", message);

    const clientErrors = [
      "Cart items are required.",
      "Cart contains an invalid product or quantity.",
      "Total quantity for a product cannot exceed 99.",
      "Some products are unavailable. Please refresh your cart.",
      "is unavailable.",
      "Not enough stock for",
      "Invalid price for",
      "Invalid cart total.",
      "Invalid coupon code.",
      "Duplicate coupon codes need to be corrected by the administrator.",
      "Unable to verify coupon right now.",
      "This coupon is not currently active.",
      "This coupon has reached its usage limit.",
      "Minimum order amount for this coupon is",
      "Coupon discount configuration is invalid.",
      "Coupon percentage is invalid.",
      "Coupon maximum discount is invalid.",
      "This coupon uses an unsupported discount type.",
      "Final payable amount must be greater than zero.",
    ];

    const isClientError = clientErrors.some((prefix) =>
      message.startsWith(prefix)
    );

    return NextResponse.json(
      {
        success: false,
        error: isClientError
          ? message
          : "Unable to create a payment order. Check payment configuration.",
      },
      { status: isClientError ? 400 : 503 }
    );
  }
}
