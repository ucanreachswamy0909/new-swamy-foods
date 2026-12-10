"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Edit3,
  Megaphone,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";

type OfferRecord = {
  id: string;
  title: string;
  subtitle: string | null;
  banner_message: string | null;
  cta_href: string | null;
  scope: "storewide" | "category" | "product" | "banner_only";
  discount_type: "percentage" | "fixed" | "none";
  discount_value: number;
  max_discount: number | null;
  min_order_amount: number;
  min_weight_grams: number;
  eligible_category_slugs: string[] | null;
  eligible_product_ids: string[] | null;
  priority: number;
  stackable_with_coupons: boolean;
  show_homepage_banner: boolean;
  show_checkout_banner: boolean;
  starts_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  usage_count: number;
  created_at: string;
};

type OfferForm = {
  id: string | null;
  title: string;
  subtitle: string;
  banner_message: string;
  cta_href: string;
  scope: "storewide" | "category" | "product" | "banner_only";
  discount_type: "percentage" | "fixed" | "none";
  discount_value: string;
  max_discount: string;
  min_order_amount: string;
  min_weight_kg: string;
  eligible_category_slugs: string;
  priority: string;
  stackable_with_coupons: boolean;
  show_homepage_banner: boolean;
  show_checkout_banner: boolean;
  starts_at: string;
  expires_at: string;
  is_active: boolean;
};

const emptyForm: OfferForm = {
  id: null,
  title: "",
  subtitle: "",
  banner_message: "",
  cta_href: "/shop",
  scope: "storewide",
  discount_type: "percentage",
  discount_value: "5",
  max_discount: "",
  min_order_amount: "0",
  min_weight_kg: "0",
  eligible_category_slugs: "",
  priority: "10",
  stackable_with_coupons: false,
  show_homepage_banner: true,
  show_checkout_banner: false,
  starts_at: "",
  expires_at: "",
  is_active: true,
};

