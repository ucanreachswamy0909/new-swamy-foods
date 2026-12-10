
"use client";

import { useState } from "react";

type InvoiceItem = {
  name?: string;
  product_name?: string;
  price?: number | string;
  quantity?: number | string;
  weight?: string;
  variant?: string;
  packaging?: string;
};

type InvoiceOrder = {
  id?: string | number;
  order_number?: string;
  customer_name?: string;
  full_name?: string;
  name?: string;
  customer_email?: string;
  email?: string;
  customer_mobile?: string;
  customer_phone?: string;
  phone?: string;
  customer_address?: string;
  customer_city?: string;
  customer_state?: string;
  customer_pincode?: string;
  shipping_address?: unknown;
  billing_address?: unknown;
  address?: unknown;
  items?: InvoiceItem[] | string | null;
  subtotal_amount?: number | string;
  discount_amount?: number | string;
  coupon_code?: string;
  total_amount?: number | string;
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  payment_status?: string | null;
  order_status?: string | null;
  status?: string;
  created_at?: string;
};

type Props = {
  order: InvoiceOrder | Record<string, unknown>;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function getText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (typeof value === "object") {
    const record = asRecord(value);
    return [
      record.full_name,
      record.address_line1,
      record.address_line2,
      record.address,
      record.city,
      record.district,
      record.state,
      record.pincode,
      record.postal_code,
      record.phone,
    ]
      .filter(
        (part) =>
          typeof part === "string" || typeof part === "number"
      )
      .map(String)
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

function getNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return 0;
}

function money(value: number): string {
  return `Rs. ${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function DownloadInvoicePdfButton({ order }: Props) {
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function downloadInvoice() {
    if (loading) return;
    setLoading(true);
    setErrorMessage(null);

    try {
      const [{ default: jsPDF }, barcodeModule] = await Promise.all([
        import("jspdf"),
        import("jsbarcode"),
      ]);

      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      });

      const data = order as Record<string, unknown>;
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 15;
      const contentWidth = pageWidth - margin * 2;

      const orderId = getText(data.id ?? data.order_number) || "Order";
      const customerName =
        getText(data.customer_name ?? data.full_name ?? data.name) ||
        "Customer";
      const mobile = getText(
        data.customer_mobile ?? data.customer_phone ?? data.phone
      );
      const email = getText(data.customer_email ?? data.email);

      const addressParts = [
        getText(data.customer_address),
        getText(data.customer_city),
        getText(data.customer_state),
        getText(data.customer_pincode),
      ].filter(Boolean);

      const address =
        addressParts.join(", ") ||
        getText(data.shipping_address ?? data.billing_address ?? data.address) ||
        "Not provided";

      const date = data.created_at
        ? new Date(String(data.created_at)).toLocaleString("en-IN", {
            dateStyle: "medium",
            timeStyle: "short",
          })
        : "Not available";

      let items: InvoiceItem[] = [];
      if (Array.isArray(data.items)) {
        items = data.items as InvoiceItem[];
      } else if (typeof data.items === "string") {
        try {
          const parsed: unknown = JSON.parse(data.items);
          if (Array.isArray(parsed)) items = parsed as InvoiceItem[];
        } catch {
          items = [];
        }
      }

      const subtotal =
        data.subtotal_amount !== undefined &&
        data.subtotal_amount !== null
          ? getNumber(data.subtotal_amount)
          : items.reduce(
              (sum, item) =>
                sum +
                getNumber(item.price) * (getNumber(item.quantity) || 1),
              0
            );

      const discount = getNumber(data.discount_amount);
      const total = getNumber(data.total_amount);
      const coupon = getText(data.coupon_code);
      let y = 18;

      function ensureSpace(required: number) {
        if (y + required > pageHeight - 22) {
          pdf.addPage();
          y = 20;
        }
      }

      // Header
      pdf.setTextColor(15, 92, 58);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(24);
      pdf.text("SWAMY FOODS", margin, y);

      pdf.setTextColor(70, 70, 70);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.text("Madugula Halwa", margin, y + 7);

      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(19);
      pdf.text("INVOICE", pageWidth - margin, y, { align: "right" });

      pdf.setFontSize(9);
      pdf.text(
        `Order: ${orderId}`,
        pageWidth - margin,
        y + 7,
        { align: "right", maxWidth: 90 }
      );
      pdf.setFont("helvetica", "normal");
      pdf.text(`Date: ${date}`, pageWidth - margin, y + 13, {
        align: "right",
      });

      y += 22;
      pdf.setDrawColor(15, 125, 75);
      pdf.setLineWidth(0.8);
      pdf.line(margin, y, pageWidth - margin, y);
      y += 9;

      // Customer details
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(12);
      pdf.setTextColor(15, 92, 58);
      pdf.text("CUSTOMER DETAILS", margin, y);
      y += 7;

      pdf.setTextColor(35, 35, 35);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);

      const customerLines = [
        `Name: ${customerName}`,
        mobile ? `Mobile: ${mobile}` : "",
        email ? `Email: ${email}` : "",
        `Address: ${address}`,
      ].filter(Boolean);

      for (const line of customerLines) {
        const lines = pdf.splitTextToSize(line, contentWidth);
        ensureSpace(lines.length * 5 + 2);
        pdf.text(lines, margin, y);
        y += lines.length * 5 + 2;
      }

      // Barcode generated through JsBarcode SVG output
      y += 4;
      ensureSpace(35);

      try {
        const canvas = document.createElement("canvas");
        const JsBarcode = barcodeModule.default;

        JsBarcode(canvas, orderId, {
          format: "CODE128",
          width: 2,
          height: 55,
          displayValue: false,
          margin: 4,
          background: "#ffffff",
          lineColor: "#000000",
        });

        const barcodeImage = canvas.toDataURL("image/png");
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(9);
        pdf.text("ORDER BARCODE", pageWidth / 2, y, {
          align: "center",
        });

        pdf.addImage(barcodeImage, "PNG", pageWidth / 2 - 38, y + 3, 76, 18);

        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        pdf.text(orderId, pageWidth / 2, y + 25, {
          align: "center",
          maxWidth: contentWidth,
        });
        y += 32;
      } catch (barcodeError) {
        console.error("BARCODE GENERATION ERROR:", barcodeError);
        pdf.setFontSize(9);
        pdf.text(`Order ID: ${orderId}`, margin, y);
        y += 8;
      }

      // Products table
      ensureSpace(30);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(12);
      pdf.setTextColor(15, 92, 58);
      pdf.text("ORDER ITEMS", margin, y);
      y += 7;

      function drawTableHeader() {
        pdf.setFillColor(15, 92, 58);
        pdf.rect(margin, y - 5, contentWidth, 10, "F");
        pdf.setTextColor(255, 255, 255);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(8);
        pdf.text("#", margin + 2, y + 1);
        pdf.text("Product", margin + 12, y + 1);
        pdf.text("Qty", pageWidth - margin - 49, y + 1, {
          align: "center",
        });
        pdf.text("Price", pageWidth - margin - 27, y + 1, {
          align: "right",
        });
        pdf.text("Amount", pageWidth - margin - 2, y + 1, {
          align: "right",
        });
        y += 11;
        pdf.setTextColor(35, 35, 35);
        pdf.setFont("helvetica", "normal");
      }

      drawTableHeader();

      if (items.length === 0) {
        pdf.setFontSize(9);
        pdf.text("Product details unavailable.", margin + 2, y);
        y += 8;
      } else {
        for (const [index, item] of items.entries()) {
          const name =
            getText(item.name ?? item.product_name) || "Madugula Halwa";
          const quantity = getNumber(item.quantity) || 1;
          const price = getNumber(item.price);
          const amount = price * quantity;

          const details = [
            getText(item.weight),
            getText(item.variant),
            getText(item.packaging),
          ].filter(Boolean);

          const productText = [name, ...details].join(" - ");
          const wrapped = pdf.splitTextToSize(productText, 76);
          const rowHeight = Math.max(9, wrapped.length * 4.5 + 4);

          ensureSpace(rowHeight + 5);
          if (y === 20) drawTableHeader();

          pdf.setFontSize(8.5);
          pdf.text(String(index + 1), margin + 2, y);
          pdf.text(wrapped, margin + 12, y);
          pdf.text(String(quantity), pageWidth - margin - 49, y, {
            align: "center",
          });
          pdf.text(money(price), pageWidth - margin - 27, y, {
            align: "right",
          });
          pdf.text(money(amount), pageWidth - margin - 2, y, {
            align: "right",
          });

          y += rowHeight;
          pdf.setDrawColor(225, 225, 225);
          pdf.line(margin, y, pageWidth - margin, y);
          y += 3;
        }
      }

      // Totals and coupon details
      ensureSpace(68);
      y += 4;

      const labelX = pageWidth - margin - 65;
      const valueX = pageWidth - margin - 2;
      const hasShippingAmount =
        data.shipping_amount !== undefined &&
        data.shipping_amount !== null &&
        data.shipping_amount !== "";
      const shippingCharge = hasShippingAmount
        ? getNumber(data.shipping_amount)
        : null;
      const shippingDetails = asRecord(data.shipping_details);
      const packagingCharge = getNumber(shippingDetails.packaging_charge);
      const totalWeightGrams = getNumber(data.total_weight_grams);
      const shippingZone =
        getText(data.shipping_zone) || getText(shippingDetails.zone_name);

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.text("Subtotal:", labelX, y, { align: "right" });
      pdf.text(money(subtotal), valueX, y, { align: "right" });
      y += 7;

      pdf.text("Discount:", labelX, y, { align: "right" });
      pdf.setTextColor(discount > 0 ? 0 : 35, discount > 0 ? 130 : 35, discount > 0 ? 70 : 35);
      pdf.text(`- ${money(discount)}`, valueX, y, { align: "right" });
      pdf.setTextColor(35, 35, 35);
      y += 7;

      if (packagingCharge > 0) {
        pdf.text("Gift Packaging:", labelX, y, { align: "right" });
        pdf.text(money(packagingCharge), valueX, y, { align: "right" });
        y += 7;
      }

      if (shippingCharge !== null) {
        pdf.text("Delivery Charge:", labelX, y, { align: "right" });
        pdf.setTextColor(
          shippingCharge === 0 ? 0 : 35,
          shippingCharge === 0 ? 130 : 35,
          shippingCharge === 0 ? 70 : 35
        );
        pdf.text(
          shippingCharge === 0 ? "FREE" : money(shippingCharge),
          valueX,
          y,
          { align: "right" }
        );
        pdf.setTextColor(35, 35, 35);
        y += 7;
      }

      if (coupon) {
        pdf.setFont("helvetica", "bold");
        pdf.text(`Coupon: ${coupon}`, margin, y);
        y += 7;
      }

      if (totalWeightGrams > 0 || shippingZone) {
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(9);
        const weightLabel = totalWeightGrams > 0 ? `Weight: ${totalWeightGrams} g` : "";
        const zoneLabel = shippingZone ? `Zone: ${shippingZone}` : "";
        const infoLine = [weightLabel, zoneLabel].filter(Boolean).join(" | ");
        if (infoLine) {
          pdf.text(infoLine, margin, y);
          y += 6;
        }
      }

      pdf.setDrawColor(15, 125, 75);
      pdf.setLineWidth(0.6);
      pdf.line(labelX - 5, y, pageWidth - margin, y);
      y += 8;

      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(14);
      pdf.setTextColor(15, 125, 75);
      pdf.text("TOTAL:", labelX, y, { align: "right" });
      pdf.text(money(total), valueX, y, { align: "right" });

      y += 12;
      ensureSpace(34);

      // Payment/order details
      pdf.setTextColor(35, 35, 35);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(10);
      pdf.text("PAYMENT & ORDER DETAILS", margin, y);
      y += 7;

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);

      const details = [
        `Payment status: ${getText(data.payment_status) || "Not available"}`,
        `Order status: ${getText(data.order_status ?? data.status) || "Not available"}`,
        `Razorpay Payment ID: ${getText(data.razorpay_payment_id) || "-"}`,
        `Razorpay Order ID: ${getText(data.razorpay_order_id) || "-"}`,
      ];

      for (const detail of details) {
        const lines = pdf.splitTextToSize(detail, contentWidth);
        ensureSpace(lines.length * 5 + 2);
        pdf.text(lines, margin, y);
        y += lines.length * 5 + 2;
      }

      // Footer
      const footerY = Math.min(pageHeight - 12, Math.max(y + 8, pageHeight - 12));
      pdf.setDrawColor(200, 200, 200);
      pdf.line(margin, footerY - 5, pageWidth - margin, footerY - 5);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(100, 100, 100);
      pdf.text(
        "Thank you for choosing SWAMY FOODS!",
        pageWidth / 2,
        footerY,
        { align: "center" }
      );

      const safeOrderId = orderId.replace(/[^a-zA-Z0-9_-]/g, "_");
      pdf.save(`Swamy-Foods-Invoice-${safeOrderId}.pdf`);
    } catch (error) {
      console.error("INVOICE PDF ERROR:", error);
      setErrorMessage("Could not generate the invoice PDF. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={() => void downloadInvoice()}
        disabled={loading}
        className="inline-flex items-center justify-center rounded-xl bg-emerald-700 px-4 py-3 text-xs font-black text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-emerald-600 dark:hover:bg-emerald-500"
      >
        {loading ? "Preparing PDF..." : "⬇ Download Invoice PDF"}
      </button>
      {errorMessage ? (
        <p
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-800 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-200"
        >
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
