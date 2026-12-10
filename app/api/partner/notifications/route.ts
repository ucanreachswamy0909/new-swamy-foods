import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  getRole,
  getVerifiedUser,
  verifyApprovedPartnerRecord,
} from "@/lib/sf-admin-auth";
import { SELLER_SAFE_NOTIFICATION_COLUMNS } from "@/lib/customer-privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204" ||
    String(error.message || "").toLowerCase().includes("does not exist")
  );
}

async function verifyActivePartnerNotificationAccess(request: Request) {
  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: verified.error || "Sign in required." },
        { status: 401, headers: NO_STORE }
      ),
    };
  }

  const profile = await getRole(verified.user.id);
  if (!profile || !["business_partner", "admin"].includes(profile.role)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, error: "Active Business Partner account required." },
        { status: 403, headers: NO_STORE }
      ),
    };
  }

  if (profile.role !== "admin") {
    const partnerCheck = await verifyApprovedPartnerRecord(verified.user.id);
    if (!partnerCheck.ok) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { success: false, error: partnerCheck.error },
          { status: partnerCheck.status, headers: NO_STORE }
        ),
      };
    }
  }

  return {
    ok: true as const,
    user: verified.user,
    profile,
  };
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await verifyActivePartnerNotificationAccess(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { data, error } = await supabaseAdmin
    .from("sf_partner_notifications")
    .select(SELLER_SAFE_NOTIFICATION_COLUMNS)
    .eq("partner_user_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingRelationError(error)) {
      return NextResponse.json(
        { success: true, notifications: [], unreadCount: 0, migrationPending: true },
        { headers: NO_STORE }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to load partner notifications." },
      { status: 503, headers: NO_STORE }
    );
  }

  const rows = Array.isArray(data)
    ? (data as unknown as Array<Record<string, unknown>>)
    : [];
  const unreadCount = rows.filter((n) => n.is_read !== true).length;

  return NextResponse.json(
    {
      success: true,
      notifications: rows,
      unreadCount,
      migrationPending: false,
    },
    { headers: NO_STORE }
  );
}

const PROTECTED_PARTNER_NOTIFICATION_FIELDS = [
  "partner_user_id",
  "user_id",
  "event_type",
  "action_url",
  "idempotency_key",
  "category",
  "title",
  "message",
  "metadata",
  "created_at",
] as const;

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await verifyActivePartnerNotificationAccess(request);
  if (!auth.ok) {
    return auth.response;
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (body) {
    const attemptedProtected = PROTECTED_PARTNER_NOTIFICATION_FIELDS.filter((field) =>
      Object.prototype.hasOwnProperty.call(body, field)
    );
    if (attemptedProtected.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Modification of protected notification field(s) is forbidden: ${attemptedProtected.join(", ")}.`,
        },
        { status: 400, headers: NO_STORE }
      );
    }
  }
  const nowIso = new Date().toISOString();

  if (body?.mark_all === true) {
    const { error } = await supabaseAdmin
      .from("sf_partner_notifications")
      .update({ is_read: true, read_at: nowIso })
      .eq("partner_user_id", auth.user.id)
      .eq("is_read", false);

    if (error && !isMissingRelationError(error)) {
      return NextResponse.json(
        { success: false, error: "Unable to mark notifications read." },
        { status: 500, headers: NO_STORE }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  }

  const id = String(body?.id || "").trim();
  if (!id) {
    return NextResponse.json(
      { success: false, error: "Notification ID or mark_all=true required." },
      { status: 400, headers: NO_STORE }
    );
  }

  await supabaseAdmin
    .from("sf_partner_notifications")
    .update({ is_read: true, read_at: nowIso })
    .eq("id", id)
    .eq("partner_user_id", auth.user.id);

  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
