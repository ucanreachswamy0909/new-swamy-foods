
"use client";

import { supabase } from "@/lib/supabase";
import DownloadInvoicePdfButton from "@/components/admin/DownloadInvoicePdfButton";
import { useEffect, useMemo, useState } from "react";
import { formatWeightGrams } from "@/lib/shipping";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";

type OrderItem = {
  name?: string;
  price?: number | string;
  quantity?: number | string;
  weight?: string;
  weight_grams?: number | null;
  line_weight_grams?: number | null;
  variant?: string;
  packaging?: string;
  [key: string]: unknown;
};

type SellerShipmentMeta = {
  suborder_id?: string | null;
  seller_user_id?: string | null;
  shiprocket_order_id?: string | null;
  shiprocket_shipment_id?: string | null;
  awb_code?: string | null;
  courier_name?: string | null;
  shipment_status?: string | null;
  current_tracking_status?: string | null;
  label_url?: string | null;
  label_available?: boolean;
  pickup_location?: string | null;
  package_weight_grams?: number | null;
};

type ShippingDetailsMeta = {
  packaging_charge?: number | string | null;
  packaging_type?: string | null;
  free_shipping_applied?: boolean;
  estimated_days?: string | null;
  zone_name?: string | null;
  slab_label?: string | null;
  rate_source_label?: string | null;
  shiprocket_order_id?: string | null;
  shiprocket_shipment_id?: string | null;
  awb_code?: string | null;
  courier_name?: string | null;
  shipment_status?: string | null;
  current_tracking_status?: string | null;
  tracking_url?: string | null;
  label_url?: string | null;
  manifest_url?: string | null;
  pickup_scheduled_date?: string | null;
  pickup_location?: string | null;
  package_weight_grams?: number | null;
  package_length_cm?: number | null;
  package_breadth_cm?: number | null;
  package_height_cm?: number | null;
  seller_shipments?: Record<string, SellerShipmentMeta> | null;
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
  shipping_details?: ShippingDetailsMeta | null;
  total_amount: number;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  razorpay_signature?: string | null;
  payment_status: string | null;
  order_status: string | null;
  created_at: string;
};

type ShipmentRecord = {
  order_id: string;
  suborder_id?: string | null;
  seller_user_id?: string | null;
  shiprocket_order_id?: string | null;
  shiprocket_shipment_id?: string | null;
  awb_code?: string | null;
  courier_name?: string | null;
  status?: string | null;
  shipment_status?: string | null;
  current_tracking_status?: string | null;
  tracking_url?: string | null;
  label_url?: string | null;
  label_available?: boolean;
  label_download_url?: string | null;
  manifest_url?: string | null;
  manifest_available?: boolean;
  pickup_scheduled_at?: string | null;
  pickup_location?: string | null;
  package_weight_grams?: number | null;
  package_length_cm?: number | null;
  package_breadth_cm?: number | null;
  package_height_cm?: number | null;
  tracking_payload?: Record<string, unknown> | null;
};

type ShippingSchemaStatus = {
  sfShipmentsTable: boolean;
  ordersShippingDetailsColumn: boolean;
  ready: boolean;
  missingItems: string[];
};

type ReconcilePreviewSnapshot = {
  matchedBy?: string | null;
  canPersistToShipmentsTable?: boolean;
  canPersistToOrderShippingDetails?: boolean;
  snapshot: {
    shiprocket_order_id?: string | null;
    shiprocket_shipment_id?: string | null;
    channel_order_id?: string | null;
    awb_code?: string | null;
    courier_name?: string | null;
    status?: string | null;
    raw_status?: string | null;
    customer_pincode?: string | null;
    package_weight_grams?: number | null;
    package_length_cm?: number | null;
    package_breadth_cm?: number | null;
    package_height_cm?: number | null;
  };
};

type AdminShipmentAction =
  | "create_shipment"
  | "assign_awb"
  | "generate_label"
  | "generate_manifest"
  | "schedule_pickup"
  | "cancel_shipment"
  | "sync_tracking"
  | "reconcile_shipment";

const STATUS_OPTIONS = [
  "confirmed",
  "processing",
  "packed",
  "ready_to_ship",
  "shipped",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "refund_pending",
  "partially_refunded",
  "refunded",
  "rto_initiated",
  "rto_delivered",
];

function getDefaultAdminPackageDraft(order: Order) {
  const meta = order.shipping_details;
  const fallbackWeight =
    Number(meta?.package_weight_grams || 0) ||
    Number(order.total_weight_grams || 0) ||
    500;
  return {
    weightGrams: String(Math.max(50, Math.round(fallbackWeight))),
    lengthCm: String(Number(meta?.package_length_cm || 0) || 20),
    breadthCm: String(Number(meta?.package_breadth_cm || 0) || 15),
    heightCm: String(Number(meta?.package_height_cm || 0) || 10),
  };
}

