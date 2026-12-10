"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  Download,
  RefreshCw,
} from "lucide-react";
import { supabase } from "@/lib/supabase";

type ReportResponse = {
  success: boolean;
  generatedAt: string;
  summary: {
    totalOrders: number;
    paidOrders: number;
    cancelledOrders: number;
    shippedOrders: number;
    deliveredOrders: number;
    grossPaidRevenue: number;
    totalDiscountsGiven: number;
    totalShippingCollected: number;
    totalRefundedAmount: number;
    refundCount: number;
    failedRefundsCount: number;
    totalCustomers: number;
    uniqueOrderingCustomers: number;
    repeatCustomers: number;
    lowStockCount: number;
  };
  dailySales: Array<{
    date: string;
    orders: number;
    grossSales: number;
    discounts: number;
    shipping: number;
  }>;
  monthlySales: Array<{
    month: string;
    orders: number;
    grossSales: number;
    discounts: number;
    shipping: number;
  }>;
  productSales: Array<{
    productId: string;
    name: string;
    category: string;
    units: number;
    revenue: number;
    weightGrams: number;
  }>;
  categorySales: Array<{
    category: string;
    units: number;
    revenue: number;
  }>;
  coupons: Array<{
    id: string;
    code: string;
    display_name: string;
    campaign_type: string;
    is_active: boolean;
    usage_count: number;
    usage_limit: number | null;
    min_eligible_weight_grams: number;
  }>;
  offers: Array<{
    id: string;
    title: string;
    scope: string;
    is_active: boolean;
    usage_count: number;
  }>;
  lowStockProducts: Array<{
    id: string;
    name: string;
    category: string | null;
    stock: number;
    price: number;
  }>;
  marketplaceFinancials?: {
    grossProductSales: number;
    shippingCollectedSeparately: number;
    sellerFundedDiscounts: number;
    platformFundedDiscounts: number;
    grossCommissionAndMarginRevenue: number;
    commissionRevenue: number;
    adminPriceMarginRevenue: number;
    sellerPayableBalance: number;
    gatewayFees: number;
    refundAdjustments: number;
    commissionRefundReversals: number;
    platformContribution: number;
    platformContributionNote: string;
    settlementTotals: {
      pending: number;
      eligible: number;
      processing: number;
      paid: number;
      failed: number;
      reversed: number;
    };
  };
};

