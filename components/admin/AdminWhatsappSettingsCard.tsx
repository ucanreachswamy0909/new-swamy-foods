"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquare, RefreshCw, Send, ShieldAlert } from "lucide-react";
import { supabase } from "@/lib/supabase";

type SettingDef = {
  key: string;
  label: string;
  description: string;
  defaultEnabled: boolean;
};

type WhatsappLogRow = {
  id: string;
  event_type: string;
  order_id: string | null;
  recipient: string | null;
  subject: string | null;
  status: string;
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string;
};

type WhatsappAdminPayload = {
  success: boolean;
  masterEnabled: boolean;
  config: {
    provider: string;
    apiKeyConfigured: boolean;
    adminNumbersConfigured: boolean;
    adminNumberCount: number;
    adminNumbersMasked: string[];
    queueSemanticsNotice: string;
    otpPolicyNotice: string;
  };
  categories: Record<string, boolean>;
  definitions: SettingDef[];
  recentLogs: WhatsappLogRow[];
};

export default function AdminWhatsappSettingsCard() {
  const [data, setData] = useState<WhatsappAdminPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const getToken = useCallback(async () => {
    const res = await supabase.auth.getSession();
    const token = res.data.session?.access_token;
    if (!token) throw new Error("Admin login required.");
    return token;
  }, []);

  const fetchSettings = useCallback(async () => {
    const token = await getToken();
    const res = await fetch("/api/admin/whatsapp", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || "Unable to load WhatsApp settings.");
    }
    return json as WhatsappAdminPayload;
  }, [getToken]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const payload = await fetchSettings();
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load WhatsApp settings.");
    } finally {
      setLoading(false);
    }
  }, [fetchSettings]);

  useEffect(() => {
    let active = true;
    fetchSettings()
      .then((payload) => {
        if (active) {
          setData(payload);
          setError("");
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Unable to load WhatsApp settings."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSettings]);

  async function toggleMaster(next: boolean) {
    setSavingKey("master");
    setNotice("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/whatsapp", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ masterEnabled: next }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to update WhatsApp master switch.");
      }
      setNotice(
        next
          ? "Master WhatsApp channel enabled. Enabled categories will queue messages via MSGINFO."
          : "Master WhatsApp channel paused. Outbound WhatsApp messages will be skipped."
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSavingKey(null);
    }
  }

  async function toggleCategory(key: string, next: boolean) {
    setSavingKey(key);
    setNotice("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/whatsapp", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ categories: { [key]: next } }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to update category toggle.");
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              categories: { ...prev.categories, [key]: next },
            }
          : prev
      );
      setNotice(`Updated "${key.replace(/_/g, " ")}" setting.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSavingKey(null);
    }
  }

  async function sendAdminTest() {
    setTesting(true);
    setNotice("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/whatsapp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "send_admin_test" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || json.message || "Admin test failed.");
      }
      setNotice(
        json.message ||
          "Test message queued via MSGINFO (delivery is not confirmed by API response)."
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Admin test failed.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
            MSGINFO · Server-Side WhatsApp Automation
          </p>
          <h2 className="mt-1 flex items-center gap-2 text-xl font-black text-stone-900 dark:text-[#fff3dc]">
            <MessageSquare className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />
            WhatsApp Notifications, OTP, Referrals &amp; Invoice PDF Controls
          </h2>
          <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/70">
            All API keys stay strictly on the server. Control master dispatch and all 12 automation categories below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-bold text-stone-800 hover:bg-stone-50 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-[#0f291f] dark:text-[#fff3dc]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void sendAdminTest()}
            disabled={testing || !data?.config.apiKeyConfigured || !data?.config.adminNumbersConfigured}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {testing ? "Queuing Test…" : "Send Admin Test"}
          </button>
        </div>
      </div>

      {notice && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </div>
      )}
      {error && (
        <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs font-semibold text-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      )}

      {data && (
        <div className="mt-5 space-y-5">
          {/* Status summary */}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-stone-200 p-4 dark:border-emerald-900/60">
              <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/70">
                Server API Key
              </p>
              <p className="mt-1 text-sm font-black">
                {data.config.apiKeyConfigured
                  ? "Configured in Server Secrets"
                  : "Not Configured on Server"}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 p-4 dark:border-emerald-900/60">
              <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/70">
                Admin WhatsApp Recipients
              </p>
              <p className="mt-1 text-sm font-black">
                {data.config.adminNumbersConfigured
                  ? `${data.config.adminNumberCount} configured (${data.config.adminNumbersMasked.join(", ")})`
                  : "Not Configured"}
              </p>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-stone-200 p-4 dark:border-emerald-900/60">
              <div>
                <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/70">
                  Master Channel Switch
                </p>
                <p className="mt-1 text-sm font-black">
                  {data.masterEnabled ? "ENABLED" : "PAUSED (OFF)"}
                </p>
              </div>
              <button
                type="button"
                disabled={savingKey === "master"}
                onClick={() => void toggleMaster(!data.masterEnabled)}
                className={`rounded-xl px-4 py-2 text-xs font-bold text-white transition ${
                  data.masterEnabled
                    ? "bg-emerald-700 hover:bg-emerald-800"
                    : "bg-stone-600 hover:bg-stone-700"
                }`}
              >
                {data.masterEnabled ? "Turn OFF" : "Turn ON"}
              </button>
            </div>
          </div>

          {/* Honest Queue & QR Session Caveat */}
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p>{data.config.queueSemanticsNotice}</p>
              <p>{data.config.otpPolicyNotice}</p>
            </div>
          </div>

          {/* 12 Granular Category Toggles */}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {data.definitions.map((def) => {
              const enabled = Boolean(data.categories[def.key]);
              return (
                <div
                  key={def.key}
                  className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 p-3.5 dark:border-emerald-900/60"
                >
                  <div>
                    <p className="text-xs font-bold text-stone-900 dark:text-[#fff3dc]">
                      {def.label}
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-stone-500 dark:text-emerald-200/70">
                      {def.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingKey === def.key}
                    onClick={() => void toggleCategory(def.key, !enabled)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                      enabled
                        ? "bg-emerald-700 text-white hover:bg-emerald-800"
                        : "bg-stone-200 text-stone-700 hover:bg-stone-300 dark:bg-stone-800 dark:text-stone-300"
                    }`}
                  >
                    {enabled ? "ON" : "OFF"}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Recent Masked WhatsApp Logs */}
          {data.recentLogs.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/70">
                Recent WhatsApp Queue Events (Masked Recipients · Delivery Unconfirmed by Provider)
              </h3>
              <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-emerald-900/60">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead>
                    <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                      <th className="p-2.5">Time</th>
                      <th className="p-2.5">Event</th>
                      <th className="p-2.5">Recipient</th>
                      <th className="p-2.5">Status</th>
                      <th className="p-2.5">Task ID / Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/45">
                    {data.recentLogs.slice(0, 10).map((log) => (
                      <tr key={log.id}>
                        <td className="p-2.5 whitespace-nowrap text-stone-500 dark:text-emerald-200/70">
                          {new Date(log.created_at).toLocaleString("en-IN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </td>
                        <td className="p-2.5 font-mono font-semibold">{log.event_type}</td>
                        <td className="p-2.5 font-mono">{log.recipient || "—"}</td>
                        <td className="p-2.5">
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold uppercase text-stone-800 dark:bg-emerald-900/50 dark:text-emerald-200">
                            {log.status}
                          </span>
                        </td>
                        <td className="p-2.5 text-[11px] text-stone-500 dark:text-emerald-200/70">
                          {log.provider_message_id || log.error_message || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
