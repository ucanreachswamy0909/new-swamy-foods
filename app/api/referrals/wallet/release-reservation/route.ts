import { NextRequest, NextResponse } from "next/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  getWalletReservationByRazorpayOrderId,
  releaseWalletReservation,
} from "@/lib/referrals-store";

export async function POST(request: NextRequest) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await getVerifiedUser(request);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Sign in required." },
        { status: auth.status }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      razorpayOrderId?: string;
      reason?: string;
    };

    const razorpayOrderId = String(body.razorpayOrderId || "").trim();
    if (!razorpayOrderId) {
      return NextResponse.json(
        { error: "razorpayOrderId is required." },
        { status: 400 }
      );
    }

    // Strict owner isolation: user can ONLY release their own checkout reservation
    const reservation = await getWalletReservationByRazorpayOrderId(razorpayOrderId);
    if (!reservation) {
      return NextResponse.json({ success: true, released: false });
    }
    if (reservation.user_id !== auth.user.id) {
      return NextResponse.json(
        { error: "You do not have permission to modify this wallet reservation." },
        { status: 403 }
      );
    }

    const result = await releaseWalletReservation({
      razorpayOrderId,
      reason:
        typeof body.reason === "string" && body.reason.trim()
          ? body.reason.trim().slice(0, 120)
          : "Customer cancelled or closed Razorpay checkout",
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error("[API /api/referrals/wallet/release-reservation POST]", err);
    return NextResponse.json(
      { error: "Unable to release reward reservation." },
      { status: 500 }
    );
  }
}
