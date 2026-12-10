"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Download,
  MapPin,
  RefreshCw,
  Search,
  ShoppingBag,
  Users,
  Wallet,
} from "lucide-react";
import { supabase } from "@/lib/supabase";

type RecentOrder = {
  id: string;
  total_amount: number;
  order_status: string;
  payment_status: string;
  created_at: string | null;
};

type AdminCustomerRow = {
  user_id: string;
  full_name: string;
  phone: string | null;
  role: string;
  is_active: boolean;
  created_at: string | null;
  order_count: number;
  paid_order_count: number;
  lifetime_spend: number;
  saved_address_count: number;
  last_order_at: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  recent_orders: RecentOrder[];
};

type CustomerSummary = {
  totalCustomers: number;
  activeCustomers: number;
  orderingCustomers: number;
  repeatBuyers: number;
  totalLifetimeValue: number;
};

function formatINR(value: number): string {
  return `₹${Math.round(Number(value || 0)).toLocaleString("en-IN")}`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return String(iso);
  }
}

export default function AdminCustomersPage() {
  const [customers, setCustomers] = useState<AdminCustomerRow[]>([]);
  const [summary, setSummary] = useState<CustomerSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "ordered" | "repeat" | "inactive">(
    "all"
  );
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        throw new Error("Admin session required. Please sign in again.");
      }

      const qs = new URLSearchParams();
      if (filter !== "all") qs.set("filter", filter);
      const res = await fetch(`/api/admin/customers?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to load customers.");
      }

      setCustomers(Array.isArray(json.customers) ? json.customers : []);
      setSummary((json.summary || null) as CustomerSummary | null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load customers."
      );
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadCustomers();
    });
    return () => {
      active = false;
    };
  }, [loadCustomers]);

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const hay = `${c.full_name} ${c.phone || ""} ${c.city || ""} ${c.state || ""} ${c.pincode || ""} ${c.user_id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [customers, query]);

  function exportCsv() {
    const csvCell = (val: unknown) => {
      const str = String(val ?? "");
      return `"${str.replace(/"/g, '""')}"`;
    };
    const headers = [
      "Customer Name",
      "Mobile",
      "Role",
      "Status",
      "Orders",
      "Lifetime Spend (INR)",
      "Saved Addresses",
      "City",
      "State",
      "PIN",
      "Joined",
      "Last Order",
    ];
    const rows = filteredCustomers.map((c) =>
      [
        c.full_name,
        c.phone || "",
        c.role,
        c.is_active ? "Active" : "Inactive",
        c.order_count,
        c.lifetime_spend,
        c.saved_address_count,
        c.city || "",
        c.state || "",
        c.pincode || "",
        c.created_at || "",
        c.last_order_at || "",
      ]
        .map(csvCell)
        .join(",")
    );
    const content = `\uFEFF${[headers.map(csvCell).join(","), ...rows].join("\r\n")}`;
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `swamy-foods-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 dark:bg-[#070d12] dark:text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400">
              Admin Commerce Directory
            </p>
            <h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">
              Customers &amp; Buyers
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              View registered customers, lifetime spend, saved addresses, and recent order history.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              disabled={filteredCustomers.length === 0}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 shadow-sm transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => void loadCustomers()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-900 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Customers
              </p>
              <Users className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <p className="mt-2 text-3xl font-black tabular-nums">
              {summary?.totalCustomers ?? customers.length}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Active accounts: {summary?.activeCustomers ?? 0}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Ordering Buyers
              </p>
              <ShoppingBag className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </div>
            <p className="mt-2 text-3xl font-black tabular-nums">
              {summary?.orderingCustomers ?? 0}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Repeat buyers (2+ orders): {summary?.repeatBuyers ?? 0}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Customer Lifetime Value
              </p>
              <Wallet className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <p className="mt-2 text-3xl font-black tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatINR(summary?.totalLifetimeValue ?? 0)}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Across paid &amp; delivered orders
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Quick Links
              </p>
              <MapPin className="h-5 w-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/admin/orders"
                className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Orders →
              </Link>
              <Link
                href="/admin/support"
                className="rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-200 dark:bg-emerald-950 dark:text-emerald-300"
              >
                Support Desk →
              </Link>
            </div>
          </div>
        </div>

        {/* Filter & Search Bar */}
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
              placeholder="Search by name, mobile, city, state, or PIN..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-4 text-sm text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ["all", "All Customers"],
                ["ordered", "Has Orders"],
                ["repeat", "Repeat Buyers"],
                ["inactive", "Inactive"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  filter === key
                    ? "bg-emerald-800 text-white dark:bg-emerald-600"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
          >
            {error}
          </div>
        )}

        {/* Customers Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0d151d]">
          {loading ? (
            <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading customer directory...
            </p>
          ) : filteredCustomers.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No customers matched your search criteria.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Orders</th>
                    <th className="px-4 py-3">Lifetime Spend</th>
                    <th className="px-4 py-3">Addresses</th>
                    <th className="px-4 py-3">Joined</th>
                    <th className="px-4 py-3 text-right">History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredCustomers.map((customer) => {
                    const isExpanded = expandedUserId === customer.user_id;
                    return (
                      <tr
                        key={customer.user_id}
                        className="align-top transition hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                      >
                        <td className="px-4 py-3.5">
                          <p className="font-bold text-slate-900 dark:text-slate-100">
                            {customer.full_name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {customer.phone || "No mobile on file"}
                          </p>
                          <span
                            className={`mt-1 inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                              customer.is_active
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                            }`}
                          >
                            {customer.is_active ? customer.role : "Inactive"}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                          {customer.city || customer.state ? (
                            <>
                              <p className="font-medium">
                                {[customer.city, customer.state]
                                  .filter(Boolean)
                                  .join(", ")}
                              </p>
                              {customer.pincode && (
                                <p className="font-mono text-slate-500 dark:text-slate-400">
                                  PIN {customer.pincode}
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums">
                          <p className="font-bold">{customer.order_count}</p>
                          {customer.last_order_at && (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Last: {formatDate(customer.last_order_at)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatINR(customer.lifetime_spend)}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums text-xs">
                          {customer.saved_address_count}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                          {formatDate(customer.created_at)}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          {customer.recent_orders.length > 0 ? (
                            <div>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedUserId(
                                    isExpanded ? null : customer.user_id
                                  )
                                }
                                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                {isExpanded
                                  ? "Hide Orders"
                                  : `Orders (${customer.recent_orders.length})`}
                              </button>
                              {isExpanded && (
                                <div className="mt-2 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-left text-xs dark:border-slate-700 dark:bg-slate-900">
                                  {customer.recent_orders.map((ord) => (
                                    <div
                                      key={ord.id}
                                      className="flex items-center justify-between gap-2"
                                    >
                                      <span className="font-mono font-bold">
                                        #{ord.id}
                                      </span>
                                      <span className="capitalize text-slate-600 dark:text-slate-400">
                                        {ord.order_status.replaceAll("_", " ")}
                                      </span>
                                      <span className="font-bold tabular-nums">
                                        {formatINR(ord.total_amount)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">
                              No orders
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
