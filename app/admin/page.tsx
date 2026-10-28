
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

type EventRow = {
  id: number;
  user_id: string | null;
  event_type: string;
  route: string | null;
  ip_address: string | null;
  user_agent: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  location_consent: boolean;
  created_at: string;
  details: Record<string, unknown>;
};

type ProductEvent = {
  id: number;
  user_id: string | null;
  event_type: string;
  product_id: string | null;
  product_name: string | null;
  search_term: string | null;
  route: string | null;
  created_at: string;
};

type Profile = {
  user_id: string;
  full_name: string | null;
  role: string;
  business_name: string | null;
  is_active: boolean;
  created_at: string;
};

type Order = {
  id: string | number;
  total_amount: number | string | null;
  order_status: string | null;
  payment_status: string | null;
  created_at: string;
};

type AnalyticsResponse = {
  success?: boolean;
  error?: string;
  events?: EventRow[];
  product_events?: ProductEvent[];
  profiles?: Profile[];
  orders?: Order[];
};

type Tab = "overview" | "activity" | "products" | "users" | "orders";

const money = (value: number) =>
  `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const dateText = (value: string) =>
  new Date(value).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const shortId = (value: string | number) => String(value).slice(0, 12);

function statusStyle(value: string | null) {
  const status = String(value || "unknown").toLowerCase();

  if (["paid", "delivered", "active", "confirmed"].includes(status)) {
    return "border-emerald-400/20 bg-emerald-400/10 text-emerald-300";
  }
  if (["processing", "pending", "preparing"].includes(status)) {
    return "border-amber-400/20 bg-amber-400/10 text-amber-300";
  }
  if (["shipped"].includes(status)) {
    return "border-cyan-400/20 bg-cyan-400/10 text-cyan-300";
  }
  if (["cancelled", "failed", "disabled"].includes(status)) {
    return "border-rose-400/20 bg-rose-400/10 text-rose-300";
  }

  return "border-white/10 bg-white/5 text-slate-300";
}

function Panel({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-white/[0.09] bg-[#101a1b] p-5 shadow-[0_12px_40px_rgba(0,0,0,0.16)] ${className}`}
    >
      <div className="mb-5">
        <h2 className="text-sm font-black text-white">{title}</h2>
        {subtitle && (
          <p className="mt-1 text-xs leading-5 text-slate-400">{subtitle}</p>
        )}
      </div>
      {children}
    </section>
  );
}

