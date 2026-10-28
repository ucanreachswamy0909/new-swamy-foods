import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function validSignature(
  orderId: string,
  paymentId: string,
  signature: string
) {
  const secret = process.env.RAZORPAY_KEY_SECRET;

  if (!secret || !orderId || !paymentId || !signature) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const suppliedBuffer = Buffer.from(signature, "utf8");

  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

function getRazorpay() {
  const key_id = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_id || !key_secret) {
    throw new Error("Razorpay keys are not configured.");
  }

  return new Razorpay({ key_id, key_secret });
}

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);

  return match?.[1]?.trim() || null;
}

/**
 * GET /api/orders
 *
 * Signed-in Retail customers receive only their own orders.
 * Active Admin users receive all orders.
 * Requests without a Bearer token retain the existing admin
 * authentication flow.
 */
export async function GET(request: Request) {
  try {
    const token = getBearerToken(request);

    if (token) {
      const {
        data: { user },
        error: userError,
      } = await supabaseAdmin.auth.getUser(token);

      if (userError || !user) {
        return NextResponse.json(
          {
            success: false,
            error: "Your session is invalid. Please sign in again.",
          },
          { status: 401 }
        );
      }

      const { data: profile } = await supabaseAdmin
        .from("sf_profiles")
        .select("role, is_active")
        .eq("user_id", user.id)
        .maybeSingle();

      const isActiveAdmin =
        profile?.role === "admin" &&
        profile?.is_active === true;

      let query = supabaseAdmin
        .from("orders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000);

      if (!isActiveAdmin) {
        query = query.eq("user_id", user.id);
      }

      const { data, error } = await query;

      if (error) {
        console.error("Customer orders fetch failed:", error.message);

        return NextResponse.json(
          {
            success: false,
            error: "Unable to load orders. Please try again.",
          },
          { status: 503 }
        );
      }

      return NextResponse.json({
        success: true,
        orders: data || [],
      });
    }

    // Preserve the existing Admin authentication behavior.
    const auth = await requireAdmin(request);

    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: 403 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) {
      console.error("Admin orders fetch failed:", error.message);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to load orders. Check the orders table schema.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      orders: data || [],
    });
  } catch (error) {
    console.error(
      "Orders GET API failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { success: false, error: "Orders service unavailable." },
      { status: 503 }
    );
  }
}

/**
 * POST /api/orders
 *
 * Requires a valid Supabase session.
 * Verifies the Razorpay payment on the server.
 * Saves the order against the authenticated user.
 * The database function handles the order insert and stock update
 * atomically.
 */
