import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { parseAdminOfferInput } from "@/lib/offers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

async function logAdminAudit(
  userId: string,
  eventType: string,
  details: Record<string, unknown>
) {
  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: userId,
      event_type: eventType,
      route: "/api/admin/offers",
      details,
    })
    .then(() => {});
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("sf_offers")
    .select("*")
    .order("priority", { ascending: true })
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({
        success: true,
        offers: [],
        migrationPending: true,
        notice:
          "The sf_offers table is not installed in the database yet. Apply migration 20261123_ecommerce_coupons_offers_refunds_fulfillment.sql.",
      });
    }
    return NextResponse.json(
      { success: false, error: "Unable to load offers." },
      { status: 503 }
    );
  }

  return NextResponse.json({
    success: true,
    offers: data || [],
  });
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const parsed = parseAdminOfferInput(body);
    if ("error" in parsed) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("sf_offers")
      .insert(parsed.value)
      .select("*")
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Offers table (sf_offers) is not installed yet. Run the approved migration first.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to create offer." },
        { status: 503 }
      );
    }

    await logAdminAudit(auth.user.id, "admin_offer_created", {
      offer_id: data.id,
      title: data.title,
    });

    return NextResponse.json({ success: true, offer: data }, { status: 201 });
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid offer payload." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Offer ID is required." },
        { status: 400 }
      );
    }

    let updateData: Record<string, unknown>;
    const keys = Object.keys(body);
    if (
      typeof body.is_active === "boolean" &&
      keys.every((k) => k === "id" || k === "is_active")
    ) {
      updateData = {
        is_active: body.is_active,
        updated_at: new Date().toISOString(),
      };
    } else {
      const parsed = parseAdminOfferInput(body);
      if ("error" in parsed) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 }
        );
      }
      updateData = parsed.value;
    }

    const { data, error } = await supabaseAdmin
      .from("sf_offers")
      .update(updateData)
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json(
        { success: false, error: error ? "Unable to update offer." : "Offer not found." },
        { status: error ? 503 : 404 }
      );
    }

    await logAdminAudit(auth.user.id, "admin_offer_updated", {
      offer_id: data.id,
      title: data.title,
      is_active: data.is_active,
    });

    return NextResponse.json({ success: true, offer: data });
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid offer update payload." },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const url = new URL(request.url);
  const id = String(url.searchParams.get("id") || "").trim();
  if (!id) {
    return NextResponse.json(
      { success: false, error: "Offer ID is required." },
      { status: 400 }
    );
  }

  const { error } = await supabaseAdmin.from("sf_offers").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { success: false, error: "Unable to delete offer." },
      { status: 503 }
    );
  }

  await logAdminAudit(auth.user.id, "admin_offer_deleted", { offer_id: id });
  return NextResponse.json({ success: true, deleted: true });
}
