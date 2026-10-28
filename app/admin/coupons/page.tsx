
"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";

type Coupon = {
  id: string;
  code: string;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  min_order_amount: number;
  max_discount: number | null;
  usage_limit: number | null;
  usage_count: number;
  starts_at: string;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
};

type CouponForm = {
  code: string;
  discount_type: "percentage" | "fixed";
  discount_value: string;
  min_order_amount: string;
  max_discount: string;
  usage_limit: string;
  starts_at: string;
  expires_at: string;
};

const emptyForm: CouponForm = {
  code: "",
  discount_type: "percentage",
  discount_value: "10",
  min_order_amount: "0",
  max_discount: "",
  usage_limit: "",
  starts_at: "",
  expires_at: "",
};

export default function AdminCouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [form, setForm] = useState<CouponForm>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changingId, setChangingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const getToken = useCallback(async () => {
    const { data, error } = await supabase.auth.getSession();

    if (error || !data.session?.access_token) {
      throw new Error("దయచేసి Admin ఖాతాలో Login అవ్వండి.");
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
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "కూపన్ల వివరాలు తెరవలేకపోయాం."
        );
      }

      setCoupons(result.coupons || []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "కూపన్ల వివరాలు తెరవలేకపోయాం."
      );
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  function updateForm<K extends keyof CouponForm>(
    field: K,
    value: CouponForm[K]
  ) {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  }

  async function createCoupon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setSaving(true);
    setMessage("");
    setError("");

    try {
      const token = await getToken();

      const response = await fetch("/api/admin/coupons", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          code: form.code.trim().toUpperCase(),
          discount_type: form.discount_type,
          discount_value: Number(form.discount_value),
          min_order_amount: Number(form.min_order_amount || 0),
          max_discount: form.max_discount
            ? Number(form.max_discount)
            : null,
          usage_limit: form.usage_limit
            ? Number(form.usage_limit)
            : null,
          starts_at: form.starts_at
            ? new Date(form.starts_at).toISOString()
            : new Date().toISOString(),
          expires_at: form.expires_at
            ? new Date(form.expires_at).toISOString()
            : null,
          is_active: true,
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "కూపన్ సృష్టించలేకపోయాం."
        );
      }

      setMessage(
        `${result.coupon.code} కూపన్ విజయవంతంగా సృష్టించబడింది.`
      );

      setForm({ ...emptyForm });

      await loadCoupons();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "కూపన్ సృష్టించలేకపోయాం."
      );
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
        throw new Error(
          result.error || "కూపన్ స్థితిని మార్చలేకపోయాం."
        );
      }

      setMessage(
        `${coupon.code} కూపన్ ${
          !coupon.is_active ? "ఆన్" : "ఆఫ్"
        } చేయబడింది.`
      );

      await loadCoupons();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "కూపన్ స్థితిని మార్చలేకపోయాం."
      );
    } finally {
      setChangingId(null);
    }
  }

  function formatDate(value: string | null) {
    if (!value) return "గడువు లేదు";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "—";

    return date.toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }

  function formatDiscount(coupon: Coupon) {
    if (coupon.discount_type === "percentage") {
      return `${coupon.discount_value}%`;
    }

    return `₹${Number(coupon.discount_value).toLocaleString("en-IN")}`;
  }

  return (
    <main className="min-h-screen bg-gray-100 p-4 md:p-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-green-800">
              Coupons &amp; Discounts
            </h1>
            <p className="mt-2 text-gray-600">
              కస్టమర్ల కోసం డిస్కౌంట్ కూపన్లను నిర్వహించండి.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadCoupons()}
            disabled={loading}
            className="rounded-lg bg-green-700 px-5 py-3 font-semibold text-white hover:bg-green-800 disabled:opacity-50"
          >
            {loading ? "తెరుస్తోంది..." : "మళ్లీ తెరవండి"}
          </button>
        </div>

        {message && (
          <div className="mb-5 rounded-lg border border-green-300 bg-green-50 p-4 text-green-800">
            {message}
          </div>
        )}

        {error && (
          <div className="mb-5 rounded-lg border border-red-300 bg-red-50 p-4 text-red-700">
            {error}
          </div>
        )}

        <section className="mb-8 rounded-xl bg-white p-5 shadow md:p-7">
          <h2 className="mb-5 text-xl font-bold">
            కొత్త కూపన్ సృష్టించండి
          </h2>

          <form onSubmit={createCoupon} className="grid gap-5 md:grid-cols-2">
            <div>
              <label className="mb-2 block font-semibold">
                కూపన్ కోడ్
              </label>
              <input
                value={form.code}
                onChange={(event) =>
                  updateForm("code", event.target.value.toUpperCase())
                }
                placeholder="ఉదా: WELCOME10"
                required
                minLength={3}
                maxLength={40}
                pattern="[A-Za-z0-9_-]+"
                className="w-full rounded-lg border p-3 uppercase"
              />
              <p className="mt-1 text-sm text-gray-500">
                ఇంగ్లీష్ అక్షరాలు, సంఖ్యలు, _ లేదా - ఉపయోగించండి.
              </p>
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                డిస్కౌంట్ రకం
              </label>
              <select
                value={form.discount_type}
                onChange={(event) =>
                  updateForm(
                    "discount_type",
                    event.target.value as "percentage" | "fixed"
                  )
                }
                className="w-full rounded-lg border p-3"
              >
                <option value="percentage">శాతం (%)</option>
                <option value="fixed">స్థిర మొత్తం (₹)</option>
              </select>
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                డిస్కౌంట్ విలువ
              </label>
              <input
                type="number"
                min="0.01"
                max={form.discount_type === "percentage" ? "100" : undefined}
                step="0.01"
                required
                value={form.discount_value}
                onChange={(event) =>
                  updateForm("discount_value", event.target.value)
                }
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                కనీస ఆర్డర్ మొత్తం (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.min_order_amount}
                onChange={(event) =>
                  updateForm("min_order_amount", event.target.value)
                }
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                గరిష్ఠ డిస్కౌంట్ (₹) — ఐచ్ఛికం
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={form.max_discount}
                onChange={(event) =>
                  updateForm("max_discount", event.target.value)
                }
                placeholder="ఉదా: 200"
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                మొత్తం ఉపయోగాల పరిమితి — ఐచ్ఛికం
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={form.usage_limit}
                onChange={(event) =>
                  updateForm("usage_limit", event.target.value)
                }
                placeholder="ఉదా: 100"
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                ప్రారంభ తేదీ — ఐచ్ఛికం
              </label>
              <input
                type="datetime-local"
                value={form.starts_at}
                onChange={(event) =>
                  updateForm("starts_at", event.target.value)
                }
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-2 block font-semibold">
                గడువు తేదీ — ఐచ్ఛికం
              </label>
              <input
                type="datetime-local"
                value={form.expires_at}
                onChange={(event) =>
                  updateForm("expires_at", event.target.value)
                }
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-lg bg-green-700 px-6 py-3 font-bold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto"
              >
                {saving ? "సృష్టిస్తోంది..." : "＋ కూపన్ సృష్టించండి"}
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-xl bg-white p-5 shadow md:p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold">కూపన్ల జాబితా</h2>
            <span className="rounded-full bg-green-100 px-4 py-2 font-semibold text-green-800">
              మొత్తం: {coupons.length}
            </span>
          </div>

          {loading ? (
            <p className="py-8 text-center text-gray-500">
              కూపన్ల వివరాలు తెరుస్తున్నాం...
            </p>
          ) : coupons.length === 0 ? (
            <p className="py-8 text-center text-gray-500">
              ఇంకా కూపన్లు సృష్టించలేదు.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] border-collapse text-left">
                <thead>
                  <tr className="border-b bg-gray-50">
                    <th className="p-3">కూపన్</th>
                    <th className="p-3">డిస్కౌంట్</th>
                    <th className="p-3">కనీస ఆర్డర్</th>
                    <th className="p-3">ఉపయోగాలు</th>
                    <th className="p-3">గడువు</th>
                    <th className="p-3">స్థితి</th>
                    <th className="p-3">చర్య</th>
                  </tr>
                </thead>

                <tbody>
                  {coupons.map((coupon) => (
                    <tr key={coupon.id} className="border-b last:border-0">
                      <td className="p-3">
                        <p className="font-bold">{coupon.code}</p>
                        <p className="mt-1 text-xs text-gray-500">
                          సృష్టించిన తేదీ: {formatDate(coupon.created_at)}
                        </p>
                      </td>

                      <td className="p-3 font-semibold text-green-700">
                        {formatDiscount(coupon)}
                      </td>

                      <td className="p-3">
                        ₹{Number(coupon.min_order_amount).toLocaleString("en-IN")}
                      </td>

                      <td className="p-3">
                        {coupon.usage_count} / {coupon.usage_limit ?? "పరిమితి లేదు"}
                      </td>

                      <td className="p-3">
                        {formatDate(coupon.expires_at)}
                      </td>

                      <td className="p-3">
                        <span
                          className={`rounded-full px-3 py-1 text-sm font-semibold ${
                            coupon.is_active
                              ? "bg-green-100 text-green-800"
                              : "bg-red-100 text-red-700"
                          }`}
                        >
                          {coupon.is_active ? "ఆన్" : "ఆఫ్"}
                        </span>
                      </td>

                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => void toggleCoupon(coupon)}
                          disabled={changingId === coupon.id}
                          className={`rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50 ${
                            coupon.is_active
                              ? "bg-red-600 hover:bg-red-700"
                              : "bg-green-700 hover:bg-green-800"
                          }`}
                        >
                          {changingId === coupon.id
                            ? "మారుస్తోంది..."
                            : coupon.is_active
                              ? "ఆఫ్ చేయండి"
                              : "ఆన్ చేయండి"}
                        </button>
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