function exportCsv(filename: string, headers: string[], rows: Array<Array<unknown>>) {
  const esc = (v: unknown) => {
    const raw = String(v ?? "");
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = `\uFEFF${[headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n")}`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const inr = (n: number) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function AdminReportsPage() {
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<
    | "daily"
    | "monthly"
    | "products"
    | "categories"
    | "promotions"
    | "stock"
    | "marketplace"
  >("daily");

  const loadReport = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const { data: sess, error: sessErr } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (sessErr || !token) {
        throw new Error("Please sign in with your Admin account.");
      }
      const res = await fetch("/api/admin/reports", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load reports.");
      }
      setData(json as ReportResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load reports.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadReport();
    });
    return () => {
      active = false;
    };
  }, [loadReport]);

  return (
    <main className="min-h-screen bg-stone-100 p-4 text-stone-900 md:p-8 dark:bg-[#071711] dark:text-[#fff3dc]">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-300">
              SWAMY FOODS · Business Intelligence
            </p>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-black text-emerald-950 dark:text-[#fff3dc]">
              <BarChart3 className="h-7 w-7 text-emerald-700 dark:text-emerald-300" />
              Reports &amp; Sales Reconciliation
            </h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-emerald-200/80">
              Live database-verified revenue, product &amp; category breakdown,
              coupon usage, refunds, and low-stock alerts.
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
              onClick={() => void loadReport()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Live Data
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading || !data ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-500 dark:border-emerald-900/60 dark:bg-[#0c2119] dark:text-emerald-200/65">
            Generating live reports...
          </div>
        ) : (
          <>
            {/* KPI CARDS */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <p className="text-xs font-bold text-stone-500 dark:text-emerald-200/65">
                  Gross Paid Revenue
                </p>
                <p className="mt-2 text-2xl font-black tabular-nums text-emerald-800 sm:text-3xl dark:text-emerald-300">
                  {inr(data.summary.grossPaidRevenue)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                  {data.summary.paidOrders} active paid / {data.summary.totalOrders}{" "}
                  total orders
                </p>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <p className="text-xs font-bold text-stone-500 dark:text-emerald-200/65">
                  Discounts &amp; Shipping
                </p>
                <p className="mt-2 text-2xl font-black tabular-nums text-stone-900 dark:text-[#fff3dc]">
                  {inr(data.summary.totalShippingCollected)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                  Shipping collected · Discounts:{" "}
                  {inr(data.summary.totalDiscountsGiven)}
                </p>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <p className="text-xs font-bold text-stone-500 dark:text-emerald-200/65">
                  Refunds &amp; Cancellations
                </p>
                <p className="mt-2 text-2xl font-black tabular-nums text-rose-700 dark:text-rose-300">
                  {inr(data.summary.totalRefundedAmount)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                  {data.summary.refundCount} refunds ({data.summary.failedRefundsCount}{" "}
                  failed) · {data.summary.cancelledOrders} cancelled
                </p>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-[#0c2119]">
                <p className="text-xs font-bold text-stone-500 dark:text-emerald-200/65">
                  Customers &amp; Low Stock
                </p>
                <p className="mt-2 text-2xl font-black tabular-nums text-stone-900 dark:text-[#fff3dc]">
                  {data.summary.uniqueOrderingCustomers} buyers
                </p>
                <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                  {data.summary.repeatCustomers} repeat ·{" "}
                  {data.summary.lowStockCount} low-stock SKUs
                </p>
              </div>
            </div>

            {/* REPORT TABS */}
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["daily", "Daily Sales (30d)"],
                  ["monthly", "Monthly Sales"],
                  ["marketplace", "Marketplace Contribution"],
                  ["products", "Product Sales"],
                  ["categories", "Category Sales"],
                  ["promotions", "Coupons & Offers"],
                  ["stock", `Low Stock (${data.lowStockProducts.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === key
                      ? "bg-emerald-800 text-white"
                      : "border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 dark:border-emerald-800/70 dark:bg-[#0c2119] dark:text-emerald-100 dark:hover:bg-white/[0.06]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* ACTIVE TAB CONTENT */}
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-7 dark:border-emerald-900/60 dark:bg-[#0c2119]">
              {activeTab === "daily" && (
                <div>
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <h2 className="text-lg font-black">Daily Paid Sales</h2>
                    <button
                      type="button"
                      onClick={() =>
                        exportCsv(
                          "swamy-foods-daily-sales.csv",
                          ["Date", "Orders", "Gross Sales", "Discounts", "Shipping"],
                          data.dailySales.map((r) => [
                            r.date,
                            r.orders,
                            r.grossSales,
                            r.discounts,
                            r.shipping,
                          ])
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-bold hover:bg-stone-50 dark:border-emerald-800/70 dark:hover:bg-white/[0.06]"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                          <th className="p-3">Date</th>
                          <th className="p-3">Paid Orders</th>
                          <th className="p-3">Gross Revenue</th>
                          <th className="p-3">Discounts</th>
                          <th className="p-3">Shipping</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 tabular-nums dark:divide-emerald-900/45">
                        {data.dailySales.map((row) => (
                          <tr key={row.date}>
                            <td className="p-3 font-mono font-bold">{row.date}</td>
                            <td className="p-3">{row.orders}</td>
                            <td className="p-3 font-bold text-emerald-800 dark:text-emerald-300">
                              {inr(row.grossSales)}
                            </td>
                            <td className="p-3">{inr(row.discounts)}</td>
                            <td className="p-3">{inr(row.shipping)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === "monthly" && (
                <div>
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <h2 className="text-lg font-black">Monthly Paid Sales</h2>
                    <button
                      type="button"
                      onClick={() =>
                        exportCsv(
                          "swamy-foods-monthly-sales.csv",
                          ["Month", "Orders", "Gross Sales", "Discounts", "Shipping"],
                          data.monthlySales.map((r) => [
                            r.month,
                            r.orders,
                            r.grossSales,
                            r.discounts,
                            r.shipping,
                          ])
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-bold hover:bg-stone-50 dark:border-emerald-800/70 dark:hover:bg-white/[0.06]"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                          <th className="p-3">Month</th>
                          <th className="p-3">Paid Orders</th>
                          <th className="p-3">Gross Revenue</th>
                          <th className="p-3">Discounts</th>
                          <th className="p-3">Shipping</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 tabular-nums dark:divide-emerald-900/45">
                        {data.monthlySales.map((row) => (
                          <tr key={row.month}>
                            <td className="p-3 font-mono font-bold">{row.month}</td>
                            <td className="p-3">{row.orders}</td>
                            <td className="p-3 font-bold text-emerald-800 dark:text-emerald-300">
                              {inr(row.grossSales)}
                            </td>
                            <td className="p-3">{inr(row.discounts)}</td>
                            <td className="p-3">{inr(row.shipping)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === "products" && (
                <div>
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <h2 className="text-lg font-black">Top Selling Products</h2>
                    <button
                      type="button"
                      onClick={() =>
                        exportCsv(
                          "swamy-foods-product-sales.csv",
                          ["Product", "Category", "Units", "Total Weight (g)", "Revenue"],
                          data.productSales.map((r) => [
                            r.name,
                            r.category,
                            r.units,
                            r.weightGrams,
                            r.revenue,
                          ])
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-bold hover:bg-stone-50 dark:border-emerald-800/70 dark:hover:bg-white/[0.06]"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                          <th className="p-3">Product</th>
                          <th className="p-3">Category</th>
                          <th className="p-3">Units Sold</th>
                          <th className="p-3">Weight Sold</th>
                          <th className="p-3">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 tabular-nums dark:divide-emerald-900/45">
                        {data.productSales.map((row) => (
                          <tr key={row.productId}>
                            <td className="p-3 font-bold">{row.name}</td>
                            <td className="p-3 text-stone-600 dark:text-emerald-200/80">{row.category}</td>
                            <td className="p-3">{row.units}</td>
                            <td className="p-3">
                              {row.weightGrams > 0
                                ? `${(row.weightGrams / 1000).toFixed(2)} kg`
                                : "—"}
                            </td>
                            <td className="p-3 font-bold text-emerald-800 dark:text-emerald-300">
                              {inr(row.revenue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === "categories" && (
                <div>
                  <h2 className="mb-4 text-lg font-black">Category Revenue</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                          <th className="p-3">Category</th>
                          <th className="p-3">Units Sold</th>
                          <th className="p-3">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 tabular-nums dark:divide-emerald-900/45">
                        {data.categorySales.map((row) => (
                          <tr key={row.category}>
                            <td className="p-3 font-bold">{row.category}</td>
                            <td className="p-3">{row.units}</td>
                            <td className="p-3 font-bold text-emerald-800 dark:text-emerald-300">
                              {inr(row.revenue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === "promotions" && (
                <div className="space-y-6">
                  <div>
                    <h2 className="mb-3 text-lg font-black">
                      Coupon Redemptions
                    </h2>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                            <th className="p-3">Display Name / Code</th>
                            <th className="p-3">Campaign</th>
                            <th className="p-3">Redemptions</th>
                            <th className="p-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100 tabular-nums dark:divide-emerald-900/45">
                          {data.coupons.map((c) => (
                            <tr key={c.id}>
                              <td className="p-3">
                                <span className="font-bold">
                                  {c.display_name}
                                </span>{" "}
                                <span className="font-mono text-stone-500 dark:text-emerald-200/65">
                                  ({c.code})
                                </span>
                              </td>
                              <td className="p-3 text-stone-600 dark:text-emerald-200/80">
                                {c.campaign_type}
                              </td>
                              <td className="p-3 font-bold">
                                {c.usage_count} / {c.usage_limit ?? "∞"}
                              </td>
                              <td className="p-3">
                                {c.is_active ? "Active" : "Disabled"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <h2 className="mb-3 text-lg font-black">Active Offers</h2>
                    {data.offers.length === 0 ? (
                      <p className="text-xs text-stone-500 dark:text-emerald-200/65">
                        No offers recorded.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                              <th className="p-3">Title</th>
                              <th className="p-3">Scope</th>
                              <th className="p-3">Uses</th>
                              <th className="p-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/45">
                            {data.offers.map((o) => (
                              <tr key={o.id}>
                                <td className="p-3 font-bold">{o.title}</td>
                                <td className="p-3">{o.scope}</td>
                                <td className="p-3">{o.usage_count}</td>
                                <td className="p-3">
                                  {o.is_active ? "Active" : "Paused"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === "stock" && (
                <div>
                  <h2 className="mb-3 flex items-center gap-2 text-lg font-black text-amber-950 dark:text-amber-200">
                    <AlertTriangle className="h-5 w-5 text-amber-600" />
                    Low-Stock Alerts (Stock ≤ 10)
                  </h2>
                  {data.lowStockProducts.length === 0 ? (
                    <p className="text-xs text-stone-600 dark:text-emerald-200/80">
                      All active products currently have more than 10 units in
                      stock.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b bg-stone-50 text-[11px] uppercase text-stone-600 dark:bg-[#0f291f] dark:text-emerald-200/80">
                            <th className="p-3">Product</th>
                            <th className="p-3">Category</th>
                            <th className="p-3">Price</th>
                            <th className="p-3">Remaining Stock</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100 tabular-nums dark:divide-emerald-900/45">
                          {data.lowStockProducts.map((p) => (
                            <tr key={p.id}>
                              <td className="p-3 font-bold">{p.name}</td>
                              <td className="p-3 text-stone-600 dark:text-emerald-200/80">
                                {p.category || "—"}
                              </td>
                              <td className="p-3">{inr(p.price)}</td>
                              <td className="p-3 font-black text-rose-700 dark:text-rose-300">
                                {p.stock}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
              {activeTab === "marketplace" && data.marketplaceFinancials && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-black text-emerald-950 dark:text-[#fff3dc]">
                        Marketplace Financial Summary &amp; Platform Contribution
                      </h2>
                      <p className="mt-1 max-w-3xl text-xs text-stone-600 dark:text-emerald-200/80">
                        {data.marketplaceFinancials.platformContributionNote}
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-emerald-900/60 dark:bg-[#0f291f]">
                      <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
                        Gross Product Sales (Excl. Shipping)
                      </p>
                      <p className="mt-1 text-xl font-black text-stone-900 dark:text-[#fff3dc]">
                        {inr(data.marketplaceFinancials.grossProductSales)}
                      </p>
                      <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                        Shipping Separate:{" "}
                        {inr(data.marketplaceFinancials.shippingCollectedSeparately)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800/70 dark:bg-emerald-950/60">
                      <p className="text-[11px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
                        Commission &amp; Margin Revenue
                      </p>
                      <p className="mt-1 text-xl font-black text-emerald-900 dark:text-emerald-200">
                        {inr(data.marketplaceFinancials.grossCommissionAndMarginRevenue)}
                      </p>
                      <p className="mt-1 text-[11px] text-emerald-800 dark:text-emerald-300">
                        Commission: {inr(data.marketplaceFinancials.commissionRevenue)} ·
                        Price Margin: {inr(data.marketplaceFinancials.adminPriceMarginRevenue)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-950/45">
                      <p className="text-[11px] font-bold uppercase text-amber-800 dark:text-amber-300">
                        Platform Contribution (Not Net Profit)
                      </p>
                      <p
                        className={`mt-1 text-xl font-black ${
                          data.marketplaceFinancials.platformContribution < 0
                            ? "text-rose-700 dark:text-rose-300"
                            : "text-amber-950 dark:text-amber-200"
                        }`}
                      >
                        {inr(data.marketplaceFinancials.platformContribution)}
                      </p>
                      <p className="mt-1 text-[11px] text-amber-900 dark:text-amber-200">
                        After platform coupons (-{inr(data.marketplaceFinancials.platformFundedDiscounts)}), gateway fees (-{inr(data.marketplaceFinancials.gatewayFees)}), reversals (-{inr(data.marketplaceFinancials.commissionRefundReversals)})
                      </p>
                    </div>

                    <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-emerald-900/60 dark:bg-[#0f291f]">
                      <p className="text-[11px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
                        Unsettled Seller Payable Balance
                      </p>
                      <p className="mt-1 text-xl font-black text-emerald-800 dark:text-emerald-300">
                        {inr(data.marketplaceFinancials.sellerPayableBalance)}
                      </p>
                      <p className="mt-1 text-[11px] text-stone-500 dark:text-emerald-200/65">
                        Seller Coupons: {inr(data.marketplaceFinancials.sellerFundedDiscounts)} ·
                        Refund Adj: {inr(data.marketplaceFinancials.refundAdjustments)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-3 text-sm font-black text-stone-800 dark:text-[#fff3dc]">
                      Settlement Lifecycle Totals
                    </h3>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                      {(
                        [
                          ["Pending", data.marketplaceFinancials.settlementTotals.pending],
                          ["Eligible", data.marketplaceFinancials.settlementTotals.eligible],
                          ["Processing", data.marketplaceFinancials.settlementTotals.processing],
                          ["Paid", data.marketplaceFinancials.settlementTotals.paid],
                          ["Failed", data.marketplaceFinancials.settlementTotals.failed],
                          ["Reversed", data.marketplaceFinancials.settlementTotals.reversed],
                        ] as const
                      ).map(([label, amount]) => (
                        <div
                          key={label}
                          className="rounded-xl border border-stone-200 bg-white p-3 text-center dark:border-emerald-900/60 dark:bg-[#0c2119]"
                        >
                          <p className="text-[10px] font-bold uppercase text-stone-500 dark:text-emerald-200/65">
                            {label}
                          </p>
                          <p className="mt-1 text-sm font-black text-stone-900 dark:text-[#fff3dc]">
                            {inr(amount)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
