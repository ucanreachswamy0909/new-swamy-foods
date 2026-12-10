"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Info,
  RefreshCw,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";

type AlertItem = {
  id: string;
  source: "persisted" | "live_queue";
  category: string;
  severity: "info" | "warning" | "critical" | "success";
  title: string;
  message: string;
  action_url: string;
  is_read: boolean;
  created_at: string;
};

type NotificationCounts = {
  pendingPartners: number;
  pendingKycDocuments: number;
  pendingProducts: number;
  pendingPriceReviews: number;
  pendingSellerAcceptance: number;
  unshippedPaidOrders: number;
  openRefunds: number;
  failedPayments: number;
  pendingSettlements: number;
  unreadPersisted: number;
};

export default function AdminNotificationCenter({
  onCountsLoaded,
}: {
  onCountsLoaded?: (counts: NotificationCounts) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [liveQueues, setLiveQueues] = useState<AlertItem[]>([]);
  const [notifications, setNotifications] = useState<AlertItem[]>([]);
  const [error, setError] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;

      const res = await fetch("/api/admin/notifications", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Unable to load notifications.");
        return;
      }

      setUnreadCount(Number(json.unreadCount || 0));
      setLiveQueues(Array.isArray(json.liveQueues) ? json.liveQueues : []);
      setNotifications(Array.isArray(json.notifications) ? json.notifications : []);
      if (json.counts && onCountsLoaded) {
        onCountsLoaded(json.counts as NotificationCounts);
      }
    } catch {
      setError("Notification service unreachable.");
    } finally {
      setLoading(false);
    }
  }, [onCountsLoaded]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadNotifications();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadNotifications]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  async function markRead(id?: string) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      await fetch("/api/admin/notifications", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(id ? { id } : { mark_all: true }),
      });
      await loadNotifications();
    } catch {
      // Non-blocking
    }
  }

  function renderSeverityIcon(severity: AlertItem["severity"]) {
    if (severity === "critical") {
      return <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />;
    }
    if (severity === "warning") {
      return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
    }
    if (severity === "success") {
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
    }
    return <Info className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadNotifications();
        }}
        aria-label="Admin Notification Center"
        aria-expanded={open}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-[#064531] transition hover:bg-stone-100 dark:border-emerald-800/70 dark:bg-[#0d241b] dark:text-[#fff3dc] dark:hover:bg-[#133126]"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="tabular-nums absolute -right-1 -top-1 flex min-w-[18px] items-center justify-center rounded-md bg-[#f4bd45] px-1 py-0.5 text-[10px] font-black leading-none text-[#161005]">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Admin Notifications"
          className="fixed inset-x-3 top-14 z-50 max-h-[82vh] overflow-hidden rounded-xl border border-stone-200 bg-white text-stone-900 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[420px] dark:border-emerald-900/80 dark:bg-[#0b1b15] dark:text-stone-100"
        >
          <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3 dark:border-emerald-900/70">
            <div>
              <h2 className="text-sm font-bold text-stone-900 dark:text-white">
                Admin Notification Center
              </h2>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                Real-time operational queues &amp; system alerts
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadNotifications()}
                disabled={loading}
                title="Refresh notifications"
                className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-white/10"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
              {notifications.some((n) => !n.is_read) && (
                <button
                  type="button"
                  onClick={() => void markRead()}
                  title="Mark all read"
                  className="inline-flex items-center gap-1 rounded-md border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-white/5"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Read all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="max-h-[65vh] overflow-y-auto divide-y divide-stone-100 dark:divide-emerald-900/60">
            {error && (
              <div className="p-4 text-xs text-rose-700 dark:text-rose-300">{error}</div>
            )}

            {/* Live Actionable Queues */}
            {liveQueues.length > 0 && (
              <div className="p-3">
                <p className="mb-2 px-1 text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-amber-300/90">
                  Live Action Queues ({liveQueues.length})
                </p>
                <div className="space-y-1.5">
                  {liveQueues.map((item) => (
                    <Link
                      key={item.id}
                      href={item.action_url}
                      onClick={() => setOpen(false)}
                      className="flex items-start gap-2.5 rounded-lg border border-stone-200/80 bg-stone-50/70 p-2.5 transition hover:border-emerald-600/40 hover:bg-emerald-50/50 dark:border-emerald-900/70 dark:bg-[#0f241c] dark:hover:border-amber-400/40"
                    >
                      <span className="mt-0.5">{renderSeverityIcon(item.severity)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-stone-900 dark:text-white">
                          {item.title}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-4 text-stone-600 dark:text-stone-300">
                          {item.message}
                        </p>
                      </div>
                      <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {/* Persisted Notification History */}
            <div className="p-3">
              <p className="mb-2 px-1 text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                Recent Alert History ({notifications.length})
              </p>
              {notifications.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                  {liveQueues.length === 0
                    ? "All queues are clear. No pending notifications."
                    : "No persisted alert history recorded yet."}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {notifications.slice(0, 25).map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-start gap-2.5 rounded-lg border p-2.5 transition ${
                        item.is_read
                          ? "border-transparent bg-transparent opacity-75"
                          : "border-amber-300/60 bg-amber-50/40 dark:border-amber-500/30 dark:bg-amber-950/20"
                      }`}
                    >
                      <span className="mt-0.5">{renderSeverityIcon(item.severity)}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            href={item.action_url || "/admin"}
                            onClick={() => {
                              if (!item.is_read) void markRead(item.id);
                              setOpen(false);
                            }}
                            className="text-xs font-bold text-stone-900 hover:underline dark:text-white"
                          >
                            {item.title}
                          </Link>
                          {!item.is_read && (
                            <button
                              type="button"
                              onClick={() => void markRead(item.id)}
                              className="shrink-0 text-[10px] font-semibold text-emerald-700 hover:underline dark:text-amber-300"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-4 text-stone-600 dark:text-stone-300">
                          {item.message}
                        </p>
                        <p className="tabular-nums mt-1 text-[10px] text-stone-400">
                          {new Date(item.created_at).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
