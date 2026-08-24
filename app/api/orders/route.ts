import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

// =====================================================
// GET — LOAD ALL ORDERS
// =====================================================

export async function GET() {
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("GET ORDERS ERROR =", error);

      return NextResponse.json(
        {
          success: false,
          error: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      orders: data ?? [],
    });
  } catch (error: any) {
    console.error("GET ORDERS API ERROR =", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          "Failed to load orders",
      },
      { status: 500 }
    );
  }
}

// =====================================================
// POST — SAVE NEW ORDER
// =====================================================

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      amount,
      customer_name,
      customer_mobile,
      address,
      city,
      state,
      pincode,
      items,
    } = body;

    // PAYMENT CHECK
    if (!razorpay_payment_id) {
      return NextResponse.json(
        {
          success: false,
          error: "Razorpay payment ID missing",
        },
        { status: 400 }
      );
    }

    // CUSTOMER CHECK
    if (
      !customer_name ||
      !customer_mobile ||
      !address ||
      !city ||
      !state ||
      !pincode
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Delivery details are missing",
        },
        { status: 400 }
      );
    }

    // ITEMS CHECK
    if (
      !Array.isArray(items) ||
      items.length === 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Order items are missing",
        },
        { status: 400 }
      );
    }

    // AMOUNT CHECK
    const totalAmount = Number(amount);

    if (
      !Number.isFinite(totalAmount) ||
      totalAmount <= 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid order amount",
        },
        { status: 400 }
      );
    }

    // SAVE
    const { data, error } =
      await supabaseAdmin
        .from("orders")
        .insert({
          customer_name,
          customer_mobile,

          customer_address: address,
          customer_city: city,
          customer_state: state,
          customer_pincode: pincode,

          items,

          total_amount: totalAmount,

          razorpay_order_id:
            razorpay_order_id ?? null,

          razorpay_payment_id,

          razorpay_signature:
            razorpay_signature ?? null,

          payment_status: "paid",

          order_status: "confirmed",
        })
        .select()
        .single();

    if (error) {
      console.error(
        "SUPABASE ORDER ERROR =",
        error
      );

      return NextResponse.json(
        {
          success: false,
          error: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Order saved successfully",
      order: data,
    });
  } catch (error: any) {
    console.error(
      "ORDER API ERROR =",
      error
    );

    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          "Order saving failed",
      },
      { status: 500 }
    );
  }
}

// =====================================================
// PATCH — UPDATE ORDER STATUS
// =====================================================

export async function PATCH(request: Request) {
  try {
    const body = await request.json();

    const {
      order_id,
      order_status,
    } = body;

    const allowedStatuses = [
      "confirmed",
      "processing",
      "shipped",
      "delivered",
      "cancelled",
    ];

    if (!order_id) {
      return NextResponse.json(
        {
          success: false,
          error: "Order ID is missing",
        },
        { status: 400 }
      );
    }

    if (
      !allowedStatuses.includes(
        order_status
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid order status",
        },
        { status: 400 }
      );
    }

    const { data, error } =
      await supabaseAdmin
        .from("orders")
        .update({
          order_status,
        })
        .eq("id", order_id)
        .select()
        .single();

    if (error) {
      console.error(
        "UPDATE ORDER ERROR =",
        error
      );

      return NextResponse.json(
        {
          success: false,
          error: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message:
        "Order status updated successfully",
      order: data,
    });
  } catch (error: any) {
    console.error(
      "PATCH ORDER ERROR =",
      error
    );

    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          "Failed to update order",
      },
      { status: 500 }
    );
  }
}