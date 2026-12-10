"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Mail,
  MessageSquare,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import AdminWhatsappSettingsCard from "@/components/admin/AdminWhatsappSettingsCard";

type StoreSettings = {
  business_name: string;
  legal_entity_name: string;
  gstin: string;
  fssai_license: string;
  support_email: string;
  support_phone: string;
  business_address: string;
  city: string;
  state: string;
  pincode: string;
  website_domain: string;
  invoice_footer_note: string;
};

type IntegrationsStatus = {
  razorpay?: {
    configured?: boolean;
    mode?: string;
    keyPrefix?: string | null;
    webhookSecretConfigured?: boolean;
    statusMessage?: string;
  };
  shiprocketConfigured?: boolean;
  notifications?: {
    emailConfigured?: boolean;
    emailProvider?: string;
    fromEmail?: string | null;
    adminAlertEmail?: string | null;
    whatsappConfigured?: boolean;
    whatsappProvider?: string | null;
    adminWhatsappConfigured?: boolean;
    adminWhatsappCount?: number;
  };
};

type NotificationEventRow = {
  id: string;
  event_type: string;
  order_id: string | null;
  channel: string;
  recipient: string | null;
  subject: string | null;
  status: string;
  provider: string | null;
  error_message: string | null;
  created_at: string;
};

const emptySettings: StoreSettings = {
  business_name: "SWAMY FOODS — Madugula Halwa",
  legal_entity_name: "",
  gstin: "",
  fssai_license: "",
  support_email: "support@swamyfoods.co.in",
  support_phone: "+91 83282 84650",
  business_address: "Madugula, Anakapalli District",
  city: "Madugula",
  state: "Andhra Pradesh",
  pincode: "531027",
  website_domain: "swamyfoods.co.in",
  invoice_footer_note: "",
};