function MetricCard({
  title,
  value,
  detail,
  icon,
  accent,
}: {
  title: string;
  value: string | number;
  detail: string;
  icon: string;
  accent: "green" | "gold" | "cyan" | "purple";
}) {
  const colors = {
    green: "from-emerald-400/15 to-emerald-950/10 text-emerald-300 border-emerald-400/20",
    gold: "from-amber-400/15 to-amber-950/10 text-amber-300 border-amber-400/20",
    cyan: "from-cyan-400/15 to-cyan-950/10 text-cyan-300 border-cyan-400/20",
    purple: "from-violet-400/15 to-violet-950/10 text-violet-300 border-violet-400/20",
  };

  return (
    <div
      className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br p-5 transition duration-300 hover:-translate-y-1 hover:border-white/20 ${colors[accent]}`}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-bold text-slate-300">{title}</p>
        <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-black/20 text-xl">
          {icon}
        </span>
      </div>
      <p className="mt-5 break-words text-2xl font-black tracking-tight text-white sm:text-3xl">
        {value}
      </p>
      <p className="mt-2 text-[11px] leading-5 text-slate-400">{detail}</p>
      <div className="pointer-events-none absolute -bottom-12 -right-8 h-28 w-28 rounded-full bg-white/[0.035] blur-2xl transition group-hover:bg-white/[0.08]" />
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-xs text-slate-400">
      {message}
    </div>
  );
}

function SalesChart({ orders }: { orders: Order[] }) {
  const chart = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - (6 - index));

      return {
        date,
        label: date.toLocaleDateString("en-IN", { weekday: "short" }),
        amount: 0,
      };
    });

    orders.forEach((order) => {
      if (String(order.payment_status || "").toLowerCase() !== "paid") return;

      const orderDate = new Date(order.created_at);
      const day = days.find(
        (item) => item.date.toDateString() === orderDate.toDateString()
      );

      if (day) day.amount += Number(order.total_amount || 0);
    });

    const maximum = Math.max(...days.map((day) => day.amount), 1);
    const points = days.map((day, index) => ({
      ...day,
      x: 16 + index * (268 / 6),
      y: 116 - (day.amount / maximum) * 90,
    }));

    return {
      points,
      maximum,
      path: points.map((point) => `${point.x},${point.y}`).join(" "),
    };
  }, [orders]);

  return (
    <div>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <p className="text-2xl font-black text-white">
            {money(
              orders
                .filter(
                  (order) =>
                    String(order.payment_status || "").toLowerCase() === "paid" &&
                    new Date(order.created_at).toDateString() ===
                      new Date().toDateString()
                )
                .reduce((sum, order) => sum + Number(order.total_amount || 0), 0)
            )}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Paid order value today
          </p>
        </div>
        <span className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-[10px] font-bold text-emerald-300">
          LAST 7 DAYS
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/[0.06] bg-[#0b1315] p-3">
        <svg
          viewBox="0 0 300 155"
          className="w-full"
          role="img"
          aria-label="Paid order value during the last seven days"
        >
          {[25, 55, 85, 115].map((y) => (
            <line
              key={y}
              x1="8"
              y1={y}
              x2="292"
              y2={y}
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="4 5"
            />
          ))}
          <polygon
            points={`16,125 ${chart.path} 284,125`}
            fill="rgba(16,185,129,0.12)"
          />
          <polyline
            points={chart.path}
            fill="none"
            stroke="#34d399"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {chart.points.map((point) => (
            <circle
              key={point.label}
              cx={point.x}
              cy={point.y}
              r="4"
              fill="#071310"
              stroke="#6ee7b7"
              strokeWidth="2"
            />
          ))}
          {chart.points.map((point) => (
            <text
              key={`${point.label}-label`}
              x={point.x}
              y="146"
              fill="#94a3b8"
              fontSize="9"
              textAnchor="middle"
            >
              {point.label}
            </text>
          ))}
        </svg>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
          <p className="text-[10px] text-slate-400">Highest daily sales</p>
          <p className="mt-2 text-sm font-black text-emerald-300">
            {money(chart.maximum)}
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
          <p className="text-[10px] text-slate-400">Paid orders today</p>
          <p className="mt-2 text-sm font-black text-white">
            {
              orders.filter(
                (order) =>
                  String(order.payment_status || "").toLowerCase() === "paid" &&
                  new Date(order.created_at).toDateString() ===
                    new Date().toDateString()
              ).length
            }
          </p>
        </div>
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [productEvents, setProductEvents] = useState<ProductEvent[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [tab, setTab] = useState<Tab>("overview");
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem("swamy-admin-dashboard-theme");
      if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
    } catch {
      // The dashboard still works if browser storage is unavailable.
    }
  }, []);

  function toggleTheme() {
    setTheme((current) => {
      const next = current === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem("swamy-admin-dashboard-theme", next);
      } catch {
        // Ignore storage errors; the current page theme still changes.
      }
      return next;
    });
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) {
        setError("Login session చదవలేకపోయింది. మళ్లీ login చేయండి.");
        return;
      }

      let activeSession = session;

      if (!activeSession) {
        const { data, error: refreshError } =
          await supabase.auth.refreshSession();

        if (!refreshError) activeSession = data.session;
      }

      const token = activeSession?.access_token;

      if (!token) {
        setError("Admin login session లేదు. Admin accountతో login చేయండి.");
        return;
      }

      const response = await fetch("/api/admin/analytics", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const json = (await response.json().catch(() => null)) as
        | AnalyticsResponse
        | null;

      if (!response.ok || !json?.success) {
        setError(
          json?.error ||
            `Dashboard load కాలేదు. Server status: ${response.status}`
        );
        return;
      }

      setEvents(json.events ?? []);
      setProductEvents(json.product_events ?? []);
      setProfiles(json.profiles ?? []);
      setOrders(json.orders ?? []);
    } catch (caughtError) {
      console.error("[ADMIN DASHBOARD]", caughtError);
      setError("Dashboard connect కాలేదు. VS Code Terminal చూడండి.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const paidOrders = orders.filter(
    (order) => String(order.payment_status || "").toLowerCase() === "paid"
  );

  const totalSales = paidOrders.reduce(
    (sum, order) => sum + Number(order.total_amount || 0),
    0
  );

  const todayOrders = orders.filter(
    (order) =>
      new Date(order.created_at).toDateString() === new Date().toDateString()
  );

  const pendingOrders = orders.filter((order) =>
    ["pending", "processing", "confirmed", "preparing"].includes(
      String(order.order_status || "").toLowerCase()
    )
  );

  const logins = events.filter(
    (event) => event.event_type === "login_success"
  );

  const activeProfiles = profiles.filter((profile) => profile.is_active);

  const topProducts = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();

    for (const event of productEvents) {
      if (event.event_type !== "view") continue;

      const key = event.product_id || event.product_name || "Unknown";
      const item = counts.get(key) || {
        name: event.product_name || key,
        count: 0,
      };

      item.count += 1;
      counts.set(key, item);
    }

    return [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [productEvents]);

  const filteredEvents = useMemo(() => {
    const term = query.trim().toLowerCase();

    if (!term) return events;

    return events.filter((event) =>
      [
        event.event_type,
        event.route,
        event.ip_address,
        event.user_id,
        event.city,
        event.region,
        event.country,
      ]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [events, query]);

  const filteredProducts = useMemo(() => {
    const term = query.trim().toLowerCase();

    return productEvents.filter((event) =>
      [
        event.event_type,
        event.product_name,
        event.product_id,
        event.search_term,
        event.user_id,
      ]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [productEvents, query]);

  const filteredOrders = useMemo(() => {
    const term = query.trim().toLowerCase();

    return orders.filter((order) =>
      [
        order.id,
        order.order_status,
        order.payment_status,
        order.total_amount,
      ]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [orders, query]);

  async function signOut() {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;

      if (token) {
        await fetch("/api/analytics/event", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            event_type: "logout",
            route: "/admin",
          }),
        }).catch((error) => {
          console.error("Logout analytics failed:", error);
        });
      }
    } finally {
      await supabase.auth.signOut();
      router.replace("/login");
    }
  }

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "overview", label: "Overview", icon: "▦" },
    { id: "activity", label: "Activity", icon: "◷" },
    { id: "products", label: "Product Interest", icon: "◇" },
    { id: "users", label: "Customers", icon: "♙" },
    { id: "orders", label: "Orders", icon: "▤" },
  ];

  return (
    <main data-theme={theme} className="admin-dashboard min-h-screen bg-[#080e10] text-slate-100 transition-colors duration-300">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-40 -top-40 h-96 w-96 rounded-full bg-emerald-500/[0.07] blur-[100px]" />
        <div className="absolute -right-40 top-20 h-96 w-96 rounded-full bg-cyan-500/[0.045] blur-[110px]" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-amber-400/[0.035] blur-[100px]" />
      </div>

      <div className="relative">
        <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#080e10]/90 backdrop-blur-2xl">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
            <Link href="/admin" className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 via-orange-400 to-orange-500 text-sm font-black text-emerald-950 shadow-[0_0_25px_rgba(251,146,60,0.16)]">
                SF
              </span>
              <span>
                <span className="block text-sm font-black tracking-[0.16em] text-white">
                  SWAMY FOODS
                </span>
                <span className="mt-0.5 block text-[9px] font-bold uppercase tracking-[0.22em] text-amber-300">
                  Admin Command Center
                </span>
              </span>
            </Link>

            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/[0.07] px-3 py-2 text-[10px] font-bold text-emerald-300 sm:flex">
                <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399]" />
                Dashboard
              </span>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                className="rounded-xl border border-amber-300/25 bg-amber-300/10 px-4 py-2.5 text-xs font-bold text-amber-200 transition hover:bg-amber-300/20"
              >
                {theme === "dark" ? "☀️ Light Mode" : "🌙 Dark Mode"}
              </button>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-bold text-slate-200 transition hover:border-emerald-400/30 hover:bg-emerald-400/10 disabled:opacity-50"
              >
                {loading ? "Refreshing..." : "↻ Refresh"}
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                className="rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 px-4 py-2.5 text-xs font-black text-emerald-950 transition hover:brightness-110"
              >
                Sign out ↗
              </button>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <section className="relative overflow-hidden rounded-3xl border border-emerald-300/15 bg-gradient-to-br from-[#102c28] via-[#0c211f] to-[#111a20] p-5 sm:p-8">
            <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border border-emerald-300/10" />
            <div className="pointer-events-none absolute -right-1 -top-10 h-44 w-44 rounded-full border border-amber-300/10" />

            <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
              <div>
                <span className="inline-flex rounded-full border border-amber-300/25 bg-amber-300/[0.07] px-3 py-1.5 text-[9px] font-black uppercase tracking-[0.2em] text-amber-300">
                  ✦ Premium business intelligence
                </span>
                <h1 className="mt-4 text-3xl font-black tracking-tight text-white sm:text-5xl">
                  Admin <span className="text-emerald-300">Dashboard.</span>
                </h1>
                <p className="mt-3 max-w-2xl text-xs leading-6 text-slate-300 sm:text-sm">
                  Swamy Foods business overview — orders, payments, customer
                  activity and Madugula Halwa product interest.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Link
                  href="/admin/products"
                  className="rounded-xl bg-emerald-400 px-4 py-3 text-xs font-black text-[#071b15] transition hover:bg-emerald-300"
                >
                  Manage Products →
                </Link>
                <Link
                  href="/admin/orders"
                  className="rounded-xl border border-white/15 bg-white/[0.05] px-4 py-3 text-xs font-bold text-white transition hover:bg-white/10"
                >
                  View Orders
                </Link>
              </div>
            </div>

            <div className="relative mt-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <MetricCard
                title="Paid Order Value"
                value={money(totalSales)}
                detail="Total of paid orders returned by analytics"
                icon="₹"
                accent="green"
              />
              <MetricCard
                title="Total Orders"
                value={orders.length}
                detail={`${paidOrders.length} marked as paid`}
                icon="▤"
                accent="gold"
              />
              <MetricCard
                title="Customer Profiles"
                value={profiles.length}
                detail={`${activeProfiles.length} active profiles`}
                icon="♙"
                accent="cyan"
              />
              <MetricCard
                title="Awaiting Progress"
                value={pendingOrders.length}
                detail={`${todayOrders.length} orders created today`}
                icon="◷"
                accent="purple"
              />
            </div>
          </section>

          <nav className="mt-6 flex gap-2 overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#101719] p-2">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-2 rounded-xl px-4 py-3 text-xs font-bold transition ${
                  tab === item.id
                    ? "bg-gradient-to-r from-emerald-500 to-emerald-400 text-[#061b13] shadow-[0_5px_20px_rgba(16,185,129,0.13)]"
                    : "text-slate-400 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <span>{item.icon}</span>
                {item.label}
              </button>
            ))}
          </nav>

          {error && (
            <section className="mt-5 rounded-2xl border border-rose-400/20 bg-rose-400/[0.07] p-5">
              <h2 className="font-black text-rose-300">Dashboard could not load</h2>
              <p className="mt-2 text-sm leading-6 text-slate-300">{error}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-4 rounded-xl bg-rose-400 px-4 py-2.5 text-xs font-black text-slate-950"
              >
                Try again
              </button>
            </section>
          )}

          {loading ? (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[1, 2, 3, 4].map((item) => (
                <div
                  key={item}
                  className="h-36 animate-pulse rounded-2xl border border-white/[0.06] bg-[#101719]"
                />
              ))}
            </div>
          ) : !error ? (
            <>
              {tab === "overview" && (
                <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)]">
                  <Panel
                    title="Revenue Overview"
                    subtitle="Paid order totals grouped by day for the last seven days"
                  >
                    <SalesChart orders={orders} />
                  </Panel>

                  <Panel
                    title="Recent Orders"
                    subtitle="Latest orders returned by the analytics API"
                  >
                    {orders.length === 0 ? (
                      <EmptyState message="No orders are available in the analytics response." />
                    ) : (
                      <div className="space-y-3">
                        {[...orders]
                          .sort(
                            (a, b) =>
                              new Date(b.created_at).getTime() -
                              new Date(a.created_at).getTime()
                          )
                          .slice(0, 7)
                          .map((order) => (
                            <div
                              key={String(order.id)}
                              className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] p-3 transition hover:border-emerald-400/20"
                            >
                              <div className="min-w-0">
                                <p className="break-all text-xs font-bold text-white">
                                  #{shortId(order.id)}
                                </p>
                                <p className="mt-1 text-[10px] text-slate-500">
                                  {dateText(order.created_at)}
                                </p>
                                <span
                                  className={`mt-2 inline-flex rounded-full border px-2 py-1 text-[9px] font-bold capitalize ${statusStyle(order.order_status)}`}
                                >
                                  {order.order_status || "Unknown"}
                                </span>
                              </div>
                              <div className="shrink-0 text-right">
                                <p className="text-sm font-black text-emerald-300">
                                  {money(Number(order.total_amount || 0))}
                                </p>
                                <span
                                  className={`mt-2 inline-flex rounded-full border px-2 py-1 text-[9px] font-bold capitalize ${statusStyle(order.payment_status)}`}
                                >
                                  {order.payment_status || "Unknown"}
                                </span>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                    <Link
                      href="/admin/orders"
                      className="mt-4 flex items-center justify-center rounded-xl border border-emerald-400/20 py-3 text-xs font-black text-emerald-300 transition hover:bg-emerald-400/10"
                    >
                      Open Order Management →
                    </Link>
                  </Panel>

                  <Panel
                    title="Most Viewed Products"
                    subtitle="Calculated from recorded product view events"
                  >
                    {topProducts.length === 0 ? (
                      <EmptyState message="No product-view events have been recorded yet." />
                    ) : (
                      <div className="space-y-4">
                        {topProducts.map((product, index) => {
                          const maximum = Math.max(
                            ...topProducts.map((item) => item.count),
                            1
                          );

                          return (
                            <div key={product.name}>
                              <div className="mb-2 flex justify-between gap-3 text-xs">
                                <span className="font-semibold text-slate-200">
                                  <span className="mr-2 text-emerald-300">
                                    {String(index + 1).padStart(2, "0")}
                                  </span>
                                  {product.name}
                                </span>
                                <span className="shrink-0 font-bold text-emerald-300">
                                  {product.count}
                                </span>
                              </div>
                              <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-emerald-300"
                                  style={{
                                    width: `${(product.count / maximum) * 100}%`,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Panel>

                  <Panel
                    title="Live Activity Feed"
                    subtitle="Most recent recorded events"
                  >
                    {events.length === 0 ? (
                      <EmptyState message="No activity events are available." />
                    ) : (
                      <div className="space-y-1">
                        {events.slice(0, 7).map((event) => (
                          <div
                            key={event.id}
                            className="flex gap-3 border-b border-white/[0.06] py-3 last:border-0"
                          >
                            <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300">
                              ◉
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-xs font-bold text-white">
                                {event.event_type.replaceAll("_", " ")}
                              </p>
                              <p className="mt-1 break-words text-[10px] text-slate-400">
                                {event.route || "Route unavailable"}
                              </p>
                              <p className="mt-1 text-[9px] text-slate-500">
                                {dateText(event.created_at)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Panel>
                </div>
              )}

              {tab === "activity" && (
                <Panel
                  title="Login & Activity Records"
                  subtitle="Search recorded events by route, IP, user or location"
                  className="mt-5"
                >
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search IP, user ID, route, location..."
                    className="mb-4 w-full rounded-xl border border-white/10 bg-[#0a1113] px-4 py-3 text-xs text-white outline-none placeholder:text-slate-500 focus:border-emerald-400/50"
                  />
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[800px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                        <tr className="border-b border-white/10">
                          {["Time", "Event", "User ID", "IP", "Location", "Route"].map((label) => (
                            <th key={label} className="px-3 py-3 font-bold">{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredEvents.map((event) => (
                          <tr key={event.id} className="border-b border-white/[0.05] hover:bg-white/[0.025]">
                            <td className="whitespace-nowrap px-3 py-3 text-slate-400">{dateText(event.created_at)}</td>
                            <td className="px-3 py-3 font-bold text-white">{event.event_type}</td>
                            <td className="max-w-40 break-all px-3 py-3 text-slate-400">{event.user_id || "Guest"}</td>
                            <td className="px-3 py-3 text-slate-400">{event.ip_address || "Unavailable"}</td>
                            <td className="px-3 py-3 text-slate-400">
                              {event.location_consent && event.latitude != null && event.longitude != null ? (
                                <a
                                  href={`https://www.google.com/maps?q=${event.latitude},${event.longitude}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-emerald-300 underline"
                                >
                                  Open map
                                </a>
                              ) : [event.city, event.region, event.country].filter(Boolean).join(", ") || "Not available"}
                            </td>
                            <td className="px-3 py-3 text-slate-400">{event.route || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {filteredEvents.length === 0 && <EmptyState message="No matching activity records." />}
                </Panel>
              )}

              {tab === "products" && (
                <Panel
                  title="Product Views & Searches"
                  subtitle="Customer interest based on recorded product events"
                  className="mt-5"
                >
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search product name, event or search term..."
                    className="mb-4 w-full rounded-xl border border-white/10 bg-[#0a1113] px-4 py-3 text-xs text-white outline-none placeholder:text-slate-500 focus:border-emerald-400/50"
                  />
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[700px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                        <tr className="border-b border-white/10">
                          {["Time", "Event", "Product", "Search Term", "User ID"].map((label) => (
                            <th key={label} className="px-3 py-3 font-bold">{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredProducts.map((event) => (
                          <tr key={event.id} className="border-b border-white/[0.05] hover:bg-white/[0.025]">
                            <td className="whitespace-nowrap px-3 py-3 text-slate-400">{dateText(event.created_at)}</td>
                            <td className="px-3 py-3 text-emerald-300">{event.event_type}</td>
                            <td className="px-3 py-3 font-bold text-white">{event.product_name || event.product_id || "—"}</td>
                            <td className="px-3 py-3 text-slate-400">{event.search_term || "—"}</td>
                            <td className="max-w-40 break-all px-3 py-3 text-slate-400">{event.user_id || "Guest"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {filteredProducts.length === 0 && <EmptyState message="No matching product events." />}
                  <p className="mt-4 text-[10px] leading-5 text-slate-500">
                    Product analytics depend on product and search event tracking being connected.
                  </p>
                </Panel>
              )}

              {tab === "users" && (
                <Panel
                  title="Retail Customers & Business Partners"
                  subtitle={`${profiles.length} profiles returned by the analytics API`}
                  className="mt-5"
                >
                  <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-4">
                      <p className="text-[10px] text-slate-400">Total profiles</p>
                      <p className="mt-2 text-2xl font-black text-white">{profiles.length}</p>
                    </div>
                    <div className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] p-4">
                      <p className="text-[10px] text-slate-400">Active profiles</p>
                      <p className="mt-2 text-2xl font-black text-emerald-300">{activeProfiles.length}</p>
                    </div>
                    <div className="rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-4">
                      <p className="text-[10px] text-slate-400">Inactive profiles</p>
                      <p className="mt-2 text-2xl font-black text-amber-300">{profiles.length - activeProfiles.length}</p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[650px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                        <tr className="border-b border-white/10">
                          {["Name", "Business", "Role", "Status", "Joined"].map((label) => (
                            <th key={label} className="px-3 py-3 font-bold">{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {profiles.map((profile) => (
                          <tr key={profile.user_id} className="border-b border-white/[0.05] hover:bg-white/[0.025]">
                            <td className="max-w-48 break-words px-3 py-3 font-bold text-white">{profile.full_name || profile.user_id}</td>
                            <td className="px-3 py-3 text-slate-400">{profile.business_name || "—"}</td>
                            <td className="px-3 py-3 capitalize text-slate-300">{profile.role}</td>
                            <td className="px-3 py-3">
                              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusStyle(profile.is_active ? "active" : "disabled")}`}>
                                {profile.is_active ? "Active" : "Disabled"}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-slate-400">{new Date(profile.created_at).toLocaleDateString("en-IN")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {profiles.length === 0 && <EmptyState message="No profiles returned by the analytics API." />}
                </Panel>
              )}

              {tab === "orders" && (
                <Panel
                  title="Order Overview"
                  subtitle="Payment status and order status from your existing analytics API"
                  className="mt-5"
                >
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search order ID, status or amount..."
                    className="mb-4 w-full rounded-xl border border-white/10 bg-[#0a1113] px-4 py-3 text-xs text-white outline-none placeholder:text-slate-500 focus:border-emerald-400/50"
                  />
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[650px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                        <tr className="border-b border-white/10">
                          {["Order ID", "Date", "Amount", "Payment", "Order Status"].map((label) => (
                            <th key={label} className="px-3 py-3 font-bold">{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredOrders.map((order) => (
                          <tr key={String(order.id)} className="border-b border-white/[0.05] hover:bg-white/[0.025]">
                            <td className="max-w-44 break-all px-3 py-3 font-bold text-white">{order.id}</td>
                            <td className="whitespace-nowrap px-3 py-3 text-slate-400">{dateText(order.created_at)}</td>
                            <td className="whitespace-nowrap px-3 py-3 font-black text-emerald-300">{money(Number(order.total_amount || 0))}</td>
                            <td className="px-3 py-3">
                              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold capitalize ${statusStyle(order.payment_status)}`}>
                                {order.payment_status || "Unknown"}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold capitalize ${statusStyle(order.order_status)}`}>
                                {order.order_status || "Unknown"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {filteredOrders.length === 0 && <EmptyState message="No matching orders found." />}
                  <Link
                    href="/admin/orders"
                    className="mt-5 inline-flex rounded-xl bg-emerald-400 px-4 py-3 text-xs font-black text-[#071b15] transition hover:bg-emerald-300"
                  >
                    Open Full Order Management →
                  </Link>
                </Panel>
              )}
            </>
          ) : null}

          <footer className="mt-8 flex flex-col justify-between gap-3 border-t border-white/[0.08] py-6 text-center sm:flex-row sm:text-left">
            <div>
              <p className="text-xs font-black tracking-[0.16em] text-white">SWAMY FOODS</p>
              <p className="mt-1 text-[10px] text-slate-500">Madugula Halwa · Admin Control Center</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-4 text-[10px] font-bold text-slate-400">
              <Link href="/admin/products" className="transition hover:text-emerald-300">Products</Link>
              <Link href="/admin/categories" className="transition hover:text-emerald-300">Categories</Link>
              <Link href="/admin/coupons" className="transition hover:text-emerald-300">Coupons</Link>
              <Link href="/admin/orders" className="transition hover:text-emerald-300">Orders</Link>
            </div>
          </footer>
        </div>
      </div>
      <style jsx global>{`
        .admin-dashboard[data-theme="dark"] {
          background: #080e10;
          color: #e2e8f0;
        }

        .admin-dashboard[data-theme="light"] {
          background: #f3f7f5 !important;
          color: #17352c !important;
        }

        /* Main surfaces */
        .admin-dashboard[data-theme="light"] header {
          background: rgba(255, 255, 255, 0.96) !important;
          border-color: #d8e5df !important;
          box-shadow: 0 4px 18px rgba(20, 50, 38, 0.04);
        }

        .admin-dashboard[data-theme="light"] nav,
        .admin-dashboard[data-theme="light"] section:not(.admin-hero),
        .admin-dashboard[data-theme="light"] article {
          border-color: #d8e5df !important;
        }

        .admin-dashboard[data-theme="light"] [class*="bg-[#080e10]"],
        .admin-dashboard[data-theme="light"] [class*="bg-[#0b1315]"],
        .admin-dashboard[data-theme="light"] [class*="bg-[#0a1113]"],
        .admin-dashboard[data-theme="light"] [class*="bg-[#101719]"],
        .admin-dashboard[data-theme="light"] [class*="bg-[#101a1b]"] {
          background-color: #ffffff !important;
        }

        .admin-dashboard[data-theme="light"] nav {
          background: #ffffff !important;
        }

        .admin-dashboard[data-theme="light"] section.rounded-2xl,
        .admin-dashboard[data-theme="light"] section.rounded-3xl {
          box-shadow: 0 8px 24px rgba(18, 54, 40, 0.055);
        }

        /* Hero remains a light green panel in light mode */
        .admin-dashboard[data-theme="light"] section.relative.overflow-hidden.rounded-3xl {
          background: linear-gradient(135deg, #e3f8ee 0%, #f2fbf6 58%, #fff9e9 100%) !important;
          border-color: #c9e7d9 !important;
        }

        /* Metric cards: pastel backgrounds with readable dark text */
        .admin-dashboard[data-theme="light"] [class*="from-emerald-400/15"],
        .admin-dashboard[data-theme="light"] [class*="from-amber-400/15"],
        .admin-dashboard[data-theme="light"] [class*="from-cyan-400/15"],
        .admin-dashboard[data-theme="light"] [class*="from-violet-400/15"] {
          background-image: none !important;
          background-color: #ffffff !important;
          border-color: #d8e5df !important;
        }

        /* Text contrast */
        .admin-dashboard[data-theme="light"] [class*="text-white"],
        .admin-dashboard[data-theme="light"] [class*="text-slate-100"],
        .admin-dashboard[data-theme="light"] [class*="text-slate-200"] {
          color: #17352c !important;
        }

        .admin-dashboard[data-theme="light"] [class*="text-slate-300"] {
          color: #405c51 !important;
        }

        .admin-dashboard[data-theme="light"] [class*="text-slate-400"] {
          color: #526b60 !important;
        }

        .admin-dashboard[data-theme="light"] [class*="text-slate-500"] {
          color: #667d73 !important;
        }

        /* Keep emerald/gold/cyan/purple accents vivid but readable */
        .admin-dashboard[data-theme="light"] [class*="text-emerald-300"] {
          color: #087f5b !important;
        }

        .admin-dashboard[data-theme="light"] [class*="text-amber-300"],
        .admin-dashboard[data-theme="light"] [class*="text-amber-200"] {
          color: #8a5200 !important;
        }

        .admin-dashboard[data-theme="light"] [class*="text-cyan-300"] {
          color: #087990 !important;
        }

        .admin-dashboard[data-theme="light"] [class*="text-violet-300"] {
          color: #6941a5 !important;
        }

        /* Borders and secondary cards */
        .admin-dashboard[data-theme="light"] [class*="border-white/"] {
          border-color: #d8e5df !important;
        }

        .admin-dashboard[data-theme="light"] [class*="bg-white/[0.025]"],
        .admin-dashboard[data-theme="light"] [class*="bg-white/[0.04]"],
        .admin-dashboard[data-theme="light"] [class*="bg-white/[0.05]"],
        .admin-dashboard[data-theme="light"] [class*="bg-white/[0.06]"],
        .admin-dashboard[data-theme="light"] [class*="bg-white/[0.07]"],
        .admin-dashboard[data-theme="light"] [class*="bg-white/[0.08]"] {
          background-color: #f0f6f3 !important;
        }

        .admin-dashboard[data-theme="light"] input {
          background: #ffffff !important;
          color: #17352c !important;
          border-color: #c8d9d0 !important;
        }

        .admin-dashboard[data-theme="light"] input::placeholder {
          color: #758a80 !important;
          opacity: 1;
        }

        .admin-dashboard[data-theme="light"] table thead {
          background: #f4f8f6;
        }

        .admin-dashboard[data-theme="light"] table tbody tr {
          border-color: #e2ebe6 !important;
        }

        .admin-dashboard[data-theme="light"] table tbody tr:hover {
          background: #eaf6ef !important;
        }

        .admin-dashboard[data-theme="light"] .admin-dashboard-light-text {
          color: #17352c !important;
        }

        /* Chart canvas and SVG labels must remain visible in light mode */
        .admin-dashboard[data-theme="light"] svg {
          color: #526b60;
        }

        .admin-dashboard[data-theme="light"] .bg-gradient-to-r.from-emerald-500 {
          color: #063b2a !important;
        }

        .admin-dashboard[data-theme="light"] button:focus-visible,
        .admin-dashboard[data-theme="light"] a:focus-visible,
        .admin-dashboard[data-theme="dark"] button:focus-visible,
        .admin-dashboard[data-theme="dark"] a:focus-visible {
          outline: 2px solid #10b981;
          outline-offset: 2px;
        }
      `}</style>
    </main>
  );
}
