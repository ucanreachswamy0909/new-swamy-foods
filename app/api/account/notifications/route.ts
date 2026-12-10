import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  classifyNotificationCategory,
  isMissingTableOrColumnError,
  type NotificationCategory,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type CustomerNotificationItem = {
  id: string;
  event_type: string;
  category: NotificationCategory;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
  persisted: boolean;
};

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  const [notifsRes, orderEventsRes] = await Promise.all([
    supabaseAdmin
      .from("sf_user_notifications")
      .select("id,event_type,category,title,message,is_read,created_at")
      .eq("user_id", verified.user.id)
      .order("created_at", { ascending: false })
      .limit(60),
    supabaseAdmin
      .from("orders")
      .select("id,order_status,payment_status,total_amount,created_at,updated_at")
      .eq("user_id", verified.user.id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  let persistedRows: Array<Record<string, unknown>> = [];
  let migrationPending = false;

  if (notifsRes.error) {
    if (isMissingTableOrColumnError(notifsRes.error)) {
      // Retry without category column if table exists from referral migration without category
      const fallback = await supabaseAdmin
        .from("sf_user_notifications")
        .select("id,event_type,title,message,is_read,created_at")
        .eq("user_id", verified.user.id)
        .order("created_at", { ascending: false })
        .limit(60);
      if (fallback.error && isMissingTableOrColumnError(fallback.error)) {
        migrationPending = true;
      } else if (!fallback.error && Array.isArray(fallback.data)) {
        persistedRows = fallback.data as Array<Record<string, unknown>>;
      }
    }
  } else if (Array.isArray(notifsRes.data)) {
    persistedRows = notifsRes.data as Array<Record<string, unknown>>;
  }

  const notifications: CustomerNotificationItem[] = persistedRows.map((row) => ({
    id: String(row.id),
    event_type: String(row.event_type || "general"),
    category: classifyNotificationCategory(
      typeof row.event_type === "string" ? row.event_type : null,
      typeof row.category === "string" ? row.category : null
    ),
    title: String(row.title || "Account Update"),
    message: String(row.message || ""),
    is_read: Boolean(row.is_read),
    created_at: String(row.created_at || new Date().toISOString()),
    persisted: true,
  }));

  // If persisted table is empty, derive honest recent activity alerts strictly from the customer's real orders
  if (notifications.length === 0 && !orderEventsRes.error && Array.isArray(orderEventsRes.data)) {
    for (const order of orderEventsRes.data as Array<Record<string, unknown>>) {
      const oid = String(order.id);
      const shortId = oid.slice(0, 8).toUpperCase();
      const os = String(order.order_status || "Pending");
      const ps = String(order.payment_status || "Pending");
      notifications.push({
        id: `derived-order-${oid}`,
        event_type: os.toLowerCase().includes("ship") ? "order_shipped" : "order_update",
        category: classifyNotificationCategory(
          os.toLowerCase().includes("ship") || os.toLowerCase().includes("deliver")
            ? "shipping"
            : ps.toLowerCase().includes("refund")
              ? "refund"
              : "order"
        ),
        title: `Order #${shortId} — ${os}`,
        message: `Payment status: ${ps}. Total amount: ₹${Number(order.total_amount || 0).toLocaleString("en-IN")}.`,
        is_read: true,
        created_at: String(order.updated_at || order.created_at || new Date().toISOString()),
        persisted: false,
      });
    }
  }

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return NextResponse.json(
    {
      success: true,
      notifications,
      unreadCount,
      migrationPending,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

const PROTECTED_NOTIFICATION_FIELDS = [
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
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const attemptedProtected = PROTECTED_NOTIFICATION_FIELDS.filter((field) =>
      Object.prototype.hasOwnProperty.call(body, field)
    );
    if (attemptedProtected.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Modification of protected notification field(s) is forbidden: ${attemptedProtected.join(", ")}.`,
        },
        { status: 400 }
      );
    }

    const markAll = Boolean(body.markAll);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const nowIso = new Date().toISOString();

    if (markAll) {
      let { error } = await supabaseAdmin
        .from("sf_user_notifications")
        .update({ is_read: true, read_at: nowIso })
        .eq("user_id", verified.user.id)
        .eq("is_read", false);
      if (error && isMissingTableOrColumnError(error)) {
        const retry = await supabaseAdmin
          .from("sf_user_notifications")
          .update({ is_read: true })
          .eq("user_id", verified.user.id)
          .eq("is_read", false);
        error = retry.error;
      }
      if (error && !isMissingTableOrColumnError(error)) {
        return NextResponse.json({ success: false, error: "Could not mark all read." }, { status: 503 });
      }
      return NextResponse.json({ success: true });
    }

    if (!id || id.startsWith("derived-")) {
      return NextResponse.json({ success: true });
    }

    let { error } = await supabaseAdmin
      .from("sf_user_notifications")
      .update({ is_read: true, read_at: nowIso })
      .eq("id", id)
      .eq("user_id", verified.user.id);

    if (error && isMissingTableOrColumnError(error)) {
      const retry = await supabaseAdmin
        .from("sf_user_notifications")
        .update({ is_read: true })
        .eq("id", id)
        .eq("user_id", verified.user.id);
      error = retry.error;
    }

    if (error && !isMissingTableOrColumnError(error)) {
      return NextResponse.json({ success: false, error: "Could not mark notification read." }, { status: 503 });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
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

  const { error } = await supabaseAdmin
    .from("sf_user_notifications")
    .delete()
    .eq("user_id", verified.user.id)
    .eq("is_read", true);

  if (error && !isMissingTableOrColumnError(error)) {
    return NextResponse.json({ success: false, error: "Could not clear read notifications." }, { status: 503 });
  }

  return NextResponse.json({ success: true });
}
