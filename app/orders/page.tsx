"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  FileText,
  RefreshCw,
  RotateCcw,
  Truck,
  XCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import SiteFooter from "@/components/layout/SiteFooter";
import {
  formatOrderStatusLabel,
  isOrderCancellableByCustomer,
} from "@/lib/order-lifecycle";
import { resolveCouponDisplayName } from "@/lib/coupons";

type OrderItem = {
  id?: string;
  name?: string;
  price?: number | string;
  quantity?: number;
  image_url?: string | null;
  weight?: string;
  weight_grams?: number | null;
  line_weight_grams?: number | null;
  packaging?: string;
  seller_name?: string | null;
  applied_bulk_slab_label?: string | null;
};

type SellerSuborderSummary = {
  id: string;
  seller_name?: string | null;
  is_first_party?: boolean;
  item_count?: number;
  subtotal_amount?: number | string;
  allocated_shipping_amount?: number | string;
  fulfillment_status?: string | null;
  courier_name?: string | null;
  awb_code?: string | null;
  tracking_url?: string | null;
};

type ShippingDetailsSnapshot = {
  packaging_charge?: number | string | null;
  packaging_type?: string | null;
  free_shipping_applied?: boolean;
  estimated_days?: string | null;
  zone_name?: string | null;
  slab_label?: string | null;
};

function getSafeExternalTrackingUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

type Order = {
  id: string;
  created_at?: string;
  items?: OrderItem[] | null;
  total_amount?: number | string;
  subtotal_amount?: number | string | null;
  discount_amount?: number | string | null;
  coupon_code?: string | null;
  shipping_amount?: number | string | null;
  product_weight_grams?: number | string | null;
  packaging_weight_grams?: number | string | null;
  total_weight_grams?: number | string | null;
  pickup_pincode?: string | null;
  destination_pincode?: string | null;
  shipping_zone?: string | null;
  shipping_details?: ShippingDetailsSnapshot | null;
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
  invoice_url?: string | null;
  seller_suborders?: SellerSuborderSummary[] | null;
};

type TrackingDetailsPayload = {
  shipment?: {
    awb_code?: string | null;
    courier_name?: string | null;
    status?: string | null;
    tracking_url?: string | null;
  } | null;
  liveTracking?: {
    currentStatus?: string | null;
    etd?: string | null;
    trackUrl?: string | null;
    scans?: Array<{
      date?: string;
      status?: string;
      activity?: string;
      location?: string;
    }>;
  } | null;
  liveTrackingError?: string | null;
  refunds?: Array<{
    id: string;
    razorpay_refund_id?: string | null;
    scenario?: string | null;
    amount_rupees: number;
    is_partial?: boolean;
    status: string;
    reason?: string | null;
    error_message?: string | null;
    created_at?: string;
    processed_at?: string | null;
  }>;
  events?: Array<{
    id: string;
    event_type: string;
    actor_role?: string | null;
    message?: string | null;
    created_at?: string;
  }>;
};

type Filter =
  | "all"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

function statusOf(value?: string | null) {
  return String(value || "confirmed").toLowerCase().trim().replaceAll(" ", "_");
}