function getMergedOrderShipment(
  order: Order,
  shipmentsByOrder: Record<string, ShipmentRecord>
): ShipmentRecord | null {
  const fromTable = shipmentsByOrder[order.id];
  const meta = order.shipping_details;
  const hasMetaShipment = Boolean(
    meta?.shiprocket_shipment_id || meta?.shiprocket_order_id || meta?.awb_code
  );
  if (!fromTable && !hasMetaShipment) return null;

  const rawLabelUrl =
    fromTable?.label_url ||
    (typeof fromTable?.tracking_payload?.label_url === "string"
      ? fromTable.tracking_payload.label_url
      : null) ||
    meta?.label_url ||
    null;

  const rawManifestUrl =
    fromTable?.manifest_url ||
    (typeof fromTable?.tracking_payload?.manifest_url === "string"
      ? fromTable.tracking_payload.manifest_url
      : null) ||
    meta?.manifest_url ||
    null;

  return {
    order_id: order.id,
    shiprocket_order_id:
      fromTable?.shiprocket_order_id || meta?.shiprocket_order_id || null,
    shiprocket_shipment_id:
      fromTable?.shiprocket_shipment_id || meta?.shiprocket_shipment_id || null,
    awb_code: fromTable?.awb_code || meta?.awb_code || null,
    courier_name: fromTable?.courier_name || meta?.courier_name || null,
    status:
      fromTable?.status ||
      fromTable?.shipment_status ||
      meta?.shipment_status ||
      null,
    shipment_status:
      fromTable?.shipment_status ||
      fromTable?.status ||
      meta?.shipment_status ||
      null,
    current_tracking_status:
      fromTable?.current_tracking_status ||
      meta?.current_tracking_status ||
      (typeof fromTable?.tracking_payload?.current_tracking_status === "string"
        ? fromTable.tracking_payload.current_tracking_status
        : null) ||
      null,
    tracking_url: fromTable?.tracking_url || meta?.tracking_url || null,
    label_url: rawLabelUrl,
    label_available: Boolean(fromTable?.label_available || rawLabelUrl),
    label_download_url:
      fromTable?.label_download_url ||
      (rawLabelUrl
        ? `/api/shipments/label?orderId=${encodeURIComponent(order.id)}`
        : null),
    manifest_url:
      rawManifestUrl && /^https:\/\//i.test(rawManifestUrl)
        ? rawManifestUrl
        : null,
    manifest_available: Boolean(
      fromTable?.manifest_available ||
        (rawManifestUrl && /^https:\/\//i.test(rawManifestUrl))
    ),
    pickup_scheduled_at:
      fromTable?.pickup_scheduled_at || meta?.pickup_scheduled_date || null,
    pickup_location: fromTable?.pickup_location || meta?.pickup_location || null,
    package_weight_grams:
      fromTable?.package_weight_grams ?? meta?.package_weight_grams ?? null,
    package_length_cm:
      fromTable?.package_length_cm ?? meta?.package_length_cm ?? null,
    package_breadth_cm:
      fromTable?.package_breadth_cm ?? meta?.package_breadth_cm ?? null,
    package_height_cm:
      fromTable?.package_height_cm ?? meta?.package_height_cm ?? null,
    tracking_payload: fromTable?.tracking_payload || null,
  };
}

export default function AdminOrdersPage() {
  const { dict } = useLanguage();
  const [orders, setOrders] = useState<Order[]>([]);
  const [shipmentsByOrder, setShipmentsByOrder] = useState<
    Record<string, ShipmentRecord>
  >({});
  const [shipmentBusyId, setShipmentBusyId] = useState<string | null>(null);
  const [labelBusyKey, setLabelBusyKey] = useState<string | null>(null);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [shippingSchemaStatus, setShippingSchemaStatus] =
    useState<ShippingSchemaStatus | null>(null);
  const [reconcileOpenByOrder, setReconcileOpenByOrder] = useState<
    Record<string, boolean>
  >({});
  const [reconcileInputByOrder, setReconcileInputByOrder] = useState<
    Record<string, string>
  >({});
  const [reconcilePreviewByOrder, setReconcilePreviewByOrder] = useState<
    Record<string, ReconcilePreviewSnapshot>
  >({});
  const [shipmentFeedbackByOrder, setShipmentFeedbackByOrder] = useState<
    Record<
      string,
      {
        type: "success" | "error";
        text: string;
        category?: string | null;
        errorCode?: string | null;
        field?: string | null;
        fieldErrors?: Record<string, string[]>;
        retryAction?: AdminShipmentAction;
        retryExtra?: Record<string, unknown>;
      }
    >
  >({});
  const [packageDraftByOrder, setPackageDraftByOrder] = useState<
    Record<
      string,
      { weightGrams: string; lengthCm: string; breadthCm: string; heightCm: string }
    >
  >({});
  const [actionBanner, setActionBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const { theme, toggleTheme } = useTheme();
  const [exportFeedback, setExportFeedback] = useState(false);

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

      const [response, shipRes] = await Promise.all([
        fetch("/api/orders?scope=admin", {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch("/api/admin/shipments", {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => null),
      ]);

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to load orders");
      }

      setOrders(data.orders || []);

      if (shipRes && shipRes.ok) {
        const shipJson = await shipRes.json().catch(() => null);
        if (shipJson?.success && Array.isArray(shipJson.shipments)) {
          const map: Record<string, ShipmentRecord> = {};
          for (const s of shipJson.shipments as ShipmentRecord[]) {
            if (s.order_id) map[String(s.order_id)] = s;
          }
          setShipmentsByOrder(map);
        }
        if (shipJson?.schemaStatus && typeof shipJson.schemaStatus === "object") {
          setShippingSchemaStatus(shipJson.schemaStatus as ShippingSchemaStatus);
        } else if (shipJson?.migrationPending === true) {
          setShippingSchemaStatus({
            sfShipmentsTable: false,
            ordersShippingDetailsColumn: true,
            ready: false,
            missingItems: ["public.sf_shipments table"],
          });
        } else {
          setShippingSchemaStatus({
            sfShipmentsTable: true,
            ordersShippingDetailsColumn: true,
            ready: true,
            missingItems: [],
          });
        }
      }
    } catch (error: unknown) {
      console.error("LOAD ORDERS ERROR =", error);
      setError(
        error instanceof Error ? error.message : "Unable to load orders"
      );
    } finally {
      setLoading(false);
    }
  };

  // SHIPROCKET LIVE FULFILLMENT ACTIONS
  const runShipmentAction = async (
    orderId: string,
    action: AdminShipmentAction,
    extra?: Record<string, unknown>
  ) => {
    setShipmentBusyId(`${orderId}:${action}`);
    setActionBanner(null);
    setShipmentFeedbackByOrder((prev) => {
      const next = { ...prev };
      delete next[orderId];
      return next;
    });
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Admin login required.");

      const response = await fetch("/api/admin/shipments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ order_id: orderId, action, ...(extra || {}) }),
      });
      const json = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        error_code?: string;
        category?: string;
        field?: string | null;
        field_errors?: Record<string, string[]>;
        message?: string;
        shipment?: ShipmentRecord;
        schemaStatus?: ShippingSchemaStatus;
        dryRun?: boolean;
        verified?: boolean;
        matchedBy?: string;
        canPersistToShipmentsTable?: boolean;
        canPersistToOrderShippingDetails?: boolean;
        snapshot?: ReconcilePreviewSnapshot["snapshot"];
      };
      if (json.schemaStatus && typeof json.schemaStatus === "object") {
        setShippingSchemaStatus(json.schemaStatus);
      }
      if (!response.ok || !json.success) {
        const errorText =
          json.error ||
          `Shiprocket ${action.replaceAll("_", " ")} failed (HTTP ${response.status}).`;
        const nonRetryableCodes = new Set([
          "DATABASE_MIGRATION_REQUIRED",
          "RECONCILIATION_ORDER_MISMATCH",
          "RECONCILIATION_SHIPMENT_CONFLICT",
          "SHIPMENT_ALREADY_EXISTS",
        ]);
        const isRetryable = !nonRetryableCodes.has(String(json.error_code || ""));
        setShipmentFeedbackByOrder((prev) => ({
          ...prev,
          [orderId]: {
            type: "error",
            text: errorText,
            category: json.category || null,
            errorCode: json.error_code || null,
            field: json.field || null,
            fieldErrors: json.field_errors,
            ...(isRetryable ? { retryAction: action, retryExtra: extra } : {}),
          },
        }));
        setActionBanner({
          type: "error",
          text: json.field
            ? `${errorText} (Field: ${json.field})`
            : errorText,
        });
        return;
      }

      if (action === "reconcile_shipment" && json.dryRun && json.snapshot) {
        setReconcilePreviewByOrder((prev) => ({
          ...prev,
          [orderId]: {
            matchedBy: json.matchedBy || null,
            canPersistToShipmentsTable: json.canPersistToShipmentsTable,
            canPersistToOrderShippingDetails:
              json.canPersistToOrderShippingDetails,
            snapshot: json.snapshot as ReconcilePreviewSnapshot["snapshot"],
          },
        }));
        const previewMsg =
          json.message || "Verified existing Shiprocket shipment (dry run).";
        setShipmentFeedbackByOrder((prev) => ({
          ...prev,
          [orderId]: { type: "success", text: previewMsg },
        }));
        setActionBanner({ type: "success", text: previewMsg });
        return;
      }

      if (json.shipment) {
        setShipmentsByOrder((prev) => ({
          ...prev,
          [orderId]: json.shipment as ShipmentRecord,
        }));
      }
      if (action === "cancel_shipment") {
        setConfirmCancelOrderId(null);
      }
      if (action === "reconcile_shipment" && !json.dryRun) {
        setReconcilePreviewByOrder((prev) => {
          const next = { ...prev };
          delete next[orderId];
          return next;
        });
        setReconcileOpenByOrder((prev) => ({ ...prev, [orderId]: false }));
      }
      const successText =
        json.message ||
        `Shiprocket action "${action.replaceAll("_", " ")}" completed for order #${orderId}.`;
      setShipmentFeedbackByOrder((prev) => ({
        ...prev,
        [orderId]: { type: "success", text: successText },
      }));
      setActionBanner({
        type: "success",
        text: successText,
      });
      await loadOrders();
    } catch (err) {
      const errorText =
        err instanceof Error ? err.message : "Shiprocket action failed.";
      setShipmentFeedbackByOrder((prev) => ({
        ...prev,
        [orderId]: {
          type: "error",
          text: errorText,
          retryAction: action,
          retryExtra: extra,
        },
      }));
      setActionBanner({
        type: "error",
        text: errorText,
      });
    } finally {
      setShipmentBusyId(null);
    }
  };

  // AUTHENTICATED SHIPPING LABEL PDF DOWNLOAD / PRINT
  const openShippingLabelPdf = async (params: {
    orderId: string;
    suborderId?: string | null;
    mode: "download" | "print";
  }) => {
    const busyKey = `${params.suborderId || params.orderId}:${params.mode}`;
    setLabelBusyKey(busyKey);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Admin login required.");

      const query = params.suborderId
        ? `suborderId=${encodeURIComponent(params.suborderId)}`
        : `orderId=${encodeURIComponent(params.orderId)}`;
      const disposition = params.mode === "print" ? "inline" : "attachment";
      const response = await fetch(
        `/api/shipments/label?${query}&disposition=${disposition}`,
        {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (!response.ok) {
        const errJson = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errJson.error || `Unable to retrieve shipping label (HTTP ${response.status}).`
        );
      }

      const pdfBlob = await response.blob();
      const blobUrl = URL.createObjectURL(pdfBlob);

      if (params.mode === "download") {
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = `swamy-foods-shipping-label-${params.suborderId || params.orderId}.pdf`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      } else {
        const iframe = document.createElement("iframe");
        iframe.style.position = "fixed";
        iframe.style.right = "0";
        iframe.style.bottom = "0";
        iframe.style.width = "0";
        iframe.style.height = "0";
        iframe.style.border = "0";
        iframe.src = blobUrl;
        document.body.appendChild(iframe);
        iframe.onload = () => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
          } catch {
            // Fallback to download if browser blocks embedded PDF print
            const fallbackLink = document.createElement("a");
            fallbackLink.href = blobUrl;
            fallbackLink.download = `swamy-foods-shipping-label-${params.suborderId || params.orderId}.pdf`;
            document.body.appendChild(fallbackLink);
            fallbackLink.click();
            document.body.removeChild(fallbackLink);
          }
          window.setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            URL.revokeObjectURL(blobUrl);
          }, 60000);
        };
      }
    } catch (err) {
      const errorText =
        err instanceof Error ? err.message : "Unable to load shipping label PDF.";
      setShipmentFeedbackByOrder((prev) => ({
        ...prev,
        [params.orderId]: { type: "error", text: errorText },
      }));
      setActionBanner({ type: "error", text: errorText });
    } finally {
      setLabelBusyKey(null);
    }
  };

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadOrders();
    });
    return () => {
      active = false;
    };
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
      setActionBanner({
        type: "success",
        text: `Order #${orderId} status updated to ${getStatusLabel(newStatus)}.`,
      });
    } catch (error: unknown) {
      console.error("STATUS UPDATE ERROR =", error);
      setActionBanner({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Failed to update order status",
      });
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
      case "packed":
        return "Packed";
      case "ready_to_ship":
        return "Ready to Ship";
      case "shipped":
        return "Shipped";
      case "out_for_delivery":
        return "Out for Delivery";
      case "delivered":
        return "Delivered";
      case "cancelled":
        return "Cancelled";
      case "refund_pending":
        return "Refund Pending";
      case "partially_refunded":
        return "Partially Refunded";
      case "refunded":
        return "Refunded";
      case "rto_initiated":
        return "RTO Initiated";
      case "rto_delivered":
        return "RTO Delivered";
      default:
        return status || "Unknown";
    }
  };

  // STATUS COLOR
  const getStatusClass = (status: string | null) => {
    switch (status) {
      case "confirmed":
        return "bg-green-100 text-green-700";
      case "processing":
      case "packed":
      case "ready_to_ship":
      case "refund_pending":
        return "bg-yellow-100 text-yellow-800";
      case "shipped":
      case "out_for_delivery":
        return "bg-blue-100 text-blue-700";
      case "delivered":
        return "bg-purple-100 text-purple-700";
      case "partially_refunded":
      case "refunded":
        return "bg-teal-100 text-teal-800";
      case "cancelled":
      case "rto_initiated":
      case "rto_delivered":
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
        statusFilter === "all" ||
        (statusFilter === "priority"
          ? currentStatus === "confirmed" || currentStatus === "processing"
          : currentStatus === statusFilter);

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
    const byStatus = (status: string) => {
      const matching = orders.filter(
        (order) => (order.order_status || "confirmed") === status
      );
      return {
        count: matching.length,
        amount: matching.reduce(
          (sum, order) => sum + Number(order.total_amount || 0),
          0
        ),
      };
    };

    const confirmed = byStatus("confirmed");
    const processing = byStatus("processing");
    const shipped = byStatus("shipped");
    const delivered = byStatus("delivered");
    const cancelled = byStatus("cancelled");
    const total = orders.length;
    const priorityCount = confirmed.count + processing.count;
    const revenue = orders.reduce(
      (sum, order) => sum + Number(order.total_amount || 0),
      0
    );
    const activeRevenue = revenue - cancelled.amount;

    const pct = (count: number) =>
      total > 0 ? Math.round((count / total) * 100) : 0;

    return {
      total,
      confirmed: confirmed.count,
      confirmedAmount: confirmed.amount,
      confirmedPct: pct(confirmed.count),
      processing: processing.count,
      processingAmount: processing.amount,
      processingPct: pct(processing.count),
      shipped: shipped.count,
      shippedAmount: shipped.amount,
      shippedPct: pct(shipped.count),
      delivered: delivered.count,
      deliveredAmount: delivered.amount,
      deliveredPct: pct(delivered.count),
      cancelled: cancelled.count,
      cancelledAmount: cancelled.amount,
      cancelledPct: pct(cancelled.count),
      priorityCount,
      revenue,
      activeRevenue,
    };
  }, [orders]);

  // CLEAR FILTERS
  const clearFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  // EXPORT ALL ORDERS TO CSV
  const exportOrdersToCsv = () => {
    if (orders.length === 0) return;

    const csvCell = (value: unknown) => {
      const raw = String(value ?? "");
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const headers = [
      "Order ID",
      "Created At",
      "Customer Name",
      "Customer Mobile",
      "Delivery Address",
      "City",
      "State",
      "PIN Code",
      "Items",
      "Total Qty",
      "Total Weight (g)",
      "Shipping Zone",
      "Subtotal (INR)",
      "Discount (INR)",
      "Coupon Code",
      "Shipping Charge (INR)",
      "Total Amount (INR)",
      "Payment Status",
      "Order Status",
      "Razorpay Payment ID",
      "Razorpay Order ID",
    ];

    const rows = orders.map((order) => {
      const items = Array.isArray(order.items) ? order.items : [];
      const totalQty = items.reduce(
        (sum, item) => sum + Number(item.quantity || 1),
        0
      );
      const calcSub = items.reduce(
        (sum, item) =>
          sum + Number(item.price || 0) * Number(item.quantity || 1),
        0
      );
      const subtotalVal =
        order.subtotal_amount !== null &&
        order.subtotal_amount !== undefined &&
        order.subtotal_amount !== ""
          ? Number(order.subtotal_amount)
          : calcSub;
      const discountVal = Number(order.discount_amount || 0);
      const shippingVal = Number(order.shipping_amount || 0);
      const itemsSummary = items
        .map((item) => {
          const name = String(item.name || "Product");
          const details = [
            item.variant,
            item.weight || (item.weight_grams ? `${item.weight_grams} g` : ""),
            item.packaging,
          ]
            .filter(Boolean)
            .join(", ");
          const qty = Number(item.quantity || 1);
          const price = Number(item.price || 0);
          return `${name}${details ? ` (${details})` : ""} x ${qty} @ INR ${price}`;
        })
        .join(" | ");

      return [
        order.id,
        order.created_at
          ? new Date(order.created_at).toLocaleString("en-IN", {
              dateStyle: "medium",
              timeStyle: "short",
            })
          : "",
        order.customer_name || "",
        order.customer_mobile || "",
        order.customer_address || "",
        order.customer_city || "",
        order.customer_state || "",
        order.destination_pincode || order.customer_pincode || "",
        itemsSummary,
        totalQty,
        Number(order.total_weight_grams || 0),
        order.shipping_zone || order.shipping_details?.zone_name || "",
        subtotalVal,
        discountVal,
        order.coupon_code || "",
        shippingVal,
        Number(order.total_amount || 0),
        order.payment_status || "paid",
        getStatusLabel(order.order_status || "confirmed"),
        order.razorpay_payment_id || "",
        order.razorpay_order_id || "",
      ]
        .map(csvCell)
        .join(",");
    });

    const csvContent = `\uFEFF${[headers.map(csvCell).join(","), ...rows].join("\r\n")}`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dateStamp = new Date().toISOString().slice(0, 10);

    link.href = url;
    link.download = `swamy-foods-orders-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setExportFeedback(true);
    window.setTimeout(() => setExportFeedback(false), 2500);
  };

  // PRINT BILL + BARCODE
  const printInvoice = async (order: Order) => {
    const invoiceWindow = window.open("", "_blank", "width=900,height=750");

    if (!invoiceWindow) {
      setActionBanner({
        type: "error",
        text: "Please allow pop-ups in your browser to print the invoice bill.",
      });
      return;
    }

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

    const orderId = String(order.id);
    let barcodeMarkup = `<svg id="barcode"></svg>`;

    try {
      const barcodeModule = await import("jsbarcode");
      const JsBarcode = barcodeModule.default;
      const svgEl = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg"
      );
      svgEl.setAttribute("id", "barcode");
      JsBarcode(svgEl, orderId, {
        format: "CODE128",
        width: 2,
        height: 70,
        displayValue: false,
        margin: 5,
        background: "#ffffff",
        lineColor: "#000000",
        xmlDocument: document,
      });
      barcodeMarkup = svgEl.outerHTML;
    } catch (barcodeError) {
      console.error("BARCODE ERROR", barcodeError);
    }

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
            body {
              background: white;
              padding: 0;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            th {
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .bill { max-width: none; padding: 15mm; }
            .info-grid, .barcode-box, .total-section, .status-section, .footer {
              break-inside: avoid;
              page-break-inside: avoid;
            }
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
            ${barcodeMarkup}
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
              ${
                Number(order.total_weight_grams || 0) > 0
                  ? `<div class="total-row"><span>Shipment Weight</span><strong>${escapeHtml(formatWeightGrams(Number(order.total_weight_grams)))}</strong></div>`
                  : ""
              }
              <div class="total-row">
                <span>Items Subtotal</span>
                <strong>₹${(order.subtotal_amount !== null && order.subtotal_amount !== undefined ? Number(order.subtotal_amount) : products.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 1), 0)).toLocaleString("en-IN")}</strong>
              </div>
              ${
                Number(order.discount_amount || 0) > 0
                  ? `<div class="total-row"><span>Discount${order.coupon_code ? ` (${escapeHtml(order.coupon_code)})` : ""}</span><strong>- ₹${Number(order.discount_amount).toLocaleString("en-IN")}</strong></div>`
                  : ""
              }
              ${
                Number(order.shipping_details?.packaging_charge || 0) > 0
                  ? `<div class="total-row"><span>Gift Packaging</span><strong>₹${Number(order.shipping_details?.packaging_charge).toLocaleString("en-IN")}</strong></div>`
                  : ""
              }
              ${
                order.shipping_amount !== null && order.shipping_amount !== undefined
                  ? `<div class="total-row"><span>Delivery Charge (${escapeHtml(order.destination_pincode || order.customer_pincode || "")})</span><strong>${Number(order.shipping_amount) === 0 ? "FREE" : `₹${Number(order.shipping_amount).toLocaleString("en-IN")}`}</strong></div>`
                  : ""
              }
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

        <script>
          window.onload = function () {
            setTimeout(function () {
              window.print();
            }, 200);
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
              <a href="/admin" className="sf-secondary-btn rounded-xl px-4 py-2.5 text-xs font-bold">← {dict.admin.backToDashboard}</a>
              <LanguageSelector variant="compact" />
              <button type="button" onClick={toggleTheme} className="sf-theme-btn rounded-xl px-4 py-2.5 text-xs font-bold" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
                {theme === "dark" ? `☀️ ${dict.common.lightMode}` : `🌙 ${dict.common.darkMode}`}
              </button>
              <button
                type="button"
                onClick={exportOrdersToCsv}
                disabled={loading || orders.length === 0}
                className="sf-secondary-btn rounded-xl px-4 py-2.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
                title={
                  orders.length === 0
                    ? "No orders available to export"
                    : `Export all ${orders.length} orders to CSV`
                }
              >
                {exportFeedback
                  ? "✓ Exported CSV"
                  : `⬇ Export to CSV${orders.length > 0 ? ` (${orders.length})` : ""}`}
              </button>
              <button onClick={() => void loadOrders()} disabled={loading} className="sf-primary-btn rounded-xl px-4 py-2.5 text-xs font-black disabled:opacity-50">
                {loading ? dict.common.loading : `↻ ${dict.admin.refresh}`}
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
                <a href="/admin/shipping" className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">Shipping &amp; Zones</a>
                <a href="/admin/coupons" className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">Coupons</a>
                <a href="/admin/offers" className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">Offers</a>
                <a href="/admin/refunds" className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">Refunds</a>
                <a href="/admin/reports" className="sf-secondary-btn rounded-xl px-4 py-3 text-xs font-bold">Reports</a>
              </div>
            </div>
            {!loading && (
              <div className="relative mt-7 space-y-4">
                {/* VISUAL STATUS BREAKDOWN & PRIORITY BAR */}
                <div className="sf-summary-bar rounded-2xl border p-4 sm:p-5">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {summary.priorityCount > 0 ? (
                        <span
                          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-black ${
                            theme === "dark"
                              ? "border-amber-400/40 bg-amber-500/15 text-amber-300"
                              : "border-amber-300 bg-amber-100 text-amber-900"
                          }`}
                        >
                          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
                          {summary.priorityCount} Priority Task{summary.priorityCount === 1 ? "" : "s"}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-black ${
                            theme === "dark"
                              ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-300"
                              : "border-emerald-300 bg-emerald-100 text-emerald-900"
                          }`}
                        >
                          ✓ All Pending Orders Dispatched
                        </span>
                      )}
                      <p className="sf-muted text-xs">
                        {summary.priorityCount > 0
                          ? `${summary.confirmed} confirmed awaiting prep · ${summary.processing} in processing`
                          : "No orders currently waiting in Confirmed or Processing."}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {summary.priorityCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setStatusFilter((current) =>
                              current === "priority" ? "all" : "priority"
                            )
                          }
                          className={`rounded-xl border px-3.5 py-2 text-xs font-black transition ${
                            statusFilter === "priority"
                              ? "border-amber-400 bg-amber-400 text-slate-950 shadow"
                              : theme === "dark"
                                ? "border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                                : "border-amber-300 bg-amber-100 text-amber-900 hover:bg-amber-200"
                          }`}
                        >
                          {statusFilter === "priority"
                            ? "Showing Priority Queue ✓"
                            : `Focus Priority (${summary.priorityCount})`}
                        </button>
                      )}
                      <div className="sf-summary-chip rounded-xl border px-3.5 py-2 text-xs font-bold">
                        Net Active:{" "}
                        <span
                          className={`font-black ${
                            theme === "dark" ? "text-emerald-400" : "text-emerald-700"
                          }`}
                        >
                          ₹{summary.activeRevenue.toLocaleString("en-IN")}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* SEGMENTED DISTRIBUTION BAR */}
                  <div className="mt-4">
                    <div
                      className="sf-bar-track flex h-3.5 w-full overflow-hidden rounded-full"
                      role="img"
                      aria-label={`Order distribution: ${summary.confirmed} confirmed, ${summary.processing} processing, ${summary.shipped} shipped, ${summary.delivered} delivered, ${summary.cancelled} cancelled`}
                    >
                      {summary.total === 0 ? (
                        <div className="h-full w-full opacity-20" />
                      ) : (
                        <>
                          {summary.confirmed > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setStatusFilter((c) => (c === "confirmed" ? "all" : "confirmed"))
                              }
                              title={`Confirmed: ${summary.confirmed} (${summary.confirmedPct}%)`}
                              style={{ width: `${(summary.confirmed / summary.total) * 100}%` }}
                              className="h-full bg-emerald-500 transition-all duration-300 hover:brightness-110"
                            />
                          )}
                          {summary.processing > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setStatusFilter((c) => (c === "processing" ? "all" : "processing"))
                              }
                              title={`Processing: ${summary.processing} (${summary.processingPct}%)`}
                              style={{ width: `${(summary.processing / summary.total) * 100}%` }}
                              className="h-full bg-amber-400 transition-all duration-300 hover:brightness-110"
                            />
                          )}
                          {summary.shipped > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setStatusFilter((c) => (c === "shipped" ? "all" : "shipped"))
                              }
                              title={`Shipped: ${summary.shipped} (${summary.shippedPct}%)`}
                              style={{ width: `${(summary.shipped / summary.total) * 100}%` }}
                              className="h-full bg-sky-500 transition-all duration-300 hover:brightness-110"
                            />
                          )}
                          {summary.delivered > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setStatusFilter((c) => (c === "delivered" ? "all" : "delivered"))
                              }
                              title={`Delivered: ${summary.delivered} (${summary.deliveredPct}%)`}
                              style={{ width: `${(summary.delivered / summary.total) * 100}%` }}
                              className="h-full bg-violet-500 transition-all duration-300 hover:brightness-110"
                            />
                          )}
                          {summary.cancelled > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setStatusFilter((c) => (c === "cancelled" ? "all" : "cancelled"))
                              }
                              title={`Cancelled: ${summary.cancelled} (${summary.cancelledPct}%)`}
                              style={{ width: `${(summary.cancelled / summary.total) * 100}%` }}
                              className="h-full bg-rose-500 transition-all duration-300 hover:brightness-110"
                            />
                          )}
                        </>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                        Confirmed ({summary.confirmed} · {summary.confirmedPct}%)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                        Processing ({summary.processing} · {summary.processingPct}%)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
                        Shipped ({summary.shipped} · {summary.shippedPct}%)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-violet-500" />
                        Delivered ({summary.delivered} · {summary.deliveredPct}%)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                        Cancelled ({summary.cancelled} · {summary.cancelledPct}%)
                      </span>
                    </div>
                  </div>
                </div>

                {/* INTERACTIVE STATUS BREAKDOWN CARDS */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                  <SummaryCard
                    title="All Orders"
                    value={summary.total}
                    subtitle={`₹${summary.revenue.toLocaleString("en-IN")} gross`}
                    badge="Overview"
                    active={statusFilter === "all"}
                    onClick={() => setStatusFilter("all")}
                    theme={theme}
                  />
                  <SummaryCard
                    title="Confirmed"
                    value={summary.confirmed}
                    percent={summary.confirmedPct}
                    subtitle={`₹${summary.confirmedAmount.toLocaleString("en-IN")}`}
                    badge={summary.confirmed > 0 ? "Action: Start Prep" : "Queue Clear"}
                    tone="green"
                    active={statusFilter === "confirmed"}
                    onClick={() =>
                      setStatusFilter((c) => (c === "confirmed" ? "all" : "confirmed"))
                    }
                    theme={theme}
                  />
                  <SummaryCard
                    title="Processing"
                    value={summary.processing}
                    percent={summary.processingPct}
                    subtitle={`₹${summary.processingAmount.toLocaleString("en-IN")}`}
                    badge={summary.processing > 0 ? "Priority: Pack & Ship" : "Queue Clear"}
                    tone="amber"
                    active={statusFilter === "processing"}
                    onClick={() =>
                      setStatusFilter((c) => (c === "processing" ? "all" : "processing"))
                    }
                    theme={theme}
                  />
                  <SummaryCard
                    title="Shipped"
                    value={summary.shipped}
                    percent={summary.shippedPct}
                    subtitle={`₹${summary.shippedAmount.toLocaleString("en-IN")}`}
                    badge="In Transit"
                    tone="blue"
                    active={statusFilter === "shipped"}
                    onClick={() =>
                      setStatusFilter((c) => (c === "shipped" ? "all" : "shipped"))
                    }
                    theme={theme}
                  />
                  <SummaryCard
                    title="Delivered"
                    value={summary.delivered}
                    percent={summary.deliveredPct}
                    subtitle={`₹${summary.deliveredAmount.toLocaleString("en-IN")}`}
                    badge="Completed"
                    tone="purple"
                    active={statusFilter === "delivered"}
                    onClick={() =>
                      setStatusFilter((c) => (c === "delivered" ? "all" : "delivered"))
                    }
                    theme={theme}
                  />
                  <SummaryCard
                    title="Cancelled"
                    value={summary.cancelled}
                    percent={summary.cancelledPct}
                    subtitle={`₹${summary.cancelledAmount.toLocaleString("en-IN")}`}
                    badge="Closed"
                    tone="red"
                    active={statusFilter === "cancelled"}
                    onClick={() =>
                      setStatusFilter((c) => (c === "cancelled" ? "all" : "cancelled"))
                    }
                    theme={theme}
                  />
                </div>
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
                  <option value="priority">Priority Tasks (Confirmed &amp; Processing)</option>
                  {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{getStatusLabel(status)}</option>)}
                </select>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="sf-muted text-xs">Showing <strong>{filteredOrders.length}</strong> of <strong>{orders.length}</strong> orders</p>
              {(search || statusFilter !== "all") && <button onClick={clearFilters} className="sf-secondary-btn rounded-lg px-4 py-2 text-xs font-bold">✕ Clear Filters</button>}
            </div>
          </section>

          {shippingSchemaStatus && !shippingSchemaStatus.ready && (
            <section
              role="alert"
              className="mt-5 flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-400/70 bg-amber-50 p-4 text-xs text-amber-950"
            >
              <div className="space-y-1">
                <p className="font-black uppercase tracking-wide">
                  Shipping Database Schema Pending Migration
                </p>
                <p className="font-semibold">
                  Missing in Supabase:{" "}
                  <span className="font-mono">
                    {shippingSchemaStatus.missingItems.join(", ")}
                  </span>
                  . Shipment creation is safely protected before contacting Shiprocket to prevent orphaned shipments. Apply the shipping SQL migrations in Supabase, then click Recheck Schema.
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadOrders()}
                className="shrink-0 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-black text-white hover:bg-amber-800 disabled:opacity-50"
              >
                Recheck Schema
              </button>
            </section>
          )}

          {actionBanner && (
            <section
              role="status"
              className={`mt-5 flex items-center justify-between gap-3 rounded-2xl border p-4 text-xs font-bold ${
                actionBanner.type === "success"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-rose-300 bg-rose-50 text-rose-800"
              }`}
            >
              <span>{actionBanner.text}</span>
              <button
                type="button"
                onClick={() => setActionBanner(null)}
                className="underline"
              >
                Dismiss
              </button>
            </section>
          )}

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
                        <h3 className="mb-4 text-sm font-black">📍 Delivery Address &amp; Weight</h3>
                        <p className="break-words font-semibold">{order.customer_address || "—"}</p>
                        <p className="sf-muted mt-2 break-words text-sm">{[order.customer_city, order.customer_state].filter(Boolean).join(", ")}{order.customer_pincode ? ` - ${order.customer_pincode}` : ""}</p>
                        {(Number(order.total_weight_grams || 0) > 0 || order.shipping_zone) && (
                          <div className="mt-3 space-y-1 text-xs">
                            {Number(order.total_weight_grams || 0) > 0 && (
                              <p className="sf-muted">
                                Weight: <strong className="text-emerald-400">{formatWeightGrams(Number(order.total_weight_grams))}</strong>
                                {Number(order.product_weight_grams || 0) > 0 && Number(order.packaging_weight_grams || 0) > 0
                                  ? ` (${formatWeightGrams(Number(order.product_weight_grams))} items + ${formatWeightGrams(Number(order.packaging_weight_grams))} pack)`
                                  : ""}
                              </p>
                            )}
                            {(order.shipping_zone || order.shipping_details?.zone_name) && (
                              <p className="sf-muted">
                                Zone: <strong>{order.shipping_zone || order.shipping_details?.zone_name}</strong>
                              </p>
                            )}
                          </div>
                        )}
                        <a href={getMapLink(order)} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-black text-white transition hover:bg-blue-700">📍 Open in Google Maps</a>
                      </section>
                    </div>

                    <div className="sf-divider border-y px-5 py-5 sm:px-6 space-y-4">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                        <div><h3 className="text-sm font-black">Order Status</h3><p className="sf-muted mt-1 text-xs">Validated 17-status lifecycle. Marking Shipped requires AWB/courier dispatch proof.</p></div>
                        <select aria-label={`Update status for order ${order.id}`} value={currentStatus} onChange={(e) => void updateOrderStatus(order.id, e.target.value)} className={`min-w-48 cursor-pointer rounded-xl border px-4 py-3 text-sm font-bold outline-none ${getStatusClass(currentStatus)}`}>
                          {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{getStatusLabel(status)}</option>)}
                        </select>
                      </div>

                      {/* SHIPROCKET LIVE FULFILLMENT ACTIONS */}
                      {(() => {
                        const shipment = getMergedOrderShipment(order, shipmentsByOrder);
                        const shipStatus = String(
                          shipment?.status || shipment?.shipment_status || ""
                        )
                          .trim()
                          .toLowerCase();
                        const isCancelled = shipStatus === "cancelled";
                        const hasActiveShipment =
                          Boolean(shipment?.shiprocket_shipment_id) && !isCancelled;
                        const labelAvailable = Boolean(
                          shipment?.label_available || shipment?.label_url
                        );
                        const safeManifestUrl =
                          shipment?.manifest_url &&
                          /^https:\/\//i.test(shipment.manifest_url)
                            ? shipment.manifest_url
                            : null;
                        const manifestAvailable = Boolean(
                          shipment?.manifest_available || safeManifestUrl
                        );
                        const reconcileOpen = Boolean(
                          reconcileOpenByOrder[order.id]
                        );
                        const reconcileInput =
                          reconcileInputByOrder[order.id] || "";
                        const reconcilePreview =
                          reconcilePreviewByOrder[order.id] || null;
                        const canCancelShipment =
                          hasActiveShipment &&
                          !["shipped", "in_transit", "picked_up", "out_for_delivery", "delivered", "returned"].includes(
                            shipStatus
                          ) &&
                          !["delivered", "out_for_delivery", "returned"].includes(
                            String(order.order_status || "").toLowerCase()
                          );
                        const pkgDraft =
                          packageDraftByOrder[order.id] ||
                          getDefaultAdminPackageDraft(order);
                        const inlineFeedback = shipmentFeedbackByOrder[order.id];
                        const sellerShipmentsMap =
                          order.shipping_details?.seller_shipments &&
                          typeof order.shipping_details.seller_shipments === "object"
                            ? Object.values(order.shipping_details.seller_shipments).filter(
                                (entry) =>
                                  entry &&
                                  typeof entry === "object" &&
                                  Boolean(entry.shiprocket_shipment_id)
                              )
                            : [];

                        return (
                          <div className="sf-product-row rounded-xl border p-4 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="text-xs space-y-1">
                                <p className="font-black">
                                  Shiprocket Live Fulfillment
                                  {isCancelled ? (
                                    <span className="ml-2 rounded-md bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-500">
                                      Cancelled
                                    </span>
                                  ) : hasActiveShipment && shipStatus ? (
                                    <span className="ml-2 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-300">
                                      {shipStatus.replaceAll("_", " ")}
                                    </span>
                                  ) : null}
                                </p>
                                {shipment ? (
                                  <>
                                    <p className="sf-muted font-mono">
                                      Shipment: {shipment.shiprocket_shipment_id || "—"} · AWB: {shipment.awb_code || "Pending"} · Courier: {shipment.courier_name || "Pending"}
                                    </p>
                                    {(shipment.current_tracking_status ||
                                      shipment.pickup_location ||
                                      shipment.package_weight_grams ||
                                      shipment.package_length_cm) && (
                                      <p className="sf-muted">
                                        {shipment.current_tracking_status
                                          ? `Tracking: ${shipment.current_tracking_status}`
                                          : ""}
                                        {shipment.package_weight_grams
                                          ? `${shipment.current_tracking_status ? " · " : ""}Weight: ${formatWeightGrams(Number(shipment.package_weight_grams))}`
                                          : ""}
                                        {shipment.package_length_cm &&
                                        shipment.package_breadth_cm &&
                                        shipment.package_height_cm
                                          ? ` (${shipment.package_length_cm}×${shipment.package_breadth_cm}×${shipment.package_height_cm} cm)`
                                          : ""}
                                        {shipment.pickup_location
                                          ? ` · Pickup: ${shipment.pickup_location}`
                                          : ""}
                                      </p>
                                    )}
                                  </>
                                ) : (
                                  <p className="sf-muted">
                                    No Shiprocket shipment linked yet for this order. Confirm package metrics below to create one, or reconcile an existing Shiprocket shipment without duplicates.
                                  </p>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {!hasActiveShipment && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={shipmentBusyId !== null}
                                      onClick={() =>
                                        void runShipmentAction(order.id, "create_shipment", {
                                          ...(pkgDraft.weightGrams.trim() !== ""
                                            ? { weight_grams: Number(pkgDraft.weightGrams) }
                                            : {}),
                                          ...(pkgDraft.lengthCm.trim() !== ""
                                            ? { length_cm: Number(pkgDraft.lengthCm) }
                                            : {}),
                                          ...(pkgDraft.breadthCm.trim() !== ""
                                            ? { breadth_cm: Number(pkgDraft.breadthCm) }
                                            : {}),
                                          ...(pkgDraft.heightCm.trim() !== ""
                                            ? { height_cm: Number(pkgDraft.heightCm) }
                                            : {}),
                                          auto_assign_awb_and_label: true,
                                        })
                                      }
                                      className="sf-primary-btn rounded-xl px-3.5 py-2 text-xs font-black disabled:opacity-50"
                                    >
                                      {shipmentBusyId === `${order.id}:create_shipment`
                                        ? "Creating Shipment..."
                                        : isCancelled
                                          ? "Re-create Shipment"
                                          : "1. Create Shipment"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={shipmentBusyId !== null}
                                      onClick={() =>
                                        setReconcileOpenByOrder((prev) => ({
                                          ...prev,
                                          [order.id]: !prev[order.id],
                                        }))
                                      }
                                      className="sf-secondary-btn rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                                    >
                                      {reconcileOpen
                                        ? "Hide Reconcile"
                                        : "Reconcile Existing Shipment"}
                                    </button>
                                  </>
                                )}
                                {hasActiveShipment && !shipment?.awb_code && (
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() => void runShipmentAction(order.id, "assign_awb")}
                                    className="sf-primary-btn rounded-xl px-3.5 py-2 text-xs font-black disabled:opacity-50"
                                  >
                                    {shipmentBusyId === `${order.id}:assign_awb` ? "Assigning..." : "2. Assign AWB"}
                                  </button>
                                )}
                                {hasActiveShipment && shipment?.awb_code && !labelAvailable && (
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() => void runShipmentAction(order.id, "generate_label")}
                                    className="sf-secondary-btn rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                                  >
                                    {shipmentBusyId === `${order.id}:generate_label`
                                      ? "Generating Label..."
                                      : "Generate Label PDF"}
                                  </button>
                                )}
                                {hasActiveShipment && labelAvailable && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={labelBusyKey !== null}
                                      onClick={() =>
                                        void openShippingLabelPdf({
                                          orderId: order.id,
                                          mode: "download",
                                        })
                                      }
                                      className="sf-secondary-btn inline-flex items-center rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                                    >
                                      {labelBusyKey === `${order.id}:download`
                                        ? "Downloading..."
                                        : "Download Label PDF"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={labelBusyKey !== null}
                                      onClick={() =>
                                        void openShippingLabelPdf({
                                          orderId: order.id,
                                          mode: "print",
                                        })
                                      }
                                      className="sf-secondary-btn inline-flex items-center rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                                    >
                                      {labelBusyKey === `${order.id}:print`
                                        ? "Preparing Print..."
                                        : "Print Shipping Label"}
                                    </button>
                                  </>
                                )}
                                {hasActiveShipment && shipment?.awb_code && !manifestAvailable && (
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() => void runShipmentAction(order.id, "generate_manifest")}
                                    className="sf-secondary-btn rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                                  >
                                    {shipmentBusyId === `${order.id}:generate_manifest`
                                      ? "Generating Manifest..."
                                      : "Generate Manifest"}
                                  </button>
                                )}
                                {hasActiveShipment && safeManifestUrl && (
                                  <a
                                    href={safeManifestUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="sf-secondary-btn inline-flex items-center rounded-xl px-3.5 py-2 text-xs font-bold"
                                  >
                                    Open Manifest PDF
                                  </a>
                                )}
                                {hasActiveShipment && shipment?.awb_code && !shipment?.pickup_scheduled_at && (
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() => void runShipmentAction(order.id, "schedule_pickup")}
                                    className="sf-primary-btn rounded-xl px-3.5 py-2 text-xs font-black disabled:opacity-50"
                                  >
                                    {shipmentBusyId === `${order.id}:schedule_pickup`
                                      ? "Scheduling..."
                                      : "3. Schedule Pickup"}
                                  </button>
                                )}
                                {hasActiveShipment && shipment?.awb_code && (
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() => void runShipmentAction(order.id, "sync_tracking")}
                                    className="sf-secondary-btn rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                                  >
                                    {shipmentBusyId === `${order.id}:sync_tracking`
                                      ? "Syncing..."
                                      : "Sync Live Tracking"}
                                  </button>
                                )}
                                {canCancelShipment && confirmCancelOrderId !== order.id && (
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() => setConfirmCancelOrderId(order.id)}
                                    className="rounded-xl border border-red-400/50 bg-red-500/10 px-3.5 py-2 text-xs font-bold text-red-600 transition hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
                                  >
                                    Cancel Shipment
                                  </button>
                                )}
                                {canCancelShipment && confirmCancelOrderId === order.id && (
                                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-red-400/50 bg-red-500/10 px-2.5 py-1.5 text-xs">
                                    <span className="font-bold text-red-700 dark:text-red-200">
                                      Confirm cancel?
                                    </span>
                                    <button
                                      type="button"
                                      disabled={shipmentBusyId !== null}
                                      onClick={() =>
                                        void runShipmentAction(order.id, "cancel_shipment", {
                                          reason: "Cancelled by admin before dispatch",
                                        })
                                      }
                                      className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-black text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                      {shipmentBusyId === `${order.id}:cancel_shipment`
                                        ? "Cancelling..."
                                        : "Yes, Cancel"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={shipmentBusyId !== null}
                                      onClick={() => setConfirmCancelOrderId(null)}
                                      className="sf-secondary-btn rounded-lg px-2 py-1 text-[11px] font-bold"
                                    >
                                      Keep
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            {!hasActiveShipment && (
                              <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                                <label className="text-[11px]">
                                  <span className="sf-muted block font-semibold">Weight (g)</span>
                                  <input
                                    type="number"
                                    min={50}
                                    max={100000}
                                    value={pkgDraft.weightGrams}
                                    onChange={(e) =>
                                      setPackageDraftByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: { ...pkgDraft, weightGrams: e.target.value },
                                      }))
                                    }
                                    className="sf-input mt-1 w-full rounded-lg border px-2.5 py-1.5 text-xs"
                                  />
                                </label>
                                <label className="text-[11px]">
                                  <span className="sf-muted block font-semibold">Length (cm)</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={200}
                                    value={pkgDraft.lengthCm}
                                    onChange={(e) =>
                                      setPackageDraftByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: { ...pkgDraft, lengthCm: e.target.value },
                                      }))
                                    }
                                    className="sf-input mt-1 w-full rounded-lg border px-2.5 py-1.5 text-xs"
                                  />
                                </label>
                                <label className="text-[11px]">
                                  <span className="sf-muted block font-semibold">Breadth (cm)</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={200}
                                    value={pkgDraft.breadthCm}
                                    onChange={(e) =>
                                      setPackageDraftByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: { ...pkgDraft, breadthCm: e.target.value },
                                      }))
                                    }
                                    className="sf-input mt-1 w-full rounded-lg border px-2.5 py-1.5 text-xs"
                                  />
                                </label>
                                <label className="text-[11px]">
                                  <span className="sf-muted block font-semibold">Height (cm)</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={200}
                                    value={pkgDraft.heightCm}
                                    onChange={(e) =>
                                      setPackageDraftByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: { ...pkgDraft, heightCm: e.target.value },
                                      }))
                                    }
                                    className="sf-input mt-1 w-full rounded-lg border px-2.5 py-1.5 text-xs"
                                  />
                                </label>
                              </div>
                            )}

                            {!hasActiveShipment && reconcileOpen && (
                              <div className="space-y-2.5 rounded-xl border border-dashed p-3 text-xs">
                                <p className="font-bold">
                                  Safe Read-Only Shiprocket Reconciliation (Zero Duplicate Creation)
                                </p>
                                <p className="sf-muted text-[11px]">
                                  Enter an existing Shiprocket Shipment ID (for example, 1792303853) or leave blank to search by Swamy Foods order reference. Dry Run verifies order ID and delivery PIN before making any database changes.
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={reconcileInput}
                                    onChange={(e) =>
                                      setReconcileInputByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="Optional Shiprocket Shipment ID (e.g. 1792303853)"
                                    className="sf-input min-w-[240px] flex-1 rounded-lg border px-3 py-1.5 font-mono text-xs"
                                  />
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() =>
                                      void runShipmentAction(
                                        order.id,
                                        "reconcile_shipment",
                                        {
                                          ...(reconcileInput.trim()
                                            ? { shipment_id: reconcileInput.trim() }
                                            : {}),
                                          dry_run: true,
                                        }
                                      )
                                    }
                                    className="sf-secondary-btn rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                                  >
                                    {shipmentBusyId === `${order.id}:reconcile_shipment`
                                      ? "Checking..."
                                      : "Verify in Shiprocket (Dry Run)"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={shipmentBusyId !== null}
                                    onClick={() =>
                                      void runShipmentAction(
                                        order.id,
                                        "reconcile_shipment",
                                        {
                                          ...(reconcileInput.trim()
                                            ? { shipment_id: reconcileInput.trim() }
                                            : {}),
                                          dry_run: false,
                                        }
                                      )
                                    }
                                    className="sf-primary-btn rounded-lg px-3 py-1.5 text-xs font-black disabled:opacity-50"
                                  >
                                    Link Existing Shipment
                                  </button>
                                </div>
                                {reconcilePreview && (
                                  <div className="rounded-lg border border-emerald-400/50 bg-emerald-500/10 p-2.5 text-[11px] space-y-1">
                                    <p className="font-black text-emerald-700 dark:text-emerald-300">
                                      Verified Match ({reconcilePreview.matchedBy || "channel_order_id"})
                                    </p>
                                    <p className="font-mono">
                                      Shipment: {reconcilePreview.snapshot.shiprocket_shipment_id || "—"} · SR Order: {reconcilePreview.snapshot.shiprocket_order_id || "—"} · Status: {reconcilePreview.snapshot.status || reconcilePreview.snapshot.raw_status || "created"}
                                    </p>
                                    <p className="font-mono">
                                      AWB: {reconcilePreview.snapshot.awb_code || "Not assigned"} · Courier: {reconcilePreview.snapshot.courier_name || "Pending"} · PIN: {reconcilePreview.snapshot.customer_pincode || "—"}
                                    </p>
                                  </div>
                                )}
                              </div>
                            )}

                            {inlineFeedback && (
                              <div
                                role={inlineFeedback.type === "error" ? "alert" : "status"}
                                className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs font-semibold ${
                                  inlineFeedback.type === "error"
                                    ? "border-red-400/50 bg-red-500/10 text-red-700 dark:text-red-200"
                                    : "border-emerald-400/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                                }`}
                              >
                                <div className="space-y-1 break-words">
                                  {inlineFeedback.type === "error" &&
                                    (inlineFeedback.category || inlineFeedback.field) && (
                                      <p className="text-[11px] font-black uppercase tracking-wide opacity-90">
                                        {inlineFeedback.category
                                          ? inlineFeedback.category.replaceAll("_", " ")
                                          : "Error"}
                                        {inlineFeedback.field
                                          ? ` · Field: ${inlineFeedback.field}`
                                          : ""}
                                        {inlineFeedback.errorCode
                                          ? ` (${inlineFeedback.errorCode})`
                                          : ""}
                                      </p>
                                    )}
                                  <p>{inlineFeedback.text}</p>
                                  {inlineFeedback.fieldErrors &&
                                    Object.keys(inlineFeedback.fieldErrors).length > 0 && (
                                      <ul className="list-disc pl-4 text-[11px] font-medium opacity-90">
                                        {Object.entries(inlineFeedback.fieldErrors).map(
                                          ([fKey, fMsgs]) => (
                                            <li key={fKey}>
                                              <span className="font-mono font-bold">{fKey}</span>:{" "}
                                              {fMsgs.join("; ")}
                                            </li>
                                          )
                                        )}
                                      </ul>
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  {inlineFeedback.type === "error" &&
                                    inlineFeedback.retryAction && (
                                      <button
                                        type="button"
                                        disabled={shipmentBusyId !== null}
                                        onClick={() =>
                                          void runShipmentAction(
                                            order.id,
                                            inlineFeedback.retryAction as AdminShipmentAction,
                                            inlineFeedback.retryExtra
                                          )
                                        }
                                        className="rounded-md border border-current px-2 py-0.5 text-[11px] font-black hover:opacity-80 disabled:opacity-50"
                                      >
                                        Retry
                                      </button>
                                    )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShipmentFeedbackByOrder((prev) => {
                                        const next = { ...prev };
                                        delete next[order.id];
                                        return next;
                                      })
                                    }
                                    className="underline opacity-80 hover:opacity-100"
                                  >
                                    Dismiss
                                  </button>
                                </div>
                              </div>
                            )}

                            {sellerShipmentsMap.length > 0 && (
                              <div className="space-y-1.5 border-t border-dashed pt-2.5 text-xs">
                                <p className="font-bold">Seller Suborder Shipments ({sellerShipmentsMap.length})</p>
                                {sellerShipmentsMap.map((ss, idx) => (
                                  <div
                                    key={`${order.id}-seller-ship-${ss.suborder_id || idx}`}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5"
                                  >
                                    <span className="font-mono text-[11px]">
                                      Suborder: {ss.suborder_id || "—"} · Shipment: {ss.shiprocket_shipment_id || "—"} · AWB: {ss.awb_code || "Pending"} · {ss.courier_name || "Pending"}
                                    </span>
                                    {(ss.label_available || ss.label_url) && ss.suborder_id && (
                                      <div className="flex gap-1.5">
                                        <button
                                          type="button"
                                          disabled={labelBusyKey !== null}
                                          onClick={() =>
                                            void openShippingLabelPdf({
                                              orderId: order.id,
                                              suborderId: ss.suborder_id,
                                              mode: "download",
                                            })
                                          }
                                          className="sf-secondary-btn rounded-lg px-2 py-1 text-[11px] font-bold"
                                        >
                                          Download Label
                                        </button>
                                        <button
                                          type="button"
                                          disabled={labelBusyKey !== null}
                                          onClick={() =>
                                            void openShippingLabelPdf({
                                              orderId: order.id,
                                              suborderId: ss.suborder_id,
                                              mode: "print",
                                            })
                                          }
                                          className="sf-secondary-btn rounded-lg px-2 py-1 text-[11px] font-bold"
                                        >
                                          Print Label
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    <div className="p-5 sm:p-6">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-black">🛒 Ordered Products</h3><span className="sf-count-pill rounded-full px-3 py-1 text-[10px] font-bold">{products.length} item type{products.length === 1 ? "" : "s"}</span></div>
                      {products.length === 0 ? <p className="sf-muted rounded-xl border border-dashed p-4 text-sm">No product details available for this order.</p> : (
                        <div className="space-y-2">
                          {products.map((item, itemIndex) => {
                            const price = Number(item.price || 0);
                            const quantity = Number(item.quantity || 1);
                            const weightStr = item.weight_grams
                              ? formatWeightGrams(Number(item.weight_grams))
                              : item.weight;
                            return <div key={`${order.id}-${itemIndex}`} className="sf-product-row flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center">
                              <div className="min-w-0"><p className="break-words text-sm font-bold">{item.name || "Product"}</p><p className="sf-muted mt-1 text-xs">₹{price.toLocaleString("en-IN")} × {quantity}{weightStr ? ` · ${weightStr}` : ""}{item.packaging ? ` · ${item.packaging}` : ""}</p></div>
                              <p className="shrink-0 text-base font-black text-emerald-500">₹{(price * quantity).toLocaleString("en-IN")}</p>
                            </div>;
                          })}
                        </div>
                      )}

                      <div className="sf-payment-box mt-5 grid gap-4 rounded-xl border p-4 sm:grid-cols-2">
                        <div><p className="sf-muted text-[10px] font-bold uppercase tracking-wider">Razorpay Payment ID</p><p className="mt-1 break-all font-mono text-xs font-semibold">{order.razorpay_payment_id || "—"}</p><p className="sf-muted mt-4 text-[10px] font-bold uppercase tracking-wider">Razorpay Order ID</p><p className="mt-1 break-all font-mono text-xs font-semibold">{order.razorpay_order_id || "—"}</p></div>
                        <div className="space-y-1 sm:text-right">
                          {order.subtotal_amount !== null && order.subtotal_amount !== undefined && (
                            <p className="sf-muted text-xs">Subtotal: ₹{Number(order.subtotal_amount).toLocaleString("en-IN")}</p>
                          )}
                          {Number(order.discount_amount || 0) > 0 && (
                            <p className="text-xs font-semibold text-emerald-400">Discount: −₹{Number(order.discount_amount).toLocaleString("en-IN")}</p>
                          )}
                          {order.shipping_amount !== null && order.shipping_amount !== undefined && (
                            <p className="sf-muted text-xs">
                              Delivery Fee:{" "}
                              <strong>
                                {Number(order.shipping_amount) === 0
                                  ? "FREE"
                                  : `₹${Number(order.shipping_amount).toLocaleString("en-IN")}`}
                              </strong>
                            </p>
                          )}
                          <p className="sf-muted pt-1 text-xs">Order Total</p>
                          <p className="text-3xl font-black text-emerald-500">₹{Number(order.total_amount || 0).toLocaleString("en-IN")}</p>
                          <p className="sf-muted mt-1 text-[10px]">Payment: {order.payment_status || "Unknown"}</p>
                        </div>
                      </div>

                      <div className="mt-5 flex flex-wrap gap-2 border-t pt-5">
                        <button onClick={() => void printInvoice(order)} className="rounded-xl bg-slate-900 px-4 py-3 text-xs font-black text-white transition hover:bg-black">🧾 Print Bill + Barcode</button>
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
            <div className="flex flex-wrap gap-4 text-xs font-bold"><a href="/admin/products" className="sf-link">Products</a><a href="/admin/categories" className="sf-link">Categories</a><a href="/admin/coupons" className="sf-link">Coupons</a><a href="/admin/shipping" className="sf-link">Shipping</a><a href="/admin/orders" className="sf-link">Orders</a></div>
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
        .sf-summary-bar,.sf-summary-chip { background:color-mix(in srgb, var(--surface) 88%, transparent); border-color:var(--border); }
        .sf-bar-track { background:color-mix(in srgb, var(--border) 60%, transparent); }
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
  subtitle,
  badge,
  percent,
  tone = "neutral",
  active = false,
  onClick,
  theme = "dark",
}: {
  title: string;
  value: string | number;
  subtitle?: string;
  badge?: string;
  percent?: number;
  tone?: "neutral" | "green" | "amber" | "blue" | "purple" | "red";
  active?: boolean;
  onClick?: () => void;
  theme?: "dark" | "light";
}) {
  const lightTones = {
    neutral: "border-slate-200 bg-white text-slate-900",
    green: "border-emerald-200 bg-emerald-50 text-emerald-950",
    amber: "border-amber-200 bg-amber-50 text-amber-950",
    blue: "border-sky-200 bg-sky-50 text-sky-950",
    purple: "border-violet-200 bg-violet-50 text-violet-950",
    red: "border-rose-200 bg-rose-50 text-rose-950",
  };

  const darkTones = {
    neutral: "border-white/15 bg-[#11201d] text-white",
    green: "border-emerald-400/30 bg-emerald-950/50 text-emerald-50",
    amber: "border-amber-400/35 bg-amber-950/35 text-amber-50",
    blue: "border-sky-400/30 bg-sky-950/40 text-sky-50",
    purple: "border-violet-400/30 bg-violet-950/40 text-violet-50",
    red: "border-rose-400/30 bg-rose-950/40 text-rose-50",
  };

  const barColors = {
    neutral: "bg-slate-400",
    green: "bg-emerald-500",
    amber: "bg-amber-400",
    blue: "bg-sky-500",
    purple: "bg-violet-500",
    red: "bg-rose-500",
  };

  const badgeColors = {
    neutral: theme === "dark" ? "bg-white/10 text-slate-200" : "bg-slate-100 text-slate-700",
    green: theme === "dark" ? "bg-emerald-400/15 text-emerald-300" : "bg-emerald-100 text-emerald-800",
    amber: theme === "dark" ? "bg-amber-400/15 text-amber-300" : "bg-amber-100 text-amber-900",
    blue: theme === "dark" ? "bg-sky-400/15 text-sky-300" : "bg-sky-100 text-sky-800",
    purple: theme === "dark" ? "bg-violet-400/15 text-violet-300" : "bg-violet-100 text-violet-800",
    red: theme === "dark" ? "bg-rose-400/15 text-rose-300" : "bg-rose-100 text-rose-800",
  };

  const cardTone = theme === "dark" ? darkTones[tone] : lightTones[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`group flex w-full flex-col justify-between rounded-2xl border p-4 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 ${cardTone} ${
        active
          ? "ring-2 ring-emerald-400 ring-offset-2 ring-offset-transparent"
          : "hover:border-emerald-400/60"
      }`}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <p className="text-xs font-bold opacity-85">{title}</p>
        {badge && (
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeColors[tone]}`}>
            {badge}
          </span>
        )}
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-2">
        <p className="break-words text-2xl font-black tracking-tight sm:text-3xl">{value}</p>
        {typeof percent === "number" && (
          <span className="text-xs font-bold opacity-75">{percent}%</span>
        )}
      </div>

      {typeof percent === "number" && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-black/15">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColors[tone]}`}
            style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
          />
        </div>
      )}

      <div className="mt-2.5 flex w-full items-center justify-between gap-2 text-[11px] opacity-80">
        <span className="truncate font-semibold">{subtitle || "—"}</span>
        <span
          className={`shrink-0 font-bold ${
            theme === "dark" ? "text-emerald-400" : "text-emerald-700"
          }`}
        >
          {active ? "Filtered ✓" : "Filter →"}
        </span>
      </div>
    </button>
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
