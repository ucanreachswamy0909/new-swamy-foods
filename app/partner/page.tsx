"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import VoluntaryLocationCheckIn from "@/components/location/VoluntaryLocationCheckIn";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import {
  getLocalizedProductContent,
  type ProductTranslationsMap,
} from "@/lib/i18n";

import {
  normalizeBulkPriceSlabs,
  type BulkPriceSlab,
} from "@/lib/bulk-pricing";
import PartnerOrderAlertBar from "@/components/partner/PartnerOrderAlertBar";
import PartnerPriceSubmissionsPanel from "@/components/partner/PartnerPriceSubmissionsPanel";
import PartnerDocumentsVerificationPanel from "@/components/partner/PartnerDocumentsVerificationPanel";
import ReferralRewardsPanel from "@/components/referrals/ReferralRewardsPanel";
import {
  buildSellerPackingSlip,
  SELLER_DATA_PROTECTION_POLICY_VERSION,
  SELLER_DEFAULT_PAGE_LIMIT,
  SELLER_PROTECTED_CONTACT_NOTICE,
  type SellerDeliverySummary,
  type SellerPackingSlip,
  type SellerSafeShipmentSummary,
  type SellerSafeSuborderItem,
} from "@/lib/customer-privacy";

type Product = {
  id: string | number;
  name: string;
  description?: string | null;
  price: number;
  stock: number;
  image_url?: string | null;
  category?: string | null;
  is_active?: boolean;
  approval_status?: "approved" | "pending_approval" | "rejected" | "suspended";
  approval_notes?: string | null;
  owner_id?: string | null;
  min_order_qty?: number | null;
  max_order_qty?: number | null;
  bulk_price_slabs?: BulkPriceSlab[] | null;
  sku?: string | null;
  sf_weight_grams?: number | null;
  sf_length_cm?: number | null;
  sf_breadth_cm?: number | null;
  sf_height_cm?: number | null;
  sf_translations?: ProductTranslationsMap | null;
};

type PartnerOverviewMetrics = {
  totalProducts: number;
  activeProducts: number;
  pendingApprovalProducts: number;
  outOfStockProducts: number;
  totalOrders: number;
  newOrders: number;
  processingOrders: number;
  shippedOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  grossSales: number;
  commission: number;
  netEarnings: number;
  pendingSettlement: number;
  completedSettlement: number;
};

type PartnerDashboardSummary = {
  ordersCount: number;
  cancellationsCount: number;
  grossSales: number;
  eligibleDeliveredSales: number;
  commissionAmount: number;
  netPartnerPayable: number;
  settlementsCount: number;
  pendingEarnings?: number;
  availableSettlementBalance?: number;
  completedSettlement?: number;
  refundAdjustments?: number;
  activeCommissionRule?: {
    source: string;
    ratePct: number;
    label: string;
  } | null;
  activePricingModel?: string | null;
  productWiseSales?: Array<{
    productId: string;
    name: string;
    unitsSold: number;
    grossSales: number;
    commissionOrMargin: number;
    netSellerEarnings: number;
  }>;
  overview?: PartnerOverviewMetrics | null;
  portalDisabledError?: string | null;
};

type PartnerSuborder = {
  id: string;
  order_id: string;
  seller_name?: string | null;
  items?: SellerSafeSuborderItem[];
  item_count?: number;
  subtotal_amount?: number;
  allocated_shipping_amount?: number;
  commission_rate_pct?: number;
  commission_amount?: number;
  net_seller_payable?: number;
  payment_status?: string;
  fulfillment_status: string;
  acceptance_status?: string | null;
  acceptance_deadline_at?: string | null;
  courier_name?: string | null;
  awb_code?: string | null;
  tracking_url?: string | null;
  partner_notes?: string | null;
  created_at?: string | null;
  delivery?: SellerDeliverySummary | null;
  shipment?: SellerSafeShipmentSummary | null;
};

type SellerPackageDraft = {
  weightGrams: string;
  lengthCm: string;
  breadthCm: string;
  heightCm: string;
};

function getDefaultSellerPackageDraft(sub: PartnerSuborder): SellerPackageDraft {
  const existingWeight = Number(sub.shipment?.package_weight_grams || 0);
  const itemWeightTotal = Array.isArray(sub.items)
    ? sub.items.reduce((sum, item) => {
        const qty = Math.max(1, Number(item.quantity || 1));
        const unitGrams = Number(item.weight_grams || 0);
        return sum + (Number.isFinite(unitGrams) && unitGrams > 0 ? unitGrams * qty : 0);
      }, 0)
    : 0;
  const computedWeight =
    existingWeight > 0
      ? existingWeight
      : itemWeightTotal > 0
        ? itemWeightTotal + 100
        : 500;
  return {
    weightGrams: String(Math.max(50, Math.round(computedWeight))),
    lengthCm: String(Number(sub.shipment?.package_length_cm || 0) || 20),
    breadthCm: String(Number(sub.shipment?.package_breadth_cm || 0) || 15),
    heightCm: String(Number(sub.shipment?.package_height_cm || 0) || 10),
  };
}

type PartnerForm = {
  name: string;
  description: string;
  price: string;
  stock: string;
  minOrderQty: string;
  maxOrderQty: string;
  bulkSlabsText: string;
  sku: string;
  weightGrams: string;
  lengthCm: string;
  breadthCm: string;
  heightCm: string;
  image_url: string;
  category: string;
  teName: string;
  teDescription: string;
  hiName: string;
  hiDescription: string;
};

const blank: PartnerForm = {
  name: "",
  description: "",
  price: "",
  stock: "0",
  minOrderQty: "1",
  maxOrderQty: "",
  bulkSlabsText: "",
  sku: "",
  weightGrams: "",
  lengthCm: "",
  breadthCm: "",
  heightCm: "",
  image_url: "",
  category: "",
  teName: "",
  teDescription: "",
  hiName: "",
  hiDescription: "",
};

function parseBulkSlabsInput(text: string): BulkPriceSlab[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const parsed: Array<{ min_qty: number; unit_price: number }> = [];
  for (const line of lines) {
    const [qtyRaw, priceRaw] = line.split(/[:=,]/).map((s) => s.trim());
    const minQty = Math.floor(Number(qtyRaw));
    const unitPrice = Number(priceRaw);
    if (
      Number.isInteger(minQty) &&
      minQty >= 2 &&
      Number.isFinite(unitPrice) &&
      unitPrice > 0
    ) {
      parsed.push({ min_qty: minQty, unit_price: unitPrice });
    }
  }
  return normalizeBulkPriceSlabs(parsed);
}

function formatBulkSlabsInput(slabs: BulkPriceSlab[] | null | undefined): string {
  return normalizeBulkPriceSlabs(slabs)
    .map((s) => `${s.min_qty}:${s.unit_price}`)
    .join("\n");
}