export async function POST(request: Request) {
  try {
    const token = getBearerToken(request);

    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: "Please sign in before placing an order.",
        },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        {
          success: false,
          error: "Your session has expired. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const body = await request.json();

    const orderId = String(body.razorpay_order_id || "");
    const paymentId = String(body.razorpay_payment_id || "");
    const signature = String(body.razorpay_signature || "");

    if (
      !orderId ||
      !paymentId ||
      !signature ||
      !validSignature(orderId, paymentId, signature)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Payment signature verification failed. If money was deducted, contact support before trying again.",
        },
        { status: 400 }
      );
    }

    const razorpay = getRazorpay();

    const [payment, razorpayOrder] = await Promise.all([
      razorpay.payments.fetch(paymentId),
      razorpay.orders.fetch(orderId),
    ]);

    if (
      payment.order_id !== orderId ||
      razorpayOrder.id !== orderId ||
      payment.status !== "captured"
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Payment is not captured or does not match this order. If money was deducted, contact support.",
        },
        { status: 400 }
      );
    }

    if (Number(payment.amount) !== Number(razorpayOrder.amount)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Payment amount mismatch. Contact support before placing another order.",
        },
        { status: 400 }
      );
    }

    const customer_name = String(body.customer_name || "").trim();
    const customer_mobile = String(body.customer_mobile || "").trim();

    const address = String(
      body.address || body.customer_address || ""
    ).trim();

    const city = String(
      body.city || body.customer_city || ""
    ).trim();

    const state = String(
      body.state || body.customer_state || ""
    ).trim();

    const pincode = String(
      body.pincode || body.customer_pincode || ""
    ).trim();

    const items = Array.isArray(body.items) ? body.items : [];

    if (
      !customer_name ||
      !customer_mobile ||
      !address ||
      !city ||
      !state ||
      !pincode ||
      items.length === 0 ||
      items.length > 50
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Delivery details or cart items are missing. If payment was captured, contact support before retrying.",
        },
        { status: 400 }
      );
    }

    if (!/^[0-9]{10}$/.test(customer_mobile)) {
      return NextResponse.json(
        { success: false, error: "Invalid 10-digit mobile number." },
        { status: 400 }
      );
    }

    if (!/^[0-9]{6}$/.test(pincode)) {
      return NextResponse.json(
        { success: false, error: "Invalid 6-digit PIN code." },
        { status: 400 }
      );
    }

    const quantities = new Map<string, number>();

    for (const item of items) {
      const id = String(item?.id || "");
      const quantity = Number(item?.quantity || 1);

      if (
        !id ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 99
      ) {
        return NextResponse.json(
          { success: false, error: "Invalid order items." },
          { status: 400 }
        );
      }

      const combinedQuantity = (quantities.get(id) || 0) + quantity;

      if (combinedQuantity > 99) {
        return NextResponse.json(
          {
            success: false,
            error: "The total quantity for a product cannot exceed 99.",
          },
          { status: 400 }
        );
      }

      quantities.set(id, combinedQuantity);
    }

    const ids = [...quantities.keys()];

    const {
      data: products,
      error: productError,
    } = await supabaseAdmin
      .from("products")
      .select("id,name,price,image_url")
      .in("id", ids);

    if (
      productError ||
      !products ||
      products.length !== ids.length
    ) {
      console.error(
        "Order product verification failed:",
        productError?.message
      );

      return NextResponse.json(
        {
          success: false,
          error:
            "Order products could not be verified. If payment was captured, contact support before retrying.",
        },
        { status: 503 }
      );
    }

    const canonicalItems = ids.map((id) => {
      const product = products.find(
        (item) => String(item.id) === id
      );

      if (!product) {
        throw new Error("A cart product could not be verified.");
      }

      const price = Number(product.price);

      if (!Number.isFinite(price) || price <= 0) {
        throw new Error(`Invalid product price for ${product.name}.`);
      }

      return {
        id: product.id,
        name: product.name,
        price,
        quantity: quantities.get(id) || 1,
        image_url: product.image_url || null,
      };
    });

    const calculatedSubtotal = Math.round(
      canonicalItems.reduce(
        (sum, item) => sum + item.price * item.quantity,
        0
      ) * 100
    ) / 100;

    // These notes were written by our server when the Razorpay order
    // was created. Do not trust subtotal/discount values sent by the browser.
    const orderNotes = (razorpayOrder.notes || {}) as Record<string, unknown>;
    const noteSubtotal = Number(orderNotes.subtotal);
    const noteDiscount = Number(orderNotes.discount ?? 0);
    const couponCode = String(orderNotes.coupon_code ?? "")
      .trim()
      .toUpperCase();

    if (
      !Number.isFinite(calculatedSubtotal) ||
      calculatedSubtotal <= 0 ||
      !Number.isFinite(noteSubtotal) ||
      Math.round(noteSubtotal * 100) !== Math.round(calculatedSubtotal * 100) ||
      !Number.isFinite(noteDiscount) ||
      noteDiscount < 0 ||
      Math.round(noteDiscount * 100) > Math.round(calculatedSubtotal * 100)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Order subtotal or discount could not be verified. If payment was captured, do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 409 }
      );
    }

    const discountAmount = Math.round(noteDiscount * 100) / 100;
    const payableTotal = Math.round((calculatedSubtotal - discountAmount) * 100) / 100;

    if (
      payableTotal <= 0 ||
      Math.round(payableTotal * 100) !== Number(razorpayOrder.amount)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Discounted total does not match the verified Razorpay payment. If payment was captured, do not pay again; contact support with Payment ID: " +
            paymentId,
        },
        { status: 409 }
      );
    }

    /*
     * The 15-argument database function revalidates the coupon and
     * atomically saves the order, increments coupon usage, and decrements stock.
     */
    const { data: result, error: rpcError } =
      await supabaseAdmin.rpc(
        "sf_record_paid_order_and_decrement_stock",
        {
          p_customer_name: customer_name,
          p_customer_mobile: customer_mobile,
          p_address: address,
          p_city: city,
          p_state: state,
          p_pincode: pincode,
          p_items: canonicalItems,
          p_total_amount: payableTotal,
          p_razorpay_order_id: orderId,
          p_razorpay_payment_id: paymentId,
          p_razorpay_signature: signature,
          p_user_id: user.id,
          p_subtotal_amount: calculatedSubtotal,
          p_discount_amount: discountAmount,
          p_coupon_code: couponCode || null,
        }
      );

    if (rpcError) {
      console.error(
        "Paid order database transaction failed:",
        rpcError.message
      );

      return NextResponse.json(
        {
          success: false,
          error:
            "Payment was verified, but order saving or stock update failed. Do not pay again. Contact support with Payment ID: " +
            paymentId,
        },
        { status: 503 }
      );
    }

    if (!result || result.success !== true) {
      console.error(
        "Paid order was not recorded:",
        result?.error || "Unknown database error"
      );

      return NextResponse.json(
        {
          success: false,
          error:
            String(result?.error || "Order could not be saved.") +
            " If payment was captured, do not pay again. Contact support with Payment ID: " +
            paymentId,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      message: result.duplicate
        ? "This payment was already recorded. Stock was not decremented again."
        : "Payment verified, order saved, and stock updated.",
      duplicate: Boolean(result.duplicate),
      order: result.order,
      order_id: result.order?.id,
    });
  } catch (error) {
    console.error(
      "Order API failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error:
          "Order verification failed. If money was deducted, do not pay again. Contact support before retrying.",
      },
      { status: 503 }
    );
  }
}

