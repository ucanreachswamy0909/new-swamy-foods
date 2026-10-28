
"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

type OrderItem = {
  id?: string;
  name?: string;
  price?: number | string;
  quantity?: number;
  image_url?: string | null;
};

type Order = {
  id: string;
  created_at?: string;
  items?: OrderItem[] | null;
  total_amount?: number | string;
  subtotal_amount?: number | string | null;
  discount_amount?: number | string | null;
  coupon_code?: string | null;
  payment_status?: string | null;
  order_status?: string | null;
  customer_name?: string | null;
  customer_mobile?: string | null;
  customer_address?: string | null;
  address?: string | null;
  customer_city?: string | null;
  city?: string | null;
  customer_state?: string | null;
  state?: string | null;
  customer_pincode?: string | null;
  pincode?: string | null;
};

type Filter =
  | "all"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All Orders" },
  { value: "confirmed", label: "Confirmed" },
  { value: "processing", label: "Preparing" },
  { value: "shipped", label: "Shipped" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

const STEPS = [
  { key: "confirmed", label: "Confirmed", detail: "Order received" },
  { key: "processing", label: "Preparing", detail: "Being prepared" },
  { key: "shipped", label: "Shipped", detail: "On the way" },
  { key: "delivered", label: "Delivered", detail: "Order delivered" },
];

function money(value: number | string | null | undefined) {
  const amount = Number(value ?? 0);

  return `₹${(Number.isFinite(amount) ? amount : 0).toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  })}`;
}

function dateText(value?: string) {
  if (!value) return "Date unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Date unavailable";

  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusOf(value?: string | null) {
  return String(value || "confirmed").toLowerCase().trim().replaceAll(" ", "_");
}

function orderStatusOf(value?: string | null): Filter {
  const valueNormalized = statusOf(value);

  const aliases: Record<string, Filter> = {
    pending: "confirmed",
    new: "confirmed",
    order_confirmed: "confirmed",
    confirmed: "confirmed",
    preparing: "processing",
    in_progress: "processing",
    processing: "processing",
    dispatched: "shipped",
    shipped: "shipped",
    on_the_way: "shipped",
    out_for_delivery: "shipped",
    completed: "delivered",
    complete: "delivered",
    delivered: "delivered",
    cancelled: "cancelled",
    canceled: "cancelled",
  };

  return aliases[valueNormalized] || "confirmed";
}

function paymentIsPaid(value?: string | null) {
  return [
    "paid",
    "captured",
    "success",
    "successful",
    "completed",
    "verified",
  ].includes(statusOf(value));
}

function paymentLabel(value?: string | null) {
  const current = statusOf(value);

  if (paymentIsPaid(current)) return "Paid";
  if (["failed", "failure"].includes(current)) return "Failed";
  if (["refunded", "refund"].includes(current)) return "Refunded";
  if (["pending", "created", "authorized"].includes(current)) return "Pending";

  return current.replaceAll("_", " ");
}

function statusColor(value?: string | null) {
  const current = statusOf(value);

  if (paymentIsPaid(current) || current === "delivered") {
    return "bg-emerald-100 text-emerald-800";
  }

  if (["shipped", "on_the_way", "out_for_delivery"].includes(current)) {
    return "bg-sky-100 text-sky-800";
  }

  if (["processing", "preparing", "pending", "created"].includes(current)) {
    return "bg-amber-100 text-amber-900";
  }

  if (["cancelled", "canceled", "failed", "failure"].includes(current)) {
    return "bg-rose-100 text-rose-800";
  }

  return "bg-violet-100 text-violet-800";
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-3">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 via-orange-400 to-orange-500 text-sm font-black text-emerald-950 shadow-md">
        SF
      </div>
      <div>
        <p className="text-sm font-black tracking-[0.12em] text-emerald-950">
          SWAMY FOODS
        </p>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-700">
          Madugula Halwa
        </p>
      </div>
    </Link>
  );
}

function Tracking({ status }: { status: string }) {
  const current = orderStatusOf(status);

  if (current === "cancelled") {
    return (
      <div className="rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 to-white p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-xl text-rose-700">
            !
          </span>
          <div>
            <p className="font-black text-rose-800">Order Cancelled</p>
            <p className="mt-1 text-xs leading-5 text-rose-700">
              If payment was made, contact the store to confirm refund status.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const active = STEPS.findIndex((step) => step.key === current);
  const activeIndex = active < 0 ? 0 : active;

  return (
    <div className="rounded-2xl border border-orange-100 bg-gradient-to-br from-white via-white to-orange-50/70 p-5">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-orange-700">
            Delivery journey
          </p>
          <h3 className="mt-1 text-lg font-black text-emerald-950">
            Track Your Order
          </h3>
        </div>
        <span
          className={`rounded-full px-3 py-1.5 text-[10px] font-black capitalize ${statusColor(current)}`}
        >
          {current.replaceAll("_", " ")}
        </span>
      </div>

      <ol className="grid grid-cols-4 gap-2">
        {STEPS.map((step, index) => {
          const complete = index <= activeIndex;

          return (
            <li key={step.key} className="min-w-0">
              <div className="flex items-center">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black transition ${
                    complete
                      ? "bg-gradient-to-br from-emerald-500 to-emerald-900 text-white shadow-md shadow-emerald-900/15"
                      : "border-2 border-stone-200 bg-white text-stone-400"
                  }`}
                >
                  {complete ? "✓" : index + 1}
                </span>

                {index < STEPS.length - 1 && (
                  <span
                    className={`h-1 flex-1 rounded-full ${
                      index < activeIndex ? "bg-emerald-500" : "bg-stone-200"
                    }`}
                  />
                )}
              </div>

              <p
                className={`mt-3 text-xs font-black ${
                  complete ? "text-emerald-950" : "text-stone-400"
                }`}
              >
                {step.label}
              </p>

              <p className="mt-1 text-[10px] leading-4 text-stone-500">
                {step.detail}
              </p>
            </li>
          );
        })}
      </ol>

      <p className="mt-4 border-t border-orange-100 pt-3 text-[10px] leading-5 text-stone-500">
        Tracking reflects the latest status saved by the store. It is not live
        courier GPS tracking.
      </p>
    </div>
  );
}

function OrderCard({ order }: { order: Order }) {
  const [expanded, setExpanded] = useState(false);

  const items = Array.isArray(order.items) ? order.items : [];
  const status = orderStatusOf(order.order_status);
  const payment = statusOf(order.payment_status);
  const total = Number(order.total_amount || 0);

  const calculatedSubtotal = items.reduce(
    (sum, item) =>
      sum + Number(item.price || 0) * Number(item.quantity || 1),
    0
  );

  const hasSubtotal =
    order.subtotal_amount !== null &&
    order.subtotal_amount !== undefined &&
    order.subtotal_amount !== "";

  const hasDiscount =
    order.discount_amount !== null &&
    order.discount_amount !== undefined &&
    order.discount_amount !== "";

  const subtotal = hasSubtotal
    ? Number(order.subtotal_amount)
    : calculatedSubtotal;

  const discount = hasDiscount ? Number(order.discount_amount) : null;

  const address = [
    order.customer_address || order.address,
    order.customer_city || order.city,
    order.customer_state || order.state,
    order.customer_pincode || order.pincode,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <article className="group overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-[0_6px_28px_rgba(15,60,43,0.07)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_42px_rgba(15,60,43,0.13)]">
      <div className="h-1.5 bg-gradient-to-r from-emerald-950 via-emerald-600 to-orange-400" />

      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-orange-700">
              ✦ Swamy Foods
            </p>

            <h3 className="mt-2 break-all text-sm font-black leading-6 text-emerald-950 sm:text-base">
              Order #{order.id}
            </h3>

            <p className="mt-1 text-xs text-stone-500">
              {dateText(order.created_at)}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p className="text-2xl font-black tracking-tight text-emerald-900">
              {money(total)}
            </p>

            <span
              className={`mt-2 inline-flex rounded-full px-3 py-1.5 text-[10px] font-black ${statusColor(payment)}`}
            >
              Payment: {paymentLabel(payment)}
            </span>

            <p className="mt-2 text-xs font-bold capitalize text-stone-600">
              {status.replaceAll("_", " ")}
            </p>
          </div>
        </div>

        <div className="my-5 border-t border-dashed border-stone-200" />

        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-black text-emerald-950">
            Your Products
          </h4>

          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-black text-emerald-800">
            {items.reduce(
              (sum, item) => sum + Number(item.quantity || 1),
              0
            )}{" "}
            item(s)
          </span>
        </div>

        {items.length === 0 ? (
          <p className="mt-4 rounded-xl bg-stone-50 p-4 text-xs text-stone-500">
            Product details are not available for this order.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-stone-100">
            {items.slice(0, expanded ? items.length : 2).map((item, index) => (
              <div
                key={`${item.id || item.name || "item"}-${index}`}
                className="flex items-center gap-4 py-4"
              >
                <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-orange-100 bg-gradient-to-br from-orange-50 to-amber-100 shadow-sm">
                  {item.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.image_url}
                      alt={item.name || "Madugula Halwa"}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-orange-800">
                      <span className="text-3xl">🍬</span>
                      <span className="text-[8px] font-black">SWAMY FOODS</span>
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black leading-6 text-stone-800">
                    {item.name || "Madugula Halwa"}
                  </p>

                  <p className="mt-1 text-xs text-stone-500">
                    {money(item.price)} × {item.quantity || 1}
                  </p>

                  <span className="mt-2 inline-flex rounded-full bg-orange-50 px-2.5 py-1 text-[10px] font-bold text-orange-800">
                    Authentic Madugula Halwa
                  </span>
                </div>

                <p className="shrink-0 text-sm font-black text-emerald-950">
                  {money(
                    Number(item.price || 0) * Number(item.quantity || 1)
                  )}
                </p>
              </div>
            ))}

            {!expanded && items.length > 2 && (
              <p className="py-3 text-xs font-bold text-stone-500">
                + {items.length - 2} more products
              </p>
            )}
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <section className="rounded-2xl border border-sky-100 bg-gradient-to-br from-sky-50 to-indigo-50/50 p-4">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-sky-800">
              Delivery Details
            </p>

            {order.customer_name && (
              <p className="mt-3 text-sm font-black text-stone-800">
                {order.customer_name}
              </p>
            )}

            <p className="mt-2 break-words text-xs leading-6 text-stone-600">
              {address || "Address details unavailable"}
            </p>

            {order.customer_mobile && (
              <p className="mt-2 text-xs font-semibold text-stone-600">
                Mobile: {order.customer_mobile}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 p-4">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-orange-800">
              Payment Summary
            </p>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-stone-600">Subtotal</span>
                <span className="font-bold text-stone-800">
                  {money(subtotal)}
                </span>
              </div>

              {order.coupon_code && (
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-black text-emerald-800">Coupon Savings</p>
                    <p className="mt-1 break-all text-[10px] font-bold text-emerald-700">
                      {order.coupon_code}
                    </p>
                  </div>

                  {discount !== null && (
                    <span className="shrink-0 font-black text-emerald-800">
                      −{money(discount)}
                    </span>
                  )}
                </div>
              )}

              {!order.coupon_code && discount !== null && discount > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-emerald-800">Discount</span>
                  <span className="font-black text-emerald-800">
                    −{money(discount)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 border-t border-amber-200 pt-3">
                <span className="font-black text-emerald-950">Amount Paid</span>
                <span className="text-lg font-black text-emerald-900">
                  {money(total)}
                </span>
              </div>
            </div>
          </section>
        </div>

        <div className="mt-5">
          <Tracking status={status} />
        </div>

        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-900/20 bg-white px-4 py-3 text-xs font-black text-emerald-900 transition hover:border-emerald-800 hover:bg-emerald-50"
        >
          {expanded ? "Show Less" : "View Order Details"}
          <span>{expanded ? "↑" : "↓"}</span>
        </button>
      </div>
    </article>
  );
}

function OrdersContent() {
  const router = useRouter();
  const params = useSearchParams();

  const success = params.get("success") === "1";
  const orderId = params.get("order_id");

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        router.replace("/login?next=/orders");
        return;
      }

      const response = await fetch("/api/orders", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        cache: "no-store",
      });

      const result = await response.json();

      if (response.status === 401) {
        await supabase.auth.signOut();
        router.replace("/login?next=/orders");
        return;
      }

      if (!response.ok || result.success !== true) {
        throw new Error(result.error || "Unable to load your orders.");
      }

      setOrders(Array.isArray(result.orders) ? result.orders : []);
    } catch (error) {
      console.error("Customer order history failed:", error);

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to load your orders. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();

    return orders.filter((order) => {
      const matchesStatus =
        filter === "all" || orderStatusOf(order.order_status) === filter;

      const matchesSearch =
        !query ||
        String(order.id).toLowerCase().includes(query) ||
        String(order.coupon_code || "").toLowerCase().includes(query) ||
        (Array.isArray(order.items) &&
          order.items.some((item) =>
            String(item.name || "").toLowerCase().includes(query)
          ));

      return matchesStatus && matchesSearch;
    });
  }, [orders, filter, search]);

  const totalValue = orders.reduce(
    (sum, order) => sum + Number(order.total_amount || 0),
    0
  );

  const paidCount = orders.filter((order) =>
    paymentIsPaid(order.payment_status)
  ).length;

  const pendingCount = orders.filter((order) =>
    ["confirmed", "processing"].includes(orderStatusOf(order.order_status))
  ).length;

  const deliveredCount = orders.filter(
    (order) => orderStatusOf(order.order_status) === "delivered"
  ).length;

  const counts = (value: Filter) =>
    value === "all"
      ? orders.length
      : orders.filter((order) => orderStatusOf(order.order_status) === value)
          .length;

  return (
    <main className="min-h-screen bg-[#faf9f6] text-stone-800">
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Brand />

          <nav className="flex items-center gap-2">
            <Link
              href="/shop"
              className="rounded-lg px-3 py-2 text-xs font-bold text-stone-600 transition hover:bg-orange-50 hover:text-orange-800"
            >
              Shop
            </Link>

            <Link
              href="/"
              className="rounded-lg border border-emerald-900/15 px-3 py-2 text-xs font-bold text-emerald-950 transition hover:bg-emerald-50"
            >
              Home
            </Link>
          </nav>
        </div>
      </header>

      <section className="relative isolate overflow-hidden bg-gradient-to-br from-[#062f25] via-[#07523b] to-[#08734d]">
        <div className="pointer-events-none absolute -right-16 -top-32 h-80 w-80 rounded-full border border-amber-300/20" />
        <div className="pointer-events-none absolute -right-2 -top-20 h-60 w-60 rounded-full border border-orange-200/15" />
        <div className="pointer-events-none absolute -bottom-28 left-[28%] h-64 w-64 rounded-full bg-emerald-300/10 blur-3xl" />

        <div className="relative mx-auto max-w-[1500px] px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div>
              <span className="inline-flex rounded-full border border-amber-200/30 bg-white/10 px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.22em] text-amber-200">
                ✦ Premium Retailer Experience
              </span>

              <h1 className="mt-3 text-4xl font-black tracking-tight text-white sm:text-5xl lg:text-6xl">
                My Orders<span className="text-orange-300">.</span>
              </h1>

              <p className="mt-3 max-w-xl text-sm leading-6 text-emerald-50/80">
                Manage your purchases, track every delivery, and enjoy the
                authentic taste of Madugula Halwa.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadOrders()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 self-start rounded-xl border border-amber-200/30 bg-white/10 px-5 py-3 text-xs font-black text-white shadow-lg backdrop-blur transition hover:bg-white/20 disabled:opacity-50 md:self-auto"
            >
              <span className="text-lg">↻</span>
              {loading ? "Refreshing..." : "Refresh Orders"}
            </button>
          </div>

          <div className="mt-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-white/15 to-white/5 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-emerald-50/75">Total Orders</p>
              <p className="mt-2 text-3xl font-black text-white">
                {orders.length}
              </p>
              <p className="mt-1 text-[10px] text-emerald-50/60">
                Purchase history
              </p>
            </div>

            <div className="rounded-2xl border border-amber-200/20 bg-gradient-to-br from-amber-300/20 to-orange-400/5 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-amber-100">Successfully Paid</p>
              <p className="mt-2 text-3xl font-black text-amber-200">
                {paidCount}
              </p>
              <p className="mt-1 text-[10px] text-amber-100/70">
                Payment records
              </p>
            </div>

            <div className="rounded-2xl border border-sky-200/20 bg-gradient-to-br from-sky-300/15 to-indigo-400/5 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-sky-100">In Progress</p>
              <p className="mt-2 text-3xl font-black text-sky-200">
                {pendingCount}
              </p>
              <p className="mt-1 text-[10px] text-sky-100/70">
                Awaiting delivery
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-200/20 bg-gradient-to-br from-emerald-300/15 to-teal-400/5 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-emerald-100">Total Order Value</p>
              <p className="mt-2 text-2xl font-black text-white sm:text-3xl">
                {money(totalValue)}
              </p>
              <p className="mt-1 text-[10px] text-emerald-100/70">
                Delivered: {deliveredCount}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6 lg:px-8">
        {success && (
          <section className="mb-5 flex gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-lg font-black text-white">
              ✓
            </span>

            <div className="min-w-0">
              <h2 className="text-sm font-black text-emerald-950">
                Payment verified — thank you for your order!
              </h2>

              <p className="mt-1 text-sm leading-5 text-emerald-800">
                Your order has been submitted. Check the saved order below.
              </p>

              {orderId && (
                <p className="mt-2 break-all text-xs font-bold text-emerald-900">
                  Order reference: {orderId}
                </p>
              )}
            </div>
          </section>
        )}

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_310px]">
          <section className="min-w-0">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.22em] text-orange-700">
                  Your purchase history
                </p>

                <h2 className="mt-1 text-2xl font-black text-emerald-950 sm:text-3xl">
                  Your Orders
                </h2>

                <p className="mt-1 text-sm text-stone-500">
                  {loading
                    ? "Loading orders..."
                    : `${filteredOrders.length} order(s) found`}
                </p>
              </div>

              <Link
                href="/shop"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-400 to-amber-300 px-4 py-3 text-xs font-black text-emerald-950 shadow-md shadow-orange-500/10 transition hover:from-orange-300 hover:to-amber-200"
              >
                Continue Shopping <span>→</span>
              </Link>
            </div>

            {!loading && !errorMessage && orders.length > 0 && (
              <div className="mb-4 rounded-2xl border border-stone-200 bg-white p-3 shadow-sm">
                <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-stone-50 px-3">
                  <span className="text-xl text-emerald-800">⌕</span>

                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search order ID, product or coupon..."
                    aria-label="Search orders"
                    className="min-w-0 flex-1 bg-transparent py-3 text-sm outline-none placeholder:text-stone-400"
                  />

                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      className="text-xs font-black text-emerald-800"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {FILTERS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setFilter(item.value)}
                      className={`shrink-0 rounded-full px-3 py-2 text-xs font-black transition ${
                        filter === item.value
                          ? "bg-emerald-900 text-white shadow-sm"
                          : "bg-stone-100 text-stone-600 hover:bg-orange-100 hover:text-orange-900"
                      }`}
                    >
                      {item.label} ({counts(item.value)})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {loading ? (
              <div className="grid gap-4 lg:grid-cols-2">
                {[1, 2].map((item) => (
                  <div
                    key={item}
                    className="animate-pulse rounded-2xl border border-stone-200 bg-white p-5"
                  >
                    <div className="h-4 w-32 rounded bg-stone-200" />
                    <div className="mt-4 h-6 w-3/4 rounded bg-stone-200" />
                    <div className="mt-6 h-28 rounded-xl bg-stone-100" />
                  </div>
                ))}
              </div>
            ) : errorMessage ? (
              <div className="rounded-2xl border border-rose-200 bg-white p-7 text-center">
                <h3 className="font-black text-rose-900">
                  Could not load orders
                </h3>

                <p className="mt-2 text-sm leading-5 text-stone-600">
                  {errorMessage}
                </p>

                <button
                  type="button"
                  onClick={() => void loadOrders()}
                  className="mt-4 rounded-xl bg-emerald-900 px-5 py-3 text-xs font-black text-white"
                >
                  Try Again
                </button>
              </div>
            ) : orders.length === 0 ? (
              <div className="rounded-2xl border border-orange-100 bg-gradient-to-br from-white to-orange-50 p-10 text-center">
                <div className="text-5xl">📦</div>

                <h3 className="mt-4 text-xl font-black text-emerald-950">
                  No orders yet
                </h3>

                <p className="mt-2 text-sm leading-6 text-stone-500">
                  Your purchases will appear here after successful payment and
                  order saving.
                </p>

                <Link
                  href="/shop"
                  className="mt-5 inline-flex rounded-xl bg-emerald-900 px-5 py-3 text-xs font-black text-white"
                >
                  Explore Products
                </Link>
              </div>
            ) : filteredOrders.length === 0 ? (
              <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center">
                <h3 className="font-black text-emerald-950">
                  No matching orders
                </h3>

                <p className="mt-2 text-sm text-stone-500">
                  Try another search or status filter.
                </p>

                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setFilter("all");
                  }}
                  className="mt-4 rounded-lg border border-emerald-900/20 px-4 py-2 text-xs font-bold text-emerald-900"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid items-start gap-5 lg:grid-cols-2">
                {filteredOrders.map((order) => (
                  <OrderCard key={order.id} order={order} />
                ))}
              </div>
            )}
          </section>

          <aside className="space-y-4 xl:sticky xl:top-24">
            <section className="overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-sm">
              <div className="bg-gradient-to-r from-emerald-950 to-emerald-700 p-5">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-300">
                  Your account
                </p>

                <h3 className="mt-1 text-xl font-black text-white">
                  Order Summary
                </h3>

                <p className="mt-1 text-xs text-emerald-50/70">
                  Your purchase overview
                </p>
              </div>

              <div className="space-y-4 p-5">
                {[
                  {
                    label: "All Orders",
                    value: orders.length,
                    color: "bg-violet-100 text-violet-800",
                    icon: "▤",
                  },
                  {
                    label: "Successfully Paid",
                    value: paidCount,
                    color: "bg-emerald-100 text-emerald-800",
                    icon: "✓",
                  },
                  {
                    label: "In Progress",
                    value: pendingCount,
                    color: "bg-amber-100 text-amber-800",
                    icon: "◷",
                  },
                  {
                    label: "Delivered",
                    value: deliveredCount,
                    color: "bg-sky-100 text-sky-800",
                    icon: "♧",
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`flex h-10 w-10 items-center justify-center rounded-xl text-sm font-black ${stat.color}`}
                      >
                        {stat.icon}
                      </span>

                      <span className="text-sm font-semibold text-stone-600">
                        {stat.label}
                      </span>
                    </div>

                    <span className="text-xl font-black text-emerald-950">
                      {stat.value}
                    </span>
                  </div>
                ))}

                <div className="rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4">
                  <p className="text-[10px] font-black uppercase tracking-[0.15em] text-orange-800">
                    Total Order Value
                  </p>

                  <p className="mt-1 text-2xl font-black text-emerald-900">
                    {money(totalValue)}
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-orange-100 bg-gradient-to-br from-orange-50 via-white to-amber-50 p-5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-orange-400 to-amber-300 text-xl">
                ✦
              </div>

              <h3 className="mt-3 text-base font-black text-emerald-950">
                The Taste of Tradition
              </h3>

              <p className="mt-2 text-sm leading-6 text-stone-600">
                Thank you for choosing Swamy Foods. We appreciate your order.
              </p>

              <Link
                href="/shop"
                className="mt-4 flex w-full items-center justify-center rounded-xl bg-emerald-900 px-4 py-3 text-xs font-black text-white transition hover:bg-emerald-800"
              >
                Discover More Products →
              </Link>
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-orange-700">
                Need assistance?
              </p>

              <h3 className="mt-2 text-base font-black text-emerald-950">
                We are here to help
              </h3>

              <p className="mt-2 text-sm leading-6 text-stone-500">
                For order or payment questions, use the store contact details
                provided on the website.
              </p>

              <Link
                href="/"
                className="mt-3 inline-flex text-xs font-black text-emerald-800 hover:text-orange-700"
              >
                Visit Swamy Foods Home →
              </Link>
            </section>
          </aside>
        </div>

        <footer className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-stone-200 py-6 text-center sm:flex-row sm:text-left">
          <div>
            <p className="text-xs font-black tracking-[0.16em] text-emerald-950">
              SWAMY FOODS
            </p>
            <p className="mt-1 text-xs text-stone-500">
              Authentic Madugula Halwa. Made with care.
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs font-bold text-stone-500">
            <Link href="/shop" className="hover:text-emerald-900">
              Shop
            </Link>
            <Link href="/" className="hover:text-emerald-900">
              Home
            </Link>
          </div>
        </footer>
      </div>
    </main>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#faf9f6] p-8">
          <div className="rounded-2xl border border-stone-200 bg-white px-8 py-6 text-center shadow-sm">
            <p className="font-bold text-emerald-950">
              Loading your orders...
            </p>
          </div>
        </main>
      }
    >
      <OrdersContent />
    </Suspense>
  );
}
