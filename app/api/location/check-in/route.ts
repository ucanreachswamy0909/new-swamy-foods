import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Location storage is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) return NextResponse.json({ success: false, error: verified.error || "Please sign in." }, { status: verified.status });

  const profile = await getRole(verified.user.id);
  if (!profile || profile.role !== "business_partner") {
    return NextResponse.json({ success: false, error: "Only active Business Partner accounts can check in." }, { status: 403 });
  }

  try {
    const body = await request.json();
    if (body?.consent !== true || body?.policy_version !== "2026-10-23-v1") {
      return NextResponse.json({ success: false, error: "Explicit location consent is required." }, { status: 400 });
    }

    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const accuracy = Number(body.accuracy_meters);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180 || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000) {
      return NextResponse.json({ success: false, error: "Location coordinates or accuracy are invalid." }, { status: 400 });
    }

    const { error } = await supabaseAdmin.from("sf_audit_events").insert({
      user_id: verified.user.id,
      event_type: "location_check_in",
      route: "/partner",
      details: {
        action: "one_time_check_in",
        policy_version: "2026-10-23-v1",
        accuracy_meters: Math.round(accuracy),
        source: "browser_geolocation",
        role_at_event: profile.role,
      },
      latitude,
      longitude,
      location_consent: true,
      user_agent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
    });

    if (error) {
      console.error("Location check-in could not be stored:", error.message);
      return NextResponse.json({ success: false, error: "Location storage is not configured. Review database/003_admin_roles_analytics.sql and Supabase permissions." }, { status: 503 });
    }

    return NextResponse.json({ success: true, recorded_at: new Date().toISOString(), accuracy_meters: Math.round(accuracy) }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid location check-in request." }, { status: 400 });
  }
}
