import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  generateSupportTicketNumber,
  isMissingTableOrColumnError,
  validateSupportTicketInput,
} from "@/lib/customer-hub";
import {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SanitizedTranscriptEntry = {
  role: "user" | "assistant";
  content: string;
};

function sanitizeAiTranscript(raw: unknown): SanitizedTranscriptEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const cleaned: SanitizedTranscriptEntry[] = [];
  for (const item of raw.slice(-12)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const role = record.role === "user" || record.role === "assistant" ? record.role : null;
    const content = typeof record.content === "string" ? record.content.trim().slice(0, 1200) : "";
    if (!role || !content) continue;
    cleaned.push({ role, content });
  }
  return cleaned.length > 0 ? cleaned : null;
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  const { data: tickets, error } = await supabaseAdmin
    .from("sf_support_tickets")
    .select(
      "id,ticket_number,order_id,category,subject,description,status,priority,source,admin_response,admin_responded_at,created_at,updated_at"
    )
    .eq("user_id", verified.user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      return NextResponse.json(
        { success: true, tickets: [], migrationPending: true },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json({ success: false, error: "Could not load support tickets." }, { status: 503 });
  }

  const ticketList = Array.isArray(tickets) ? tickets : [];
  const ticketIds = ticketList.map((t) => String(t.id));

  const messagesByTicket = new Map<string, Array<Record<string, unknown>>>();
  if (ticketIds.length > 0) {
    const { data: msgRows } = await supabaseAdmin
      .from("sf_support_ticket_messages")
      .select("id,ticket_id,sender_role,message,created_at")
      .in("ticket_id", ticketIds)
      .order("created_at", { ascending: true });

    for (const msg of (msgRows || []) as Array<Record<string, unknown>>) {
      const tid = String(msg.ticket_id || "");
      const list = messagesByTicket.get(tid) || [];
      list.push(msg);
      messagesByTicket.set(tid, list);
    }
  }

  return NextResponse.json(
    {
      success: true,
      migrationPending: false,
      tickets: ticketList.map((t) => ({
        ...t,
        messages: messagesByTicket.get(String(t.id)) || [],
      })),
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

  const createRate = checkRateLimit({
    key: buildAuthenticatedRateLimitKey("support_ticket_create", verified.user.id),
    limit: 10,
    windowMs: 60 * 60_000,
  });
  if (!createRate.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: `Too many support tickets submitted. Please wait ${createRate.retryAfterSeconds} seconds.`,
      },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const validation = validateSupportTicketInput(body);
    if (!validation.ok) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

    // If an order_id is provided, strictly verify it belongs to this customer.
    let verifiedOrderId: string | null = null;
    if (validation.orderId) {
      const { data: order } = await supabaseAdmin
        .from("orders")
        .select("id,user_id")
        .eq("id", validation.orderId)
        .maybeSingle();

      if (!order || String(order.user_id || "") !== verified.user.id) {
        return NextResponse.json(
          { success: false, error: "Selected order does not belong to your account." },
          { status: 403 }
        );
      }
      verifiedOrderId = String(order.id);
    }

    const aiTranscript = sanitizeAiTranscript(body.ai_transcript);

    const ticketNumber = generateSupportTicketNumber();
    const { data: created, error } = await supabaseAdmin
      .from("sf_support_tickets")
      .insert({
        ticket_number: ticketNumber,
        user_id: verified.user.id,
        order_id: verifiedOrderId,
        category: validation.category,
        subject: validation.subject,
        description: validation.description,
        status: "Open",
        priority:
          validation.category === "Payment Issue" || validation.category === "Refund Issue"
            ? "High"
            : "Normal",
        source: validation.source,
        ai_transcript: aiTranscript,
      })
      .select("*")
      .single();

    if (error) {
      if (isMissingTableOrColumnError(error)) {
        return NextResponse.json(
          {
            success: false,
            migrationPending: true,
            error: "Support ticket table is not installed yet. Apply the Customer Hub SQL migration.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ success: false, error: "Unable to create support ticket." }, { status: 503 });
    }

    // Best-effort initial customer message in thread
    await supabaseAdmin
      .from("sf_support_ticket_messages")
      .insert({
        ticket_id: created.id,
        sender_user_id: verified.user.id,
        sender_role: "customer",
        message: validation.description,
      })
      .then(() => {});

    return NextResponse.json({ success: true, ticket: created }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid support ticket request." }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  const replyRate = checkRateLimit({
    key: buildAuthenticatedRateLimitKey("support_ticket_reply", verified.user.id),
    limit: 30,
    windowMs: 10 * 60_000,
  });
  if (!replyRate.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: `Too many ticket updates. Please wait ${replyRate.retryAfterSeconds} seconds.`,
      },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const ticketId = String(body.ticket_id || body.id || "").trim();
    const replyMessage = typeof body.message === "string" ? body.message.trim() : "";
    const closeTicket = body.status === "Closed";

    if (!ticketId) {
      return NextResponse.json({ success: false, error: "ticket_id is required." }, { status: 400 });
    }

    const { data: ticket, error: fetchErr } = await supabaseAdmin
      .from("sf_support_tickets")
      .select("id,user_id,status")
      .eq("id", ticketId)
      .eq("user_id", verified.user.id)
      .maybeSingle();

    if (fetchErr || !ticket) {
      return NextResponse.json({ success: false, error: "Support ticket not found." }, { status: 404 });
    }

    if (replyMessage) {
      if (replyMessage.length < 2 || replyMessage.length > 2000) {
        return NextResponse.json(
          { success: false, error: "Reply must be between 2 and 2000 characters." },
          { status: 400 }
        );
      }

      await supabaseAdmin.from("sf_support_ticket_messages").insert({
        ticket_id: ticket.id,
        sender_user_id: verified.user.id,
        sender_role: "customer",
        message: replyMessage,
      });

      await supabaseAdmin
        .from("sf_support_tickets")
        .update({
          status: ticket.status === "Waiting for Customer" ? "Open" : ticket.status,
          updated_at: new Date().toISOString(),
        })
        .eq("id", ticket.id)
        .eq("user_id", verified.user.id);
    }

    if (closeTicket) {
      await supabaseAdmin
        .from("sf_support_tickets")
        .update({ status: "Closed", updated_at: new Date().toISOString() })
        .eq("id", ticket.id)
        .eq("user_id", verified.user.id);
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  }
}
