import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isIP } from "node:net";
import { getVerifiedUser } from "@/lib/sf-admin-auth";

const allowed = new Set(["login_success", "login_failed", "logout", "page_view", "product_view", "search", "add_to_cart", "buy_now"]);

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const eventType = String(body?.event_type || "");
    if (!allowed.has(eventType)) return NextResponse.json({ success: false, error: "Unsupported event" }, { status: 400 });

    const verified = await getVerifiedUser(request);
    const userId = verified.user?.id ?? null;
    const forwardedRaw = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
    const forwarded = isIP(forwardedRaw) ? forwardedRaw : null;
    const userAgent = request.headers.get("user-agent") || null;
    const details = body?.details && typeof body.details === "object" ? body.details : {};

    if (["product_view", "search", "add_to_cart", "buy_now"].includes(eventType)) {
      const { error: productError } = await supabaseAdmin.from("sf_product_events").insert({
        user_id: userId,
        event_type: eventType === "product_view" ? "view" : eventType,
        product_id: typeof body.product_id === "string" ? body.product_id.slice(0, 200) : null,
        product_name: typeof body.product_name === "string" ? body.product_name.slice(0, 200) : null,
        search_term: typeof body.search_term === "string" ? body.search_term.slice(0, 200) : null,
        route: typeof body.route === "string" ? body.route.slice(0, 300) : null
      });
      if (productError) {
        console.error("Product analytics insert failed:", productError.message);
        return NextResponse.json({ success: false, error: "Product analytics storage is not configured. Apply database migration." }, { status: 503 });
      }
    }

    const { error } = await supabaseAdmin.from("sf_audit_events").insert({
      user_id: userId,
      event_type: eventType,
      route: typeof body.route === "string" ? body.route.slice(0, 300) : null,
      details,
      ip_address: forwarded,
      user_agent: userAgent,
      latitude: body.location_consent === true && Number.isFinite(body.latitude) ? body.latitude : null,
      longitude: body.location_consent === true && Number.isFinite(body.longitude) ? body.longitude : null,
      location_consent: body.location_consent === true
    });
    if (error) {
      console.error("Analytics insert failed:", error.message);
      return NextResponse.json({ success: false, error: "Analytics storage is not configured. Apply database migration." }, { status: 503 });
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid analytics event" }, { status: 400 });
  }
}