function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminOffersPage() {
  const [offers, setOffers] = useState<OfferRecord[]>([]);
  const [form, setForm] = useState<OfferForm>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: err } = await supabase.auth.getSession();
    if (err || !data.session?.access_token) {
      throw new Error("Please sign in with your Admin account.");
    }
    return data.session.access_token;
  }, []);

  const loadOffers = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const token = await getToken();
      const res = await fetch("/api/admin/offers", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load offers.");
      }
      setOffers(Array.isArray(json.offers) ? json.offers : []);
      setNotice(json.notice ? String(json.notice) : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load offers.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadOffers();
    });
    return () => {
      active = false;
    };
  }, [loadOffers]);

  function startEdit(offer: OfferRecord) {
    setForm({
      id: offer.id,
      title: offer.title,
      subtitle: offer.subtitle || "",
      banner_message: offer.banner_message || "",
      cta_href: offer.cta_href || "/shop",
      scope: offer.scope,
      discount_type: offer.discount_type,
      discount_value: String(offer.discount_value || 0),
      max_discount:
        offer.max_discount != null ? String(offer.max_discount) : "",
      min_order_amount: String(offer.min_order_amount || 0),
      min_weight_kg:
        offer.min_weight_grams > 0 ? String(offer.min_weight_grams / 1000) : "0",
      eligible_category_slugs: Array.isArray(offer.eligible_category_slugs)
        ? offer.eligible_category_slugs.join(", ")
        : "",
      priority: String(offer.priority ?? 10),
      stackable_with_coupons: Boolean(offer.stackable_with_coupons),
      show_homepage_banner: Boolean(offer.show_homepage_banner),
      show_checkout_banner: Boolean(offer.show_checkout_banner),
      starts_at: toLocalInput(offer.starts_at),
      expires_at: toLocalInput(offer.expires_at),
      is_active: offer.is_active,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const weightKg = Number(form.min_weight_kg || 0);
      const cats = form.eligible_category_slugs
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

      const res = await fetch("/api/admin/offers", {
        method: form.id ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...(form.id ? { id: form.id } : {}),
          title: form.title.trim(),
          subtitle: form.subtitle.trim() || null,
          banner_message: form.banner_message.trim() || null,
          cta_href: form.cta_href.trim() || "/shop",
          scope: form.scope,
          discount_type: form.scope === "banner_only" ? "none" : form.discount_type,
          discount_value:
            form.scope === "banner_only" || form.discount_type === "none"
              ? 0
              : Number(form.discount_value || 0),
          max_discount: form.max_discount ? Number(form.max_discount) : null,
          min_order_amount: Number(form.min_order_amount || 0),
          min_weight_grams:
            Number.isFinite(weightKg) && weightKg > 0
              ? Math.round(weightKg * 1000)
              : 0,
          eligible_category_slugs: cats.length > 0 ? cats : null,
          priority: Number(form.priority || 10),
          stackable_with_coupons: form.stackable_with_coupons,
          show_homepage_banner: form.show_homepage_banner,
          show_checkout_banner: form.show_checkout_banner,
          starts_at: form.starts_at
            ? new Date(form.starts_at).toISOString()
            : null,
          expires_at: form.expires_at
            ? new Date(form.expires_at).toISOString()
            : null,
          is_active: form.is_active,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to save offer.");
      }
      setMessage(
        `Offer "${form.title.trim()}" ${form.id ? "updated" : "created"} successfully.`
      );
      setForm({ ...emptyForm });
      await loadOffers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save offer.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleOffer(offer: OfferRecord) {
    setBusyId(offer.id);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/offers", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: offer.id, is_active: !offer.is_active }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to update offer.");
      }
      setMessage(
        `"${offer.title}" is now ${!offer.is_active ? "enabled" : "disabled"}.`
      );
      await loadOffers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update offer.");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteOffer(offer: OfferRecord) {
    setBusyId(offer.id);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const res = await fetch(
        `/api/admin/offers?id=${encodeURIComponent(offer.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to delete offer.");
      }
      setMessage(`"${offer.title}" deleted.`);
      await loadOffers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete offer.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="min-h-screen bg-stone-100 p-4 text-stone-900 md:p-8 dark:bg-[#071711] dark:text-[#fff3dc]">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-300">
              SWAMY FOODS · Promotions
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-black text-emerald-950 dark:text-[#fff3dc]">
              <Megaphone className="h-7 w-7 text-emerald-700 dark:text-emerald-300" />
              Offers &amp; Banners Management
            </h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-emerald-200/80">
              Schedule storewide or category promotional offers and homepage /
              checkout banners. Anti-stacking policy prevents accidental double
              discounting by default.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin"
              className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-[#fff3dc] dark:hover:bg-white/[0.06]"
            >
              ← Admin Dashboard
            </Link>
            <Link
              href="/admin/coupons"
              className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200"
            >
              Manage Coupons
            </Link>
            <button
              type="button"
              onClick={() => void loadOffers()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200">
            {notice}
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

        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 className="text-xl font-black text-stone-900 dark:text-[#fff3dc]">
              {form.id ? `Edit Offer: ${form.title}` : "Create Offer or Banner"}
            </h2>
            {form.id && (
              <button
                type="button"
                onClick={() => setForm({ ...emptyForm })}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-50 dark:border-emerald-800/70 dark:text-emerald-100 dark:hover:bg-white/[0.06]"
              >
                <X className="h-3.5 w-3.5" /> Cancel Edit
              </button>
            )}
          </div>

          <form onSubmit={saveOffer} className="grid gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Offer Title
              </label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="e.g. Sankranti Heritage Offer"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Offer Scope
              </label>
              <select
                value={form.scope}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    scope: e.target.value as OfferForm["scope"],
                  }))
                }
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70 dark:bg-[#0c2119]"
              >
                <option value="storewide">Storewide Discount</option>
                <option value="category">Category Discount</option>
                <option value="product">Product Discount</option>
                <option value="banner_only">Announcement Banner Only</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Priority (lower = higher priority)
              </label>
              <input
                type="number"
                min="1"
                max="999"
                value={form.priority}
                onChange={(e) =>
                  setForm((f) => ({ ...f, priority: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            {form.scope !== "banner_only" && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                    Discount Type
                  </label>
                  <select
                    value={form.discount_type}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        discount_type: e.target
                          .value as OfferForm["discount_type"],
                      }))
                    }
                    className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70 dark:bg-[#0c2119]"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed Amount (₹)</option>
                    <option value="none">No Auto Discount</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                    Discount Value
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.discount_value}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, discount_value: e.target.value }))
                    }
                    className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                    Min Order Amount (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.min_order_amount}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        min_order_amount: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
                  />
                </div>
              </>
            )}

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Banner Text (Homepage / Checkout Bar)
              </label>
              <input
                value={form.banner_message}
                onChange={(e) =>
                  setForm((f) => ({ ...f, banner_message: e.target.value }))
                }
                placeholder="e.g. Freshly prepared Madugula Halwa — Pan-India shipping via Shiprocket"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Banner Link URL
              </label>
              <input
                value={form.cta_href}
                onChange={(e) =>
                  setForm((f) => ({ ...f, cta_href: e.target.value }))
                }
                placeholder="/shop"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Start Date — Optional
              </label>
              <input
                type="datetime-local"
                value={form.starts_at}
                onChange={(e) =>
                  setForm((f) => ({ ...f, starts_at: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                End Date — Optional
              </label>
              <input
                type="datetime-local"
                value={form.expires_at}
                onChange={(e) =>
                  setForm((f) => ({ ...f, expires_at: e.target.value }))
                }
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Category Slugs (optional)
              </label>
              <input
                value={form.eligible_category_slugs}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    eligible_category_slugs: e.target.value,
                  }))
                }
                placeholder="e.g. madugula-halwa"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-3 flex flex-wrap gap-5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xs font-semibold text-stone-800 dark:border-emerald-900/60 dark:bg-[#0f291f] dark:text-[#fff3dc]">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.show_homepage_banner}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      show_homepage_banner: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                Show Homepage Announcement Bar
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.show_checkout_banner}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      show_checkout_banner: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                Show Checkout Offer Notice
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.stackable_with_coupons}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      stackable_with_coupons: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                Allow Stacking with Coupons (Off = Best Single Discount Wins)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, is_active: e.target.checked }))
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                Active
              </label>
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-6 py-3 text-sm font-black text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                {saving
                  ? "Saving..."
                  : form.id
                    ? "Save Offer Changes"
                    : "Create Offer"}
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <h2 className="mb-4 text-xl font-black text-stone-900 dark:text-[#fff3dc]">
            Configured Offers &amp; Banners ({offers.length})
          </h2>

          {loading ? (
            <p className="py-8 text-center text-sm text-stone-500 dark:text-emerald-200/65">Loading...</p>
          ) : offers.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-500 dark:text-emerald-200/65">
              No offers or banners configured yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-600 dark:border-emerald-900/60 dark:bg-[#0f291f] dark:text-emerald-200/80">
                    <th className="p-3">Title &amp; Banner</th>
                    <th className="p-3">Scope &amp; Discount</th>
                    <th className="p-3">Placement</th>
                    <th className="p-3">Priority / Stacking</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/45">
                  {offers.map((offer) => (
                    <tr key={offer.id} className="hover:bg-stone-50/70">
                      <td className="p-3">
                        <p className="font-black text-stone-900 dark:text-[#fff3dc]">{offer.title}</p>
                        {offer.banner_message && (
                          <p className="mt-0.5 text-stone-600 dark:text-emerald-200/80">
                            {offer.banner_message}
                          </p>
                        )}
                      </td>
                      <td className="p-3">
                        <p className="font-bold capitalize text-emerald-800 dark:text-emerald-300">
                          {offer.scope.replaceAll("_", " ")}
                        </p>
                        <p className="text-stone-600 dark:text-emerald-200/80">
                          {offer.discount_type === "percentage"
                            ? `${offer.discount_value}% OFF`
                            : offer.discount_type === "fixed"
                              ? `₹${offer.discount_value} OFF`
                              : "Banner only"}
                        </p>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1">
                          {offer.show_homepage_banner && (
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900/45 dark:text-amber-200">
                              Homepage
                            </span>
                          )}
                          {offer.show_checkout_banner && (
                            <span className="rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900">
                              Checkout
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <p className="font-mono font-bold">P{offer.priority}</p>
                        <p className="text-[11px] text-stone-500 dark:text-emerald-200/65">
                          {offer.stackable_with_coupons
                            ? "Stackable"
                            : "No double-stacking"}
                        </p>
                      </td>
                      <td className="p-3">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                            offer.is_active
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"
                              : "bg-rose-100 text-rose-700 dark:bg-rose-900/45 dark:text-rose-300"
                          }`}
                        >
                          {offer.is_active ? "Active" : "Paused"}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEdit(offer)}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-bold text-stone-700 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-100 dark:hover:bg-white/[0.06]"
                          >
                            <Edit3 className="h-3 w-3" /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={busyId === offer.id}
                            onClick={() => void toggleOffer(offer)}
                            className={`rounded-lg px-2.5 py-1.5 font-bold text-white disabled:opacity-50 ${
                              offer.is_active
                                ? "bg-rose-600 hover:bg-rose-700"
                                : "bg-emerald-700 hover:bg-emerald-800"
                            }`}
                          >
                            {offer.is_active ? "Pause" : "Activate"}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === offer.id}
                            onClick={() => void deleteOffer(offer)}
                            title="Delete offer"
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/50 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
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
