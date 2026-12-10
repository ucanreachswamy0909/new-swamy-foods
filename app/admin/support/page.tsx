"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  LifeBuoy,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
} from "lucide-react";
import { supabase } from "@/lib/supabase";

type SupportTicketRow = {
  id: string;
  ticket_number: string;
  user_id: string;
  customer_name?: string;
  order_id: string | null;
  category: string;
  subject: string;
  description: string;
  status: string;
  priority: string;
  created_at: string;
  updated_at: string;
};

type TicketMessageRow = {
  id: string;
  ticket_id: string;
  sender_role: string;
  message: string;
  created_at: string;
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

export default function AdminSupportPage() {
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [migrationPending, setMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<TicketMessageRow[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [replyText, setReplyText] = useState("");
  const [saving, setSaving] = useState(false);

  const getToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Admin session required. Please sign in again.");
    return token;
  }, []);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      const res = await fetch(`/api/admin/support?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to load support tickets.");
      }

      setTickets(Array.isArray(json.tickets) ? json.tickets : []);
      setMigrationPending(Boolean(json.migrationPending));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load support desk."
      );
    } finally {
      setLoading(false);
    }
  }, [getToken, statusFilter]);

  const loadMessages = useCallback(
    async (ticketId: string) => {
      setMessagesLoading(true);
      try {
        const token = await getToken();
        const res = await fetch(
          `/api/admin/support?ticket_id=${encodeURIComponent(ticketId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }
        );
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success && Array.isArray(json.messages)) {
          setMessages(json.messages);
        }
      } catch {
        setMessages([]);
      } finally {
        setMessagesLoading(false);
      }
    },
    [getToken]
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadTickets();
    });
    return () => {
      active = false;
    };
  }, [loadTickets]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      if (!selectedId) {
        setMessages([]);
        return;
      }
      void loadMessages(selectedId);
    });
    return () => {
      active = false;
    };
  }, [selectedId, loadMessages]);

  const filteredTickets = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) => {
      const hay = `${t.ticket_number} ${t.subject} ${t.description} ${t.order_id || ""} ${t.customer_name || ""} ${t.category}`.toLowerCase();
      return hay.includes(q);
    });
  }, [tickets, query]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedId) || null,
    [tickets, selectedId]
  );

  async function updateTicket(payload: {
    ticket_id: string;
    status?: string;
    priority?: string;
    reply?: string;
  }) {
    setSaving(true);
    setError("");
    setFeedback("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/support", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to update ticket.");
      }

      setFeedback(json.message || "Ticket updated.");
      if (payload.reply) setReplyText("");
      await loadTickets();
      if (selectedId) await loadMessages(selectedId);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update support ticket."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 dark:bg-[#070d12] dark:text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400">
              Admin Customer Care
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-2xl font-black tracking-tight sm:text-3xl">
              <LifeBuoy className="h-6 w-6 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Customer Support Desk
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Review customer inquiries, respond to threads, and track resolution status.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadTickets()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-900 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh Tickets
          </button>
        </div>

        {migrationPending && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-bold">Support Tickets Table Migration Pending</p>
              <p className="mt-1 text-xs">
                The <code className="font-mono">sf_support_tickets</code> table has not been installed in Supabase yet. Once applied, customer tickets submitted from <code className="font-mono">/account</code> will appear here automatically.
              </p>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
          >
            {error}
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200"
          >
            {feedback}
          </div>
        )}

        {/* Search & Status Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
          <div className="relative w-full max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ticket #, customer, order ID, or subject..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-4 text-sm text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              ["all", "All"],
              ["open", "Open"],
              ["in_progress", "In Progress"],
              ["waiting_customer", "Waiting Customer"],
              ["resolved", "Resolved"],
              ["closed", "Closed"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  statusFilter === key
                    ? "bg-emerald-800 text-white dark:bg-emerald-600"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Split Master-Detail Desk */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          {/* Ticket List */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
            <div className="border-b border-slate-200 px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Tickets ({filteredTickets.length})
            </div>

            {loading ? (
              <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Loading tickets...
              </p>
            ) : filteredTickets.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No support tickets found.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredTickets.map((ticket) => {
                  const isSelected = ticket.id === selectedId;
                  return (
                    <button
                      key={ticket.id}
                      type="button"
                      onClick={() => setSelectedId(ticket.id)}
                      className={`block w-full px-4 py-3.5 text-left transition ${
                        isSelected
                          ? "bg-emerald-50 dark:bg-emerald-950/35"
                          : "hover:bg-slate-50 dark:hover:bg-slate-900/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          {ticket.ticket_number}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {ticket.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-sm font-bold text-slate-900 dark:text-slate-100">
                        {ticket.subject}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {ticket.customer_name || "Customer"}
                        {ticket.order_id ? ` · Order #${ticket.order_id}` : ""} ·{" "}
                        {formatDateTime(ticket.updated_at)}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ticket Detail & Reply Thread */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
            {!selectedTicket ? (
              <div className="flex min-h-72 flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400">
                <MessageSquare className="h-10 w-10 opacity-40" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold">
                  Select a ticket from the list to inspect and reply.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      {selectedTicket.ticket_number} ·{" "}
                      {selectedTicket.category.replaceAll("_", " ")}
                    </p>
                    <h2 className="mt-1 text-lg font-black">
                      {selectedTicket.subject}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Customer: {selectedTicket.customer_name || "Customer"}
                      {selectedTicket.order_id
                        ? ` · Order #${selectedTicket.order_id}`
                        : ""}{" "}
                      · Opened {formatDateTime(selectedTicket.created_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label="Update ticket status"
                      value={selectedTicket.status}
                      disabled={saving}
                      onChange={(e) =>
                        void updateTicket({
                          ticket_id: selectedTicket.id,
                          status: e.target.value,
                        })
                      }
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="open">Open</option>
                      <option value="in_progress">In Progress</option>
                      <option value="waiting_customer">Waiting Customer</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>

                    <select
                      aria-label="Update ticket priority"
                      value={selectedTicket.priority || "normal"}
                      disabled={saving}
                      onChange={(e) =>
                        void updateTicket({
                          ticket_id: selectedTicket.id,
                          priority: e.target.value,
                        })
                      }
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="low">Priority: Low</option>
                      <option value="normal">Priority: Normal</option>
                      <option value="high">Priority: High</option>
                      <option value="urgent">Priority: Urgent</option>
                    </select>
                  </div>
                </div>

                {/* Original description */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-800 dark:bg-slate-900/70">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Initial Message
                  </p>
                  <p className="mt-1.5 whitespace-pre-wrap leading-6">
                    {selectedTicket.description}
                  </p>
                </div>

                {/* Thread messages */}
                <div className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Conversation Thread
                  </p>
                  {messagesLoading ? (
                    <p className="text-xs text-slate-500">Loading thread...</p>
                  ) : messages.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No follow-up messages yet.
                    </p>
                  ) : (
                    <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
                      {messages.map((msg) => {
                        const isAdmin = msg.sender_role === "admin";
                        return (
                          <div
                            key={msg.id}
                            className={`rounded-xl border p-3 text-sm ${
                              isAdmin
                                ? "border-emerald-200 bg-emerald-50 dark:border-emerald-800/60 dark:bg-emerald-950/40"
                                : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                              <span>{isAdmin ? "Admin Support" : "Customer"}</span>
                              <span>{formatDateTime(msg.created_at)}</span>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap leading-6">
                              {msg.message}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Admin Reply Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (replyText.trim().length < 2) return;
                    void updateTicket({
                      ticket_id: selectedTicket.id,
                      reply: replyText.trim(),
                    });
                  }}
                  className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800"
                >
                  <label
                    htmlFor="admin-ticket-reply"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                  >
                    Reply to Customer
                  </label>
                  <textarea
                    id="admin-ticket-reply"
                    rows={3}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Type your response to the customer..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={saving || replyText.trim().length < 2}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-900 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    {saving ? "Sending..." : "Send Admin Reply"}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
