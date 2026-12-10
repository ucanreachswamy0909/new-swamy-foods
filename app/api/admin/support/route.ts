import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const ALLOWED_STATUSES = new Set([
  "open",
  "in_progress",
  "waiting_customer",
  "resolved",
  "closed",
]);

const ALLOWED_PRIORITIES = new Set(["low", "normal", "high", "urgent"]);

function isMissingTable(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

/**
 * GET /api/admin/support
 * Admin-only listing of customer support tickets and optional thread messages.
 */
export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503, headers: NO_STORE }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status, headers: NO_STORE }
      );
    }

    const url = new URL(request.url);
    const ticketId = (url.searchParams.get("ticket_id") || "").trim();
    const statusFilter = (url.searchParams.get("status") || "all")
      .trim()
      .toLowerCase();

    if (ticketId) {
      const { data: messages, error: msgErr } = await supabaseAdmin
        .from("sf_support_ticket_messages")
        .select("*")
        .eq("ticket_id", ticketId)
        .order("created_at", { ascending: true });

      if (msgErr) {
        if (isMissingTable(msgErr)) {
          return NextResponse.json(
            { success: true, messages: [], migrationPending: true },
            { headers: NO_STORE }
          );
        }
        return NextResponse.json(
          { success: false, error: "Unable to load ticket messages." },
          { status: 500, headers: NO_STORE }
        );
      }

      return NextResponse.json(
        { success: true, messages: messages || [] },
        { headers: NO_STORE }
      );
    }

    let query = supabaseAdmin
      .from("sf_support_tickets")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(300);

    if (statusFilter !== "all" && ALLOWED_STATUSES.has(statusFilter)) {
      query = query.eq("status", statusFilter);
    }

    const { data, error } = await query;

    if (error) {
      if (isMissingTable(error)) {
        return NextResponse.json(
          {
            success: true,
            tickets: [],
            migrationPending: true,
          },
          { headers: NO_STORE }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to load support tickets." },
        { status: 500, headers: NO_STORE }
      );
    }

    const rows = Array.isArray(data) ? data : [];
    const userIds = Array.from(
      new Set(
        rows
          .map((r: Record<string, unknown>) => String(r.user_id || ""))
          .filter(Boolean)
      )
    );

    const profileMap = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: profs } = await supabaseAdmin
        .from("sf_profiles")
        .select("user_id, full_name")
        .in("user_id", userIds);
      if (Array.isArray(profs)) {
        for (const p of profs as Array<{ user_id: string; full_name: string | null }>) {
          if (p.user_id && p.full_name) {
            profileMap.set(p.user_id, p.full_name);
          }
        }
      }
    }

    const enriched = rows.map((row: Record<string, unknown>) => ({
      ...row,
      customer_name:
        profileMap.get(String(row.user_id || "")) || "Registered Customer",
    }));

    return NextResponse.json(
      {
        success: true,
        tickets: enriched,
        migrationPending: false,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error(
      "ADMIN SUPPORT GET ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Unable to load support desk." },
      { status: 500, headers: NO_STORE }
    );
  }
}

/**
 * PATCH /api/admin/support
 * Allows an authenticated Admin to update ticket status/priority and/or post a reply.
 */
export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database is not configured." },
        { status: 503, headers: NO_STORE }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status, headers: NO_STORE }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "Invalid request body." },
        { status: 400, headers: NO_STORE }
      );
    }

    const ticketId = String(body.ticket_id || "").trim();
    if (!ticketId) {
      return NextResponse.json(
        { success: false, error: "ticket_id is required." },
        { status: 400, headers: NO_STORE }
      );
    }

    const nextStatus =
      typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
    const nextPriority =
      typeof body.priority === "string"
        ? body.priority.trim().toLowerCase()
        : "";
    const reply = typeof body.reply === "string" ? body.reply.trim() : "";

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (nextStatus) {
      if (!ALLOWED_STATUSES.has(nextStatus)) {
        return NextResponse.json(
          { success: false, error: "Invalid ticket status." },
          { status: 400, headers: NO_STORE }
        );
      }
      patch.status = nextStatus;
    }

    if (nextPriority) {
      if (!ALLOWED_PRIORITIES.has(nextPriority)) {
        return NextResponse.json(
          { success: false, error: "Invalid ticket priority." },
          { status: 400, headers: NO_STORE }
        );
      }
      patch.priority = nextPriority;
    }

    if (reply) {
      if (reply.length < 2 || reply.length > 2000) {
        return NextResponse.json(
          {
            success: false,
            error: "Reply must be between 2 and 2000 characters.",
          },
          { status: 400, headers: NO_STORE }
        );
      }

      const { error: msgErr } = await supabaseAdmin
        .from("sf_support_ticket_messages")
        .insert({
          ticket_id: ticketId,
          sender_user_id: auth.user.id,
          sender_role: "admin",
          message: reply,
        });

      if (msgErr && !isMissingTable(msgErr)) {
        return NextResponse.json(
          { success: false, error: "Unable to save admin reply." },
          { status: 500, headers: NO_STORE }
        );
      }

      if (!patch.status) {
        patch.status = "waiting_customer";
      }
    }

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from("sf_support_tickets")
      .update(patch)
      .eq("id", ticketId)
      .select("*")
      .maybeSingle();

    if (updateErr) {
      if (isMissingTable(updateErr)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Support tickets table is not yet installed. Apply the support migration first.",
          },
          { status: 503, headers: NO_STORE }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to update support ticket." },
        { status: 500, headers: NO_STORE }
      );
    }

    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: auth.user.id,
        event_type: "admin_support_ticket_updated",
        route: "/api/admin/support",
        details: {
          ticket_id: ticketId,
          status: patch.status || null,
          priority: patch.priority || null,
          replied: Boolean(reply),
        },
      })
      .then(
        () => {},
        () => {}
      );

    return NextResponse.json(
      {
        success: true,
        ticket: updated,
        message: reply
          ? "Reply sent and ticket updated."
          : "Ticket updated successfully.",
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error(
      "ADMIN SUPPORT PATCH ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Unable to update support ticket." },
      { status: 500, headers: NO_STORE }
    );
  }
}
