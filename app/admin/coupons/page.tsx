"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Archive,
  CheckCircle2,
  Edit3,
  Gift,
  Plus,
  RefreshCw,
  Tag,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";

type CouponMetrics = {
  views: number;
  applies: number;
  redemptions: number;
  totalDiscount: number;
};

type Coupon = {
  id: string;
  code: string;
  display_name?: string | null;
  description?: string | null;
  campaign_type?: string | null;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  min_order_amount: number;
  max_discount: number | null;
  usage_limit: number | null;
  usage_count: number;
  max_uses_per_customer?: number | null;
  min_eligible_weight_grams?: number | null;
  new_customer_only?: boolean;
  first_order_only?: boolean;
  eligible_product_ids?: string[] | null;
  eligible_category_slugs?: string[] | null;
  auto_display?: boolean;
  stackable_with_offers?: boolean;
  starts_at: string;
  expires_at: string | null;
  is_active: boolean;
  archived_at?: string | null;
  created_at: string;
  metrics?: CouponMetrics;
};

type CouponForm = {
  id: string | null;
  display_name: string;
  code: string;
  description: string;
  campaign_type: string;
  discount_type: "percentage" | "fixed";
  discount_value: string;
  min_order_amount: string;
  max_discount: string;
  min_eligible_weight_kg: string;
  usage_limit: string;
  max_uses_per_customer: string;
  new_customer_only: boolean;
  first_order_only: boolean;
  auto_display: boolean;
  stackable_with_offers: boolean;
  eligible_category_slugs: string;
  eligible_product_ids: string;
  starts_at: string;
  expires_at: string;
  is_active: boolean;
};

const emptyForm: CouponForm = {
  id: null,
  display_name: "",
  code: "",
  description: "",
  campaign_type: "general",
  discount_type: "percentage",
  discount_value: "10",
  min_order_amount: "0",
  max_discount: "",
  min_eligible_weight_kg: "0",
  usage_limit: "",
  max_uses_per_customer: "",
  new_customer_only: false,
  first_order_only: false,
  auto_display: true,
  stackable_with_offers: false,
  eligible_category_slugs: "",
  eligible_product_ids: "",
  starts_at: "",
  expires_at: "",
  is_active: true,
};