export default function PartnerPage() {
  const router = useRouter();
  const { dict, locale, formatCurrency } = useLanguage();
  const {
    initialized,
    isAuthenticated,
    role,
    isActive,
    profile: authProfile,
    getValidAccessToken,
    logout: authLogout,
  } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<
    { id: string; name: string; slug: string }[]
  >([]);
  const [form, setForm] = useState<PartnerForm>(blank);
  const [editing, setEditing] = useState<string | number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [token, setToken] = useState("");
  const [dashboardSummary, setDashboardSummary] =
    useState<PartnerDashboardSummary | null>(null);
  const [suborders, setSuborders] = useState<PartnerSuborder[]>([]);
  const [subordersMigrationPending, setSubordersMigrationPending] =
    useState(false);
  const [subordersOffset, setSubordersOffset] = useState(0);
  const [subordersHasMore, setSubordersHasMore] = useState(false);
  const [fulfillmentMode, setFulfillmentMode] = useState<
    "platform_managed" | "self_ship_transition"
  >("platform_managed");
  const [activePackingSlip, setActivePackingSlip] =
    useState<SellerPackingSlip | null>(null);
  const [updatingSuborderId, setUpdatingSuborderId] = useState<string | null>(
    null
  );
  const [shippingDrafts, setShippingDrafts] = useState<
    Record<string, { courier: string; awb: string; trackingUrl: string }>
  >({});
  const [packageDrafts, setPackageDrafts] = useState<
    Record<string, SellerPackageDraft>
  >({});
  const [shipmentBusyKey, setShipmentBusyKey] = useState<string | null>(null);
  const [shipmentFeedbackBySuborder, setShipmentFeedbackBySuborder] = useState<
    Record<
      string,
      {
        type: "success" | "error";
        text: string;
        category?: string | null;
        errorCode?: string | null;
        field?: string | null;
      }
    >
  >({});

  const loadProducts = useCallback(async (accessToken: string) => {
    const r = await fetch("/api/products", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    const j = await r.json();
    if (!r.ok || !j.success) {
      throw new Error(j.error || "Unable to load products");
    }
    setProducts(j.products || []);
  }, []);

  const loadPartnerOrders = useCallback(
    async (accessToken: string, offset = 0) => {
      try {
        const safeOffset = Math.max(0, offset);
        const res = await fetch(
          `/api/partner/orders?limit=${SELLER_DEFAULT_PAGE_LIMIT}&offset=${safeOffset}`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            cache: "no-store",
          }
        );
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success) {
          setSuborders(Array.isArray(json.suborders) ? json.suborders : []);
          setSubordersMigrationPending(Boolean(json.migrationPending));
          setSubordersOffset(safeOffset);
          setSubordersHasMore(Boolean(json.pagination?.hasMore));
          if (
            json.fulfillmentMode === "self_ship_transition" ||
            json.fulfillmentMode === "platform_managed"
          ) {
            setFulfillmentMode(json.fulfillmentMode);
          }
        }
      } catch {
        // Non-blocking
      }
    },
    []
  );

  useEffect(() => {
    if (!initialized) return;

    if (!isAuthenticated) {
      router.replace("/partner-login?next=/partner");
      return;
    }

    if (role !== "business_partner" || !isActive) {
      if (role === "business_partner") {
        void getValidAccessToken().then((t) => {
          if (t) setToken(t);
        });
      }
      return;
    }

    let active = true;
    void (async () => {
      const accessToken = await getValidAccessToken();
      if (!active) return;

      if (!accessToken) {
        router.replace("/partner-login?next=/partner");
        return;
      }

      setToken(accessToken);

      try {
        const categoryResponse = await fetch("/api/seller/categories", {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
        const categoryJson = await categoryResponse.json().catch(() => null);
        if (!active) return;
        if (categoryResponse.ok && categoryJson?.success) {
          setCategories(categoryJson.categories || []);
        } else {
          setMessage(
            categoryJson?.error || "Unable to load seller categories."
          );
        }
      } catch (e) {
        if (active) {
          setMessage(
            e instanceof Error ? e.message : "Unable to load categories."
          );
        }
      }

      try {
        await loadProducts(accessToken);
      } catch (e) {
        if (active) {
          setMessage(
            e instanceof Error ? e.message : "Unable to load products."
          );
        }
      }

      try {
        const dashRes = await fetch("/api/partner/dashboard", {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
        const dashJson = await dashRes.json().catch(() => null);
        if (active) {
          if (dashRes.ok && dashJson?.success) {
            setDashboardSummary({
              ordersCount: Array.isArray(dashJson.orders) ? dashJson.orders.length : 0,
              cancellationsCount: Array.isArray(dashJson.cancellationsAndRefunds)
                ? dashJson.cancellationsAndRefunds.length
                : 0,
              grossSales: Number(dashJson.earnings?.grossSales || 0),
              eligibleDeliveredSales: Number(dashJson.earnings?.eligibleDeliveredSales || 0),
              commissionAmount: Number(dashJson.earnings?.commissionAmount || 0),
              netPartnerPayable: Number(dashJson.earnings?.netPartnerPayable || 0),
              settlementsCount: Array.isArray(dashJson.settlements)
                ? dashJson.settlements.length
                : 0,
              pendingEarnings: Number(dashJson.pendingEarnings ?? 0),
              availableSettlementBalance: Number(
                dashJson.availableSettlementBalance ?? 0
              ),
              completedSettlement: Number(dashJson.completedSettlement ?? 0),
              refundAdjustments: Number(dashJson.refundAdjustments ?? 0),
              activeCommissionRule: dashJson.activeCommissionRule || null,
              activePricingModel: dashJson.activePricingModel || null,
              productWiseSales: Array.isArray(dashJson.productWiseSales)
                ? dashJson.productWiseSales
                : [],
              overview: dashJson.overview || null,
              portalDisabledError: null,
            });
          } else if (dashRes.status === 403 && dashJson?.error) {
            setDashboardSummary({
              ordersCount: 0,
              cancellationsCount: 0,
              grossSales: 0,
              eligibleDeliveredSales: 0,
              commissionAmount: 0,
              netPartnerPayable: 0,
              settlementsCount: 0,
              overview: null,
              portalDisabledError: dashJson.error,
            });
          }
        }
      } catch {
        // Non-blocking dashboard summary
      }

      await loadPartnerOrders(accessToken);

      if (active) setLoading(false);
    })();

    return () => {
      active = false;
    };
  }, [
    initialized,
    isAuthenticated,
    role,
    isActive,
    router,
    getValidAccessToken,
    loadProducts,
    loadPartnerOrders,
  ]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const sfTranslations: ProductTranslationsMap = {};
      if (form.teName.trim() || form.teDescription.trim()) {
        sfTranslations.te = {
          ...(form.teName.trim() ? { name: form.teName.trim() } : {}),
          ...(form.teDescription.trim()
            ? { description: form.teDescription.trim() }
            : {}),
        };
      }
      if (form.hiName.trim() || form.hiDescription.trim()) {
        sfTranslations.hi = {
          ...(form.hiName.trim() ? { name: form.hiName.trim() } : {}),
          ...(form.hiDescription.trim()
            ? { description: form.hiDescription.trim() }
            : {}),
        };
      }

      const hasLen = form.lengthCm.trim() !== "";
      const hasBrd = form.breadthCm.trim() !== "";
      const hasHgt = form.heightCm.trim() !== "";
      if ((hasLen || hasBrd || hasHgt) && !(hasLen && hasBrd && hasHgt)) {
        throw new Error(
          "Enter all three package dimensions (Length, Breadth, Height in cm), or leave all three blank."
        );
      }

      const parsedSlabs = parseBulkSlabsInput(form.bulkSlabsText);
      const minOrderQtyVal = form.minOrderQty.trim()
        ? Math.max(1, Math.floor(Number(form.minOrderQty)))
        : 1;
      const maxOrderQtyVal = form.maxOrderQty.trim()
        ? Math.max(minOrderQtyVal, Math.floor(Number(form.maxOrderQty)))
        : null;

      const payload = {
        id: editing,
        name: form.name,
        description: form.description,
        price: Number(form.price),
        stock: Number(form.stock),
        min_order_qty: minOrderQtyVal,
        max_order_qty: maxOrderQtyVal,
        bulk_price_slabs: parsedSlabs,
        sku: form.sku.trim() || null,
        sf_weight_grams: form.weightGrams.trim()
          ? Number(form.weightGrams)
          : null,
        sf_length_cm: hasLen ? Number(form.lengthCm) : null,
        sf_breadth_cm: hasBrd ? Number(form.breadthCm) : null,
        sf_height_cm: hasHgt ? Number(form.heightCm) : null,
        image_url: form.image_url,
        category: form.category,
        ...(Object.keys(sfTranslations).length > 0 || editing !== null
          ? { sf_translations: sfTranslations }
          : {}),
      };

      const r = await fetch("/api/products", {
        method: editing !== null ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "Unable to save product.");
      setForm(blank);
      setEditing(null);
      await loadProducts(token);
      setMessage(
        j.warning
          ? `Product saved. (${j.warning})`
          : locale === "te"
            ? "ప్రొడక్ట్ సేవ్ చేయబడింది."
            : locale === "hi"
              ? "उत्पाद सफलतापूर्वक सेव किया गया।"
              : "Product saved successfully."
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unable to save product.");
    } finally {
      setSaving(false);
    }
  }

  function edit(p: Product) {
    setEditing(p.id);
    const te = p.sf_translations?.te;
    const hi = p.sf_translations?.hi;
    setForm({
      name: p.name,
      description: p.description || "",
      price: String(p.price),
      stock: String(p.stock),
      minOrderQty: String(p.min_order_qty || 1),
      maxOrderQty: p.max_order_qty != null ? String(p.max_order_qty) : "",
      bulkSlabsText: formatBulkSlabsInput(p.bulk_price_slabs),
      sku: p.sku || "",
      weightGrams: p.sf_weight_grams != null ? String(p.sf_weight_grams) : "",
      lengthCm: p.sf_length_cm != null ? String(p.sf_length_cm) : "",
      breadthCm: p.sf_breadth_cm != null ? String(p.sf_breadth_cm) : "",
      heightCm: p.sf_height_cm != null ? String(p.sf_height_cm) : "",
      image_url: p.image_url || "",
      category: p.category || "Halwa",
      teName: te?.name || "",
      teDescription: te?.description || "",
      hiName: hi?.name || "",
      hiDescription: hi?.description || "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function patch(p: Product, changes: Record<string, unknown>) {
    setMessage("");
    try {
      const r = await fetch("/api/products", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: p.id, ...changes }),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "Unable to update product.");
      await loadProducts(token);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unable to update product.");
    }
  }

  async function updateSuborderStatus(
    sub: PartnerSuborder,
    nextStatus: string
  ) {
    setUpdatingSuborderId(sub.id);
    setMessage("");
    try {
      const draft = shippingDrafts[sub.id] || {
        courier: sub.courier_name || "",
        awb: sub.awb_code || "",
        trackingUrl: sub.tracking_url || "",
      };
      const res = await fetch("/api/partner/orders", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          suborder_id: sub.id,
          fulfillment_status: nextStatus,
          courier_name: draft.courier.trim() || undefined,
          awb_code: draft.awb.trim() || undefined,
          tracking_url: draft.trackingUrl.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to update order status.");
      }
      await loadPartnerOrders(token);
      setMessage(`Order #${sub.order_id} updated to ${nextStatus.replaceAll("_", " ")}.`);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Unable to update order status."
      );
    } finally {
      setUpdatingSuborderId(null);
    }
  }

  async function runPartnerShipmentAction(
    sub: PartnerSuborder,
    action: "create_shipment" | "assign_awb" | "generate_label" | "sync_tracking"
  ) {
    const busyKey = `${sub.id}:${action}`;
    setShipmentBusyKey(busyKey);
    setShipmentFeedbackBySuborder((prev) => {
      const next = { ...prev };
      delete next[sub.id];
      return next;
    });
    try {
      const accessToken = token || (await getValidAccessToken());
      if (!accessToken) {
        throw new Error("Seller login required.");
      }
      const pkgDraft = packageDrafts[sub.id] || getDefaultSellerPackageDraft(sub);
      const bodyPayload: Record<string, unknown> = {
        suborder_id: sub.id,
        action,
      };
      if (action === "create_shipment") {
        if (pkgDraft.weightGrams.trim() !== "") {
          bodyPayload.weight_grams = Number(pkgDraft.weightGrams);
        }
        if (pkgDraft.lengthCm.trim() !== "") {
          bodyPayload.length_cm = Number(pkgDraft.lengthCm);
        }
        if (pkgDraft.breadthCm.trim() !== "") {
          bodyPayload.breadth_cm = Number(pkgDraft.breadthCm);
        }
        if (pkgDraft.heightCm.trim() !== "") {
          bodyPayload.height_cm = Number(pkgDraft.heightCm);
        }
      }

      const res = await fetch("/api/partner/shipments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(bodyPayload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        error_code?: string;
        category?: string;
        field?: string | null;
        message?: string;
        shipment?: SellerSafeShipmentSummary;
      };
      if (!res.ok || !json.success) {
        setShipmentFeedbackBySuborder((prev) => ({
          ...prev,
          [sub.id]: {
            type: "error",
            text:
              json.error ||
              `Unable to ${action.replaceAll("_", " ")} (HTTP ${res.status}).`,
            category: json.category || null,
            errorCode: json.error_code || null,
            field: json.field || null,
          },
        }));
        return;
      }
      if (json.shipment) {
        const updatedShipment = json.shipment;
        setSuborders((prev) =>
          prev.map((row) =>
            row.id === sub.id
              ? {
                  ...row,
                  shipment: updatedShipment,
                  awb_code: updatedShipment.awb_code ?? row.awb_code,
                  courier_name: updatedShipment.courier_name ?? row.courier_name,
                  tracking_url: updatedShipment.tracking_url ?? row.tracking_url,
                }
              : row
          )
        );
      }
      setShipmentFeedbackBySuborder((prev) => ({
        ...prev,
        [sub.id]: {
          type: "success",
          text:
            json.message ||
            `Shiprocket action "${action.replaceAll("_", " ")}" completed for Order #${sub.order_id}.`,
        },
      }));
      await loadPartnerOrders(accessToken, subordersOffset);
    } catch (e) {
      setShipmentFeedbackBySuborder((prev) => ({
        ...prev,
        [sub.id]: {
          type: "error",
          text: e instanceof Error ? e.message : "Shiprocket fulfillment action failed.",
        },
      }));
    } finally {
      setShipmentBusyKey(null);
    }
  }

  async function openPartnerShippingLabel(
    sub: PartnerSuborder,
    mode: "download" | "print"
  ) {
    const busyKey = `${sub.id}:label:${mode}`;
    setShipmentBusyKey(busyKey);
    try {
      const accessToken = token || (await getValidAccessToken());
      if (!accessToken) {
        throw new Error("Seller login required.");
      }
      const disposition = mode === "print" ? "inline" : "attachment";
      const res = await fetch(
        `/api/shipments/label?suborderId=${encodeURIComponent(sub.id)}&disposition=${disposition}`,
        {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errJson.error || `Unable to access shipping label PDF (HTTP ${res.status}).`
        );
      }
      const pdfBlob = await res.blob();
      const blobUrl = URL.createObjectURL(pdfBlob);

      if (mode === "download") {
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = `swamy-foods-label-${sub.order_id}-${sub.id.slice(0, 8)}.pdf`;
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
            const fallbackLink = document.createElement("a");
            fallbackLink.href = blobUrl;
            fallbackLink.download = `swamy-foods-label-${sub.order_id}-${sub.id.slice(0, 8)}.pdf`;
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
    } catch (e) {
      setShipmentFeedbackBySuborder((prev) => ({
        ...prev,
        [sub.id]: {
          type: "error",
          text: e instanceof Error ? e.message : "Unable to open shipping label PDF.",
        },
      }));
    } finally {
      setShipmentBusyKey(null);
    }
  }

  async function logout() {
    await authLogout();
    router.replace("/partner-login");
  }

  const profile =
    isAuthenticated && role === "business_partner" && isActive
      ? authProfile
      : null;

  const isPageLoading =
    !initialized ||
    !isAuthenticated ||
    (role === "business_partner" && isActive && loading);

  return (
    <main className="min-h-screen bg-stone-50">
      <header className="bg-emerald-950 p-5 text-white md:p-7">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold tracking-widest text-amber-300">
              {dict.common.brandFull}
            </p>
            <h1 className="mt-2 text-2xl font-bold md:text-3xl">
              {dict.partner.dashboardTitle}
            </h1>
            <p className="mt-1 text-emerald-100">
              {dict.partner.dashboardSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageSelector variant="compact" />
            <button
              type="button"
              onClick={() => void logout()}
              className="rounded-xl border border-white/40 px-4 py-2 text-sm font-semibold hover:bg-white/10"
            >
              {dict.partner.logout}
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-6xl p-4 md:p-7">
        {isPageLoading ? (
          <p>{dict.partner.loadingAccount}</p>
        ) : !profile ? (
          role === "retail" ? (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900"
            >
              <p className="font-bold">{dict.errors.partnerAccessDenied}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link
                  href="/"
                  className="rounded-xl bg-emerald-900 px-4 py-2 text-sm font-bold text-white"
                >
                  {dict.common.backToHome}
                </Link>
                <Link
                  href="/shop"
                  className="rounded-xl border border-emerald-900 px-4 py-2 text-sm font-bold text-emerald-900"
                >
                  {dict.account.exploreShop}
                </Link>
              </div>
            </div>
          ) : role === "admin" ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-950">
              <p className="font-bold">{dict.admin.dashboardTitle}</p>
              <p className="mt-2 text-sm">
                Administrators manage all storefront products from Admin Products.
              </p>
              <Link
                href="/admin/products"
                className="mt-4 inline-block rounded-xl bg-emerald-900 px-4 py-2 text-sm font-bold text-white"
              >
                {dict.admin.productsLink}
              </Link>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900">
                {message || dict.partner.pendingApprovalNote}
                <p className="mt-3">
                  <Link className="font-bold underline" href="/partner-register">
                    {dict.partner.partnerRegistrationLink}
                  </Link>
                </p>
              </div>
              {token && <PartnerDocumentsVerificationPanel accessToken={token} />}
            </div>
          )
        ) : (
          <>
            <VoluntaryLocationCheckIn />
            {token && profile.user_id && (
              <PartnerOrderAlertBar
                partnerUserId={profile.user_id}
                accessToken={token}
                suborders={suborders.map((s) => ({
                  ...s,
                  created_at: s.created_at ?? undefined,
                }))}
                onOrdersChanged={() => loadPartnerOrders(token)}
              />
            )}
            {token && (
              <div className="mb-6">
                <PartnerDocumentsVerificationPanel accessToken={token} />
              </div>
            )}
            <div className="mb-6 rounded-2xl border bg-white p-5">
              <p className="text-sm text-stone-500">
                {dict.partner.businessAccountLabel}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-bold">
                  {profile.business_name || profile.full_name || "Business Partner"}
                </h2>
                {dashboardSummary?.activeCommissionRule && (
                  <span className="rounded-lg bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-900">
                    {dashboardSummary.activePricingModel === "admin_final_price"
                      ? "Pricing Model: Agreed Seller Payout (0% Extra Commission)"
                      : `Active Rate: ${dashboardSummary.activeCommissionRule.label}`}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-stone-600">
                {dict.partner.ownershipNote}
              </p>
            </div>

            {dashboardSummary?.portalDisabledError && (
              <div
                role="alert"
                className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-950"
              >
                {dashboardSummary.portalDisabledError}
              </div>
            )}

            <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                [
                  dict.partner.totalProducts,
                  dashboardSummary?.overview?.totalProducts ?? products.length,
                ],
                [
                  dict.partner.liveProducts,
                  dashboardSummary?.overview?.activeProducts ??
                    products.filter(
                      (p) => p.is_active !== false && Number(p.stock) > 0
                    ).length,
                ],
                [
                  "Pending Approval",
                  dashboardSummary?.overview?.pendingApprovalProducts ??
                    products.filter(
                      (p) => p.approval_status === "pending_approval"
                    ).length,
                ],
                [
                  dict.partner.outOfStock,
                  dashboardSummary?.overview?.outOfStockProducts ??
                    products.filter((p) => Number(p.stock) <= 0).length,
                ],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-2xl border bg-white p-5">
                  <p className="text-sm text-stone-500">{label}</p>
                  <p className="mt-1 text-3xl font-bold">{value}</p>
                </div>
              ))}
            </div>

            {dashboardSummary && (
              <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border bg-white p-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                    My Orders
                  </p>
                  <p className="mt-1 text-2xl font-black text-emerald-950">
                    {dashboardSummary.overview?.totalOrders ??
                      dashboardSummary.ordersCount}
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    New: {dashboardSummary.overview?.newOrders ?? 0} · Shipped:{" "}
                    {dashboardSummary.overview?.shippedOrders ?? 0} · Delivered:{" "}
                    {dashboardSummary.overview?.deliveredOrders ?? 0}
                  </p>
                </div>
                <div className="rounded-2xl border bg-white p-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                    Gross Sales
                  </p>
                  <p className="mt-1 text-2xl font-black text-emerald-950">
                    {formatCurrency(
                      dashboardSummary.overview?.grossSales ??
                        dashboardSummary.grossSales
                    )}
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    Cancelled/Refunded:{" "}
                    {dashboardSummary.overview?.cancelledOrders ??
                      dashboardSummary.cancellationsCount}
                  </p>
                </div>
                <div className="rounded-2xl border bg-white p-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                    Platform Commission
                  </p>
                  <p className="mt-1 text-2xl font-black text-amber-800">
                    {formatCurrency(
                      dashboardSummary.overview?.commission ??
                        dashboardSummary.commissionAmount
                    )}
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    Applied on eligible delivered orders
                  </p>
                </div>
                <div className="rounded-2xl border bg-white p-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                    Net Partner Payable
                  </p>
                  <p className="mt-1 text-2xl font-black text-emerald-800">
                    {formatCurrency(
                      dashboardSummary.overview?.netEarnings ??
                        dashboardSummary.netPartnerPayable
                    )}
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    Available:{" "}
                    {formatCurrency(
                      dashboardSummary.availableSettlementBalance ??
                        dashboardSummary.overview?.pendingSettlement ??
                        0
                    )}{" "}
                    · Paid:{" "}
                    {formatCurrency(
                      dashboardSummary.completedSettlement ??
                        dashboardSummary.overview?.completedSettlement ??
                        0
                    )}{" "}
                    · Refund Adj: -
                    {formatCurrency(dashboardSummary.refundAdjustments ?? 0)}
                  </p>
                </div>
              </div>
            )}

            {dashboardSummary?.productWiseSales &&
              dashboardSummary.productWiseSales.length > 0 && (
                <section className="mb-6 rounded-2xl border bg-white p-5">
                  <h2 className="text-base font-bold text-emerald-950">
                    Product-Wise Sales &amp; Net Earnings Breakdown
                  </h2>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-200 text-[11px] uppercase text-stone-500">
                          <th className="py-2 pr-3">Product</th>
                          <th className="py-2 pr-3">Units Sold</th>
                          <th className="py-2 pr-3">Gross Sales</th>
                          <th className="py-2 pr-3">Commission / Margin</th>
                          <th className="py-2">Your Net Earnings</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {dashboardSummary.productWiseSales.map((row) => (
                          <tr key={row.productId}>
                            <td className="py-2 pr-3 font-bold text-stone-900">
                              {row.name}
                            </td>
                            <td className="py-2 pr-3">{row.unitsSold}</td>
                            <td className="py-2 pr-3">
                              {formatCurrency(row.grossSales)}
                            </td>
                            <td className="py-2 pr-3 text-amber-800">
                              -{formatCurrency(row.commissionOrMargin)}
                            </td>
                            <td className="py-2 font-black text-emerald-800">
                              {formatCurrency(row.netSellerEarnings)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

            {token && (
              <PartnerPriceSubmissionsPanel
                accessToken={token}
                categories={categories}
                onPublished={() => loadProducts(token)}
              />
            )}

            <form
              onSubmit={save}
              className="mb-7 rounded-2xl border bg-white p-5 md:p-6"
            >
              <h2 className="mb-4 text-xl font-bold">
                {editing !== null
                  ? dict.partner.editProduct
                  : dict.partner.addNewProduct}
              </h2>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="text-sm font-semibold">
                  {dict.partner.productName}
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    className="mt-1 w-full rounded-xl border p-3 font-normal"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>

                <label className="text-sm font-semibold">
                  {dict.partner.category}
                  <select
                    required
                    disabled={categories.length === 0 && !form.category}
                    className="mt-1 w-full rounded-xl border bg-white p-3 font-normal"
                    value={form.category}
                    onChange={(e) =>
                      setForm({ ...form, category: e.target.value })
                    }
                  >
                    <option value="">Choose an authorized category</option>
                    {form.category &&
                      !categories.some((c) => c.name === form.category) && (
                        <option value={form.category}>
                          {form.category} (existing product category)
                        </option>
                      )}
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-xs font-normal text-stone-500">
                    Only active categories allowed for your account appear here.
                  </span>
                </label>

                <label className="text-sm font-semibold">
                  {dict.partner.sellingPrice}
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    className="mt-1 w-full rounded-xl border p-3 font-normal"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                  />
                </label>

                <label className="text-sm font-semibold">
                  {dict.partner.stockQty}
                  <input
                    required
                    type="number"
                    min="0"
                    step="1"
                    className="mt-1 w-full rounded-xl border p-3 font-normal"
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: e.target.value })}
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm font-semibold">
                    Min Order Qty
                    <input
                      type="number"
                      min="1"
                      max="1000"
                      step="1"
                      className="mt-1 w-full rounded-xl border p-3 font-normal"
                      value={form.minOrderQty}
                      onChange={(e) =>
                        setForm({ ...form, minOrderQty: e.target.value })
                      }
                    />
                  </label>
                  <label className="text-sm font-semibold">
                    Max Order Qty (optional)
                    <input
                      type="number"
                      min="1"
                      max="10000"
                      step="1"
                      placeholder="No limit"
                      className="mt-1 w-full rounded-xl border p-3 font-normal"
                      value={form.maxOrderQty}
                      onChange={(e) =>
                        setForm({ ...form, maxOrderQty: e.target.value })
                      }
                    />
                  </label>
                </div>

                <label className="text-sm font-semibold">
                  Bulk Quantity Price Slabs (optional)
                  <textarea
                    rows={2}
                    placeholder={"5:420\n10:390"}
                    className="mt-1 w-full rounded-xl border p-3 font-mono text-xs font-normal"
                    value={form.bulkSlabsText}
                    onChange={(e) =>
                      setForm({ ...form, bulkSlabsText: e.target.value })
                    }
                  />
                  <span className="mt-1 block text-xs font-normal text-stone-500">
                    One slab per line as minQty:unitPrice (e.g. 5:420 for 5+ units at ₹420 each).
                  </span>
                </label>

                <label className="text-sm font-semibold">
                  Product Weight (grams)
                  <input
                    type="number"
                    min="1"
                    max="100000"
                    step="1"
                    placeholder="e.g. 500"
                    className="mt-1 w-full rounded-xl border p-3 font-normal"
                    value={form.weightGrams}
                    onChange={(e) =>
                      setForm({ ...form, weightGrams: e.target.value })
                    }
                  />
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="text-xs font-semibold">
                    Length (cm)
                    <input
                      type="number"
                      min="0.01"
                      max="300"
                      step="0.01"
                      placeholder="20"
                      className="mt-1 w-full rounded-xl border p-3 text-sm font-normal"
                      value={form.lengthCm}
                      onChange={(e) =>
                        setForm({ ...form, lengthCm: e.target.value })
                      }
                    />
                  </label>
                  <label className="text-xs font-semibold">
                    Breadth (cm)
                    <input
                      type="number"
                      min="0.01"
                      max="300"
                      step="0.01"
                      placeholder="15"
                      className="mt-1 w-full rounded-xl border p-3 text-sm font-normal"
                      value={form.breadthCm}
                      onChange={(e) =>
                        setForm({ ...form, breadthCm: e.target.value })
                      }
                    />
                  </label>
                  <label className="text-xs font-semibold">
                    Height (cm)
                    <input
                      type="number"
                      min="0.01"
                      max="300"
                      step="0.01"
                      placeholder="10"
                      className="mt-1 w-full rounded-xl border p-3 text-sm font-normal"
                      value={form.heightCm}
                      onChange={(e) =>
                        setForm({ ...form, heightCm: e.target.value })
                      }
                    />
                  </label>
                </div>

                <label className="text-sm font-semibold md:col-span-2">
                  {dict.partner.imageUrl}
                  <input
                    type="url"
                    className="mt-1 w-full rounded-xl border p-3 font-normal"
                    placeholder="https://..."
                    value={form.image_url}
                    onChange={(e) =>
                      setForm({ ...form, image_url: e.target.value })
                    }
                  />
                </label>

                <label className="text-sm font-semibold md:col-span-2">
                  {dict.partner.description}
                  <textarea
                    rows={3}
                    className="mt-1 w-full rounded-xl border p-3 font-normal"
                    value={form.description}
                    onChange={(e) =>
                      setForm({ ...form, description: e.target.value })
                    }
                  />
                </label>

                <details className="rounded-xl border border-stone-200 bg-stone-50 p-4 md:col-span-2">
                  <summary className="cursor-pointer text-sm font-bold text-emerald-950">
                    {dict.partner.multilangHeading}
                  </summary>
                  <p className="mt-1.5 text-xs text-stone-600">
                    {dict.partner.multilangHint}
                  </p>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <label className="text-xs font-semibold">
                      తెలుగు పేరు (Telugu Product Name)
                      <input
                        maxLength={160}
                        className="mt-1 w-full rounded-xl border bg-white p-2.5 font-normal"
                        value={form.teName}
                        onChange={(e) =>
                          setForm({ ...form, teName: e.target.value })
                        }
                        placeholder="ఉదా. మాడుగుల బాదం హల్వా"
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      हिन्दी नाम (Hindi Product Name)
                      <input
                        maxLength={160}
                        className="mt-1 w-full rounded-xl border bg-white p-2.5 font-normal"
                        value={form.hiName}
                        onChange={(e) =>
                          setForm({ ...form, hiName: e.target.value })
                        }
                        placeholder="उदा. माडुगुला बादाम हलवा"
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      తెలుగు వివరణ (Telugu Description)
                      <textarea
                        rows={2}
                        className="mt-1 w-full rounded-xl border bg-white p-2.5 font-normal"
                        value={form.teDescription}
                        onChange={(e) =>
                          setForm({ ...form, teDescription: e.target.value })
                        }
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      हिन्दी विवरण (Hindi Description)
                      <textarea
                        rows={2}
                        className="mt-1 w-full rounded-xl border bg-white p-2.5 font-normal"
                        value={form.hiDescription}
                        onChange={(e) =>
                          setForm({ ...form, hiDescription: e.target.value })
                        }
                      />
                    </label>
                  </div>
                </details>
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  disabled={saving}
                  className="rounded-xl bg-emerald-800 px-5 py-3 font-bold text-white disabled:opacity-60"
                >
                  {saving
                    ? dict.common.saving
                    : editing !== null
                      ? dict.partner.saveChanges
                      : dict.partner.createProduct}
                </button>
                {editing !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setForm(blank);
                    }}
                    className="rounded-xl border px-5 py-3"
                  >
                    {dict.partner.cancelEdit}
                  </button>
                )}
              </div>
            </form>

            <div id="my-products" className="mb-3 flex items-end justify-between">
              <div>
                <h2 className="text-xl font-bold">{dict.partner.myProducts}</h2>
                <p className="text-sm text-stone-600">
                  {dict.partner.dashboardSubtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadProducts(token)}
                className="rounded-xl border px-4 py-2 text-sm font-semibold"
              >
                {dict.common.refresh}
              </button>
            </div>

            {products.length === 0 ? (
              <div className="rounded-2xl border bg-white p-8 text-center text-stone-600">
                No products created yet. Use the form above to add your first
                product.
              </div>
            ) : (
              <div className="space-y-3">
                {products.map((p) => {
                  const localized = getLocalizedProductContent(
                    { ...p, id: String(p.id) },
                    locale
                  );
                  return (
                    <article
                      key={String(p.id)}
                      className="flex flex-col gap-4 rounded-2xl border bg-white p-4 md:flex-row md:items-center md:p-5"
                    >
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-bold">{localized.name}</h3>
                          <span
                            className={`rounded-full px-3 py-1 text-xs ${
                              p.stock <= 0
                                ? "bg-red-100 text-red-800"
                                : p.is_active === false
                                  ? "bg-stone-200 text-stone-700"
                                  : "bg-green-100 text-green-800"
                            }`}
                          >
                            {p.stock <= 0
                              ? dict.partner.outOfStock
                              : p.is_active === false
                                ? dict.partner.hide
                                : dict.partner.liveProducts}
                          </span>
                          {p.approval_status && (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                p.approval_status === "approved"
                                  ? "bg-emerald-50 text-emerald-800"
                                  : p.approval_status === "pending_approval"
                                    ? "bg-amber-100 text-amber-900"
                                    : "bg-rose-100 text-rose-800"
                              }`}
                            >
                              {p.approval_status.replaceAll("_", " ")}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-stone-600">
                          {formatCurrency(Number(p.price))} · Stock: {p.stock} ·{" "}
                          {p.category || "Halwa"}
                          {p.min_order_qty && p.min_order_qty > 1
                            ? ` · Min qty: ${p.min_order_qty}`
                            : ""}
                          {Array.isArray(p.bulk_price_slabs) &&
                          p.bulk_price_slabs.length > 0
                            ? ` · ${p.bulk_price_slabs.length} bulk slab(s)`
                            : ""}
                          {p.sf_weight_grams ? ` · ${p.sf_weight_grams} g` : ""}
                          {p.sf_length_cm && p.sf_breadth_cm && p.sf_height_cm
                            ? ` · ${p.sf_length_cm}×${p.sf_breadth_cm}×${p.sf_height_cm} cm`
                            : ""}
                        </p>
                        {p.approval_notes && (
                          <p className="mt-1 text-xs font-medium text-amber-800">
                            Admin Note: {p.approval_notes}
                          </p>
                        )}
                        {localized.description && (
                          <p className="mt-2 text-sm text-stone-600">
                            {localized.description}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => edit(p)}
                          className="rounded-lg border px-3 py-2 text-sm"
                        >
                          {dict.partner.edit}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void patch(p, {
                              stock: Math.max(0, Number(p.stock) - 1),
                            })
                          }
                          disabled={p.stock <= 0}
                          className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40"
                        >
                          − Stock
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void patch(p, { stock: Number(p.stock) + 1 })
                          }
                          className="rounded-lg border px-3 py-2 text-sm"
                        >
                          + Stock
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void patch(p, { is_active: p.is_active === false })
                          }
                          className="rounded-lg bg-emerald-800 px-3 py-2 text-sm text-white"
                        >
                          {p.is_active === false
                            ? dict.partner.unhide
                            : dict.partner.hide}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            <section id="partner-orders" className="mt-10">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">
                    My Assigned Orders (Privacy-Protected Fulfilment)
                  </h2>
                  <p className="text-sm text-stone-600">
                    Isolated strictly to orders containing your products. Customer phone numbers and emails are protected by SWAMY FOODS.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadPartnerOrders(token, subordersOffset)}
                  className="rounded-xl border px-4 py-2 text-sm font-semibold"
                >
                  {dict.common.refresh}
                </button>
              </div>

              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs leading-5 text-emerald-950">
                <p className="font-bold">
                  SWAMY FOODS Customer Privacy &amp; Anti-Solicitation Policy ({SELLER_DATA_PROTECTION_POLICY_VERSION})
                </p>
                <p className="mt-1 text-emerald-900">
                  {fulfillmentMode === "platform_managed"
                    ? "Platform-managed Shiprocket shipping is active: pack items using the SWAMY FOODS Packing Slip below and mark Ready to Ship. Do not contact customers directly or include personal flyers/WhatsApp cards inside parcels."
                    : "Self-ship transition mode is active for unshipped orders without a platform shipment. Dispatch address is shown strictly for courier handover and automatically redacted after dispatch. Direct customer solicitation or off-platform ordering is prohibited."}
                </p>
              </div>

              {subordersMigrationPending ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                  Direct partner suborder fulfilment is ready in code and awaiting
                  database migration{" "}
                  <code className="font-mono">
                    20261126_direct_customer_partner_marketplace.sql
                  </code>
                  .
                </div>
              ) : suborders.length === 0 ? (
                <div className="rounded-2xl border bg-white p-8 text-center text-stone-600">
                  No direct customer orders for your products yet.
                </div>
              ) : (
                <div className="space-y-4">
                  {suborders.map((sub) => {
                    const draft = shippingDrafts[sub.id] || {
                      courier: sub.courier_name || "",
                      awb: sub.awb_code || "",
                      trackingUrl: sub.tracking_url || "",
                    };
                    const isUpdating = updatingSuborderId === sub.id;
                    const deliveryZone = [
                      sub.delivery?.city,
                      sub.delivery?.state,
                      sub.delivery?.pincode ? `PIN ${sub.delivery.pincode}` : "",
                    ]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <article
                        key={sub.id}
                        className="rounded-2xl border bg-white p-5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                              Order #{sub.order_id}
                            </p>
                            <p className="text-sm font-bold text-emerald-950">
                              Status:{" "}
                              <span className="capitalize">
                                {sub.fulfillment_status.replaceAll("_", " ")}
                              </span>{" "}
                              · Payment: {sub.payment_status || "paid"}
                            </p>
                            {sub.delivery && (
                              <div className="space-y-0.5 text-xs text-stone-600">
                                <p>
                                  Recipient:{" "}
                                  <span className="font-semibold text-stone-800">
                                    {sub.delivery.recipient_label || "SWAMY FOODS Customer"}
                                  </span>{" "}
                                  · Destination Zone: {deliveryZone || "Managed by SWAMY FOODS"}
                                </p>
                                {sub.delivery.transition_dispatch_address && (
                                  <p className="text-stone-700">
                                    Active Dispatch Address (Transition Only):{" "}
                                    <span className="font-medium">
                                      {sub.delivery.transition_dispatch_address}
                                    </span>
                                  </p>
                                )}
                                <p className="text-[11px] font-medium text-emerald-800">
                                  {sub.delivery.protected_contact || SELLER_PROTECTED_CONTACT_NOTICE}
                                  {sub.delivery.platform_shipment?.managed_by_platform &&
                                    ` · Platform Shiprocket Shipment${
                                      sub.delivery.platform_shipment.awb_code
                                        ? ` (AWB: ${sub.delivery.platform_shipment.awb_code})`
                                        : ""
                                    }`}
                                </p>
                                <p className="text-[11px] text-stone-500">
                                  {sub.delivery.support_channel}
                                </p>
                              </div>
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-2 text-right text-xs">
                            <div>
                              <p className="text-base font-black text-emerald-900">
                                Net Payable:{" "}
                                {formatCurrency(Number(sub.net_seller_payable || 0))}
                              </p>
                              <p className="text-stone-500">
                                Subtotal:{" "}
                                {formatCurrency(Number(sub.subtotal_amount || 0))} ·
                                Commission (
                                {Number(sub.commission_rate_pct || 0).toFixed(1)}%):{" "}
                                {formatCurrency(Number(sub.commission_amount || 0))}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setActivePackingSlip(
                                  buildSellerPackingSlip({
                                    id: sub.id,
                                    order_id: sub.order_id,
                                    seller_name: sub.seller_name ?? null,
                                    fulfillment_status: sub.fulfillment_status,
                                    items: sub.items || [],
                                    created_at: sub.created_at ?? null,
                                    delivery: sub.delivery ?? null,
                                  })
                                )
                              }
                              className="rounded-lg border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs font-bold text-stone-800 hover:bg-stone-100"
                            >
                              Print Packing Slip
                            </button>
                          </div>
                        </div>

                        {Array.isArray(sub.items) && sub.items.length > 0 && (
                          <ul className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-100 bg-stone-50 px-3 text-xs">
                            {sub.items.map((item, idx) => (
                              <li
                                key={`${sub.id}-${idx}`}
                                className="flex items-center justify-between py-2"
                              >
                                <span className="font-semibold text-stone-800">
                                  {item.name} × {item.quantity}
                                  {item.variant_label ? ` · ${item.variant_label}` : ""}
                                  {item.weight_grams ? ` (${item.weight_grams}g)` : ""}
                                  {item.applied_bulk_slab_label
                                    ? ` (${item.applied_bulk_slab_label})`
                                    : ""}
                                </span>
                                <span className="font-bold text-emerald-950">
                                  {formatCurrency(Number(item.line_subtotal || 0))}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {/* SELLER SHIPROCKET LIVE FULFILLMENT (PRIVACY-PROTECTED) */}
                        {(() => {
                          const ship = sub.shipment || null;
                          const shipStatus = String(ship?.status || "").toLowerCase();
                          const hasActiveShipment =
                            Boolean(ship?.shiprocket_shipment_id) &&
                            shipStatus !== "cancelled";
                          const isPaid =
                            String(sub.payment_status || "").toLowerCase() === "paid";
                          const isClosed = [
                            "delivered",
                            "cancelled",
                            "rejected",
                            "refunded",
                          ].includes(String(sub.fulfillment_status || "").toLowerCase());
                          const pkgDraft =
                            packageDrafts[sub.id] || getDefaultSellerPackageDraft(sub);
                          const inlineFeedback = shipmentFeedbackBySuborder[sub.id];
                          const isBusyForSub =
                            shipmentBusyKey !== null &&
                            shipmentBusyKey.startsWith(`${sub.id}:`);

                          return (
                            <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1 text-xs">
                                  <p className="font-bold text-emerald-950">
                                    Shiprocket Live Fulfillment
                                    {hasActiveShipment && ship?.status && (
                                      <span className="ml-2 rounded-md bg-emerald-900/10 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-900">
                                        {ship.status.replaceAll("_", " ")}
                                      </span>
                                    )}
                                  </p>
                                  {hasActiveShipment && ship ? (
                                    <>
                                      <p className="font-mono text-stone-700">
                                        Shipment: {ship.shiprocket_shipment_id || "—"} · AWB:{" "}
                                        {ship.awb_code || "Pending"} · Courier:{" "}
                                        {ship.courier_name || "Pending"}
                                      </p>
                                      {(ship.current_tracking_status ||
                                        ship.package_weight_grams) && (
                                        <p className="text-stone-600">
                                          {ship.current_tracking_status
                                            ? `Tracking: ${ship.current_tracking_status}`
                                            : ""}
                                          {ship.package_weight_grams
                                            ? `${ship.current_tracking_status ? " · " : ""}Package: ${ship.package_weight_grams}g`
                                            : ""}
                                          {ship.package_length_cm &&
                                          ship.package_breadth_cm &&
                                          ship.package_height_cm
                                            ? ` (${ship.package_length_cm}×${ship.package_breadth_cm}×${ship.package_height_cm} cm)`
                                            : ""}
                                        </p>
                                      )}
                                    </>
                                  ) : (
                                    <p className="text-stone-600">
                                      Confirm package weight and dimensions below to create your Shiprocket shipment. Customer phone, email, and street address remain protected on the server.
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  {!hasActiveShipment && !isClosed && (
                                    <button
                                      type="button"
                                      disabled={shipmentBusyKey !== null || !isPaid}
                                      title={
                                        !isPaid
                                          ? "Order payment must be verified as PAID before creating a shipment."
                                          : undefined
                                      }
                                      onClick={() =>
                                        void runPartnerShipmentAction(sub, "create_shipment")
                                      }
                                      className="rounded-lg bg-emerald-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-950 disabled:opacity-50"
                                    >
                                      {shipmentBusyKey === `${sub.id}:create_shipment`
                                        ? "Creating Shipment..."
                                        : "Create Shipment"}
                                    </button>
                                  )}
                                  {hasActiveShipment && !ship?.awb_code && (
                                    <button
                                      type="button"
                                      disabled={shipmentBusyKey !== null}
                                      onClick={() =>
                                        void runPartnerShipmentAction(sub, "assign_awb")
                                      }
                                      className="rounded-lg bg-emerald-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-950 disabled:opacity-50"
                                    >
                                      {shipmentBusyKey === `${sub.id}:assign_awb`
                                        ? "Assigning AWB..."
                                        : "Assign AWB"}
                                    </button>
                                  )}
                                  {hasActiveShipment &&
                                    ship?.awb_code &&
                                    !ship?.label_available && (
                                      <button
                                        type="button"
                                        disabled={shipmentBusyKey !== null}
                                        onClick={() =>
                                          void runPartnerShipmentAction(
                                            sub,
                                            "generate_label"
                                          )
                                        }
                                        className="rounded-lg border border-emerald-900 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
                                      >
                                        {shipmentBusyKey === `${sub.id}:generate_label`
                                          ? "Generating Label..."
                                          : "Generate Label PDF"}
                                      </button>
                                    )}
                                  {hasActiveShipment && ship?.label_available && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={shipmentBusyKey !== null}
                                        onClick={() =>
                                          void openPartnerShippingLabel(sub, "download")
                                        }
                                        className="rounded-lg bg-emerald-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-950 disabled:opacity-50"
                                      >
                                        {shipmentBusyKey === `${sub.id}:label:download`
                                          ? "Downloading..."
                                          : "Download Shipping Label PDF"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={shipmentBusyKey !== null}
                                        onClick={() =>
                                          void openPartnerShippingLabel(sub, "print")
                                        }
                                        className="rounded-lg border border-emerald-900 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
                                      >
                                        {shipmentBusyKey === `${sub.id}:label:print`
                                          ? "Preparing Print..."
                                          : "Print Shipping Label"}
                                      </button>
                                    </>
                                  )}
                                  {hasActiveShipment && ship?.awb_code && (
                                    <button
                                      type="button"
                                      disabled={shipmentBusyKey !== null}
                                      onClick={() =>
                                        void runPartnerShipmentAction(sub, "sync_tracking")
                                      }
                                      className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-800 hover:bg-stone-50 disabled:opacity-50"
                                    >
                                      {shipmentBusyKey === `${sub.id}:sync_tracking`
                                        ? "Syncing..."
                                        : "Sync Tracking"}
                                    </button>
                                  )}
                                </div>
                              </div>

                              {!hasActiveShipment && !isClosed && (
                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                  <label className="text-[11px] text-stone-700">
                                    <span className="block font-semibold">Weight (g)</span>
                                    <input
                                      type="number"
                                      min={50}
                                      max={100000}
                                      disabled={isBusyForSub}
                                      value={pkgDraft.weightGrams}
                                      onChange={(e) =>
                                        setPackageDrafts((prev) => ({
                                          ...prev,
                                          [sub.id]: {
                                            ...pkgDraft,
                                            weightGrams: e.target.value,
                                          },
                                        }))
                                      }
                                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                  </label>
                                  <label className="text-[11px] text-stone-700">
                                    <span className="block font-semibold">Length (cm)</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={200}
                                      disabled={isBusyForSub}
                                      value={pkgDraft.lengthCm}
                                      onChange={(e) =>
                                        setPackageDrafts((prev) => ({
                                          ...prev,
                                          [sub.id]: {
                                            ...pkgDraft,
                                            lengthCm: e.target.value,
                                          },
                                        }))
                                      }
                                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                  </label>
                                  <label className="text-[11px] text-stone-700">
                                    <span className="block font-semibold">Breadth (cm)</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={200}
                                      disabled={isBusyForSub}
                                      value={pkgDraft.breadthCm}
                                      onChange={(e) =>
                                        setPackageDrafts((prev) => ({
                                          ...prev,
                                          [sub.id]: {
                                            ...pkgDraft,
                                            breadthCm: e.target.value,
                                          },
                                        }))
                                      }
                                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                  </label>
                                  <label className="text-[11px] text-stone-700">
                                    <span className="block font-semibold">Height (cm)</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={200}
                                      disabled={isBusyForSub}
                                      value={pkgDraft.heightCm}
                                      onChange={(e) =>
                                        setPackageDrafts((prev) => ({
                                          ...prev,
                                          [sub.id]: {
                                            ...pkgDraft,
                                            heightCm: e.target.value,
                                          },
                                        }))
                                      }
                                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                  </label>
                                </div>
                              )}

                              {!isPaid && !hasActiveShipment && !isClosed && (
                                <p className="text-[11px] font-medium text-amber-800">
                                  Shipment creation will unlock once customer payment is verified as PAID.
                                </p>
                              )}

                              {inlineFeedback && (
                                <div
                                  role={inlineFeedback.type === "error" ? "alert" : "status"}
                                  className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs font-semibold ${
                                    inlineFeedback.type === "error"
                                      ? "border-red-300 bg-red-50 text-red-800"
                                      : "border-emerald-300 bg-emerald-100/70 text-emerald-950"
                                  }`}
                                >
                                  <div className="space-y-0.5 break-words">
                                    {inlineFeedback.type === "error" &&
                                      (inlineFeedback.category || inlineFeedback.field) && (
                                        <p className="text-[11px] font-black uppercase tracking-wide opacity-85">
                                          {inlineFeedback.category
                                            ? inlineFeedback.category.replaceAll("_", " ")
                                            : "Error"}
                                          {inlineFeedback.field
                                            ? ` · ${inlineFeedback.field.replaceAll("_", " ")}`
                                            : ""}
                                        </p>
                                      )}
                                    <p>{inlineFeedback.text}</p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShipmentFeedbackBySuborder((prev) => {
                                        const next = { ...prev };
                                        delete next[sub.id];
                                        return next;
                                      })
                                    }
                                    className="shrink-0 underline opacity-80 hover:opacity-100"
                                  >
                                    Dismiss
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {sub.fulfillment_status !== "delivered" &&
                          sub.fulfillment_status !== "cancelled" && (
                            <div className="mt-4 space-y-3 border-t border-stone-100 pt-3">
                              <div className="grid gap-2 md:grid-cols-3">
                                <input
                                  type="text"
                                  placeholder="Courier name (e.g. Delhivery)"
                                  value={draft.courier}
                                  onChange={(e) =>
                                    setShippingDrafts((prev) => ({
                                      ...prev,
                                      [sub.id]: { ...draft, courier: e.target.value },
                                    }))
                                  }
                                  className="rounded-lg border px-3 py-2 text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="AWB / Tracking number (required for Shipped)"
                                  value={draft.awb}
                                  onChange={(e) =>
                                    setShippingDrafts((prev) => ({
                                      ...prev,
                                      [sub.id]: { ...draft, awb: e.target.value },
                                    }))
                                  }
                                  className="rounded-lg border px-3 py-2 text-xs"
                                />
                                <input
                                  type="url"
                                  placeholder="Tracking URL (optional https://...)"
                                  value={draft.trackingUrl}
                                  onChange={(e) =>
                                    setShippingDrafts((prev) => ({
                                      ...prev,
                                      [sub.id]: {
                                        ...draft,
                                        trackingUrl: e.target.value,
                                      },
                                    }))
                                  }
                                  className="rounded-lg border px-3 py-2 text-xs"
                                />
                              </div>

                              <div className="flex flex-wrap gap-2">
                                {(sub.fulfillment_status === "pending_acceptance" ||
                                  sub.acceptance_status === "pending_acceptance") && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void updateSuborderStatus(sub, "accepted")
                                    }
                                    className="rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                                  >
                                    Accept Order
                                  </button>
                                )}
                                {["confirmed", "accepted"].includes(
                                  sub.fulfillment_status
                                ) && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void updateSuborderStatus(sub, "preparing")
                                    }
                                    className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
                                  >
                                    Mark Preparing
                                  </button>
                                )}
                                {["confirmed", "accepted", "preparing", "processing"].includes(
                                  sub.fulfillment_status
                                ) && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void updateSuborderStatus(sub, "packed")
                                    }
                                    className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
                                  >
                                    Mark Packed
                                  </button>
                                )}
                                {["confirmed", "accepted", "preparing", "processing", "packed"].includes(
                                  sub.fulfillment_status
                                ) && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void updateSuborderStatus(
                                        sub,
                                        "ready_to_ship"
                                      )
                                    }
                                    className="rounded-lg border border-emerald-800 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
                                  >
                                    Ready to Ship
                                  </button>
                                )}
                                {["preparing", "processing", "packed", "ready_to_ship"].includes(
                                  sub.fulfillment_status
                                ) && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void updateSuborderStatus(sub, "shipped")
                                    }
                                    className="rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                                  >
                                    Mark Shipped
                                  </button>
                                )}
                                {["shipped", "out_for_delivery"].includes(
                                  sub.fulfillment_status
                                ) && (
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() =>
                                      void updateSuborderStatus(sub, "delivered")
                                    }
                                    className="rounded-lg bg-emerald-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-950 disabled:opacity-50"
                                  >
                                    Mark Delivered
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                      </article>
                    );
                  })}

                  {(subordersOffset > 0 || subordersHasMore) && (
                    <div className="flex items-center justify-between rounded-xl border bg-white px-4 py-3 text-xs">
                      <span className="text-stone-600">
                        Showing orders {subordersOffset + 1}–{subordersOffset + suborders.length}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={subordersOffset === 0}
                          onClick={() =>
                            void loadPartnerOrders(
                              token,
                              Math.max(0, subordersOffset - SELLER_DEFAULT_PAGE_LIMIT)
                            )
                          }
                          className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={!subordersHasMore}
                          onClick={() =>
                            void loadPartnerOrders(
                              token,
                              subordersOffset + SELLER_DEFAULT_PAGE_LIMIT
                            )
                          }
                          className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Privacy-Protected Printable Seller Packing Slip Modal (Zero Customer Phone/Email) */}
            {activePackingSlip && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="SWAMY FOODS Seller Packing Slip"
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:static print:bg-white print:p-0"
              >
                <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl print:max-h-none print:shadow-none">
                  <div className="flex items-start justify-between border-b border-stone-200 pb-4">
                    <div>
                      <p className="text-xs font-extrabold uppercase tracking-widest text-emerald-800">
                        {activePackingSlip.brand_name} · Official Packing Slip
                      </p>
                      <h3 className="mt-1 text-xl font-black text-stone-900">
                        Order #{activePackingSlip.order_reference}
                      </h3>
                      <p className="text-xs text-stone-500">
                        Suborder Ref: {activePackingSlip.suborder_reference} · Status:{" "}
                        {activePackingSlip.fulfillment_status.replaceAll("_", " ")}
                      </p>
                    </div>
                    <div className="flex gap-2 print:hidden">
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900"
                      >
                        Print Slip
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivePackingSlip(null)}
                        className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-50"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 rounded-xl bg-stone-50 p-4 text-xs sm:grid-cols-2">
                    <div>
                      <p className="font-bold uppercase tracking-wider text-stone-500">
                        Fulfilling Partner
                      </p>
                      <p className="mt-1 font-semibold text-stone-900">
                        {activePackingSlip.seller_business_name}
                      </p>
                    </div>
                    <div>
                      <p className="font-bold uppercase tracking-wider text-stone-500">
                        Destination Zone
                      </p>
                      <p className="mt-1 font-semibold text-stone-900">
                        {activePackingSlip.recipient_label}
                      </p>
                      <p className="text-stone-600">{activePackingSlip.delivery_zone}</p>
                      {activePackingSlip.transition_dispatch_address && (
                        <p className="mt-1 text-stone-700">
                          {activePackingSlip.transition_dispatch_address}
                        </p>
                      )}
                    </div>
                  </div>

                  <table className="mt-4 w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 text-stone-500">
                        <th className="py-2 pr-3">Product</th>
                        <th className="py-2 pr-3">Variant / Weight</th>
                        <th className="py-2 pr-3">Packaging</th>
                        <th className="py-2 text-right">Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {activePackingSlip.items.map((item, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 pr-3 font-semibold text-stone-900">
                            {item.name}
                          </td>
                          <td className="py-2.5 pr-3 text-stone-600">
                            {item.variant_or_weight}
                          </td>
                          <td className="py-2.5 pr-3 text-stone-600">
                            {item.packaging_type}
                          </td>
                          <td className="py-2.5 text-right font-bold text-stone-900">
                            {item.quantity}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <p className="mt-3 text-right text-xs font-bold text-emerald-900">
                    Total Units to Pack: {activePackingSlip.total_units}
                  </p>

                  <div className="mt-4 rounded-xl border border-stone-200 p-3 text-xs">
                    <p className="font-bold text-stone-800">Packing Instructions</p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-stone-600">
                      {activePackingSlip.packing_instructions.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                  </div>

                  <p className="mt-4 border-t border-stone-200 pt-3 text-[11px] font-medium text-emerald-900">
                    {activePackingSlip.privacy_footer}
                  </p>
                </div>
              </div>
            )}

            <section id="rewards-wallet" className="mt-8">
              <ReferralRewardsPanel mode="business_partner" />
            </section>

            {message && (
              <p
                role="status"
                className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"
              >
                {message}
              </p>
            )}
          </>
        )}
      </section>
    </main>
  );
}
