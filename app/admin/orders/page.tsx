
"use client";

import { supabase } from "@/lib/supabase";
import DownloadInvoicePdfButton from "@/components/admin/DownloadInvoicePdfButton";
import { useEffect, useMemo, useState } from "react";

type OrderItem = {
  name?: string;
  price?: number | string;
  quantity?: number | string;
  weight?: string;
  variant?: string;
  packaging?: string;
  [key: string]: unknown;
};

type Order = {
  id: string;
  customer_name: string;
  customer_mobile: string;
  customer_address: string;
  customer_city: string;
  customer_state: string;
  customer_pincode: string;
  items: OrderItem[];
  total_amount: number;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  razorpay_signature?: string | null;
  payment_status: string | null;
  order_status: string | null;
  created_at: string;
};

const STATUS_OPTIONS = [
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
];

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem("swamy-admin-orders-theme");
      if (savedTheme === "dark" || savedTheme === "light") setTheme(savedTheme);
    } catch {
      // Continue with the default theme if storage is unavailable.
    }
  }, []);

  const toggleTheme = () => {
    setTheme((current) => {
      const next = current === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem("swamy-admin-orders-theme", next);
      } catch {
        // Theme still works for the current page.
      }
      return next;
    });
  };

  // LOAD ORDERS
  const loadOrders = async () => {
    try {
      setLoading(true);
      setError("");

      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;

      if (!token) {
        throw new Error("Admin login required.");
      }

      const response = await fetch("/api/orders", {
        method: "GET",
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to load orders");
      }

      setOrders(data.orders || []);
    } catch (error: unknown) {
      console.error("LOAD ORDERS ERROR =", error);
      setError(
        error instanceof Error ? error.message : "Unable to load orders"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders();
  }, []);

  // UPDATE ORDER STATUS
  const updateOrderStatus = async (
    orderId: string,
    newStatus: string
  ) => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;

      if (!token) {
        throw new Error("Admin login required.");
      }

      const response = await fetch("/api/orders", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          order_id: orderId,
          order_status: newStatus,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Failed to update status");
      }

      setOrders((currentOrders) =>
        currentOrders.map((order) =>
          order.id === orderId
            ? { ...order, order_status: newStatus }
            : order
        )
      );
    } catch (error: unknown) {
      console.error("STATUS UPDATE ERROR =", error);
      window.alert(
        error instanceof Error
          ? error.message
          : "Failed to update order status"
      );
      void loadOrders();
    }
  };

  // FORMAT DATE
  const formatDate = (date: string) =>
    new Date(date).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });

  // STATUS LABEL
  const getStatusLabel = (status: string | null) => {
    switch (status) {
      case "confirmed":
        return "Confirmed";
      case "processing":
        return "Processing";
      case "shipped":
        return "Shipped";
      case "delivered":
        return "Delivered";
      case "cancelled":
        return "Cancelled";
      default:
        return "Unknown";
    }
  };

  // STATUS COLOR
  const getStatusClass = (status: string | null) => {
    switch (status) {
      case "confirmed":
        return "bg-green-100 text-green-700";
      case "processing":
        return "bg-yellow-100 text-yellow-700";
      case "shipped":
        return "bg-blue-100 text-blue-700";
      case "delivered":
        return "bg-purple-100 text-purple-700";
      case "cancelled":
        return "bg-red-100 text-red-700";
      default:
        return "bg-gray-100 text-gray-700";
    }
  };

  // WHATSAPP LINK
  const getWhatsAppLink = (order: Order) => {
    let mobile = String(order.customer_mobile || "").replace(/\D/g, "");

    if (mobile.length === 10) {
      mobile = "91" + mobile;
    }

    if (mobile.length === 11 && mobile.startsWith("0")) {
      mobile = "91" + mobile.substring(1);
    }

    const message = `Hello ${order.customer_name},

This is SWAMY FOODS.

Your order has been received successfully.

Order ID: ${order.id}

Order Amount: ₹${Number(order.total_amount || 0).toLocaleString("en-IN")}

Payment Status: ${order.payment_status || "paid"}

Order Status: ${getStatusLabel(order.order_status || "confirmed")}

Thank you for ordering from SWAMY FOODS.`;

    return `https://wa.me/${mobile}?text=${encodeURIComponent(message)}`;
  };

  // GOOGLE MAP
  const getMapLink = (order: Order) => {
    const address = `${order.customer_address}, ${order.customer_city}, ${order.customer_state}, ${order.customer_pincode}`;

    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  };

  // SEARCH AND FILTER
  const filteredOrders = useMemo(() => {
    const searchText = search.trim().toLowerCase();

    return orders.filter((order) => {
      const currentStatus = order.order_status || "confirmed";

      const matchesStatus =
        statusFilter === "all" || currentStatus === statusFilter;

      const matchesSearch =
        searchText === "" ||
        order.customer_name?.toLowerCase().includes(searchText) ||
        order.customer_mobile?.toLowerCase().includes(searchText) ||
        order.id?.toLowerCase().includes(searchText) ||
        order.customer_city?.toLowerCase().includes(searchText) ||
        order.customer_pincode?.toLowerCase().includes(searchText);

      return matchesStatus && matchesSearch;
    });
  }, [orders, search, statusFilter]);

  // SUMMARY
  const summary = useMemo(() => {
    const countStatus = (status: string) =>
      orders.filter(
        (order) => (order.order_status || "confirmed") === status
      ).length;

    return {
      total: orders.length,
      confirmed: countStatus("confirmed"),
      processing: countStatus("processing"),
      shipped: countStatus("shipped"),
      delivered: countStatus("delivered"),
      cancelled: countStatus("cancelled"),
      revenue: orders.reduce(
        (sum, order) => sum + Number(order.total_amount || 0),
        0
      ),
    };
  }, [orders]);

  // CLEAR FILTERS
  const clearFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  // PRINT BILL + BARCODE
  const printInvoice = (order: Order) => {
    const products = Array.isArray(order.items) ? order.items : [];

    const productRows = products
      .map((item, index) => {
        const price = Number(item.price || 0);
        const quantity = Number(item.quantity || 1);
        const itemTotal = price * quantity;

        return `
          <tr>
            <td class="center">${index + 1}</td>
            <td>${escapeHtml(item.name || "Product")}</td>
            <td class="center">${quantity}</td>
            <td class="right">₹${price.toLocaleString("en-IN")}</td>
            <td class="right">₹${itemTotal.toLocaleString("en-IN")}</td>
          </tr>
        `;
      })
      .join("");

    const invoiceWindow = window.open("", "_blank", "width=900,height=750");

    if (!invoiceWindow) {
      window.alert("Please allow pop-ups to print the bill.");
      return;
    }

    const orderId = String(order.id);

    invoiceWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <title>SWAMY FOODS - Bill ${escapeHtml(orderId)}</title>
        <style>
          * { box-sizing: border-box; }
          body {
            margin: 0;
            padding: 20px;
            background: #f3f4f6;
            font-family: Arial, Helvetica, sans-serif;
            color: #111827;
          }
          .bill {
            width: 100%;
            max-width: 850px;
            margin: 0 auto;
            background: white;
            padding: 35px;
          }
          .top {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            border-bottom: 3px solid #15803d;
            padding-bottom: 20px;
          }
          .brand {
            font-size: 32px;
            font-weight: 800;
            color: #15803d;
          }
          .subtitle { color: #6b7280; margin-top: 5px; font-size: 13px; }
          .bill-title { font-size: 26px; font-weight: 800; text-align: right; }
          .bill-number { margin-top: 6px; font-size: 13px; text-align: right; }
          .info-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
            margin-top: 25px;
          }
          .info-box {
            border: 1px solid #d1d5db;
            border-radius: 8px;
            padding: 15px;
            overflow-wrap: anywhere;
          }
          .heading {
            color: #15803d;
            font-size: 13px;
            font-weight: 800;
            margin-bottom: 9px;
            text-transform: uppercase;
          }
          .customer-name { font-size: 18px; font-weight: 700; margin-bottom: 5px; }
          .barcode-box {
            margin-top: 25px;
            text-align: center;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 15px;
          }
          .barcode-title { font-size: 12px; color: #6b7280; margin-bottom: 8px; }
          #barcode { width: 330px; max-width: 100%; height: 90px; }
          .barcode-number { font-family: monospace; font-size: 12px; margin-top: 5px; }
          table { width: 100%; border-collapse: collapse; margin-top: 25px; }
          th { background: #15803d; color: white; padding: 11px 9px; font-size: 13px; text-align: left; }
          td { padding: 11px 9px; border-bottom: 1px solid #e5e7eb; font-size: 13px; }
          .center { text-align: center; }
          .right { text-align: right; }
          .total-section { margin-top: 20px; display: flex; justify-content: flex-end; }
          .total-box { min-width: 300px; border-top: 2px solid #15803d; padding-top: 12px; }
          .total-row { display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 14px; }
          .grand-total {
            display: flex;
            justify-content: space-between;
            margin-top: 12px;
            padding-top: 12px;
            border-top: 1px solid #d1d5db;
            font-size: 23px;
            font-weight: 800;
            color: #15803d;
          }
          .status-section {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 15px;
            margin-top: 25px;
          }
          .status-box { border: 1px solid #d1d5db; border-radius: 8px; padding: 13px; overflow-wrap: anywhere; }
          .status-label { color: #6b7280; font-size: 11px; text-transform: uppercase; }
          .status-value { font-weight: 700; margin-top: 5px; }
          .footer {
            margin-top: 35px;
            padding-top: 15px;
            border-top: 1px solid #d1d5db;
            text-align: center;
            color: #6b7280;
            font-size: 12px;
          }
          .payment-id { overflow-wrap: anywhere; font-family: monospace; font-size: 11px; }
          @media print {
            body { background: white; padding: 0; }
            .bill { max-width: none; padding: 15mm; }
            @page { size: A4; margin: 0; }
          }
          @media screen and (max-width: 700px) {
            .bill { padding: 20px; }
            .top { flex-direction: column; gap: 15px; }
            .bill-title, .bill-number { text-align: left; }
            .info-grid, .status-section { grid-template-columns: 1fr; }
          }
        </style>
      </head>
      <body>
        <div class="bill">
          <div class="top">
            <div>
              <div class="brand">SWAMY FOODS</div>
              <div class="subtitle">Food Order &amp; Delivery</div>
            </div>
            <div>
              <div class="bill-title">BILL / INVOICE</div>
              <div class="bill-number">Bill No: <strong>${escapeHtml(orderId)}</strong></div>
              <div class="bill-number">Date: ${escapeHtml(formatDateForInvoice(order.created_at))}</div>
            </div>
          </div>

          <div class="info-grid">
            <div class="info-box">
              <div class="heading">Customer Details</div>
              <div class="customer-name">${escapeHtml(order.customer_name)}</div>
              <div>Mobile: ${escapeHtml(order.customer_mobile)}</div>
            </div>
            <div class="info-box">
              <div class="heading">Delivery Address</div>
              <div>${escapeHtml(order.customer_address)}</div>
              <div style="margin-top:5px">
                ${escapeHtml(order.customer_city)}, ${escapeHtml(order.customer_state)} - ${escapeHtml(order.customer_pincode)}
              </div>
            </div>
          </div>

          <div class="barcode-box">
            <div class="barcode-title">ORDER BARCODE</div>
            <svg id="barcode"></svg>
            <div class="barcode-number">${escapeHtml(orderId)}</div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width:50px">#</th>
                <th>Product</th>
                <th style="width:80px">Qty</th>
                <th style="width:120px">Price</th>
                <th style="width:130px">Amount</th>
              </tr>
            </thead>
            <tbody>${productRows}</tbody>
          </table>

          <div class="total-section">
            <div class="total-box">
              <div class="total-row">
                <span>Items Total</span>
                <strong>₹${Number(order.total_amount || 0).toLocaleString("en-IN")}</strong>
              </div>
              <div class="grand-total">
                <span>GRAND TOTAL</span>
                <span>₹${Number(order.total_amount || 0).toLocaleString("en-IN")}</span>
              </div>
            </div>
          </div>

          <div class="status-section">
            <div class="status-box">
              <div class="status-label">Payment Status</div>
              <div class="status-value">${escapeHtml(order.payment_status || "Paid")}</div>
            </div>
            <div class="status-box">
              <div class="status-label">Order Status</div>
              <div class="status-value">${escapeHtml(getStatusLabel(order.order_status || "confirmed"))}</div>
            </div>
            <div class="status-box">
              <div class="status-label">Razorpay Payment ID</div>
              <div class="status-value payment-id">${escapeHtml(order.razorpay_payment_id || "-")}</div>
            </div>
            <div class="status-box">
              <div class="status-label">Razorpay Order ID</div>
              <div class="status-value payment-id">${escapeHtml(order.razorpay_order_id || "-")}</div>
            </div>
          </div>

          <div class="footer">
            <strong>Thank you for ordering from SWAMY FOODS.</strong>
            <p>Please keep this bill for your records.</p>
          </div>
        </div>

        <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"></script>
        <script>
          window.onload = function () {
            try {
              JsBarcode("#barcode", ${JSON.stringify(orderId)}, {
                format: "CODE128",
                width: 2,
                height: 70,
                displayValue: false,
                margin: 5,
                background: "#ffffff",
                lineColor: "#000000"
              });
            } catch (error) {
              console.error("BARCODE ERROR", error);
            }

            setTimeout(function () {
              window.print();
            }, 500);
          };
        </script>
      </body>
      </html>
    `);

    invoiceWindow.document.close();
  };

  return (
    <main
      data-theme={theme}
      className="sf-orders min-h-screen transition-colors duration-300"
    >
      <div className="sf-orders-shell min-h-screen">
        <header className="sf-header sticky top-0 z-40 border-b backdrop-blur-xl">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
            <a href="/admin" className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 to-orange-500 text-base font-black text-emerald-950 shadow-lg">SF</span>
              <span>
                <span className="block text-sm font-black tracking-[0.18em]">SWAMY FOODS</span>
                <span className="mt-1 block text-[10px] font-bold uppercase tracking-[0.2em] text-amber-500">Admin Order Center</span>
              </span>
            </a>
            <div className="flex flex-wrap items-center gap-2">
              <a href="/admin" className="sf-secondary-btn rounded-xl px-4 py-2.5 text-xs font-bold">← Dashboard</a>
              <button type="button" onClick={toggleTheme} className="sf-theme-btn rounded-xl px-4 py-2.5 text-xs font-bold" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
                {theme === "dark" ? "☀️ Light Mode" : "🌙 Dark Mode"}
              </button>
              <button onClick={() => void loadOrders()} disabled={loading} className="sf-primary-btn rounded-xl px-4 py-2.5 text-xs font-black disabled:opacity-50">
                {loading ? "Loading..." : "↻ Refresh Orders"}
              </button>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <section className="sf-hero relative overflow-hidden rounded-3xl border p-6 sm:p-8">
            <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full border border-emerald-400/15" />
            <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
              <div>
                <span className="sf-eyebrow inline-flex rounded-full border px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.18em]">✦ Premium Order Management</span>
                <h1 className="mt-4 text-3xl font-black tracking-tight sm:text-5xl">Admin <span className="text-emerald-400">Orders.</span></h1>
                <p className="sf-muted mt-3 max-w-2xl text-sm leading-6">Manage customer orders, payment details, delivery progress and invoices in one place.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href="/admin/products" className="sf-primary-btn rounded-xl px-4 py-3 text-xs font-black">Manage Products →</a>
                <a href="/admin/coupons" className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">Manage Coupons</a>
              </div>
            </div>
            {!loading && (
              <div className="relative mt-7 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-7">
                <SummaryCard title="Total Orders" value={summary.total} />
                <SummaryCard title="Confirmed" value={summary.confirmed} tone="green" />
                <SummaryCard title="Processing" value={summary.processing} tone="amber" />
                <SummaryCard title="Shipped" value={summary.shipped} tone="blue" />
                <SummaryCard title="Delivered" value={summary.delivered} tone="purple" />
                <SummaryCard title="Cancelled" value={summary.cancelled} tone="red" />
                <SummaryCard title="Revenue" value={`₹${summary.revenue.toLocaleString("en-IN")}`} tone="green" />
              </div>
            )}
          </section>

          <section className="sf-panel mt-6 rounded-2xl border p-5 sm:p-6">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black">🔎 Find an Order</h2>
                <p className="sf-muted mt-1 text-xs">Search by customer, mobile, order ID, city or PIN code.</p>
              </div>
              <span className="sf-count-pill rounded-full px-3 py-1.5 text-xs font-bold">{filteredOrders.length} of {orders.length} orders</span>
            </div>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1.7fr)_minmax(220px,0.8fr)]">
              <div>
                <label className="sf-label mb-2 block text-xs font-bold" htmlFor="order-search">Search Orders</label>
                <input id="order-search" type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Customer name, mobile, Order ID, city or PIN..." className="sf-input w-full rounded-xl border px-4 py-3 text-sm outline-none" />
              </div>
              <div>
                <label className="sf-label mb-2 block text-xs font-bold" htmlFor="order-status-filter">Order Status</label>
                <select id="order-status-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sf-input w-full rounded-xl border px-4 py-3 text-sm outline-none">
                  <option value="all">All Orders</option>
                  {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{getStatusLabel(status)}</option>)}
                </select>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="sf-muted text-xs">Showing <strong>{filteredOrders.length}</strong> of <strong>{orders.length}</strong> orders</p>
              {(search || statusFilter !== "all") && <button onClick={clearFilters} className="sf-secondary-btn rounded-lg px-4 py-2 text-xs font-bold">✕ Clear Filters</button>}
            </div>
          </section>

          {error && (
            <section className="mt-5 rounded-2xl border border-red-300 bg-red-50 p-5 text-red-800">
              <h2 className="font-black">Orders could not load</h2>
              <p className="mt-2 text-sm">{error}</p>
              <button onClick={() => void loadOrders()} className="mt-4 rounded-lg bg-red-700 px-4 py-2 text-xs font-bold text-white">Try Again</button>
            </section>
          )}

          {loading && <div className="sf-panel mt-5 rounded-2xl border p-10 text-center"><div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-4 border-emerald-500/20 border-t-emerald-500" /><p className="font-bold">Loading orders...</p><p className="sf-muted mt-1 text-xs">Fetching the latest order records.</p></div>}

          {!loading && !error && orders.length === 0 && (
            <div className="sf-panel mt-5 rounded-2xl border p-10 text-center">
              <div className="mb-4 text-5xl">📦</div><h2 className="text-2xl font-black">No orders yet</h2><p className="sf-muted mt-2 text-sm">Customer orders will appear here after checkout.</p>
            </div>
          )}

          {!loading && orders.length > 0 && filteredOrders.length === 0 && (
            <div className="sf-panel mt-5 rounded-2xl border p-10 text-center">
              <div className="mb-4 text-5xl">🔍</div><h2 className="text-2xl font-black">No matching orders</h2><p className="sf-muted mt-2 text-sm">Try another search or status filter.</p><button onClick={clearFilters} className="sf-primary-btn mt-5 rounded-xl px-5 py-3 text-xs font-black">Clear Filters</button>
            </div>
          )}

          {!loading && filteredOrders.length > 0 && (
            <div className="mt-6 space-y-5">
              {filteredOrders.map((order) => {
                const currentStatus = order.order_status || "confirmed";
                const products = Array.isArray(order.items) ? order.items : [];
                return (
                  <article key={order.id} className="sf-order-card overflow-hidden rounded-2xl border shadow-sm transition hover:shadow-lg">
                    <div className="sf-order-head flex flex-col justify-between gap-4 border-b p-5 sm:flex-row sm:items-center sm:p-6">
                      <div className="min-w-0">
                        <p className="sf-muted text-[10px] font-bold uppercase tracking-[0.16em]">Order ID</p>
                        <p className="mt-1 break-all font-mono text-sm font-bold">{order.id}</p>
                        <p className="sf-muted mt-2 text-xs">{formatDate(order.created_at)}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <span className={`rounded-full px-3 py-2 text-xs font-bold ${String(order.payment_status || "paid").toLowerCase() === "paid" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>Payment: {order.payment_status || "paid"}</span>
                        <span className={`rounded-full px-3 py-2 text-xs font-bold ${getStatusClass(currentStatus)}`}>{getStatusLabel(currentStatus)}</span>
                      </div>
                    </div>

                    <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-2">
                      <section>
                        <h3 className="mb-4 text-sm font-black">👤 Customer Details</h3>
                        <p className="sf-muted text-xs">Customer name</p><p className="mt-1 break-words font-bold">{order.customer_name || "—"}</p>
                        <p className="sf-muted mt-3 text-xs">Mobile number</p><p className="mt-1 font-semibold">{order.customer_mobile || "—"}</p>
                        <div className="mt-4 flex flex-wrap gap-2">
                          <a href={`tel:${order.customer_mobile}`} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-black text-white transition hover:bg-emerald-800">📞 Call Customer</a>
                          <a href={getWhatsAppLink(order)} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-green-500 px-4 py-2.5 text-xs font-black text-white transition hover:bg-green-600">💬 WhatsApp</a>
                        </div>
                      </section>
                      <section>
                        <h3 className="mb-4 text-sm font-black">📍 Delivery Address</h3>
                        <p className="break-words font-semibold">{order.customer_address || "—"}</p>
                        <p className="sf-muted mt-2 break-words text-sm">{[order.customer_city, order.customer_state].filter(Boolean).join(", ")}{order.customer_pincode ? ` - ${order.customer_pincode}` : ""}</p>
                        <a href={getMapLink(order)} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-black text-white transition hover:bg-blue-700">📍 Open in Google Maps</a>
                      </section>
                    </div>

                    <div className="sf-divider border-y px-5 py-5 sm:px-6">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div><h3 className="text-sm font-black">📦 Order Status</h3><p className="sf-muted mt-1 text-xs">Update delivery progress. This saves through the existing orders API.</p></div>
                        <select aria-label={`Update status for order ${order.id}`} value={currentStatus} onChange={(e) => void updateOrderStatus(order.id, e.target.value)} className={`min-w-44 cursor-pointer rounded-xl border px-4 py-3 text-sm font-bold outline-none ${getStatusClass(currentStatus)}`}>
                          {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{getStatusLabel(status)}</option>)}
                        </select>
                      </div>
                    </div>

                    <div className="p-5 sm:p-6">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-black">🛒 Ordered Products</h3><span className="sf-count-pill rounded-full px-3 py-1 text-[10px] font-bold">{products.length} item type{products.length === 1 ? "" : "s"}</span></div>
                      {products.length === 0 ? <p className="sf-muted rounded-xl border border-dashed p-4 text-sm">No product details available for this order.</p> : (
                        <div className="space-y-2">
                          {products.map((item, itemIndex) => {
                            const price = Number(item.price || 0);
                            const quantity = Number(item.quantity || 1);
                            return <div key={`${order.id}-${itemIndex}`} className="sf-product-row flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center">
                              <div className="min-w-0"><p className="break-words text-sm font-bold">{item.name || "Product"}</p><p className="sf-muted mt-1 text-xs">₹{price.toLocaleString("en-IN")} × {quantity}{item.weight ? ` · ${item.weight}` : ""}{item.packaging ? ` · ${item.packaging}` : ""}</p></div>
                              <p className="shrink-0 text-base font-black text-emerald-500">₹{(price * quantity).toLocaleString("en-IN")}</p>
                            </div>;
                          })}
                        </div>
                      )}

                      <div className="sf-payment-box mt-5 grid gap-4 rounded-xl border p-4 sm:grid-cols-2">
                        <div><p className="sf-muted text-[10px] font-bold uppercase tracking-wider">Razorpay Payment ID</p><p className="mt-1 break-all font-mono text-xs font-semibold">{order.razorpay_payment_id || "—"}</p><p className="sf-muted mt-4 text-[10px] font-bold uppercase tracking-wider">Razorpay Order ID</p><p className="mt-1 break-all font-mono text-xs font-semibold">{order.razorpay_order_id || "—"}</p></div>
                        <div className="sm:text-right"><p className="sf-muted text-xs">Order Total</p><p className="mt-1 text-3xl font-black text-emerald-500">₹{Number(order.total_amount || 0).toLocaleString("en-IN")}</p><p className="sf-muted mt-1 text-[10px]">Payment: {order.payment_status || "Unknown"}</p></div>
                      </div>

                      <div className="mt-5 flex flex-wrap gap-2 border-t pt-5">
                        <button onClick={() => printInvoice(order)} className="rounded-xl bg-slate-900 px-4 py-3 text-xs font-black text-white transition hover:bg-black">🧾 Print Bill + Barcode</button>
                        <DownloadInvoicePdfButton order={order} />
                        <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">⬆️ Back to Top</button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <footer className="sf-footer mt-8 flex flex-col justify-between gap-3 border-t py-6 sm:flex-row sm:items-center">
            <div><p className="text-xs font-black tracking-[0.16em]">SWAMY FOODS</p><p className="sf-muted mt-1 text-[10px]">Madugula Halwa · Admin Order Center</p></div>
            <div className="flex flex-wrap gap-4 text-xs font-bold"><a href="/admin/products" className="sf-link">Products</a><a href="/admin/categories" className="sf-link">Categories</a><a href="/admin/coupons" className="sf-link">Coupons</a><a href="/admin/orders" className="sf-link">Orders</a></div>
          </footer>
        </div>
      </div>
      <style jsx global>{`
        .sf-orders { --page:#07100f; --surface:#101b19; --surface-2:#142320; --text:#edf8f3; --muted:#9ab0a7; --border:#2b4039; --input:#0b1513; background:var(--page); color:var(--text); }
        .sf-orders[data-theme="light"] { --page:#f3f7f5; --surface:#ffffff; --surface-2:#f0f7f3; --text:#17352b; --muted:#526b60; --border:#d6e4dc; --input:#ffffff; }
        .sf-orders-shell { background:var(--page); color:var(--text); }
        .sf-header { background:color-mix(in srgb, var(--page) 92%, transparent); border-color:var(--border); color:var(--text); }
        .sf-hero { background:linear-gradient(135deg,#10352c,#0d211f 58%,#17251f); border-color:#245344; }
        .sf-orders[data-theme="light"] .sf-hero { background:linear-gradient(135deg,#e2f7eb,#f5fcf7 58%,#fff8e5); border-color:#c7e4d3; }
        .sf-eyebrow { color:#fbbf24; border-color:#b8872d66; background:#fbbf2412; }
        .sf-orders[data-theme="light"] .sf-eyebrow { color:#92500b; background:#fff0c2; border-color:#f2d27b; }
        .sf-panel,.sf-order-card { background:var(--surface); border-color:var(--border); color:var(--text); }
        .sf-order-head { background:var(--surface-2); border-color:var(--border); }
        .sf-muted { color:var(--muted); }
        .sf-label { color:var(--text); }
        .sf-input { color:var(--text); background:var(--input); border-color:var(--border); }
        .sf-input::placeholder { color:var(--muted); opacity:.8; }
        .sf-input:focus { border-color:#10b981; box-shadow:0 0 0 3px #10b98120; }
        .sf-input option { background:var(--surface); color:var(--text); }
        .sf-secondary-btn { color:var(--text); border:1px solid var(--border); background:var(--surface-2); transition:all .2s; }
        .sf-secondary-btn:hover { border-color:#10b981; }
        .sf-theme-btn { color:#a16207; background:#fffbeb; border:1px solid #fde68a; }
        .sf-orders[data-theme="dark"] .sf-theme-btn { color:#fcd34d; background:#fbbf2414; border-color:#fbbf2438; }
        .sf-primary-btn { color:#052e22; background:#34d399; transition:all .2s; }
        .sf-primary-btn:hover { background:#6ee7b7; }
        .sf-count-pill { color:#047857; background:#d1fae5; }
        .sf-orders[data-theme="dark"] .sf-count-pill { color:#6ee7b7; background:#064e3b80; }
        .sf-product-row,.sf-payment-box { background:var(--surface-2); border-color:var(--border); }
        .sf-divider { border-color:var(--border); }
        .sf-footer { border-color:var(--border); }
        .sf-link { color:#059669; }
        .sf-link:hover { text-decoration:underline; }
        .sf-orders[data-theme="dark"] .sf-link { color:#6ee7b7; }
        .sf-orders[data-theme="light"] .sf-order-card { box-shadow:0 5px 22px rgba(22,55,39,.045); }
        .sf-orders[data-theme="light"] .sf-order-card:hover { box-shadow:0 12px 30px rgba(22,55,39,.09); }
      `}</style>
    </main>
  );
}

// SUMMARY CARD
function SummaryCard({
  title,
  value,
  tone = "neutral",
}: {
  title: string;
  value: string | number;
  tone?: "neutral" | "green" | "amber" | "blue" | "purple" | "red";
}) {
  const tones = {
    neutral: "border-slate-200 bg-white text-slate-900",
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    blue: "border-blue-200 bg-blue-50 text-blue-800",
    purple: "border-purple-200 bg-purple-50 text-purple-800",
    red: "border-red-200 bg-red-50 text-red-800",
  };
  return (
    <div className={`rounded-2xl border p-4 shadow-sm ${tones[tone]}`}>
      <p className="text-xs font-semibold opacity-75">{title}</p>
      <p className="mt-2 break-words text-xl font-black sm:text-2xl">{value}</p>
    </div>
  );
}

// HTML ESCAPE
function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// DATE FORMAT FOR PRINT INVOICE
function formatDateForInvoice(date: string) {
  return new Date(date).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