function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminCouponsPage() {
  const { dict, formatCurrency, formatDate } = useLanguage();
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [form, setForm] = useState<CouponForm>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changingId, setChangingId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !data.session?.access_token) {
      throw new Error("Please sign in with your Admin account.");
    }
    return data.session.access_token;
  }, []);

  const loadCoupons = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const token = await getToken();
      const response = await fetch("/api/admin/coupons", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to load coupons.");
      }
      setCoupons(result.coupons || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load coupons."
      );
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadCoupons();
    });
    return () => {
      active = false;
    };
  }, [loadCoupons]);

  function updateForm<K extends keyof CouponForm>(
    field: K,
    value: CouponForm[K]
  ) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function applyWelcomeHalwaPreset() {
    setMessage("");
    setError("");
    setForm({
      ...emptyForm,
      display_name: "MADUGULA HALWA",
      code: "MADUGULAHALWA",
      description:
        "10% OFF for newly registered customers on 5 kg or more of Madugula Halwa.",
      campaign_type: "5kg_special",
      discount_type: "percentage",
      discount_value: "10",
      min_order_amount: "0",
      max_discount: "",
      min_eligible_weight_kg: "5",
      usage_limit: "",
      max_uses_per_customer: "1",
      new_customer_only: true,
      first_order_only: true,
      auto_display: true,
      stackable_with_offers: false,
      eligible_category_slugs: "",
      eligible_product_ids: "",
      is_active: true,
    });
  }

  function startEditCoupon(coupon: Coupon) {
    setMessage("");
    setError("");
    const weightGrams = Number(coupon.min_eligible_weight_grams || 0);
    setForm({
      id: coupon.id,
      display_name: coupon.display_name || coupon.code,
      code: coupon.code,
      description: coupon.description || "",
      campaign_type: coupon.campaign_type || "general",
      discount_type: coupon.discount_type || "percentage",
      discount_value: String(coupon.discount_value ?? 10),
      min_order_amount: String(coupon.min_order_amount ?? 0),
      max_discount:
        coupon.max_discount != null ? String(coupon.max_discount) : "",
      min_eligible_weight_kg: weightGrams > 0 ? String(weightGrams / 1000) : "0",
      usage_limit: coupon.usage_limit != null ? String(coupon.usage_limit) : "",
      max_uses_per_customer:
        coupon.max_uses_per_customer != null
          ? String(coupon.max_uses_per_customer)
          : "",
      new_customer_only: Boolean(coupon.new_customer_only),
      first_order_only: Boolean(coupon.first_order_only),
      auto_display: coupon.auto_display !== false,
      stackable_with_offers: Boolean(coupon.stackable_with_offers),
      eligible_category_slugs: Array.isArray(coupon.eligible_category_slugs)
        ? coupon.eligible_category_slugs.join(", ")
        : "",
      eligible_product_ids: Array.isArray(coupon.eligible_product_ids)
        ? coupon.eligible_product_ids.join(", ")
        : "",
      starts_at: toLocalDateTimeInput(coupon.starts_at),
      expires_at: toLocalDateTimeInput(coupon.expires_at),
      is_active: coupon.is_active,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveCoupon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");

    try {
      const token = await getToken();
      const weightKg = Number(form.min_eligible_weight_kg || 0);
      const minEligibleWeightGrams =
        Number.isFinite(weightKg) && weightKg > 0
          ? Math.round(weightKg * 1000)
          : 0;

      const categoryList = form.eligible_category_slugs
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const productList = form.eligible_product_ids
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const payload: Record<string, unknown> = {
        ...(form.id ? { id: form.id } : {}),
        display_name: form.display_name.trim() || form.code.trim().toUpperCase(),
        code: form.code.trim().toUpperCase(),
        description: form.description.trim() || null,
        campaign_type: form.campaign_type,
        discount_type: form.discount_type,
        discount_value: Number(form.discount_value),
        min_order_amount: Number(form.min_order_amount || 0),
        max_discount: form.max_discount ? Number(form.max_discount) : null,
        min_eligible_weight_grams: minEligibleWeightGrams,
        usage_limit: form.usage_limit ? Number(form.usage_limit) : null,
        max_uses_per_customer: form.max_uses_per_customer
          ? Number(form.max_uses_per_customer)
          : null,
        new_customer_only: form.new_customer_only,
        first_order_only: form.first_order_only,
        auto_display: form.auto_display,
        stackable_with_offers: form.stackable_with_offers,
        eligible_category_slugs: categoryList.length > 0 ? categoryList : null,
        eligible_product_ids: productList.length > 0 ? productList : null,
        starts_at: form.starts_at
          ? new Date(form.starts_at).toISOString()
          : new Date().toISOString(),
        expires_at: form.expires_at
          ? new Date(form.expires_at).toISOString()
          : null,
        is_active: form.is_active,
      };

      const response = await fetch("/api/admin/coupons", {
        method: form.id ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to save coupon.");
      }

      const display = result.coupon?.display_name || result.coupon?.code || form.code;
      setMessage(
        `${display} ${form.id ? "updated" : "created"} successfully.${
          result.warning ? ` Note: ${result.warning}` : ""
        }`
      );
      setForm({ ...emptyForm });
      await loadCoupons();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save coupon.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleCoupon(coupon: Coupon) {
    setChangingId(coupon.id);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const response = await fetch("/api/admin/coupons", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: coupon.id,
          is_active: !coupon.is_active,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to update coupon status.");
      }
      setMessage(
        `${coupon.display_name || coupon.code} is now ${!coupon.is_active ? "active" : "disabled"}.`
      );
      await loadCoupons();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update coupon status."
      );
    } finally {
      setChangingId(null);
    }
  }

  async function archiveCoupon(coupon: Coupon) {
    setChangingId(coupon.id);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      const response = await fetch(
        `/api/admin/coupons?id=${encodeURIComponent(coupon.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Unable to archive coupon.");
      }
      setMessage(`${coupon.display_name || coupon.code} archived and disabled.`);
      await loadCoupons();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to archive coupon."
      );
    } finally {
      setChangingId(null);
    }
  }

  function formatCouponDate(value: string | null) {
    if (!value) return "No expiry";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "—";
    return formatDate(parsed, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  const visibleCoupons = coupons.filter((c) =>
    showArchived ? true : !c.archived_at
  );

  return (
    <main className="min-h-screen bg-stone-100 p-4 text-stone-900 md:p-8 dark:bg-[#071711] dark:text-[#fff3dc]">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-300">
              SWAMY FOODS · Promotions
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-black text-emerald-950 dark:text-[#fff3dc]">
              <Tag className="h-7 w-7 text-emerald-700 dark:text-emerald-300" />
              {dict.admin.couponsTitle}
            </h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-emerald-200/80">
              Configure customer welcome offers (including{" "}
              <span className="font-bold text-emerald-900 dark:text-emerald-200">MADUGULA HALWA</span>
              ), weight rules, per-customer limits, schedules, and performance
              tracking.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin"
              className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-[#fff3dc] dark:hover:bg-white/[0.06]"
            >
              ← {dict.admin.backToDashboard}
            </Link>
            <Link
              href="/admin/offers"
              className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-950 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200"
            >
              Offers &amp; Banners
            </Link>
            <LanguageSelector variant="compact" />
            <button
              type="button"
              onClick={() => void loadCoupons()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {loading ? dict.common.loading : dict.admin.refresh}
            </button>
          </div>
        </div>

        {message && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {message}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* CREATE / EDIT COUPON FORM */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-stone-900 dark:text-[#fff3dc]">
                {form.id ? `Edit Coupon (${form.display_name || form.code})` : "Create New Coupon"}
              </h2>
              <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
                Server-enforced eligibility. New-customer coupons remain completely
                hidden from guests and repeat customers.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!form.id && (
                <button
                  type="button"
                  onClick={applyWelcomeHalwaPreset}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200"
                >
                  <Gift className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
                  Preset: MADUGULA HALWA (10% · 5 kg · New Customer)
                </button>
              )}
              {form.id && (
                <button
                  type="button"
                  onClick={() => setForm({ ...emptyForm })}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-100 dark:hover:bg-white/[0.06]"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel Edit
                </button>
              )}
            </div>
          </div>

          <form onSubmit={saveCoupon} className="grid gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Customer Display Name
              </label>
              <input
                value={form.display_name}
                onChange={(e) => updateForm("display_name", e.target.value)}
                placeholder="e.g. MADUGULA HALWA"
                required
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Internal Code (Space-free)
              </label>
              <input
                value={form.code}
                onChange={(e) =>
                  updateForm(
                    "code",
                    e.target.value.toUpperCase().replace(/\s+/g, "")
                  )
                }
                placeholder="e.g. MADUGULAHALWA"
                required
                minLength={3}
                maxLength={40}
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 font-mono text-sm uppercase outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Campaign Type
              </label>
              <select
                value={form.campaign_type}
                onChange={(e) => updateForm("campaign_type", e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70 dark:bg-[#0c2119]"
              >
                <option value="general">General Store Coupon</option>
                <option value="welcome_new_customer">
                  New Customer Welcome
                </option>
                <option value="5kg_special">5 kg Madugula Halwa Special</option>
                <option value="festival">Festival Offer</option>
                <option value="bulk_order">Bulk Order</option>
                <option value="category_offer">Category Offer</option>
                <option value="product_offer">Product Offer</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Discount Type
              </label>
              <select
                value={form.discount_type}
                onChange={(e) =>
                  updateForm(
                    "discount_type",
                    e.target.value as "percentage" | "fixed"
                  )
                }
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70 dark:bg-[#0c2119]"
              >
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Discount Value ({form.discount_type === "percentage" ? "%" : "₹"})
              </label>
              <input
                type="number"
                min="0.01"
                max={form.discount_type === "percentage" ? "100" : undefined}
                step="0.01"
                required
                value={form.discount_value}
                onChange={(e) => updateForm("discount_value", e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Max Discount Cap (₹) — Optional
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={form.max_discount}
                onChange={(e) => updateForm("max_discount", e.target.value)}
                placeholder="No cap"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Min Order Value (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.min_order_amount}
                onChange={(e) => updateForm("min_order_amount", e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Min Eligible Weight (kg)
              </label>
              <input
                type="number"
                min="0"
                step="0.25"
                value={form.min_eligible_weight_kg}
                onChange={(e) =>
                  updateForm("min_eligible_weight_kg", e.target.value)
                }
                placeholder="e.g. 5 for 5 kg"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
              <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                Calculated from actual product weight × qty (5 kg = 5,000 g).
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Total Usage Limit — Optional
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={form.usage_limit}
                onChange={(e) => updateForm("usage_limit", e.target.value)}
                placeholder="Unlimited"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Per-Customer Limit — Optional
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={form.max_uses_per_customer}
                onChange={(e) =>
                  updateForm("max_uses_per_customer", e.target.value)
                }
                placeholder="e.g. 1"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Start Date &amp; Time — Optional
              </label>
              <input
                type="datetime-local"
                value={form.starts_at}
                onChange={(e) => updateForm("starts_at", e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Expiry Date &amp; Time — Optional
              </label>
              <input
                type="datetime-local"
                value={form.expires_at}
                onChange={(e) => updateForm("expires_at", e.target.value)}
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                Customer-Facing Description — Optional
              </label>
              <input
                value={form.description}
                onChange={(e) => updateForm("description", e.target.value)}
                placeholder="Shown on checkout only to eligible customers"
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 dark:border-emerald-800/70"
              />
            </div>

            <div className="md:col-span-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                  Restrict to Category Slugs (comma-separated, optional)
                </label>
                <input
                  value={form.eligible_category_slugs}
                  onChange={(e) =>
                    updateForm("eligible_category_slugs", e.target.value)
                  }
                  placeholder="e.g. madugula-halwa, dry-fruit-halwa"
                  className="w-full rounded-xl border border-stone-300 px-3.5 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-800/70"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-stone-700 dark:text-emerald-100">
                  Restrict to Product IDs (comma-separated, optional)
                </label>
                <input
                  value={form.eligible_product_ids}
                  onChange={(e) =>
                    updateForm("eligible_product_ids", e.target.value)
                  }
                  placeholder="Optional product UUIDs"
                  className="w-full rounded-xl border border-stone-300 px-3.5 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-800/70"
                />
              </div>
            </div>

            <div className="md:col-span-3 flex flex-wrap gap-5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xs font-semibold text-stone-800 dark:border-emerald-900/60 dark:bg-[#0f291f] dark:text-[#fff3dc]">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.new_customer_only}
                  onChange={(e) =>
                    updateForm("new_customer_only", e.target.checked)
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                Newly Registered Customers Only (0 prior paid orders)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.first_order_only}
                  onChange={(e) =>
                    updateForm("first_order_only", e.target.checked)
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                First Order Only
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.auto_display}
                  onChange={(e) => updateForm("auto_display", e.target.checked)}
                  className="h-4 w-4 accent-emerald-700"
                />
                Auto-Display to Eligible Customers on Checkout
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.stackable_with_offers}
                  onChange={(e) =>
                    updateForm("stackable_with_offers", e.target.checked)
                  }
                  className="h-4 w-4 accent-emerald-700"
                />
                Allow Stacking with Store Offers
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => updateForm("is_active", e.target.checked)}
                  className="h-4 w-4 accent-emerald-700"
                />
                Active Immediately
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
                  ? dict.common.saving
                  : form.id
                    ? "Save Coupon Changes"
                    : "Create Coupon"}
              </button>
            </div>
          </form>
        </section>

        {/* COUPONS TABLE WITH ANALYTICS */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-black text-stone-900 dark:text-[#fff3dc]">
              Coupons &amp; Performance
            </h2>
            <div className="flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-stone-600 dark:text-emerald-200/80">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                  className="accent-emerald-700"
                />
                Show Archived
              </label>
              <span className="rounded-full bg-emerald-100 px-3.5 py-1.5 text-xs font-bold text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200">
                {visibleCoupons.length} Coupons
              </span>
            </div>
          </div>

          {loading ? (
            <p className="py-8 text-center text-sm text-stone-500 dark:text-emerald-200/65">
              {dict.common.loading}
            </p>
          ) : visibleCoupons.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-500 dark:text-emerald-200/65">
              No coupons created yet. Use the{" "}
              <strong>MADUGULA HALWA</strong> preset above to launch your
              welcome offer.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase tracking-wider text-stone-600 dark:border-emerald-900/60 dark:bg-[#0f291f] dark:text-emerald-200/80">
                    <th className="p-3">Display Name / Code</th>
                    <th className="p-3">Discount &amp; Rules</th>
                    <th className="p-3">Eligibility</th>
                    <th className="p-3">Viewed / Applied / Redeemed</th>
                    <th className="p-3">Total Savings</th>
                    <th className="p-3">Expiry</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/45">
                  {visibleCoupons.map((coupon) => {
                    const m = coupon.metrics || {
                      views: 0,
                      applies: 0,
                      redemptions: coupon.usage_count || 0,
                      totalDiscount: 0,
                    };
                    const minWeightGrams = Number(
                      coupon.min_eligible_weight_grams || 0
                    );
                    return (
                      <tr key={coupon.id} className="hover:bg-stone-50/70">
                        <td className="p-3">
                          <p className="text-sm font-black text-emerald-950 dark:text-[#fff3dc]">
                            {coupon.display_name || coupon.code}
                          </p>
                          <p className="font-mono text-[11px] text-stone-500 dark:text-emerald-200/65">
                            Code: {coupon.code}
                          </p>
                          <p className="mt-0.5 text-[10px] uppercase tracking-wide text-stone-400 dark:text-emerald-200/55">
                            {coupon.campaign_type || "general"}
                          </p>
                        </td>

                        <td className="p-3 tabular-nums">
                          <p className="font-black text-emerald-800 dark:text-emerald-300">
                            {coupon.discount_type === "percentage"
                              ? `${coupon.discount_value}% OFF`
                              : `${formatCurrency(Number(coupon.discount_value))} OFF`}
                          </p>
                          {coupon.max_discount != null && (
                            <p className="text-[11px] text-stone-500 dark:text-emerald-200/65">
                              Cap: {formatCurrency(Number(coupon.max_discount))}
                            </p>
                          )}
                          {Number(coupon.min_order_amount) > 0 && (
                            <p className="text-[11px] text-stone-500 dark:text-emerald-200/65">
                              Min order:{" "}
                              {formatCurrency(Number(coupon.min_order_amount))}
                            </p>
                          )}
                          {minWeightGrams > 0 && (
                            <p className="font-semibold text-amber-800 dark:text-amber-300">
                              Min weight: {(minWeightGrams / 1000).toFixed(2).replace(/\.00$/, "")} kg
                            </p>
                          )}
                        </td>

                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            {coupon.new_customer_only && (
                              <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900/45 dark:text-amber-200">
                                New Customer Only
                              </span>
                            )}
                            {coupon.first_order_only && (
                              <span className="rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900">
                                1st Order
                              </span>
                            )}
                            {coupon.max_uses_per_customer != null && (
                              <span className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-700 dark:bg-[#071711] dark:text-emerald-100">
                                Max {coupon.max_uses_per_customer}/user
                              </span>
                            )}
                            {!coupon.new_customer_only &&
                              !coupon.first_order_only && (
                                <span className="text-stone-500 dark:text-emerald-200/65">
                                  All customers
                                </span>
                              )}
                          </div>
                        </td>

                        <td className="p-3 font-mono tabular-nums">
                          <span className="font-bold text-stone-700 dark:text-emerald-100">
                            {m.views}
                          </span>{" "}
                          /{" "}
                          <span className="font-bold text-sky-700">
                            {m.applies}
                          </span>{" "}
                          /{" "}
                          <span className="font-bold text-emerald-800 dark:text-emerald-300">
                            {m.redemptions}
                          </span>
                          {coupon.usage_limit != null && (
                            <p className="text-[10px] text-stone-400 dark:text-emerald-200/55">
                              Limit: {coupon.usage_count} / {coupon.usage_limit}
                            </p>
                          )}
                        </td>

                        <td className="p-3 font-bold tabular-nums text-stone-800 dark:text-[#fff3dc]">
                          {formatCurrency(m.totalDiscount)}
                        </td>

                        <td className="p-3 text-stone-600 dark:text-emerald-200/80">
                          {formatCouponDate(coupon.expires_at)}
                        </td>

                        <td className="p-3">
                          {coupon.archived_at ? (
                            <span className="rounded-full bg-stone-200 px-2.5 py-1 text-[11px] font-bold text-stone-700 dark:bg-[#16382b] dark:text-emerald-100">
                              Archived
                            </span>
                          ) : (
                            <span
                              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                                coupon.is_active
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"
                                  : "bg-rose-100 text-rose-700 dark:bg-rose-900/45 dark:text-rose-300"
                              }`}
                            >
                              {coupon.is_active ? "Active" : "Disabled"}
                            </span>
                          )}
                        </td>

                        <td className="p-3">
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEditCoupon(coupon)}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-bold text-stone-700 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-100 dark:hover:bg-white/[0.06]"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>
                            {!coupon.archived_at && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void toggleCoupon(coupon)}
                                  disabled={changingId === coupon.id}
                                  className={`rounded-lg px-2.5 py-1.5 font-bold text-white disabled:opacity-50 ${
                                    coupon.is_active
                                      ? "bg-rose-600 hover:bg-rose-700"
                                      : "bg-emerald-700 hover:bg-emerald-800"
                                  }`}
                                >
                                  {coupon.is_active ? "Disable" : "Enable"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void archiveCoupon(coupon)}
                                  disabled={changingId === coupon.id}
                                  title="Archive coupon"
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-stone-100 px-2.5 py-1.5 font-bold text-stone-700 hover:bg-stone-200 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-[#071711] dark:text-emerald-100 dark:hover:bg-white/[0.12]"
                                >
                                  <Archive className="h-3 w-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