export default function AdminSettingsPage() {
  const [form, setForm] = useState<StoreSettings>(emptySettings);
  const [integrations, setIntegrations] = useState<IntegrationsStatus>({});
  const [notifications, setNotifications] = useState<NotificationEventRow[]>(
    []
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [migrationPending, setMigrationPending] = useState(false);
  const [testingWhatsapp, setTestingWhatsapp] = useState(false);
  const [savingWhatsappControl, setSavingWhatsappControl] = useState<string | null>(null);
  const [whatsappControls, setWhatsappControls] = useState({
    notifications_whatsapp_enabled: false,
    customer_enabled: true,
    admin_enabled: true,
    seller_enabled: true,
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: err } = await supabase.auth.getSession();
    if (err || !data.session?.access_token) {
      throw new Error("Please sign in with your Admin account.");
    }
    return data.session.access_token;
  }, []);

  const sendAdminWhatsappTest = useCallback(async () => {
    try {
      setTestingWhatsapp(true);
      setMessage("");
      setError("");
      const token = await getToken();
      const res = await fetch("/api/admin/whatsapp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "send_admin_test" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || json.message || "WhatsApp test failed.");
      }
      setMessage(
        `${json.message || "Test message queued via MSGINFO."} (${json.maskedRecipient || "Admin"})`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to send WhatsApp test."
      );
    } finally {
      setTestingWhatsapp(false);
    }
  }, [getToken]);

  const toggleWhatsappControl = useCallback(
    async (
      key:
        | "notifications_whatsapp_enabled"
        | "customer_enabled"
        | "admin_enabled"
        | "seller_enabled",
      nextValue: boolean
    ) => {
      try {
        setSavingWhatsappControl(key);
        setMessage("");
        setError("");
        const token = await getToken();
        const res = await fetch("/api/admin/whatsapp", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ [key]: nextValue }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Failed to update WhatsApp toggle.");
        }
        if (json.controls) {
          setWhatsappControls({
            notifications_whatsapp_enabled: Boolean(
              json.controls.notifications_whatsapp_enabled
            ),
            customer_enabled: json.controls.customer_enabled !== false,
            admin_enabled: json.controls.admin_enabled !== false,
            seller_enabled: json.controls.seller_enabled !== false,
          });
        }
        setMessage("WhatsApp notification control updated.");
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to update WhatsApp control."
        );
      } finally {
        setSavingWhatsappControl(null);
      }
    },
    [getToken]
  );

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const token = await getToken();
      const [res, waRes] = await Promise.all([
        fetch("/api/admin/settings", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
        fetch("/api/admin/whatsapp", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }).catch(() => null),
      ]);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load store settings.");
      }
      const s = json.settings || {};
      setForm({
        business_name: String(s.business_name || emptySettings.business_name),
        legal_entity_name: String(s.legal_entity_name || ""),
        gstin: String(s.gstin || ""),
        fssai_license: String(s.fssai_license || ""),
        support_email: String(s.support_email || emptySettings.support_email),
        support_phone: String(s.support_phone || emptySettings.support_phone),
        business_address: String(
          s.business_address || emptySettings.business_address
        ),
        city: String(s.city || emptySettings.city),
        state: String(s.state || emptySettings.state),
        pincode: String(s.pincode || emptySettings.pincode),
        website_domain: String(s.website_domain || "swamyfoods.co.in"),
        invoice_footer_note: String(s.invoice_footer_note || ""),
      });
      setIntegrations(json.integrations || {});
      setNotifications(
        Array.isArray(json.recentNotifications) ? json.recentNotifications : []
      );
      setMigrationPending(Boolean(json.migrationPending));

      if (waRes && waRes.ok) {
        const waJson = await waRes.json().catch(() => null);
        if (waJson?.success && waJson.controls) {
          setWhatsappControls({
            notifications_whatsapp_enabled: Boolean(
              waJson.controls.notifications_whatsapp_enabled
            ),
            customer_enabled: waJson.controls.customer_enabled !== false,
            admin_enabled: waJson.controls.admin_enabled !== false,
            seller_enabled: waJson.controls.seller_enabled !== false,
          });
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load store settings."
      );
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadSettings();
    });
    return () => {
      active = false;
    };
  }, [loadSettings]);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to save settings.");
      }
      setMessage("Store & invoice settings saved successfully.");
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-stone-100 p-4 text-stone-900 md:p-8 dark:bg-[#071711] dark:text-[#fff3dc]">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-300">
              SWAMY FOODS · Configuration
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-black text-emerald-950 dark:text-[#fff3dc]">
              <Settings className="h-7 w-7 text-emerald-700 dark:text-emerald-300" />
              Store, GST Invoice &amp; Integration Settings
            </h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-emerald-200/80">
              Manage verified invoice metadata and inspect live payment,
              courier, and email notification provider readiness.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin"
              className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-[#fff3dc] dark:hover:bg-white/[0.06]"
            >
              ← Admin Dashboard
            </Link>
            <button
              type="button"
              onClick={() => void loadSettings()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* LIVE INTEGRATION READINESS */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/65">
                Razorpay Gateway
              </p>
              <ShieldCheck className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />
            </div>
            <p className="mt-2 text-lg font-black text-stone-900 dark:text-[#fff3dc]">
              {integrations.razorpay?.configured
                ? `Configured (${String(integrations.razorpay.mode || "live").toUpperCase()}${
                    integrations.razorpay.keyPrefix
                      ? ` · ${integrations.razorpay.keyPrefix}`
                      : ""
                  })`
                : "Not Configured"}
            </p>
            <p className="mt-1 text-xs text-stone-600 dark:text-emerald-200/80">
              Webhook secret:{" "}
              <span
                className={
                  integrations.razorpay?.webhookSecretConfigured
                    ? "font-bold text-emerald-700 dark:text-emerald-300"
                    : "font-bold text-amber-700 dark:text-amber-300"
                }
              >
                {integrations.razorpay?.webhookSecretConfigured
                  ? "Configured"
                  : "Missing"}
              </span>{" "}
              · Endpoint: <code>/api/razorpay/webhook</code>
            </p>
            {integrations.razorpay?.statusMessage && (
              <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                {integrations.razorpay.statusMessage}
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/65">
                Shiprocket Live API
              </p>
              <Truck className="h-5 w-5 text-sky-700" />
            </div>
            <p className="mt-2 text-lg font-black text-stone-900 dark:text-[#fff3dc]">
              {integrations.shiprocketConfigured
                ? "Live Credentials Present"
                : "Credentials Missing"}
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
              Live shipping rates, AWB &amp; tracking — zero silent fallback.
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/65">
                Email Notifications
              </p>
              <Mail className="h-5 w-5 text-amber-700 dark:text-amber-300" />
            </div>
            <p className="mt-2 text-lg font-black text-stone-900 dark:text-[#fff3dc]">
              {integrations.notifications?.emailConfigured
                ? `Active (${integrations.notifications.emailProvider || "Resend"})`
                : "Not Configured (Logged Only)"}
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
              {integrations.notifications?.emailConfigured
                ? `From: ${integrations.notifications.fromEmail || "configured"}`
                : "Configure server email provider credentials on Vercel to send live emails."}
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-emerald-200/65">
                WhatsApp (MSGINFO)
              </p>
              <MessageSquare className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />
            </div>
            <p className="mt-2 text-lg font-black text-stone-900 dark:text-[#fff3dc]">
              {integrations.notifications?.whatsappConfigured
                ? "Server Key Present"
                : "Not Configured"}
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
              Admin alerts:{" "}
              {integrations.notifications?.adminWhatsappConfigured
                ? `${integrations.notifications.adminWhatsappCount || 1} recipient configured`
                : "Set ADMIN_WHATSAPP_NUMBER"}
              . Queue-only API (delivery not confirmed via webhook).
            </p>
            <div className="mt-3 space-y-1.5 border-t border-stone-100 pt-2.5 dark:border-emerald-900/50">
              {(
                [
                  {
                    key: "notifications_whatsapp_enabled",
                    label: "Master Channel",
                    value: whatsappControls.notifications_whatsapp_enabled,
                  },
                  {
                    key: "customer_enabled",
                    label: "Customer Alerts",
                    value: whatsappControls.customer_enabled,
                  },
                  {
                    key: "admin_enabled",
                    label: "Admin Alerts",
                    value: whatsappControls.admin_enabled,
                  },
                  {
                    key: "seller_enabled",
                    label: "Seller Alerts",
                    value: whatsappControls.seller_enabled,
                  },
                ] as const
              ).map((toggle) => (
                <div
                  key={toggle.key}
                  className="flex items-center justify-between text-[11px]"
                >
                  <span className="font-semibold text-stone-700 dark:text-emerald-100">
                    {toggle.label}
                  </span>
                  <button
                    type="button"
                    disabled={savingWhatsappControl === toggle.key}
                    onClick={() =>
                      void toggleWhatsappControl(toggle.key, !toggle.value)
                    }
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                      toggle.value
                        ? "bg-emerald-700 text-white hover:bg-emerald-800"
                        : "bg-stone-200 text-stone-700 hover:bg-stone-300 dark:bg-emerald-950 dark:text-emerald-200/70"
                    } disabled:opacity-50`}
                  >
                    {savingWhatsappControl === toggle.key
                      ? "..."
                      : toggle.value
                        ? "ON"
                        : "OFF"}
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Link
                href="/admin/control-center?q=WhatsApp"
                className="rounded-lg border border-stone-300 px-2.5 py-1 text-[11px] font-bold text-stone-700 hover:bg-stone-100 dark:border-emerald-800/70 dark:text-emerald-100 dark:hover:bg-emerald-950/60"
              >
                Control Center
              </Link>
              <button
                type="button"
                disabled={
                  testingWhatsapp ||
                  !integrations.notifications?.whatsappConfigured ||
                  !integrations.notifications?.adminWhatsappConfigured
                }
                onClick={sendAdminWhatsappTest}
                className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {testingWhatsapp ? "Queueing..." : "Send Admin Test"}
              </button>
            </div>
          </div>
        </div>

        {migrationPending && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200">
            The <code>sf_store_settings</code> table is not installed in the
            database yet. Apply migration{" "}
            <code>20261123_ecommerce_coupons_offers_refunds_fulfillment.sql</code>{" "}
            to persist changes.
          </div>
        )}
        {message && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4" />
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* BUSINESS & GST INVOICE SETTINGS FORM */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <h2 className="text-xl font-black text-stone-900 dark:text-[#fff3dc]">
            Business &amp; Invoice Details
          </h2>
          <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
            Leave GSTIN blank if not registered — Swamy Foods never displays a
            fabricated GSTIN on customer invoices.
          </p>

          <form
            onSubmit={saveSettings}
            className="mt-5 grid gap-4 md:grid-cols-3"
          >
            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Store Display Name
              </label>
              <input
                required
                value={form.business_name}
                onChange={(e) =>
                  setForm((f) => ({ ...f, business_name: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Legal Entity Name (Optional)
              </label>
              <input
                value={form.legal_entity_name}
                onChange={(e) =>
                  setForm((f) => ({ ...f, legal_entity_name: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Website Domain
              </label>
              <input
                required
                value={form.website_domain}
                onChange={(e) =>
                  setForm((f) => ({ ...f, website_domain: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                GSTIN (15 chars, leave blank if unregistered)
              </label>
              <input
                value={form.gstin}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    gstin: e.target.value.toUpperCase().trim(),
                  }))
                }
                placeholder="e.g. 37AAAAA0000A1Z5"
                maxLength={15}
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 font-mono text-sm uppercase outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                FSSAI License Number (Optional)
              </label>
              <input
                value={form.fssai_license}
                onChange={(e) =>
                  setForm((f) => ({ ...f, fssai_license: e.target.value }))
                }
                placeholder="14-digit FSSAI number"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 font-mono text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Support Phone
              </label>
              <input
                required
                value={form.support_phone}
                onChange={(e) =>
                  setForm((f) => ({ ...f, support_phone: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Support Email
              </label>
              <input
                type="email"
                required
                value={form.support_email}
                onChange={(e) =>
                  setForm((f) => ({ ...f, support_email: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Business Address
              </label>
              <input
                required
                value={form.business_address}
                onChange={(e) =>
                  setForm((f) => ({ ...f, business_address: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                City
              </label>
              <input
                required
                value={form.city}
                onChange={(e) =>
                  setForm((f) => ({ ...f, city: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                State
              </label>
              <input
                required
                value={form.state}
                onChange={(e) =>
                  setForm((f) => ({ ...f, state: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Pickup PIN Code
              </label>
              <input
                required
                value={form.pincode}
                onChange={(e) =>
                  setForm((f) => ({ ...f, pincode: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 font-mono text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Invoice Footer Note
              </label>
              <input
                value={form.invoice_footer_note}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    invoice_footer_note: e.target.value,
                  }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-6 py-3 text-sm font-black text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? "Saving..." : "Save Store & Invoice Settings"}
              </button>
            </div>
          </form>
        </section>

        <AdminWhatsappSettingsCard />

        {/* NOTIFICATION DISPATCH LOG */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <h2 className="mb-4 text-xl font-black text-stone-900 dark:text-[#fff3dc]">
            Recent Notification Events ({notifications.length})
          </h2>
          {notifications.length === 0 ? (
            <p className="text-xs text-stone-500 dark:text-emerald-200/65">
              No notification events logged yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                    <th className="p-3">Time</th>
                    <th className="p-3">Event</th>
                    <th className="p-3">Recipient</th>
                    <th className="p-3">Subject</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/45">
                  {notifications.map((n) => (
                    <tr key={n.id}>
                      <td className="p-3 whitespace-nowrap text-stone-500 dark:text-emerald-200/65">
                        {new Date(n.created_at).toLocaleString("en-IN", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="p-3 font-mono font-bold">
                        {n.event_type}
                      </td>
                      <td className="p-3">{n.recipient || "—"}</td>
                      <td className="p-3">{n.subject || "—"}</td>
                      <td className="p-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                            n.status === "sent"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"
                              : n.status === "failed"
                                ? "bg-rose-100 text-rose-800 dark:bg-rose-900/45 dark:text-rose-300"
                                : "bg-amber-100 text-amber-900 dark:bg-amber-900/45 dark:text-amber-200"
                          }`}
                        >
                          {n.status}
                        </span>
                        {n.error_message && (
                          <p className="mt-1 text-[10px] text-stone-500 dark:text-emerald-200/65">
                            {n.error_message}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
