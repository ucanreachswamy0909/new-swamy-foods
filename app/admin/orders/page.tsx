"use client";

import {
  useEffect,
  useMemo,
  useState,
} from "react";

type Order = {
  id: string;

  customer_name: string;
  customer_mobile: string;

  customer_address: string;
  customer_city: string;
  customer_state: string;
  customer_pincode: string;

  items: any[];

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
  const [statusFilter, setStatusFilter] =
    useState("all");

  // =====================================================
  // LOAD ORDERS
  // =====================================================

  const loadOrders = async () => {
    try {
      setLoading(true);
      setError("");

      const response = await fetch(
        "/api/orders",
        {
          method: "GET",
          cache: "no-store",
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error ||
            "Unable to load orders"
        );
      }

      setOrders(data.orders || []);
    } catch (error: any) {
      console.error(
        "LOAD ORDERS ERROR =",
        error
      );

      setError(
        error.message ||
          "Unable to load orders"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
  }, []);

  // =====================================================
  // UPDATE ORDER STATUS
  // =====================================================

  const updateOrderStatus = async (
    orderId: string,
    newStatus: string
  ) => {
    try {
      const response = await fetch(
        "/api/orders",
        {
          method: "PATCH",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            order_id: orderId,
            order_status: newStatus,
          }),
        }
      );

      const data =
        await response.json();

      if (
        !response.ok ||
        !data.success
      ) {
        throw new Error(
          data.error ||
            "Failed to update status"
        );
      }

      setOrders(
        (currentOrders) =>
          currentOrders.map(
            (order) =>
              order.id === orderId
                ? {
                    ...order,
                    order_status:
                      newStatus,
                  }
                : order
          )
      );
    } catch (error: any) {
      console.error(
        "STATUS UPDATE ERROR =",
        error
      );

      alert(
        error.message ||
          "Failed to update order status"
      );

      loadOrders();
    }
  };

  // =====================================================
  // FORMAT DATE
  // =====================================================

  const formatDate = (
    date: string
  ) => {
    return new Date(
      date
    ).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  };

  // =====================================================
  // STATUS LABEL
  // =====================================================

  const getStatusLabel = (
    status: string | null
  ) => {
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

  // =====================================================
  // STATUS COLOR
  // =====================================================

  const getStatusClass = (
    status: string | null
  ) => {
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

  // =====================================================
  // WHATSAPP LINK
  // =====================================================

  const getWhatsAppLink = (
    order: Order
  ) => {
    let mobile = String(
      order.customer_mobile || ""
    ).replace(/\D/g, "");

    if (mobile.length === 10) {
      mobile = "91" + mobile;
    }

    if (
      mobile.length === 11 &&
      mobile.startsWith("0")
    ) {
      mobile =
        "91" + mobile.substring(1);
    }

    const message = `Hello ${order.customer_name},

This is SWAMY FOODS.

Your order has been received successfully.

Order ID: ${order.id}

Order Amount: ₹${Number(
      order.total_amount || 0
    ).toLocaleString("en-IN")}

Payment Status: ${
      order.payment_status || "paid"
    }

Order Status: ${getStatusLabel(
      order.order_status ||
        "confirmed"
    )}

Thank you for ordering from SWAMY FOODS.`;

    return `https://wa.me/${mobile}?text=${encodeURIComponent(
      message
    )}`;
  };

  // =====================================================
  // GOOGLE MAP
  // =====================================================

  const getMapLink = (
    order: Order
  ) => {
    const address = `${order.customer_address}, ${order.customer_city}, ${order.customer_state}, ${order.customer_pincode}`;

    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      address
    )}`;
  };

  // =====================================================
  // SEARCH + FILTER
  // =====================================================

  const filteredOrders = useMemo(() => {
    const searchText =
      search.trim().toLowerCase();

    return orders.filter(
      (order) => {
        const currentStatus =
          order.order_status ||
          "confirmed";

        const matchesStatus =
          statusFilter === "all" ||
          currentStatus ===
            statusFilter;

        const matchesSearch =
          searchText === "" ||
          order.customer_name
            ?.toLowerCase()
            .includes(searchText) ||
          order.customer_mobile
            ?.toLowerCase()
            .includes(searchText) ||
          order.id
            ?.toLowerCase()
            .includes(searchText) ||
          order.customer_city
            ?.toLowerCase()
            .includes(searchText) ||
          order.customer_pincode
            ?.toLowerCase()
            .includes(searchText);

        return (
          matchesStatus &&
          matchesSearch
        );
      }
    );
  }, [
    orders,
    search,
    statusFilter,
  ]);

  // =====================================================
  // SUMMARY
  // =====================================================

  const summary = useMemo(() => {
    const total = orders.length;

    const confirmed =
      orders.filter(
        (o) =>
          (o.order_status ||
            "confirmed") ===
          "confirmed"
      ).length;

    const processing =
      orders.filter(
        (o) =>
          o.order_status ===
          "processing"
      ).length;

    const shipped =
      orders.filter(
        (o) =>
          o.order_status ===
          "shipped"
      ).length;

    const delivered =
      orders.filter(
        (o) =>
          o.order_status ===
          "delivered"
      ).length;

    const cancelled =
      orders.filter(
        (o) =>
          o.order_status ===
          "cancelled"
      ).length;

    const revenue =
      orders.reduce(
        (sum, order) =>
          sum +
          Number(
            order.total_amount || 0
          ),
        0
      );

    return {
      total,
      confirmed,
      processing,
      shipped,
      delivered,
      cancelled,
      revenue,
    };
  }, [orders]);

  // =====================================================
  // CLEAR FILTERS
  // =====================================================

  const clearFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  // =====================================================
  // PRINT COMMON BILL + BARCODE
  // =====================================================

  const printInvoice = (
    order: Order
  ) => {
    const products =
      Array.isArray(order.items)
        ? order.items
        : [];

    const productRows =
      products
        .map(
          (item: any, index: number) => {
            const price = Number(
              item.price || 0
            );

            const quantity = Number(
              item.quantity || 1
            );

            const itemTotal =
              price * quantity;

            return `
              <tr>
                <td class="center">${index + 1}</td>
                <td>${escapeHtml(
                  item.name ||
                    "Product"
                )}</td>
                <td class="center">${quantity}</td>
                <td class="right">₹${price.toLocaleString(
                  "en-IN"
                )}</td>
                <td class="right">₹${itemTotal.toLocaleString(
                  "en-IN"
                )}</td>
              </tr>
            `;
          }
        )
        .join("");

    const invoiceWindow =
      window.open(
        "",
        "_blank",
        "width=900,height=750"
      );

    if (!invoiceWindow) {
      alert(
        "Please allow pop-ups to print the bill."
      );
      return;
    }

    const orderId =
      String(order.id);

    invoiceWindow.document.write(`
      <!DOCTYPE html>

      <html>

      <head>

        <meta charset="UTF-8" />

        <title>
          SWAMY FOODS - Bill ${escapeHtml(
            orderId
          )}
        </title>

        <style>

          * {
            box-sizing: border-box;
          }

          body {
            margin: 0;
            padding: 20px;
            background: #f3f4f6;
            font-family:
              Arial,
              Helvetica,
              sans-serif;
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
            letter-spacing: 0.5px;
          }

          .subtitle {
            color: #6b7280;
            margin-top: 5px;
            font-size: 13px;
          }

          .bill-title {
            font-size: 26px;
            font-weight: 800;
            text-align: right;
          }

          .bill-number {
            margin-top: 6px;
            font-size: 13px;
            text-align: right;
          }

          .info-grid {
            display: grid;
            grid-template-columns:
              1fr 1fr;
            gap: 20px;
            margin-top: 25px;
          }

          .info-box {
            border: 1px solid #d1d5db;
            border-radius: 8px;
            padding: 15px;
          }

          .heading {
            color: #15803d;
            font-size: 13px;
            font-weight: 800;
            margin-bottom: 9px;
            text-transform: uppercase;
          }

          .customer-name {
            font-size: 18px;
            font-weight: 700;
            margin-bottom: 5px;
          }

          .barcode-box {
            margin-top: 25px;
            text-align: center;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 15px;
          }

          .barcode-title {
            font-size: 12px;
            color: #6b7280;
            margin-bottom: 8px;
          }

          #barcode {
            width: 330px;
            max-width: 100%;
            height: 90px;
          }

          .barcode-number {
            font-family: monospace;
            font-size: 12px;
            margin-top: 5px;
          }

          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 25px;
          }

          th {
            background: #15803d;
            color: white;
            padding: 11px 9px;
            font-size: 13px;
            text-align: left;
          }

          td {
            padding: 11px 9px;
            border-bottom: 1px solid #e5e7eb;
            font-size: 13px;
          }

          .center {
            text-align: center;
          }

          .right {
            text-align: right;
          }

          .total-section {
            margin-top: 20px;
            display: flex;
            justify-content: flex-end;
          }

          .total-box {
            min-width: 300px;
            border-top: 2px solid #15803d;
            padding-top: 12px;
          }

          .total-row {
            display: flex;
            justify-content: space-between;
            margin-bottom: 8px;
            font-size: 14px;
          }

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
            grid-template-columns:
              1fr 1fr;
            gap: 15px;
            margin-top: 25px;
          }

          .status-box {
            border: 1px solid #d1d5db;
            border-radius: 8px;
            padding: 13px;
          }

          .status-label {
            color: #6b7280;
            font-size: 11px;
            text-transform: uppercase;
          }

          .status-value {
            font-weight: 700;
            margin-top: 5px;
          }

          .footer {
            margin-top: 35px;
            padding-top: 15px;
            border-top: 1px solid #d1d5db;
            text-align: center;
            color: #6b7280;
            font-size: 12px;
          }

          .payment-id {
            word-break: break-all;
            font-family: monospace;
            font-size: 11px;
          }

          @media print {

            body {
              background: white;
              padding: 0;
            }

            .bill {
              max-width: none;
              padding: 15mm;
            }

            @page {
              size: A4;
              margin: 0;
            }

          }

          @media screen and (max-width: 700px) {

            .bill {
              padding: 20px;
            }

            .top {
              flex-direction: column;
              gap: 15px;
            }

            .bill-title,
            .bill-number {
              text-align: left;
            }

            .info-grid,
            .status-section {
              grid-template-columns: 1fr;
            }

          }

        </style>

      </head>

      <body>

        <div class="bill">

          <div class="top">

            <div>

              <div class="brand">
                SWAMY FOODS
              </div>

              <div class="subtitle">
                Food Order & Delivery
              </div>

            </div>

            <div>

              <div class="bill-title">
                BILL / INVOICE
              </div>

              <div class="bill-number">
                Bill No:
                <strong>
                  ${escapeHtml(
                    orderId
                  )}
                </strong>
              </div>

              <div class="bill-number">
                Date:
                ${escapeHtml(
                  formatDate(
                    order.created_at
                  )
                )}
              </div>

            </div>

          </div>


          <div class="info-grid">

            <div class="info-box">

              <div class="heading">
                Customer Details
              </div>

              <div class="customer-name">
                ${escapeHtml(
                  order.customer_name
                )}
              </div>

              <div>
                Mobile:
                ${escapeHtml(
                  order.customer_mobile
                )}
              </div>

            </div>


            <div class="info-box">

              <div class="heading">
                Delivery Address
              </div>

              <div>
                ${escapeHtml(
                  order.customer_address
                )}
              </div>

              <div style="margin-top:5px;">
                ${escapeHtml(
                  order.customer_city
                )},
                ${escapeHtml(
                  order.customer_state
                )}
                -
                ${escapeHtml(
                  order.customer_pincode
                )}
              </div>

            </div>

          </div>


          <div class="barcode-box">

            <div class="barcode-title">
              ORDER BARCODE
            </div>

            <svg
              id="barcode"
            ></svg>

            <div class="barcode-number">
              ${escapeHtml(
                orderId
              )}
            </div>

          </div>


          <table>

            <thead>

              <tr>

                <th style="width:50px;">
                  #
                </th>

                <th>
                  Product
                </th>

                <th style="width:80px;">
                  Qty
                </th>

                <th style="width:120px;">
                  Price
                </th>

                <th style="width:130px;">
                  Amount
                </th>

              </tr>

            </thead>

            <tbody>

              ${productRows}

            </tbody>

          </table>


          <div class="total-section">

            <div class="total-box">

              <div class="total-row">

                <span>
                  Items Total
                </span>

                <strong>
                  ₹${Number(
                    order.total_amount ||
                      0
                  ).toLocaleString(
                    "en-IN"
                  )}
                </strong>

              </div>

              <div class="grand-total">

                <span>
                  GRAND TOTAL
                </span>

                <span>
                  ₹${Number(
                    order.total_amount ||
                      0
                  ).toLocaleString(
                    "en-IN"
                  )}
                </span>

              </div>

            </div>

          </div>


          <div class="status-section">

            <div class="status-box">

              <div class="status-label">
                Payment Status
              </div>

              <div class="status-value">
                ${escapeHtml(
                  order.payment_status ||
                    "Paid"
                )}
              </div>

            </div>


            <div class="status-box">

              <div class="status-label">
                Order Status
              </div>

              <div class="status-value">
                ${escapeHtml(
                  getStatusLabel(
                    order.order_status ||
                      "confirmed"
                  )
                )}
              </div>

            </div>


            <div class="status-box">

              <div class="status-label">
                Razorpay Payment ID
              </div>

              <div class="status-value payment-id">
                ${escapeHtml(
                  order.razorpay_payment_id ||
                    "-"
                )}
              </div>

            </div>


            <div class="status-box">

              <div class="status-label">
                Razorpay Order ID
              </div>

              <div class="status-value payment-id">
                ${escapeHtml(
                  order.razorpay_order_id ||
                    "-"
                )}
              </div>

            </div>

          </div>


          <div class="footer">

            <strong>
              Thank you for ordering from SWAMY FOODS.
            </strong>

            <br />

            Please keep this bill for your records.

          </div>

        </div>


        <!-- Barcode Library -->

        <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"></script>

        <script>

          window.onload = function() {

            try {

              JsBarcode(
                "#barcode",
                ${JSON.stringify(
                  orderId
                )},
                {
                  format: "CODE128",
                  width: 2,
                  height: 70,
                  displayValue: false,
                  margin: 5,
                  background: "#ffffff",
                  lineColor: "#000000"
                }
              );

            } catch (error) {

              console.error(
                "BARCODE ERROR",
                error
              );

            }

            setTimeout(
              function() {
                window.print();
              },
              500
            );

          };

        </script>

      </body>

      </html>
    `);

    invoiceWindow.document.close();
  };

  // =====================================================
  // MAIN UI
  // =====================================================

  return (
    <main className="min-h-screen bg-gray-100 p-4 md:p-6">

      <div className="max-w-7xl mx-auto">

        {/* HEADER */}

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">

          <div>

            <h1 className="text-4xl font-bold text-green-700">
              SWAMY FOODS
            </h1>

            <p className="text-gray-600 mt-1">
              Admin Orders Dashboard
            </p>

          </div>

          <button
            onClick={loadOrders}
            disabled={loading}
            className="bg-green-700 hover:bg-green-800 disabled:bg-gray-400 text-white px-6 py-3 rounded-lg font-semibold"
          >
            {loading
              ? "Loading..."
              : "🔄 Refresh Orders"}
          </button>

        </div>


        {/* SUMMARY */}

        {!loading && (
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-6">

            <SummaryCard
              title="Total Orders"
              value={summary.total}
            />

            <SummaryCard
              title="Confirmed"
              value={summary.confirmed}
              className="bg-green-50 text-green-700"
            />

            <SummaryCard
              title="Processing"
              value={summary.processing}
              className="bg-yellow-50 text-yellow-700"
            />

            <SummaryCard
              title="Shipped"
              value={summary.shipped}
              className="bg-blue-50 text-blue-700"
            />

            <SummaryCard
              title="Delivered"
              value={summary.delivered}
              className="bg-purple-50 text-purple-700"
            />

            <SummaryCard
              title="Cancelled"
              value={summary.cancelled}
              className="bg-red-50 text-red-700"
            />

            <SummaryCard
              title="Revenue"
              value={`₹${summary.revenue.toLocaleString(
                "en-IN"
              )}`}
              className="bg-white text-green-700"
            />

          </div>
        )}


        {/* SEARCH */}

        {!loading &&
          orders.length > 0 && (
            <div className="bg-white rounded-xl shadow p-5 mb-6">

              <div className="grid md:grid-cols-3 gap-4">

                <div className="md:col-span-2">

                  <label className="block font-semibold mb-2">
                    🔍 Search Orders
                  </label>

                  <input
                    type="text"
                    value={search}
                    onChange={(e) =>
                      setSearch(
                        e.target.value
                      )
                    }
                    placeholder="Customer name, mobile, Order ID, city or PIN..."
                    className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                  />

                </div>


                <div>

                  <label className="block font-semibold mb-2">
                    📦 Status
                  </label>

                  <select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(
                        e.target.value
                      )
                    }
                    className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                  >

                    <option value="all">
                      All Orders
                    </option>

                    {STATUS_OPTIONS.map(
                      (status) => (
                        <option
                          key={status}
                          value={status}
                        >
                          {getStatusLabel(
                            status
                          )}
                        </option>
                      )
                    )}

                  </select>

                </div>

              </div>


              <div className="flex flex-wrap items-center justify-between gap-3 mt-4">

                <p className="text-gray-600">
                  Showing{" "}
                  <strong>
                    {filteredOrders.length}
                  </strong>{" "}
                  of{" "}
                  <strong>
                    {orders.length}
                  </strong>{" "}
                  orders
                </p>


                {(search ||
                  statusFilter !==
                    "all") && (
                  <button
                    onClick={
                      clearFilters
                    }
                    className="bg-gray-200 hover:bg-gray-300 text-gray-800 px-4 py-2 rounded-lg font-semibold"
                  >
                    ✕ Clear Filters
                  </button>
                )}

              </div>

            </div>
          )}


        {/* ERROR */}

        {error && (
          <div className="bg-red-100 border border-red-300 text-red-700 rounded-lg p-4 mb-6">
            {error}
          </div>
        )}


        {/* LOADING */}

        {loading && (
          <div className="bg-white rounded-xl shadow p-10 text-center">
            <p className="text-lg font-semibold">
              Loading orders...
            </p>
          </div>
        )}


        {/* NO ORDERS */}

        {!loading &&
          !error &&
          orders.length === 0 && (
            <div className="bg-white rounded-xl shadow p-10 text-center">

              <div className="text-5xl mb-4">
                📦
              </div>

              <h2 className="text-2xl font-bold">
                No orders yet
              </h2>

              <p className="text-gray-500 mt-2">
                Customer orders will appear here.
              </p>

            </div>
          )}


        {/* NO SEARCH RESULTS */}

        {!loading &&
          orders.length > 0 &&
          filteredOrders.length === 0 && (
            <div className="bg-white rounded-xl shadow p-10 text-center">

              <div className="text-5xl mb-4">
                🔍
              </div>

              <h2 className="text-2xl font-bold">
                No matching orders
              </h2>

              <p className="text-gray-500 mt-2">
                Try another search or filter.
              </p>

              <button
                onClick={
                  clearFilters
                }
                className="mt-5 bg-green-700 hover:bg-green-800 text-white px-6 py-3 rounded-lg font-semibold"
              >
                Clear Filters
              </button>

            </div>
          )}


        {/* ORDERS */}

        {!loading &&
          filteredOrders.length > 0 && (
            <div className="space-y-6">

              {filteredOrders.map(
                (order) => {

                  const currentStatus =
                    order.order_status ||
                    "confirmed";

                  return (
                    <div
                      key={order.id}
                      className="bg-white rounded-xl shadow p-6"
                    >

                      {/* HEADER */}

                      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">

                        <div>

                          <p className="text-sm text-gray-500">
                            Order ID
                          </p>

                          <p className="font-mono font-semibold text-sm break-all">
                            {order.id}
                          </p>

                          <p className="text-sm text-gray-500 mt-1">
                            {formatDate(
                              order.created_at
                            )}
                          </p>

                        </div>


                        <div className="flex flex-wrap gap-3">

                          <span className="px-4 py-2 rounded-full bg-green-100 text-green-700 font-semibold">
                            Payment:{" "}
                            {order.payment_status ||
                              "paid"}
                          </span>

                          <span
                            className={`px-4 py-2 rounded-full font-semibold ${getStatusClass(
                              currentStatus
                            )}`}
                          >
                            {getStatusLabel(
                              currentStatus
                            )}
                          </span>

                        </div>

                      </div>


                      {/* CUSTOMER + ADDRESS */}

                      <div className="grid md:grid-cols-2 gap-6 py-6">

                        <div>

                          <h3 className="font-bold text-lg mb-3">
                            👤 Customer Details
                          </h3>

                          <p>
                            <strong>
                              Name:
                            </strong>{" "}
                            {order.customer_name}
                          </p>

                          <p className="mt-1">
                            <strong>
                              Mobile:
                            </strong>{" "}
                            {order.customer_mobile}
                          </p>


                          <div className="flex flex-wrap gap-3 mt-4">

                            <a
                              href={`tel:${order.customer_mobile}`}
                              className="bg-green-700 hover:bg-green-800 text-white px-4 py-2 rounded-lg font-semibold"
                            >
                              📞 Call
                            </a>


                            <a
                              href={getWhatsAppLink(
                                order
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded-lg font-semibold"
                            >
                              💬 WhatsApp
                            </a>

                          </div>

                        </div>


                        <div>

                          <h3 className="font-bold text-lg mb-3">
                            📍 Delivery Address
                          </h3>

                          <p>
                            {order.customer_address}
                          </p>

                          <p className="mt-1">
                            {order.customer_city},{" "}
                            {order.customer_state} -{" "}
                            {order.customer_pincode}
                          </p>


                          <a
                            href={getMapLink(
                              order
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block mt-4 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-semibold"
                          >
                            📍 Open Map
                          </a>

                        </div>

                      </div>


                      {/* STATUS */}

                      <div className="border-t border-b py-5">

                        <div className="flex flex-wrap items-center justify-between gap-4">

                          <div>

                            <h3 className="font-bold text-lg">
                              📦 Order Status
                            </h3>

                            <p className="text-sm text-gray-500">
                              Update order progress.
                            </p>

                          </div>


                          <select
                            value={
                              currentStatus
                            }
                            onChange={(e) =>
                              updateOrderStatus(
                                order.id,
                                e.target.value
                              )
                            }
                            className={`px-5 py-3 rounded-lg border-2 font-semibold cursor-pointer ${getStatusClass(
                              currentStatus
                            )}`}
                          >

                            {STATUS_OPTIONS.map(
                              (status) => (
                                <option
                                  key={status}
                                  value={status}
                                >
                                  {getStatusLabel(
                                    status
                                  )}
                                </option>
                              )
                            )}

                          </select>

                        </div>

                      </div>


                      {/* PRODUCTS */}

                      <div className="pt-5">

                        <h3 className="font-bold text-lg mb-4">
                          🛒 Ordered Products
                        </h3>

                        <div className="space-y-3">

                          {Array.isArray(
                            order.items
                          ) &&
                            order.items.map(
                              (
                                item: any,
                                itemIndex: number
                              ) => {

                                const price =
                                  Number(
                                    item.price ||
                                      0
                                  );

                                const quantity =
                                  Number(
                                    item.quantity ||
                                      1
                                  );

                                return (
                                  <div
                                    key={
                                      itemIndex
                                    }
                                    className="flex justify-between items-center bg-gray-50 border rounded-lg px-4 py-3"
                                  >

                                    <div>

                                      <p className="font-semibold">
                                        {item.name ||
                                          "Product"}
                                      </p>

                                      <p className="text-sm text-gray-500">
                                        ₹
                                        {price.toLocaleString(
                                          "en-IN"
                                        )}{" "}
                                        ×{" "}
                                        {quantity}
                                      </p>

                                    </div>


                                    <p className="font-semibold">
                                      ₹
                                      {(
                                        price *
                                        quantity
                                      ).toLocaleString(
                                        "en-IN"
                                      )}
                                    </p>

                                  </div>
                                );
                              }
                            )}

                        </div>

                      </div>


                      {/* PAYMENT */}

                      <div className="border-t mt-5 pt-5 flex flex-col md:flex-row justify-between gap-6">

                        <div>

                          <p className="text-sm text-gray-500">
                            Razorpay Payment ID
                          </p>

                          <p className="font-mono text-sm break-all">
                            {order.razorpay_payment_id ||
                              "-"}
                          </p>


                          <p className="text-sm text-gray-500 mt-4">
                            Razorpay Order ID
                          </p>

                          <p className="font-mono text-sm break-all">
                            {order.razorpay_order_id ||
                              "-"}
                          </p>

                        </div>


                        <div className="text-right">

                          <p className="text-gray-500">
                            Order Total
                          </p>

                          <p className="text-3xl font-bold text-green-700">
                            ₹
                            {Number(
                              order.total_amount ||
                                0
                            ).toLocaleString(
                              "en-IN"
                            )}
                          </p>

                        </div>

                      </div>


                      {/* ACTIONS */}

                      <div className="border-t mt-5 pt-5 flex flex-wrap gap-3">

                        <button
                          onClick={() =>
                            printInvoice(
                              order
                            )
                          }
                          className="bg-gray-900 hover:bg-black text-white px-6 py-3 rounded-lg font-semibold"
                        >
                          🧾 Print Bill + Barcode
                        </button>


                        <button
                          onClick={() =>
                            window.scrollTo({
                              top: 0,
                              behavior:
                                "smooth",
                            })
                          }
                          className="bg-gray-200 hover:bg-gray-300 text-gray-800 px-5 py-3 rounded-lg font-semibold"
                        >
                          ⬆️ Top
                        </button>

                      </div>

                    </div>
                  );
                }
              )}

            </div>
          )}

      </div>
    </main>
  );
}


// =====================================================
// SUMMARY CARD
// =====================================================

function SummaryCard({
  title,
  value,
  className = "",
}: {
  title: string;
  value: string | number;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl shadow p-4 ${className || "bg-white"}`}
    >
      <p className="text-gray-500 text-sm">
        {title}
      </p>

      <p className="text-2xl font-bold">
        {value}
      </p>
    </div>
  );
}


// =====================================================
// HTML ESCAPE
// =====================================================

function escapeHtml(
  value: string
) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}