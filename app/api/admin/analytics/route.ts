
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export async function GET(request: Request) {
  console.log("[ADMIN ANALYTICS] GET request received");

  try {
    const auth = await requireAdmin(request);

    if (!auth.user) {
      console.error("[ADMIN ANALYTICS] Authorization failed:", auth.error);

      return NextResponse.json(
        {
          success: false,
          error: auth.error || "Admin permission required",
        },
        { status: 403 }
      );
    }

    console.log("[ADMIN ANALYTICS] Admin verified:", {
      userId: auth.user.id,
      email: auth.user.email,
    });

    const since = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000
    ).toISOString();

    const [events, productEvents, profiles, orders] =
      await Promise.all([
        supabaseAdmin
          .from("sf_audit_events")
          .select(
            "id,user_id,event_type,route,ip_address,user_agent,city,region,country,latitude,longitude,location_consent,created_at,details"
          )
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(500),

        supabaseAdmin
          .from("sf_product_events")
          .select(
            "id,user_id,event_type,product_id,product_name,search_term,route,created_at"
          )
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(1000),

        supabaseAdmin
          .from("sf_profiles")
          .select(
            "user_id,full_name,role,business_name,is_active,created_at"
          )
          .order("created_at", { ascending: false })
          .limit(500),

        supabaseAdmin
          .from("orders")
          .select(
            "id,total_amount,order_status,payment_status,created_at"
          )
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);

    const errors = [
      events.error,
      productEvents.error,
      profiles.error,
      orders.error,
    ].filter(Boolean);

    if (errors.length > 0) {
      console.error(
        "[ADMIN ANALYTICS] Database query errors:",
        errors.map((error) => ({
          code: error?.code,
          message: error?.message,
        }))
      );

      return NextResponse.json(
        {
          success: false,
          error:
            "Admin authentication succeeded, but an analytics database query failed. Check the VS Code Terminal.",
        },
        { status: 503 }
      );
    }

    console.log("[ADMIN ANALYTICS] Data loaded successfully:", {
      events: events.data?.length ?? 0,
      productEvents: productEvents.data?.length ?? 0,
      profiles: profiles.data?.length ?? 0,
      orders: orders.data?.length ?? 0,
    });

    return NextResponse.json({
      success: true,
      period_days: 30,
      events: events.data ?? [],
      product_events: productEvents.data ?? [],
      profiles: profiles.data ?? [],
      orders: orders.data ?? [],
    });
  } catch (error) {
    console.error(
      "[ADMIN ANALYTICS] Unexpected server error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error: "Unexpected server error while loading admin dashboard.",
      },
      { status: 500 }
    );
  }
}