/**
 * PATCH /api/orders
 *
 * Updates an order's status only for a verified, active Admin.
 */
export async function PATCH(request: Request) {
  try {
    const token = getBearerToken(request);

    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin login required. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        {
          success: false,
          error: "Your session has expired. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const {
      data: profile,
      error: profileError,
    } = await supabaseAdmin
      .from("sf_profiles")
      .select("role, is_active")
      .eq("user_id", user.id)
      .maybeSingle();

    if (profileError) {
      console.error("Admin profile check failed:", profileError.message);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to verify Admin permission.",
        },
        { status: 503 }
      );
    }

    if (profile?.role !== "admin" || profile?.is_active !== true) {
      return NextResponse.json(
        {
          success: false,
          error: "Admin permission required.",
        },
        { status: 403 }
      );
    }

    const body = await request.json();

    const order_id = String(body.order_id || "").trim();
    const order_status = String(body.order_status || "").trim();

    const allowed = [
      "confirmed",
      "processing",
      "shipped",
      "delivered",
      "cancelled",
    ];

    if (!order_id || !allowed.includes(order_status)) {
      return NextResponse.json(
        {
          success: false,
          error: "Valid order ID and status are required.",
        },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .update({ order_status })
      .eq("id", order_id)
      .select()
      .single();

    if (error || !data) {
      console.error(
        "Order status update failed:",
        error?.message || "Order not found"
      );

      return NextResponse.json(
        {
          success: false,
          error: "Unable to update order status.",
        },
        { status: error ? 503 : 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Order status updated successfully.",
      order: data,
    });
  } catch (error) {
    console.error(
      "Order status update failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error: "Invalid order update. Please try again.",
      },
      { status: 400 }
    );
  }
}