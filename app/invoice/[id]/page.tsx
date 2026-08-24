import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { verifyInvoiceToken } from "@/lib/invoice-token";

type InvoicePageProps = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{
    token?: string;
  }>;
};

export default async function InvoicePage({
  params,
  searchParams,
}: InvoicePageProps) {
  const { id } = await params;
  const { token } = await searchParams;

  // =====================================================
  // SECURE TOKEN CHECK
  // =====================================================

  if (!id || !token) {
    notFound();
  }

  const validToken = verifyInvoiceToken(id, token);

  if (!validToken) {
    notFound();
  }

  // =====================================================
  // GET ORDER
  // =====================================================

  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !order) {
    notFound();
  }

  // =====================================================
  // PRODUCTS
  // =====================================================

  const items = Array.isArray(order.items)
    ? order.items
    : [];

  const totalAmount = Number(order.total_amount || 0);

  // =====================================================
  // DATE
  // =====================================================

  const orderDate = order.created_at
    ? new Date(order.created_at).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "-";

  return (
    <main className="min-h-screen bg-gray-100 py-8 px-4 print:bg-white print:p-0">

      {/* =================================================
          PRINT BUTTON
      ================================================= */}

      <div className="max-w-4xl mx-auto mb-5 flex justify-end print:hidden">
        <button
          onClick={() => window.print()}
          className="bg-green-700 hover:bg-green-800 text-white px-6 py-3 rounded-lg font-semibold shadow"
        >
          🖨 Print Invoice
        </button>
      </div>

      {/* =================================================
          INVOICE
      ================================================= */}

      <div className="max-w-4xl mx-auto bg-white shadow-xl rounded-xl overflow-hidden print:shadow-none print:rounded-none">

        {/* =================================================
            HEADER
        ================================================= */}

        <div className="px-8 py-7 border-b-2 border-green-700">

          <div className="flex flex-wrap justify-between items-start gap-6">

            <div>
              <h1 className="text-4xl font-extrabold tracking-tight text-green-700">
                SWAMY FOODS
              </h1>

              <p className="text-gray-500 mt-1">
                Authentic Madugula Halwa & Traditional Foods
              </p>

              <p className="text-xs text-gray-400 mt-3">
                Order Management & Delivery
              </p>
            </div>

            <div className="text-right">

              <h2 className="text-2xl font-bold text-gray-800">
                INVOICE
              </h2>

              <p className="text-sm text-gray-600 mt-2">
                Invoice ID
              </p>

              <p className="font-mono text-sm font-semibold break-all">
                {order.id}
              </p>

              <p className="text-sm text-gray-500 mt-2">
                {orderDate}
              </p>

            </div>

          </div>

        </div>

        {/* =================================================
            CUSTOMER / DELIVERY
        ================================================= */}

        <div className="grid md:grid-cols-2 gap-5 px-8 py-6">

          <div className="border rounded-lg p-5">

            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">
              Customer
            </p>

            <h3 className="text-lg font-bold text-gray-900">
              {order.customer_name}
            </h3>

            <p className="text-sm text-gray-600 mt-2">
              Mobile: {order.customer_mobile}
            </p>

          </div>

          <div className="border rounded-lg p-5">

            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">
              Delivery Address
            </p>

            <p className="text-sm text-gray-800 leading-6">
              {order.customer_address}
              <br />
              {order.customer_city},{" "}
              {order.customer_state}
              <br />
              PIN: {order.customer_pincode}
            </p>

          </div>

        </div>

        {/* =================================================
            ORDER STATUS
        ================================================= */}

        <div className="px-8 pb-5">

          <div className="flex flex-wrap gap-3">

            <span className="inline-flex items-center gap-2 bg-green-100 text-green-800 px-4 py-2 rounded-full text-sm font-semibold">
              ✓ Payment:{" "}
              {order.payment_status || "paid"}
            </span>

            <span className="inline-flex items-center gap-2 bg-blue-100 text-blue-800 px-4 py-2 rounded-full text-sm font-semibold">
              Order:{" "}
              {order.order_status || "confirmed"}
            </span>

          </div>

        </div>

        {/* =================================================
            PRODUCTS
        ================================================= */}

        <div className="px-8">

          <div className="border rounded-lg overflow-hidden">

            <div className="grid grid-cols-12 bg-gray-50 border-b px-4 py-3 text-xs font-bold text-gray-500 uppercase">

              <div className="col-span-5">
                Product
              </div>

              <div className="col-span-2 text-center">
                Qty
              </div>

              <div className="col-span-2 text-right">
                Price
              </div>

              <div className="col-span-3 text-right">
                Total
              </div>

            </div>

            {items.map((item: any, index: number) => {

              const quantity = Number(
                item.quantity ?? item.q ?? 1
              );

              const price = Number(
                item.price ?? 0
              );

              const itemTotal =
                price * quantity;

              return (
                <div
                  key={index}
                  className="grid grid-cols-12 px-4 py-4 border-b last:border-b-0 items-center"
                >

                  <div className="col-span-5">

                    <p className="font-semibold text-gray-900">
                      {item.name || "Product"}
                    </p>

                    {item.id && (
                      <p className="text-xs text-gray-400 mt-1">
                        Product ID: {item.id}
                      </p>
                    )}

                  </div>

                  <div className="col-span-2 text-center text-gray-700">
                    {quantity}
                  </div>

                  <div className="col-span-2 text-right text-gray-700">
                    ₹
                    {price.toLocaleString("en-IN")}
                  </div>

                  <div className="col-span-3 text-right font-semibold">
                    ₹
                    {itemTotal.toLocaleString("en-IN")}
                  </div>

                </div>
              );
            })}

          </div>

        </div>

        {/* =================================================
            TOTAL
        ================================================= */}

        <div className="px-8 py-6">

          <div className="flex justify-end">

            <div className="w-full md:w-80">

              <div className="flex justify-between text-gray-600 py-2">
                <span>Subtotal</span>
                <span>
                  ₹
                  {totalAmount.toLocaleString("en-IN")}
                </span>
              </div>

              <div className="border-t my-2" />

              <div className="flex justify-between items-center py-2">

                <span className="text-lg font-bold">
                  Total
                </span>

                <span className="text-3xl font-extrabold text-green-700">
                  ₹
                  {totalAmount.toLocaleString("en-IN")}
                </span>

              </div>

            </div>

          </div>

        </div>

        {/* =================================================
            PAYMENT INFORMATION
        ================================================= */}

        <div className="mx-8 mb-7 border rounded-lg p-5 bg-gray-50">

          <h3 className="font-bold text-gray-800 mb-4">
            Payment Information
          </h3>

          <div className="grid md:grid-cols-2 gap-4 text-sm">

            <div>
              <p className="text-gray-500">
                Payment Status
              </p>

              <p className="font-semibold text-green-700 mt-1">
                {order.payment_status || "paid"}
              </p>
            </div>

            <div>
              <p className="text-gray-500">
                Order Status
              </p>

              <p className="font-semibold text-blue-700 mt-1">
                {order.order_status || "confirmed"}
              </p>
            </div>

            <div>
              <p className="text-gray-500">
                Razorpay Payment ID
              </p>

              <p className="font-mono text-xs mt-1 break-all">
                {order.razorpay_payment_id || "-"}
              </p>
            </div>

            <div>
              <p className="text-gray-500">
                Razorpay Order ID
              </p>

              <p className="font-mono text-xs mt-1 break-all">
                {order.razorpay_order_id || "-"}
              </p>
            </div>

          </div>

        </div>

        {/* =================================================
            FOOTER
        ================================================= */}

        <div className="border-t px-8 py-6 text-center">

          <p className="font-semibold text-gray-800">
            Thank you for ordering from{" "}
            <span className="text-green-700">
              SWAMY FOODS
            </span>
          </p>

          <p className="text-xs text-gray-400 mt-2">
            This is a computer-generated invoice.
          </p>

          <p className="text-xs text-gray-400 mt-1">
            Please retain this invoice for your records.
          </p>

        </div>

      </div>

      {/* =================================================
          PRINT STYLES
      ================================================= */}

      <style>{`
        @media print {
          @page {
            size: A4;
            margin: 12mm;
          }

          body {
            background: white !important;
          }

          button {
            display: none !important;
          }

          .shadow-xl {
            box-shadow: none !important;
          }
        }
      `}</style>

    </main>
  );
}