function orderStatusOf(value?: string | null): Filter {
  const valueNormalized = statusOf(value);

  const aliases: Record<string, Filter> = {
    pending: "confirmed",
    payment_pending: "confirmed",
    payment_authorized: "confirmed",
    new: "confirmed",
    order_confirmed: "confirmed",
    confirmed: "confirmed",
    preparing: "processing",
    in_progress: "processing",
    processing: "processing",
    packed: "processing",
    ready_to_ship: "processing",
    dispatched: "shipped",
    shipped: "shipped",
    in_transit: "shipped",
    on_the_way: "shipped",
    out_for_delivery: "shipped",
    completed: "delivered",
    complete: "delivered",
    delivered: "delivered",
    cancelled: "cancelled",
    canceled: "cancelled",
    cancellation_requested: "cancelled",
    refund_pending: "cancelled",
    partially_refunded: "cancelled",
    refunded: "cancelled",
    rto_initiated: "cancelled",
    rto_delivered: "cancelled",
    payment_failed: "cancelled",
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

function statusColor(value?: string | null) {
  const current = statusOf(value);

  if (paymentIsPaid(current) || current === "delivered") {
    return "bg-emerald-100 text-emerald-800";
  }

  if (["shipped", "on_the_way", "out_for_delivery", "in_transit"].includes(current)) {
    return "bg-sky-100 text-sky-800";
  }

  if (["processing", "preparing", "packed", "ready_to_ship", "pending", "created", "refund_pending"].includes(current)) {
    return "bg-amber-100 text-amber-900";
  }

  if (["refunded", "partially_refunded"].includes(current)) {
    return "bg-teal-100 text-teal-900";
  }

  if (["cancelled", "canceled", "failed", "failure", "payment_failed", "rto_initiated", "rto_delivered"].includes(current)) {
    return "bg-rose-100 text-rose-800";
  }

  return "bg-violet-100 text-violet-800";
}

function Brand({ subName }: { subName: string }) {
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
          {subName}
        </p>
      </div>
    </Link>
  );
}

function Tracking({ status }: { status: string }) {
  const { dict, translateOrderStatus } = useLanguage();
  const current = orderStatusOf(status);

  const steps: Array<{ key: Filter; label: string }> = [
    { key: "confirmed", label: dict.orders.trackingSteps.confirmed },
    { key: "processing", label: dict.orders.trackingSteps.processing },
    { key: "shipped", label: dict.orders.trackingSteps.shipped },
    { key: "delivered", label: dict.orders.trackingSteps.delivered },
  ];

  if (current === "cancelled") {
    return (
      <div className="rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 to-white p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-xl text-rose-700">
            !
          </span>
          <div>
            <p className="font-black text-rose-800">{dict.orders.statusCancelled}</p>
          </div>
        </div>
      </div>
    );
  }

  const active = steps.findIndex((step) => step.key === current);
  const activeIndex = active < 0 ? 0 : active;

  return (
    <div className="rounded-2xl border border-orange-100 bg-gradient-to-br from-white via-white to-orange-50/70 p-5">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-emerald-950">
            {dict.orders.shippingDetails}
          </h3>
        </div>
        <span
          className={`rounded-full px-3 py-1.5 text-[10px] font-black ${statusColor(current)}`}
        >
          {translateOrderStatus(current)}
        </span>
      </div>

      <ol className="grid grid-cols-4 gap-2">
        {steps.map((step, index) => {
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

                {index < steps.length - 1 && (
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
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function OrderCard({
  order,
  getToken,
  onOrderUpdated,
}: {
  order: Order;
  getToken: () => Promise<string | null>;
  onOrderUpdated: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showTrackingPanel, setShowTrackingPanel] = useState(false);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState("");
  const [trackingData, setTrackingData] =
    useState<TrackingDetailsPayload | null>(null);

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const {
    dict,
    formatCurrency,
    formatDateTime,
    translateOrderStatus,
    translatePaymentStatus,
    translateProduct,
    translatePackaging,
    translateWeight,
  } = useLanguage();

  const items = Array.isArray(order.items) ? order.items : [];
  const rawOrderStatus = statusOf(order.order_status);
  const status = orderStatusOf(order.order_status);
  const payment = statusOf(order.payment_status);
  const total = Number(order.total_amount || 0);
  const canCancel = isOrderCancellableByCustomer({
    orderStatus: order.order_status,
    paymentStatus: order.payment_status,
  }).allowed;

  const loadTrackingDetails = async (live = true) => {
    setTrackingLoading(true);
    setTrackingError("");
    try {
      const token = await getToken();
      if (!token) {
        throw new Error("Please sign in again to view tracking details.");
      }
      const res = await fetch(
        `/api/orders/track?orderId=${encodeURIComponent(order.id)}&live=${live ? "1" : "0"}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }
      );
      const json = await res.json();
      if (!res.ok || json.success !== true) {
        throw new Error(json.error || "Unable to fetch live tracking details.");
      }
      setTrackingData(json as TrackingDetailsPayload);
    } catch (err) {
      setTrackingError(
        err instanceof Error ? err.message : "Unable to load tracking status."
      );
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    setCancelFeedback(null);
    try {
      const token = await getToken();
      if (!token) {
        throw new Error("Session expired. Please sign in again.");
      }
      const res = await fetch("/api/orders/cancel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          order_id: order.id,
          reason: cancelReason.trim() || "Cancelled by customer before dispatch",
        }),
      });
      const json = await res.json();
      if (!res.ok || json.success !== true) {
        throw new Error(json.error || "Unable to cancel this order.");
      }

      const refundMsg = json.refund?.refundId
        ? ` Refund ID: ${json.refund.refundId} (${json.refund.status}).`
        : "";
      setCancelFeedback({
        type: "success",
        text: `${json.message || "Order cancelled."}${refundMsg}`,
      });
      setShowCancelModal(false);
      await onOrderUpdated();
      setShowTrackingPanel(true);
      await loadTrackingDetails(false);
    } catch (err) {
      setCancelFeedback({
        type: "error",
        text:
          err instanceof Error ? err.message : "Could not cancel the order.",
      });
    } finally {
      setCancelling(false);
    }
  };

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

  const hasShipping =
    order.shipping_amount !== null &&
    order.shipping_amount !== undefined &&
    order.shipping_amount !== "";
  const shippingAmount = hasShipping ? Number(order.shipping_amount) : null;
  const totalWeightGrams = Number(order.total_weight_grams || 0);
  const packagingCharge = Number(order.shipping_details?.packaging_charge || 0);
  const deliveryZone =
    order.shipping_zone || order.shipping_details?.zone_name || null;
  const estimatedDays = order.shipping_details?.estimated_days || null;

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
              ✦ {dict.common.brandName}
            </p>

            <h3 className="mt-2 break-all text-sm font-black leading-6 text-emerald-950 sm:text-base">
              {dict.orders.orderIdLabel} #{order.id}
            </h3>

            <p className="mt-1 text-xs text-stone-500">
              {dict.orders.placedOn}: {formatDateTime(order.created_at)}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p className="text-2xl font-black tracking-tight text-emerald-900">
              {formatCurrency(total)}
            </p>

            <span
              className={`mt-2 inline-flex rounded-full px-3 py-1.5 text-[10px] font-black ${statusColor(payment)}`}
            >
              {dict.invoice.paymentLabel} {translatePaymentStatus(payment)}
            </span>

            <p className="mt-2 text-xs font-bold text-stone-600">
              {["packed", "ready_to_ship", "out_for_delivery", "refund_pending", "partially_refunded", "refunded", "rto_initiated", "rto_delivered"].includes(
                rawOrderStatus
              )
                ? formatOrderStatusLabel(rawOrderStatus)
                : translateOrderStatus(status)}
            </p>
          </div>
        </div>

        <div className="my-5 border-t border-dashed border-stone-200" />

        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-black text-emerald-950">
            {dict.orders.itemsOrdered}
          </h4>

          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-black text-emerald-800">
            {items.reduce(
              (sum, item) => sum + Number(item.quantity || 1),
              0
            )}
          </span>
        </div>

        <div className="mt-3 divide-y divide-stone-100">
          {items.slice(0, expanded ? items.length : 2).map((item, index) => {
            const localizedName = translateProduct({ name: item.name }).name;
            return (
              <div
                key={`${item.id || item.name || "item"}-${index}`}
                className="flex items-center gap-4 py-4"
              >
                <div className="flex h-[80px] w-[80px] shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-orange-100 bg-gradient-to-br from-orange-50 to-amber-100 shadow-sm">
                  {item.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.image_url}
                      alt={localizedName || dict.common.brandSubName}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <span className="text-2xl">🍬</span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black leading-6 text-stone-800">
                    {localizedName || dict.common.brandSubName}
                  </p>

                  <p className="mt-1 text-xs text-stone-500">
                    {formatCurrency(Number(item.price || 0))} ×{" "}
                    {item.quantity || 1}
                    {item.weight_grams
                      ? ` · ${translateWeight(Number(item.weight_grams))}`
                      : item.weight
                        ? ` · ${item.weight}`
                        : ""}
                    {item.packaging
                      ? ` · ${translatePackaging(item.packaging)}`
                      : ""}
                  </p>

                  {(item.seller_name || item.applied_bulk_slab_label) && (
                    <p className="mt-1 text-[11px] font-semibold text-emerald-800">
                      {item.seller_name ? `Sold by: ${item.seller_name}` : ""}
                      {item.seller_name && item.applied_bulk_slab_label ? " · " : ""}
                      {item.applied_bulk_slab_label
                        ? `Bulk tier: ${item.applied_bulk_slab_label}`
                        : ""}
                    </p>
                  )}
                </div>

                <p className="shrink-0 text-sm font-black text-emerald-950">
                  {formatCurrency(
                    Number(item.price || 0) * Number(item.quantity || 1)
                  )}
                </p>
              </div>
            );
          })}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <section className="rounded-2xl border border-sky-100 bg-gradient-to-br from-sky-50 to-indigo-50/50 p-4">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-sky-800">
              {dict.orders.deliveryAddress}
            </p>

            {order.customer_name && (
              <p className="mt-3 text-sm font-black text-stone-800">
                {order.customer_name}
              </p>
            )}

            <p className="mt-2 break-words text-xs leading-6 text-stone-600">
              {address || "-"}
            </p>

            {order.customer_mobile && (
              <p className="mt-2 text-xs font-semibold text-stone-600">
                {dict.invoice.mobileLabel} {order.customer_mobile}
              </p>
            )}

            {(totalWeightGrams > 0 || deliveryZone || estimatedDays) && (
              <div className="mt-3 space-y-1 border-t border-sky-200/70 pt-2.5 text-[11px] text-sky-900">
                {totalWeightGrams > 0 && (
                  <p>
                    <span className="font-bold">
                      {dict.orders.shipmentWeight}:
                    </span>{" "}
                    {translateWeight(totalWeightGrams)}
                  </p>
                )}
                {deliveryZone && (
                  <p>
                    <span className="font-bold">
                      {dict.orders.deliveryZone}:
                    </span>{" "}
                    {deliveryZone}
                  </p>
                )}
                {estimatedDays && (
                  <p>
                    <span className="font-bold">
                      {dict.orders.estimatedDelivery}:
                    </span>{" "}
                    {estimatedDays}
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 p-4">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-orange-800">
              {dict.orders.shippingDetails}
            </p>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-stone-600">{dict.orders.subtotal}</span>
                <span className="font-bold text-stone-800">
                  {formatCurrency(subtotal)}
                </span>
              </div>

              {discount !== null && discount > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-emerald-800">
                    {dict.orders.discount}
                    {order.coupon_code
                      ? ` (${resolveCouponDisplayName({ code: order.coupon_code })})`
                      : ""}
                  </span>
                  <span className="font-black text-emerald-800">
                    −{formatCurrency(discount)}
                  </span>
                </div>
              )}

              {packagingCharge > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-stone-600">
                    {dict.orders.giftPackaging}
                  </span>
                  <span className="font-bold text-stone-800">
                    {formatCurrency(packagingCharge)}
                  </span>
                </div>
              )}

              {shippingAmount !== null && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-stone-600">
                    {dict.orders.deliveryCharge}
                    {order.destination_pincode
                      ? ` (${order.destination_pincode})`
                      : ""}
                  </span>
                  <span
                    className={`font-bold ${
                      shippingAmount === 0
                        ? "text-emerald-800"
                        : "text-stone-800"
                    }`}
                  >
                    {shippingAmount === 0
                      ? dict.common.free
                      : formatCurrency(shippingAmount)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 border-t border-amber-200 pt-3">
                <span className="font-black text-emerald-950">
                  {dict.orders.totalPaid}
                </span>
                <span className="text-lg font-black text-emerald-900">
                  {formatCurrency(total)}
                </span>
              </div>
            </div>
          </section>
        </div>

        <div className="mt-5">
          <Tracking status={status} />
        </div>

        {Array.isArray(order.seller_suborders) && order.seller_suborders.length > 0 && (
          <div className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
            <p className="text-[11px] font-black uppercase tracking-[0.14em] text-emerald-900">
              Seller Shipment &amp; Fulfilment Breakdown ({order.seller_suborders.length}{" "}
              {order.seller_suborders.length === 1 ? "seller" : "sellers"})
            </p>
            <div className="mt-3 space-y-2.5">
              {order.seller_suborders.map((sub) => (
                <div
                  key={sub.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-white px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-emerald-950">
                      {sub.seller_name || (sub.is_first_party ? "SWAMY FOODS" : "Business Partner")}
                    </p>
                    <p className="text-[11px] text-stone-500">
                      {sub.item_count || 0} item(s) · Subtotal{" "}
                      {formatCurrency(Number(sub.subtotal_amount || 0))}
                      {sub.courier_name ? ` · ${sub.courier_name}` : ""}
                      {sub.awb_code ? ` · AWB: ${sub.awb_code}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-black ${statusColor(
                        sub.fulfillment_status || "confirmed"
                      )}`}
                    >
                      {formatOrderStatusLabel(sub.fulfillment_status || "confirmed")}
                    </span>
                    {(() => {
                      const safeSubTrackUrl = getSafeExternalTrackingUrl(sub.tracking_url);
                      return safeSubTrackUrl ? (
                        <a
                          href={safeSubTrackUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-sky-700 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-sky-800"
                        >
                          Track
                        </a>
                      ) : null;
                    })()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CUSTOMER ACTIONS: LIVE TRACKING, INVOICE, PRE-DISPATCH CANCELLATION */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !showTrackingPanel;
              setShowTrackingPanel(next);
              if (next && !trackingData) {
                void loadTrackingDetails(true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-900/20 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
          >
            <Truck className="h-3.5 w-3.5" />
            {showTrackingPanel ? "Hide Tracking & Refund" : "Track Order / Refund"}
          </button>

          {order.invoice_url && (
            <Link
              href={order.invoice_url}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-bold text-stone-800 transition hover:bg-stone-50"
            >
              <FileText className="h-3.5 w-3.5 text-emerald-800" />
              View / Print Invoice
            </Link>
          )}

          {canCancel && (
            <button
              type="button"
              onClick={() => {
                setCancelFeedback(null);
                setShowCancelModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel Order
            </button>
          )}
        </div>

        {cancelFeedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              cancelFeedback.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {cancelFeedback.text}
          </div>
        )}

        {showCancelModal && (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50/70 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-black text-rose-900">
                  Cancel Order #{order.id} Before Dispatch?
                </p>
                <p className="mt-1 text-xs text-rose-800">
                  Cancellation is only allowed before courier dispatch. For paid
                  orders, an automatic Razorpay refund will be initiated back to
                  your original payment method (typically 5–7 business days).
                </p>
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Optional reason (e.g. ordered by mistake, address change)"
                  className="mt-3 w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs text-stone-800 outline-none focus:border-rose-500"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => void handleConfirmCancel()}
                    className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    {cancelling
                      ? "Cancelling & Initiating Refund..."
                      : "Confirm Cancellation"}
                  </button>
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => setShowCancelModal(false)}
                    className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50"
                  >
                    Keep Order
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {showTrackingPanel && (
          <div className="mt-4 rounded-2xl border border-stone-200 bg-stone-50 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="font-black text-emerald-950">
                Shipment Tracking, Refund &amp; Timeline
              </p>
              <button
                type="button"
                disabled={trackingLoading}
                onClick={() => void loadTrackingDetails(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                {trackingLoading ? "Syncing..." : "Sync Live"}
              </button>
            </div>

            {trackingError && (
              <p className="mt-2 rounded-lg bg-rose-50 p-2 text-rose-700">
                {trackingError}
              </p>
            )}

            {trackingData && (
              <div className="mt-3 space-y-3">
                {/* Shiprocket AWB / Courier */}
                {trackingData.shipment?.awb_code ? (
                  <div className="rounded-xl border border-sky-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-stone-900">
                          Courier:{" "}
                          {trackingData.shipment.courier_name || "Assigned"}
                        </p>
                        <p className="font-mono text-[11px] text-stone-600">
                          AWB: {trackingData.shipment.awb_code}
                        </p>
                      </div>
                      {(() => {
                        const safeShipmentTrackUrl = getSafeExternalTrackingUrl(
                          trackingData.shipment.tracking_url
                        );
                        return safeShipmentTrackUrl ? (
                          <a
                            href={safeShipmentTrackUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-lg bg-sky-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-sky-800"
                          >
                            Courier Link
                          </a>
                        ) : null;
                      })()}
                    </div>
                    {trackingData.liveTracking?.currentStatus && (
                      <p className="mt-2 font-semibold text-sky-900">
                        Live Courier Status:{" "}
                        {trackingData.liveTracking.currentStatus}
                      </p>
                    )}
                    {Array.isArray(trackingData.liveTracking?.scans) &&
                      trackingData.liveTracking.scans.length > 0 && (
                        <ul className="mt-2 space-y-1.5 border-t border-stone-100 pt-2">
                          {trackingData.liveTracking.scans
                            .slice(0, 5)
                            .map((scan, idx) => (
                              <li
                                key={idx}
                                className="flex justify-between gap-2 text-[11px] text-stone-600"
                              >
                                <span className="font-medium text-stone-800">
                                  {scan.activity || "Scan"}
                                  {scan.location ? ` · ${scan.location}` : ""}
                                </span>
                                <span className="shrink-0 text-stone-400">
                                  {scan.date || ""}
                                </span>
                              </li>
                            ))}
                        </ul>
                      )}
                  </div>
                ) : (
                  <p className="text-stone-600">
                    Courier AWB has not been assigned yet. Tracking updates will
                    appear here automatically once dispatched via Shiprocket.
                  </p>
                )}

                {/* Refund Status */}
                {Array.isArray(trackingData.refunds) &&
                  trackingData.refunds.length > 0 && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3">
                      <p className="flex items-center gap-1.5 font-black text-teal-950">
                        <RotateCcw className="h-3.5 w-3.5" />
                        Refund Status
                      </p>
                      <div className="mt-2 space-y-2">
                        {trackingData.refunds.map((ref) => (
                          <div
                            key={ref.id}
                            className="rounded-lg bg-white p-2.5 text-[11px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold tabular-nums text-stone-900">
                                {formatCurrency(Number(ref.amount_rupees || 0))} (
                                {ref.is_partial ? "Partial" : "Full"})
                              </span>
                              <span className="rounded-full bg-teal-100 px-2 py-0.5 font-bold uppercase text-teal-900">
                                {ref.status}
                              </span>
                            </div>
                            {ref.razorpay_refund_id && (
                              <p className="mt-1 font-mono text-[10px] text-stone-600">
                                Refund ID: {ref.razorpay_refund_id}
                              </p>
                            )}
                            {ref.reason && (
                              <p className="mt-1 text-stone-600">
                                Reason: {ref.reason}
                              </p>
                            )}
                            {ref.error_message && (
                              <p className="mt-1 text-rose-700">
                                Note: {ref.error_message}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] text-teal-900">
                        Depending on your bank/UPI/card issuer, Razorpay refunds
                        typically settle within 5–7 business days.
                      </p>
                    </div>
                  )}

                {/* Order Audit Events */}
                {Array.isArray(trackingData.events) &&
                  trackingData.events.length > 0 && (
                    <div className="rounded-xl border border-stone-200 bg-white p-3">
                      <p className="mb-2 font-bold text-stone-800">
                        Status History
                      </p>
                      <ul className="space-y-1.5">
                        {trackingData.events.slice(0, 6).map((evt) => (
                          <li
                            key={evt.id}
                            className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="font-semibold text-stone-800">
                              {formatOrderStatusLabel(evt.event_type)}
                              {evt.message ? ` — ${evt.message}` : ""}
                            </span>
                            {evt.created_at && (
                              <span className="text-stone-400">
                                {formatDateTime(evt.created_at)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            )}
          </div>
        )}

        {items.length > 2 && (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-900/20 bg-white px-4 py-3 text-xs font-black text-emerald-900 transition hover:border-emerald-800 hover:bg-emerald-50"
          >
            {expanded ? dict.shop.showLess : dict.shop.showMore}
            <span>{expanded ? "↑" : "↓"}</span>
          </button>
        )}
      </div>
    </article>
  );
}

function OrdersContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { dict, formatCurrency, formatNumber } = useLanguage();
  const { initialized, isAuthenticated, getValidAccessToken } = useAuth();

  const success = params.get("success") === "1";
  const orderId = params.get("order_id");

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const FILTERS: { value: Filter; label: string }[] = [
    { value: "all", label: dict.orders.allStatuses },
    { value: "confirmed", label: dict.orders.statusConfirmed },
    { value: "processing", label: dict.orders.statusProcessing },
    { value: "shipped", label: dict.orders.statusShipped },
    { value: "delivered", label: dict.orders.statusDelivered },
    { value: "cancelled", label: dict.orders.statusCancelled },
  ];

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");

    try {
      const token = await getValidAccessToken();

      if (!token) {
        router.replace("/login?next=/orders");
        return;
      }

      let response = await fetch("/api/orders?scope=mine", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      if (response.status === 401) {
        const { data: refreshed, error: refreshError } =
          await supabase.auth.refreshSession();
        if (!refreshError && refreshed.session?.access_token) {
          response = await fetch("/api/orders?scope=mine", {
            method: "GET",
            headers: {
              Authorization: `Bearer ${refreshed.session.access_token}`,
            },
            cache: "no-store",
          });
        }
      }

      if (response.status === 401) {
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        router.replace("/login?next=/orders");
        return;
      }

      const result = await response.json();

      if (!response.ok || result.success !== true) {
        throw new Error(result.error || dict.errors.generic);
      }

      setOrders(Array.isArray(result.orders) ? result.orders : []);
    } catch (error) {
      console.error("Customer order history failed:", error);
      setErrorMessage(
        error instanceof Error ? error.message : dict.errors.generic
      );
    } finally {
      setLoading(false);
    }
  }, [router, getValidAccessToken, dict.errors.generic]);

  useEffect(() => {
    if (!initialized) return;

    if (!isAuthenticated) {
      router.replace("/login?next=/orders");
      return;
    }

    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadOrders();
    });
    return () => {
      active = false;
    };
  }, [initialized, isAuthenticated, router, loadOrders]);

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();

    return orders.filter((order) => {
      const matchesStatus =
        filter === "all" || orderStatusOf(order.order_status) === filter;

      const matchesSearch =
        !query ||
        String(order.id).toLowerCase().includes(query) ||
        String(order.coupon_code || "").toLowerCase().includes(query) ||
        String(order.customer_city || "").toLowerCase().includes(query) ||
        String(order.customer_pincode || "").toLowerCase().includes(query) ||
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

  const verifiedSuccessOrder = useMemo(() => {
    if (!success || !orderId) return null;
    return (
      orders.find(
        (order) =>
          String(order.id) === String(orderId) &&
          paymentIsPaid(order.payment_status)
      ) || null
    );
  }, [success, orderId, orders]);

  const counts = (value: Filter) =>
    value === "all"
      ? orders.length
      : orders.filter((order) => orderStatusOf(order.order_status) === value)
          .length;

  return (
    <main className="flex min-h-screen flex-col bg-[#faf9f6] text-stone-800">
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Brand subName={dict.common.brandSubName} />

          <nav className="flex items-center gap-2">
            <LanguageSelector variant="compact" />

            <Link
              href="/shop"
              className="rounded-lg px-3 py-2 text-xs font-bold text-stone-600 transition hover:bg-orange-50 hover:text-orange-800"
            >
              {dict.nav.shopHalwa}
            </Link>

            <Link
              href="/"
              className="rounded-lg border border-emerald-900/15 px-3 py-2 text-xs font-bold text-emerald-950 transition hover:bg-emerald-50"
            >
              {dict.nav.home}
            </Link>
          </nav>
        </div>
      </header>

      <section className="relative isolate overflow-hidden bg-gradient-to-br from-[#062f25] via-[#07523b] to-[#08734d]">
        <div className="relative mx-auto max-w-[1500px] px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div>
              <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl">
                {dict.orders.title}
              </h1>

              <p className="mt-3 max-w-xl text-sm leading-6 text-emerald-50/80">
                {dict.orders.subtitle}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadOrders()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 self-start rounded-xl border border-amber-200/30 bg-white/10 px-5 py-3 text-xs font-black text-white shadow-lg backdrop-blur transition hover:bg-white/20 disabled:opacity-50 md:self-auto"
            >
              <span className="text-lg">↻</span>
              {loading ? dict.common.refreshing : dict.orders.refresh}
            </button>
          </div>

          <div className="mt-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="rounded-2xl border border-white/10 bg-white/10 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-emerald-50/75">
                {dict.orders.allStatuses}
              </p>
              <p className="mt-2 text-3xl font-black text-white">
                {formatNumber(orders.length)}
              </p>
            </div>

            <div className="rounded-2xl border border-amber-200/20 bg-amber-300/15 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-amber-100">
                {dict.orders.paymentPaid}
              </p>
              <p className="mt-2 text-3xl font-black text-amber-200">
                {formatNumber(paidCount)}
              </p>
            </div>

            <div className="rounded-2xl border border-sky-200/20 bg-sky-300/15 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-sky-100">
                {dict.orders.statusProcessing}
              </p>
              <p className="mt-2 text-3xl font-black text-sky-200">
                {formatNumber(pendingCount)}
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-200/20 bg-emerald-300/15 p-4 backdrop-blur sm:p-5">
              <p className="text-xs font-bold text-emerald-100">
                {dict.orders.totalPaid}
              </p>
              <p className="mt-2 text-2xl font-black text-white sm:text-3xl">
                {formatCurrency(totalValue)}
              </p>
              <p className="mt-1 text-[10px] text-emerald-100/70">
                {dict.orders.statusDelivered}: {formatNumber(deliveredCount)}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
        {success && verifiedSuccessOrder && (
          <section className="mb-5 flex gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-lg font-black text-white">
              ✓
            </span>

            <div className="min-w-0">
              <h2 className="text-sm font-black text-emerald-950">
                {dict.checkout.orderSuccessTitle}
              </h2>

              <p className="mt-1 text-sm leading-5 text-emerald-800">
                {dict.checkout.orderSuccessBody}
              </p>

              <p className="mt-2 break-all text-xs font-bold text-emerald-900">
                {dict.orders.orderIdLabel}: {verifiedSuccessOrder.id}
              </p>
            </div>
          </section>
        )}

        {success && !loading && !verifiedSuccessOrder && (
          <section
            role="status"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950"
          >
            <div className="min-w-0">
              <h2 className="text-sm font-black">
                Payment Verification Pending
              </h2>
              <p className="mt-1 text-xs leading-5 text-amber-900">
                We have not found a verified paid order matching this redirect
                yet. Orders are marked confirmed only after server-side Razorpay
                verification completes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadOrders()}
              className="rounded-xl bg-amber-700 px-4 py-2 text-xs font-bold text-white hover:bg-amber-800"
            >
              {dict.orders.refresh}
            </button>
          </section>
        )}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 rounded-2xl border border-stone-200 bg-white p-3 shadow-sm">
            <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-stone-50 px-3">
              <span className="text-xl text-emerald-800">⌕</span>

              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={dict.orders.searchPlaceholder}
                aria-label={dict.orders.searchPlaceholder}
                className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none placeholder:text-stone-400"
              />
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

          <Link
            href="/shop"
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-400 to-amber-300 px-5 py-3.5 text-xs font-black text-emerald-950 shadow-md transition hover:from-orange-300 hover:to-amber-200"
          >
            {dict.common.continueShopping} →
          </Link>
        </div>

        {loading ? (
          <p className="py-16 text-center text-stone-500">{dict.orders.loading}</p>
        ) : errorMessage ? (
          <div className="rounded-2xl border border-rose-200 bg-white p-7 text-center">
            <p className="text-sm text-rose-700">{errorMessage}</p>
            <button
              type="button"
              onClick={() => void loadOrders()}
              className="mt-4 rounded-xl bg-emerald-900 px-5 py-3 text-xs font-black text-white"
            >
              {dict.common.tryAgain}
            </button>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-2xl border border-orange-100 bg-white p-10 text-center">
            <div className="text-5xl">📦</div>
            <h3 className="mt-4 text-xl font-black text-emerald-950">
              {dict.orders.emptyTitle}
            </h3>
            <p className="mt-2 text-sm text-stone-500">
              {dict.orders.emptyBody}
            </p>
            <Link
              href="/shop"
              className="mt-5 inline-flex rounded-xl bg-emerald-900 px-5 py-3 text-xs font-black text-white"
            >
              {dict.account.exploreShop}
            </Link>
          </div>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-2">
            {filteredOrders.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                getToken={getValidAccessToken}
                onOrderUpdated={loadOrders}
              />
            ))}
          </div>
        )}
      </div>

      <SiteFooter />
    </main>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#faf9f6] p-8">
          <div className="rounded-2xl border border-stone-200 bg-white px-8 py-6 text-center shadow-sm">
            <p className="font-bold text-emerald-950">...</p>
          </div>
        </main>
      }
    >
      <OrdersContent />
    </Suspense>
  );
}
