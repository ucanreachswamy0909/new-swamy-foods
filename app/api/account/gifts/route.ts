import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  isMissingTableOrColumnError,
  validateGiftProfileInput,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  const [profilesRes, ordersRes] = await Promise.all([
    supabaseAdmin
      .from("sf_customer_gift_profiles")
      .select("*")
      .eq("user_id", verified.user.id)
      .order("updated_at", { ascending: false }),
    supabaseAdmin
      .from("orders")
      .select(
        "id,created_at,total_amount,order_status,payment_status,customer_name,customer_city,customer_state,customer_pincode,shipping_details,items"
      )
      .eq("user_id", verified.user.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const migrationPending = isMissingTableOrColumnError(profilesRes.error);
  const recipients =
    !profilesRes.error && Array.isArray(profilesRes.data) ? profilesRes.data : [];

  const giftOrders = (
    !ordersRes.error && Array.isArray(ordersRes.data)
      ? (ordersRes.data as Array<Record<string, unknown>>)
      : []
  ).filter((order) => {
    const details =
      order.shipping_details && typeof order.shipping_details === "object"
        ? (order.shipping_details as Record<string, unknown>)
        : {};
    if (String(details.packaging_type || "").toLowerCase() === "gift") return true;
    const items = Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [];
    return items.some((i) => String(i.packaging || "").toLowerCase() === "gift");
  });

  return NextResponse.json(
    {
      success: true,
      recipients,
      giftOrders,
      migrationPending,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const validation = validateGiftProfileInput(body);
    if (!validation.ok) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from("sf_customer_gift_profiles")
      .insert({
        user_id: verified.user.id,
        label: validation.label,
        recipient_name: validation.recipient_name,
        recipient_mobile: validation.recipient_mobile,
        address: validation.address,
        city: validation.city,
        state: validation.state,
        pincode: validation.pincode,
        default_gift_message: validation.default_gift_message,
        preferred_packaging: validation.preferred_packaging,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      if (isMissingTableOrColumnError(error)) {
        return NextResponse.json(
          {
            success: false,
            migrationPending: true,
            error: "Gift recipients table is not installed yet. Apply the Customer Hub SQL migration.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ success: false, error: "Could not save gift recipient." }, { status: 503 });
    }

    return NextResponse.json({ success: true, recipient: data }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid gift recipient payload." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json({ success: false, error: "Recipient ID is required." }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("sf_customer_gift_profiles")
      .delete()
      .eq("id", id)
      .eq("user_id", verified.user.id);

    if (error) {
      return NextResponse.json({ success: false, error: "Could not remove gift recipient." }, { status: 503 });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  }
}
