/**
 * SWAMY FOODS — Shared Server-Side Shiprocket Fulfillment Helpers & Seller Privacy Isolation
 *
 * Centralizes:
 * - Accurate `orders` column extraction (`customer_address`, `customer_city`, `customer_state`,
 *   `customer_pincode`, `destination_pincode` with legacy fallbacks).
 * - Order payment & fulfillment eligibility checks (never trusts client-supplied payment status).
 * - Package weight & dimensions validation & item subtotal calculation.
 * - Multi-seller per-suborder shipment persistence helpers (`sf_shipments` + `orders.shipping_details.seller_shipments`).
 * - Strict allowlist serialization for Seller shipment responses (ZERO customer mobile, email,
 *   private street address, user_id, or Razorpay payment identifiers).
 * - In-flight mutex locking for duplicate-shipment prevention.
 */

import {
  isValidShiprocketEmail,
  isValidShiprocketIndianPhone,
  normalizeShiprocketIndianPhone,
  normalizeShiprocketIndianState,
  sanitizeShiprocketLabelUrl,
  sanitizeShiprocketText,
  type ShiprocketFulfillmentError,
} from "./shiprocket";
import {
  findForbiddenSellerPayloadKeys,
  type SellerSafeShipmentSummary,
} from "./customer-privacy";

export type ShipmentErrorCategory =
  | "validation"
  | "authentication"
  | "pickup_location"
  | "shiprocket_api"
  | "database"
  | "duplicate"
  | "network_timeout";

export type StructuredShipmentErrorPayload = {
  success: false;
  error: string;
  error_code: string;
  category: ShipmentErrorCategory;
  field: string | null;
  field_errors?: Record<string, string[]>;
};

export function buildStructuredShipmentError(params: {
  error: string;
  errorCode: string;
  category: ShipmentErrorCategory;
  field?: string | null;
  fieldErrors?: Record<string, string[]>;
}): StructuredShipmentErrorPayload {
  return {
    success: false,
    error: params.error,
    error_code: params.errorCode,
    category: params.category,
    field: params.field ?? null,
    ...(params.fieldErrors && Object.keys(params.fieldErrors).length > 0
      ? { field_errors: params.fieldErrors }
      : {}),
  };
}

const SELLER_REDACTED_FIELD_KEYS = new Set([
  "billing_phone",
  "billing_email",
  "billing_address",
  "billing_address_2",
  "billing_customer_name",
  "billing_last_name",
  "shipping_phone",
  "shipping_email",
  "shipping_address",
  "shipping_address_2",
  "customer_mobile",
  "customer_phone",
  "customer_email",
  "customer_address",
  "phone",
  "email",
  "address",
]);

/**
 * Redacts customer PII (emails, phone numbers, and private billing address fields) from
 * upstream Shiprocket error payloads before returning them to a Seller browser.
 */
export function sanitizeErrorTextForSeller(raw: string): string {
  return String(raw || "")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[protected]")
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, "[protected]")
    .replace(/\b\d{10,12}\b/g, "[protected]")
    .slice(0, 320);
}

/**
 * Converts a `ShiprocketFulfillmentError` into a consistent HTTP status + structured JSON payload.
 * When `forSeller: true`, strips customer PII fields so sellers never see customer mobile/email/address.
 */
export function mapShiprocketErrorToHttpResponse(
  err: ShiprocketFulfillmentError,
  options?: { forSeller?: boolean }
): { httpStatus: number; body: StructuredShipmentErrorPayload } {
  const forSeller = options?.forSeller === true;

  let httpStatus = 502;
  let category: ShipmentErrorCategory = err.category || "shiprocket_api";
  let errorCode = err.errorCode || "SHIPROCKET_API_ERROR";
  let field: string | null = err.field ?? null;
  let message = err.error || "Shiprocket shipment request failed.";
  let fieldErrors = err.fieldErrors ? { ...err.fieldErrors } : undefined;

  if (err.status === "unconfigured") {
    httpStatus = 503;
    category = "shiprocket_api";
    errorCode = "SHIPROCKET_UNCONFIGURED";
  } else if (err.status === "auth_error" || category === "authentication") {
    httpStatus = 502;
    category = "authentication";
    errorCode = "SHIPROCKET_AUTH_FAILED";
    field = null;
  } else if (err.status === "timeout" || category === "network_timeout") {
    httpStatus = 504;
    category = "network_timeout";
    errorCode = "SHIPROCKET_NETWORK_TIMEOUT";
  } else if (category === "pickup_location") {
    httpStatus = 422;
    errorCode =
      errorCode === "SHIPROCKET_PICKUP_LOCATION_MISMATCH"
        ? "SHIPROCKET_PICKUP_LOCATION_MISMATCH"
        : "SHIPROCKET_PICKUP_LOCATION_INVALID";
    field = field || "pickup_location";
  } else if (
    err.httpStatus === 422 ||
    errorCode === "SHIPROCKET_VALIDATION_FAILED" ||
    errorCode === "SHIPROCKET_VALIDATION_ERROR"
  ) {
    httpStatus = 422;
    category = "validation";
    errorCode = "SHIPROCKET_VALIDATION_FAILED";
  } else if (category === "validation") {
    httpStatus = 400;
  }

  if (forSeller) {
    const involvesCustomerPiiField =
      (field && SELLER_REDACTED_FIELD_KEYS.has(field.toLowerCase())) ||
      (fieldErrors &&
        Object.keys(fieldErrors).some((k) =>
          SELLER_REDACTED_FIELD_KEYS.has(k.toLowerCase())
        ));

    if (involvesCustomerPiiField) {
      field = "delivery_details";
      fieldErrors = undefined;
      message =
        "Order delivery details could not be validated by Shiprocket. Customer contact details remain protected; please contact SWAMY FOODS Support with this Order ID.";
    } else {
      message = sanitizeErrorTextForSeller(message);
      if (fieldErrors) {
        const cleanedMap: Record<string, string[]> = {};
        for (const [k, vals] of Object.entries(fieldErrors)) {
          if (!SELLER_REDACTED_FIELD_KEYS.has(k.toLowerCase())) {
            cleanedMap[k] = vals.map((v) => sanitizeErrorTextForSeller(v));
          }
        }
        fieldErrors =
          Object.keys(cleanedMap).length > 0 ? cleanedMap : undefined;
      }
    }
  }

  return {
    httpStatus,
    body: buildStructuredShipmentError({
      error: message,
      errorCode,
      category,
      field,
      fieldErrors,
    }),
  };
}

/**
 * Generates a clean Shiprocket channel `order_id` (<= 50 chars, strictly alphanumeric/hyphen,
 * NEVER ending in a trailing hyphen like `SF-b0ce67cb-0a0f-4e59-b124-`).
 */
export function buildShiprocketChannelOrderId(params: {
  orderId: string;
  suborderId?: string | null;
  isSingleSellerOrder?: boolean;
  isRecreate?: boolean;
}): string {
  const cleanOrder = String(params.orderId || "")
    .trim()
    .replace(/[^A-Za-z0-9-]/g, "");
  const recreateTag = params.isRecreate
    ? `-R${String(Date.now()).slice(-4)}`
    : "";

  if (!params.suborderId || params.isSingleSellerOrder !== false) {
    const base = `SF-${cleanOrder}`.slice(0, 50 - recreateTag.length).replace(/-+$/g, "");
    return `${base}${recreateTag}`;
  }

  const subSuffix = String(params.suborderId)
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 6)
    .toUpperCase();
  const maxOrderLen = Math.max(8, 50 - 3 - subSuffix.length - 2 - recreateTag.length);
  const orderPart = cleanOrder.slice(0, maxOrderLen).replace(/-+$/g, "");
  return `SF-${orderPart}-S${subSuffix}${recreateTag}`;
}

const IN_FLIGHT_TTL_MS = 45_000;
const inFlightShipmentOps = new Map<string, number>();

export function acquireShipmentInFlightLock(key: string): boolean {
  const now = Date.now();
  for (const [existingKey, startedAt] of inFlightShipmentOps.entries()) {
    if (now - startedAt > IN_FLIGHT_TTL_MS) {
      inFlightShipmentOps.delete(existingKey);
    }
  }
  if (inFlightShipmentOps.has(key)) {
    return false;
  }
  inFlightShipmentOps.set(key, now);
  return true;
}

export function releaseShipmentInFlightLock(key: string): void {
  inFlightShipmentOps.delete(key);
}

export function resetShipmentInFlightLocksForTests(): void {
  inFlightShipmentOps.clear();
}

export type ExtractedOrderDelivery = {
  customerName: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
};

/**
 * Extracts customer delivery details strictly on the server from a Supabase `orders` row.
 * Handles both current production columns (`customer_address`, `customer_city`, `customer_state`,
 * `customer_pincode`, `destination_pincode`) and legacy fallback keys (`address`, `city`, `state`, `pincode`).
 */
export function extractOrderDeliveryDetails(
  order: Record<string, unknown>
): ExtractedOrderDelivery {
  const shippingDetails =
    order.shipping_details && typeof order.shipping_details === "object"
      ? (order.shipping_details as Record<string, unknown>)
      : {};

  const customerName =
    sanitizeShiprocketText(order.customer_name || "Customer", 100) || "Customer";
  const address = sanitizeShiprocketText(
    order.customer_address ??
      order.address ??
      order.shipping_address ??
      order.delivery_address ??
      shippingDetails.address ??
      "",
    380
  );
  const city = sanitizeShiprocketText(
    order.customer_city ?? order.city ?? shippingDetails.city ?? "",
    30
  );
  const state = normalizeShiprocketIndianState(
    order.customer_state ?? order.state ?? shippingDetails.state ?? ""
  );
  const rawPincode = String(
    order.destination_pincode ??
      order.customer_pincode ??
      order.pincode ??
      shippingDetails.destination_pincode ??
      ""
  ).trim();
  const pincode = rawPincode.replace(/\D/g, "").slice(0, 6);
  const phone = normalizeShiprocketIndianPhone(
    order.customer_mobile ?? order.customer_phone ?? order.mobile ?? ""
  );
  const email = isValidShiprocketEmail(order.customer_email)
    ? String(order.customer_email).trim()
    : "orders@swamyfoods.co.in";

  return {
    customerName,
    address,
    city,
    state,
    pincode,
    phone,
    email,
  };
}

export type ShipmentValidationFailure = {
  ok: false;
  error: string;
  errorCode: string;
  category: "validation";
  field: string;
  httpStatus?: 400 | 409;
};

export function validateOrderDeliveryForShiprocket(
  delivery: ExtractedOrderDelivery
): { ok: true } | ShipmentValidationFailure {
  if (!delivery.address || delivery.address.length < 3) {
    return {
      ok: false,
      errorCode: "VALIDATION_INVALID_ADDRESS",
      category: "validation",
      field: "address",
      error:
        "Shipment cannot be created: customer delivery address is missing or too short (minimum 3 characters).",
    };
  }
  if (!delivery.city) {
    return {
      ok: false,
      errorCode: "VALIDATION_INVALID_CITY",
      category: "validation",
      field: "city",
      error: "Shipment cannot be created: delivery city is missing.",
    };
  }
  if (!delivery.state) {
    return {
      ok: false,
      errorCode: "VALIDATION_INVALID_STATE",
      category: "validation",
      field: "state",
      error: "Shipment cannot be created: delivery state is missing.",
    };
  }
  if (!/^[1-9][0-9]{5}$/.test(delivery.pincode)) {
    return {
      ok: false,
      errorCode: "VALIDATION_INVALID_PINCODE",
      category: "validation",
      field: "pincode",
      error:
        "Shipment cannot be created: delivery PIN code is missing or invalid (must be a 6-digit Indian PIN code).",
    };
  }
  if (!isValidShiprocketIndianPhone(delivery.phone)) {
    return {
      ok: false,
      errorCode: "VALIDATION_INVALID_PHONE",
      category: "validation",
      field: "phone",
      error:
        "Shipment cannot be created: customer mobile number is missing or invalid (must be a 10-digit Indian mobile number starting with 6-9).",
    };
  }
  return { ok: true };
}

const PAID_PAYMENT_STATUSES = new Set(["paid", "captured", "succeeded"]);
const BLOCKED_SHIPMENT_ORDER_STATUSES = new Set([
  "cancelled",
  "delivered",
  "refunded",
  "returned",
  "rto_delivered",
  "rejected",
]);

/**
 * Server-side eligibility gate for shipment creation.
 * Never trusts client-provided payment status or order status.
 */
export function verifyOrderEligibleForShipment(params: {
  orderPaymentStatus: unknown;
  orderStatus: unknown;
  paymentMethod?: unknown;
  suborderPaymentStatus?: unknown;
  suborderFulfillmentStatus?: unknown;
}):
  | { ok: true }
  | {
      ok: false;
      error: string;
      errorCode: string;
      category: "validation";
      field: "payment_status" | "order_status";
      httpStatus: 400 | 409;
    } {
  const orderPay = String(params.orderPaymentStatus ?? "").trim().toLowerCase();
  const subPay = String(params.suborderPaymentStatus ?? "").trim().toLowerCase();
  const method = String(params.paymentMethod ?? "prepaid").trim().toLowerCase();

  const isCod = method === "cod" || method === "cash_on_delivery";
  if (!isCod) {
    const paymentVerified =
      PAID_PAYMENT_STATUSES.has(orderPay) ||
      (!orderPay && PAID_PAYMENT_STATUSES.has(subPay));
    if (!paymentVerified) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "ORDER_PAYMENT_NOT_VERIFIED",
        category: "validation",
        field: "payment_status",
        error: `Shipment cannot be created until customer payment is verified as PAID (current payment status: "${orderPay || "unknown"}").`,
      };
    }
  }

  const normalizedOrderStatus = String(params.orderStatus ?? "").trim().toLowerCase();
  if (BLOCKED_SHIPMENT_ORDER_STATUSES.has(normalizedOrderStatus)) {
    return {
      ok: false,
      httpStatus: 409,
      errorCode: "ORDER_STATUS_NOT_ELIGIBLE",
      category: "validation",
      field: "order_status",
      error: `Shipment cannot be created for an order with status "${normalizedOrderStatus}".`,
    };
  }

  const normalizedSubStatus = String(params.suborderFulfillmentStatus ?? "")
    .trim()
    .toLowerCase();
  if (normalizedSubStatus && BLOCKED_SHIPMENT_ORDER_STATUSES.has(normalizedSubStatus)) {
    return {
      ok: false,
      httpStatus: 409,
      errorCode: "ORDER_STATUS_NOT_ELIGIBLE",
      category: "validation",
      field: "order_status",
      error: `Shipment cannot be created for a suborder with status "${normalizedSubStatus}".`,
    };
  }

  return { ok: true };
}

export type PackageMetricsInput = {
  weightGrams?: unknown;
  weightKg?: unknown;
  lengthCm?: unknown;
  breadthCm?: unknown;
  heightCm?: unknown;
};

export type ValidatedPackageMetrics = {
  weightGrams: number;
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
};

/**
 * Validates and resolves parcel weight & dimensions from explicit confirmed inputs
 * or stored order/suborder metadata. Enforces safe Shiprocket courier bounds.
 */
export function resolveAndValidatePackageMetrics(params: {
  overrides?: PackageMetricsInput | null;
  fallbackWeightGrams?: number | null;
  fallbackDimensions?: Record<string, unknown> | null;
  items?: Array<Record<string, unknown>>;
}): { ok: true; metrics: ValidatedPackageMetrics } | ShipmentValidationFailure {
  const ov = params.overrides || {};
  const fbDims = params.fallbackDimensions || {};

  // Compute item weight sum as fallback (e.g. 250g halwa + 100g standard pack)
  let itemsWeightGrams = 0;
  if (Array.isArray(params.items)) {
    for (const item of params.items) {
      const qty = Math.max(1, Math.floor(Number(item.quantity || 1)));
      const lineW = Number(item.line_weight_grams || 0);
      const unitW = Number(item.weight_grams ?? item.sf_weight_grams ?? 0);
      if (Number.isFinite(lineW) && lineW > 0) {
        itemsWeightGrams += lineW;
      } else if (Number.isFinite(unitW) && unitW > 0) {
        itemsWeightGrams += unitW * qty;
      } else {
        // Parse weight from name like "Madugula Normal Halwa — 250g"
        const match = String(item.name || "").match(
          /(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|gram|grams)\b/i
        );
        if (match) {
          const val = Number(match[1]);
          const unit = match[2].toLowerCase();
          if (Number.isFinite(val) && val > 0) {
            itemsWeightGrams += (unit.startsWith("k") ? val * 1000 : val) * qty;
          }
        }
      }
    }
  }

  let weightGrams: number;
  if (
    ov.weightGrams !== undefined &&
    ov.weightGrams !== null &&
    String(ov.weightGrams).trim() !== ""
  ) {
    weightGrams = Number(ov.weightGrams);
  } else if (
    ov.weightKg !== undefined &&
    ov.weightKg !== null &&
    String(ov.weightKg).trim() !== ""
  ) {
    weightGrams = Number(ov.weightKg) * 1000;
  } else if (
    params.fallbackWeightGrams &&
    Number.isFinite(params.fallbackWeightGrams) &&
    params.fallbackWeightGrams > 0
  ) {
    weightGrams = Number(params.fallbackWeightGrams);
  } else if (itemsWeightGrams > 0) {
    // Include 100g standard protective packaging weight when only net item weight is known
    weightGrams = Math.round(itemsWeightGrams + 100);
  } else {
    weightGrams = 500;
  }

  if (!Number.isFinite(weightGrams) || weightGrams < 50 || weightGrams > 100_000) {
    return {
      ok: false,
      errorCode: "VALIDATION_INVALID_WEIGHT",
      category: "validation",
      field: "weight",
      error:
        "Shipment cannot be created: package weight must be between 50g (0.05 kg) and 100,000g (100 kg).",
    };
  }

  const parseDim = (
    overrideVal: unknown,
    fallbackVal: unknown,
    defaultVal: number,
    label: "length" | "breadth" | "height"
  ): { ok: true; value: number } | ShipmentValidationFailure => {
    const raw =
      overrideVal !== undefined &&
      overrideVal !== null &&
      String(overrideVal).trim() !== ""
        ? Number(overrideVal)
        : fallbackVal !== undefined &&
            fallbackVal !== null &&
            String(fallbackVal).trim() !== ""
          ? Number(fallbackVal)
          : defaultVal;

    if (!Number.isFinite(raw) || raw < 1 || raw > 200) {
      return {
        ok: false,
        errorCode: "VALIDATION_INVALID_DIMENSIONS",
        category: "validation",
        field: label,
        error: `Shipment cannot be created: package ${label} must be between 1 cm and 200 cm.`,
      };
    }
    return { ok: true, value: Number(raw.toFixed(2)) };
  };

  const l = parseDim(
    ov.lengthCm,
    fbDims.lengthCm ?? fbDims.length_cm,
    20,
    "length"
  );
  if (!l.ok) return l;

  const b = parseDim(
    ov.breadthCm,
    fbDims.breadthCm ?? fbDims.breadth_cm,
    15,
    "breadth"
  );
  if (!b.ok) return b;

  const h = parseDim(
    ov.heightCm,
    fbDims.heightCm ?? fbDims.height_cm,
    10,
    "height"
  );
  if (!h.ok) return h;

  const roundedGrams = Math.max(100, Math.round(weightGrams));
  return {
    ok: true,
    metrics: {
      weightGrams: roundedGrams,
      weightKg: Number(Math.max(0.1, roundedGrams / 1000).toFixed(3)),
      lengthCm: l.value,
      breadthCm: b.value,
      heightCm: h.value,
    },
  };
}

/**
 * Normalizes order or suborder items for Shiprocket `/orders/create/adhoc`:
 * - Guarantees unique sanitized `sku` values across line items (prevents Shiprocket 422 on multi-variant carts).
 * - Cleans em-dashes and control characters in item names.
 * - Computes exact `sub_total = sum(units * selling_price)` so Shiprocket never rejects mismatched totals.
 */
export function buildShiprocketOrderItemsAndSubtotal(
  rawItems: Array<Record<string, unknown>>
): {
  items: Array<{
    name: string;
    sku: string;
    units: number;
    selling_price: number;
  }>;
  itemsSubtotal: number;
} {
  const usedSkus = new Set<string>();
  const items = rawItems.map((item, idx) => {
    const units = Math.max(1, Math.floor(Number(item.quantity || 1)));
    const sellingPrice = Math.max(
      1,
      Number(Number(item.unit_price ?? item.price ?? 1).toFixed(2))
    );
    const rawSkuSource = String(
      item.sku || item.variant_id || item.product_id || item.id || `SKU-${idx + 1}`
    )
      .trim()
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 48);
    const baseSku = rawSkuSource || `SKU-${idx + 1}`;
    let uniqueSku = baseSku;
    let suffix = 2;
    while (usedSkus.has(uniqueSku.toLowerCase())) {
      uniqueSku = `${baseSku.slice(0, 42)}-${suffix}`;
      suffix += 1;
    }
    usedSkus.add(uniqueSku.toLowerCase());

    const nameSource =
      sanitizeShiprocketText(item.name || `Item ${idx + 1}`, 120) ||
      `Item ${idx + 1}`;
    return {
      name: nameSource,
      sku: uniqueSku,
      units,
      selling_price: sellingPrice,
    };
  });

  const itemsSubtotal = Number(
    items
      .reduce((sum, it) => sum + it.selling_price * it.units, 0)
      .toFixed(2)
  );

  return {
    items,
    itemsSubtotal: Math.max(1, itemsSubtotal),
  };
}

export type ShippingSchemaStatus = {
  sfShipmentsTable: boolean;
  ordersShippingDetailsColumn: boolean;
  ready: boolean;
  missingItems: string[];
  message: string;
};

export function buildShippingSchemaStatus(params: {
  sfShipmentsTable: boolean;
  ordersShippingDetailsColumn: boolean;
}): ShippingSchemaStatus {
  const missingItems: string[] = [];
  if (!params.sfShipmentsTable) {
    missingItems.push("public.sf_shipments table");
  }
  if (!params.ordersShippingDetailsColumn) {
    missingItems.push("public.orders.shipping_details column");
  }
  const ready = missingItems.length === 0;
  const message = ready
    ? "Shipping database schema is installed and ready (public.sf_shipments and public.orders.shipping_details)."
    : `Database shipping schema is not installed yet (missing ${missingItems.join(" and ")}). Apply the pending SQL migrations before creating new Shiprocket shipments.`;

  return {
    sfShipmentsTable: params.sfShipmentsTable,
    ordersShippingDetailsColumn: params.ordersShippingDetailsColumn,
    ready,
    missingItems,
    message,
  };
}

export type CanonicalShipmentRecord = {
  id?: string | null;
  order_id: string;
  suborder_id: string | null;
  seller_user_id: string | null;
  provider: string;
  shiprocket_order_id: string | null;
  shiprocket_shipment_id: string | null;
  awb_code: string | null;
  courier_name: string | null;
  courier_company_id: number | null;
  status: string;
  current_tracking_status: string | null;
  tracking_url: string | null;
  pickup_scheduled_at: string | null;
  pickup_token_number: string | null;
  pickup_location: string | null;
  label_url: string | null;
  label_available: boolean;
  label_download_url: string | null;
  manifest_url?: string | null;
  manifest_available?: boolean;
  package_weight_grams: number | null;
  package_length_cm: number | null;
  package_breadth_cm: number | null;
  package_height_cm: number | null;
  tracking_payload?: Record<string, unknown> | null;
  updated_at: string | null;
};

export function buildLabelProxyUrl(params: {
  orderId: string;
  suborderId?: string | null;
}): string {
  if (params.suborderId) {
    return `/api/shipments/label?suborderId=${encodeURIComponent(params.suborderId)}`;
  }
  return `/api/shipments/label?orderId=${encodeURIComponent(params.orderId)}`;
}

/**
 * Extracts stored seller-specific shipment metadata from `orders.shipping_details.seller_shipments[suborderId]`.
 */
export function getSellerShipmentFromOrderDetails(
  shippingDetails: Record<string, unknown>,
  suborderId: string
): Record<string, unknown> | null {
  const map =
    shippingDetails.seller_shipments &&
    typeof shippingDetails.seller_shipments === "object" &&
    !Array.isArray(shippingDetails.seller_shipments)
      ? (shippingDetails.seller_shipments as Record<string, unknown>)
      : null;
  if (!map) return null;
  const entry = map[suborderId];
  return entry && typeof entry === "object" && !Array.isArray(entry)
    ? (entry as Record<string, unknown>)
    : null;
}

/**
 * Builds a canonical snake_case shipment record by merging `sf_shipments` row (when present)
 * with `orders.shipping_details` (or `seller_shipments[suborderId]`) fallback.
 * Ensures UI renders consistently even if `sf_shipments` migration is pending.
 */
export function buildCanonicalShipmentRecord(params: {
  orderId: string;
  suborderId?: string | null;
  sellerUserId?: string | null;
  dbRow?: Record<string, unknown> | null;
  detailsMeta?: Record<string, unknown> | null;
}): CanonicalShipmentRecord | null {
  const row = params.dbRow || {};
  const meta = params.detailsMeta || {};
  const payload =
    row.tracking_payload && typeof row.tracking_payload === "object"
      ? (row.tracking_payload as Record<string, unknown>)
      : {};

  const shiprocketShipmentId = String(
    row.shiprocket_shipment_id ?? meta.shiprocket_shipment_id ?? ""
  ).trim();
  const shiprocketOrderId = String(
    row.shiprocket_order_id ?? meta.shiprocket_order_id ?? ""
  ).trim();
  const awbCode = String(row.awb_code ?? meta.awb_code ?? "").trim();

  if (!shiprocketShipmentId && !shiprocketOrderId && !awbCode) {
    return null;
  }

  const safeLabelUrl =
    sanitizeShiprocketLabelUrl(row.label_url) ||
    sanitizeShiprocketLabelUrl(meta.label_url) ||
    sanitizeShiprocketLabelUrl(payload.label_url);

  const safeManifestUrl =
    sanitizeShiprocketLabelUrl(row.manifest_url) ||
    sanitizeShiprocketLabelUrl(meta.manifest_url) ||
    sanitizeShiprocketLabelUrl(payload.manifest_url);

  const suborderId =
    (typeof params.suborderId === "string" && params.suborderId.trim()) ||
    (typeof row.suborder_id === "string" && row.suborder_id.trim()) ||
    null;

  const status = String(
    row.status ?? meta.shipment_status ?? (awbCode ? "awb_assigned" : "created")
  )
    .trim()
    .toLowerCase();

  const labelAvailable = Boolean(safeLabelUrl) && status !== "cancelled";
  const manifestAvailable = Boolean(safeManifestUrl) && status !== "cancelled";

  return {
    id: typeof row.id === "string" ? row.id : null,
    order_id: String(params.orderId),
    suborder_id: suborderId,
    seller_user_id:
      (typeof params.sellerUserId === "string" && params.sellerUserId.trim()) ||
      (typeof row.seller_user_id === "string" && row.seller_user_id.trim()) ||
      null,
    provider: String(row.provider || "shiprocket"),
    shiprocket_order_id: shiprocketOrderId || null,
    shiprocket_shipment_id: shiprocketShipmentId || null,
    awb_code: awbCode || null,
    courier_name:
      typeof row.courier_name === "string" && row.courier_name.trim()
        ? row.courier_name.trim()
        : typeof meta.courier_name === "string" && meta.courier_name.trim()
          ? meta.courier_name.trim()
          : null,
    courier_company_id:
      row.courier_company_id !== undefined && row.courier_company_id !== null
        ? Number(row.courier_company_id) || null
        : meta.courier_company_id !== undefined && meta.courier_company_id !== null
          ? Number(meta.courier_company_id) || null
          : null,
    status,
    current_tracking_status:
      typeof row.current_tracking_status === "string"
        ? row.current_tracking_status
        : typeof meta.current_tracking_status === "string"
          ? meta.current_tracking_status
          : null,
    tracking_url:
      typeof row.tracking_url === "string"
        ? row.tracking_url
        : typeof meta.tracking_url === "string"
          ? meta.tracking_url
          : null,
    pickup_scheduled_at:
      typeof row.pickup_scheduled_at === "string"
        ? row.pickup_scheduled_at
        : typeof meta.pickup_scheduled_date === "string"
          ? meta.pickup_scheduled_date
          : typeof meta.pickup_scheduled_at === "string"
            ? meta.pickup_scheduled_at
            : null,
    pickup_token_number:
      typeof row.pickup_token_number === "string"
        ? row.pickup_token_number
        : typeof meta.pickup_token_number === "string"
          ? meta.pickup_token_number
          : null,
    pickup_location:
      typeof row.pickup_location === "string"
        ? row.pickup_location
        : typeof meta.pickup_location === "string"
          ? meta.pickup_location
          : null,
    label_url: safeLabelUrl,
    label_available: labelAvailable,
    label_download_url: labelAvailable
      ? buildLabelProxyUrl({ orderId: String(params.orderId), suborderId })
      : null,
    manifest_url: safeManifestUrl,
    manifest_available: manifestAvailable,
    package_weight_grams:
      row.package_weight_grams !== undefined && row.package_weight_grams !== null
        ? Number(row.package_weight_grams) || null
        : meta.package_weight_grams !== undefined && meta.package_weight_grams !== null
          ? Number(meta.package_weight_grams) || null
          : null,
    package_length_cm:
      row.package_length_cm !== undefined && row.package_length_cm !== null
        ? Number(row.package_length_cm) || null
        : meta.package_length_cm !== undefined && meta.package_length_cm !== null
          ? Number(meta.package_length_cm) || null
          : null,
    package_breadth_cm:
      row.package_breadth_cm !== undefined && row.package_breadth_cm !== null
        ? Number(row.package_breadth_cm) || null
        : meta.package_breadth_cm !== undefined && meta.package_breadth_cm !== null
          ? Number(meta.package_breadth_cm) || null
          : null,
    package_height_cm:
      row.package_height_cm !== undefined && row.package_height_cm !== null
        ? Number(row.package_height_cm) || null
        : meta.package_height_cm !== undefined && meta.package_height_cm !== null
          ? Number(meta.package_height_cm) || null
          : null,
    tracking_payload: Object.keys(payload).length > 0 ? payload : null,
    updated_at:
      typeof row.updated_at === "string"
        ? row.updated_at
        : typeof meta.updated_at === "string"
          ? meta.updated_at
          : null,
  };
}

/**
 * STRICT PRIVACY ALLOWLIST SERIALIZER FOR SELLERS.
 *
 * Strips ALL raw Shiprocket responses, upstream S3 label URLs, customer phone/email/address,
 * user IDs, and payment identifiers. Returns ONLY operational fulfillment metadata plus our
 * authorized server-side label proxy URL (`/api/shipments/label?suborderId=...`).
 */
export function serializeShipmentForSeller(
  canonical: CanonicalShipmentRecord | null
): SellerSafeShipmentSummary | null {
  if (!canonical) return null;

  const safe: SellerSafeShipmentSummary = {
    suborder_id: canonical.suborder_id,
    order_id: canonical.order_id,
    shiprocket_order_id: canonical.shiprocket_order_id,
    shiprocket_shipment_id: canonical.shiprocket_shipment_id,
    awb_code: canonical.awb_code,
    courier_name: canonical.courier_name,
    status: canonical.status,
    current_tracking_status: canonical.current_tracking_status
      ? sanitizeErrorTextForSeller(canonical.current_tracking_status)
      : null,
    tracking_url: canonical.tracking_url,
    pickup_scheduled_at: canonical.pickup_scheduled_at,
    label_available: canonical.label_available,
    label_download_url: canonical.label_download_url,
    package_weight_grams: canonical.package_weight_grams,
    package_length_cm: canonical.package_length_cm,
    package_breadth_cm: canonical.package_breadth_cm,
    package_height_cm: canonical.package_height_cm,
    updated_at: canonical.updated_at,
  };

  return safe;
}

/**
 * Runtime defense-in-depth assertion that a seller JSON response contains zero forbidden
 * customer PII keys before it leaves the server.
 */
export function assertSellerPayloadContainsNoPii(payload: unknown): void {
  const leaked = findForbiddenSellerPayloadKeys(payload);
  if (leaked.length > 0) {
    throw new Error(
      `Blocked seller response containing forbidden customer fields: ${leaked.join(", ")}`
    );
  }
}

/**
 * Safe structured server-side diagnostic logger (NEVER logs secrets, tokens, full phone numbers, emails, or customer PII).
 */
export function logShipmentDiagnostic(entry: {
  actorRole: "admin" | "business_partner";
  action: string;
  orderId: string;
  suborderId?: string | null;
  outcome: "success" | "rejected" | "error" | "duplicate";
  httpStatus?: number;
  errorCode?: string | null;
  category?: ShipmentErrorCategory | null;
  field?: string | null;
  fieldErrorKeys?: string[] | null;
  pickupLocation?: string | null;
  weightKg?: number | null;
  shipmentId?: string | null;
  awbCode?: string | null;
  error?: string | null;
}): void {
  const safeLog = {
    scope: "shiprocket_fulfillment",
    actor_role: entry.actorRole,
    action: entry.action,
    order_id: entry.orderId,
    suborder_id: entry.suborderId || null,
    outcome: entry.outcome,
    http_status: entry.httpStatus ?? null,
    error_code: entry.errorCode || null,
    category: entry.category || null,
    field: entry.field || null,
    field_error_keys:
      entry.fieldErrorKeys && entry.fieldErrorKeys.length > 0
        ? entry.fieldErrorKeys.slice(0, 10)
        : null,
    pickup_location: entry.pickupLocation || null,
    weight_kg: entry.weightKg ?? null,
    shiprocket_shipment_id: entry.shipmentId || null,
    awb_code: entry.awbCode || null,
    error: entry.error ? sanitizeErrorTextForSeller(entry.error).slice(0, 300) : null,
    timestamp: new Date().toISOString(),
  };

  if (entry.outcome === "error") {
    console.error("[SHIPROCKET_DIAGNOSTIC]", JSON.stringify(safeLog));
  } else {
    console.info("[SHIPROCKET_DIAGNOSTIC]", JSON.stringify(safeLog));
  }
}

/**
 * Selects the canonical shipment row from a multi-row `sf_shipments` result set.
 * - Always prefers the newest ACTIVE (`status !== 'cancelled'`) row so recreating
 *   a shipment after cancellation never collides with preserved cancelled history.
 * - Falls back to the newest cancelled row only when no active row exists.
 */
export function pickActiveOrLatestShipmentRow(
  rows: Array<Record<string, unknown>> | null | undefined
): Record<string, unknown> | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const sorted = [...rows].sort((a, b) => {
    const aTime = Date.parse(String(a.updated_at || a.created_at || "")) || 0;
    const bTime = Date.parse(String(b.updated_at || b.created_at || "")) || 0;
    return bTime - aTime;
  });

  const active = sorted.find(
    (r) => String(r.status || "").trim().toLowerCase() !== "cancelled"
  );
  return active || sorted[0] || null;
}

/**
 * Detects PostgreSQL unique-constraint / partial-unique-index violation (`23505`).
 */
export function isPostgresUniqueViolationError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  if (err.code === "23505") return true;
  const msg = String(err.message || "").toLowerCase();
  return (
    msg.includes("duplicate key value violates unique constraint") ||
    msg.includes("active shipment") && msg.includes("already exists")
  );
}

/**
 * Detects PostgREST / PostgreSQL missing RPC function errors (`PGRST202` / `42883`)
 * so server routes gracefully fall back when the atomic upsert migration is pending.
 */
export function isMissingRpcFunctionError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  if (err.code === "PGRST202" || err.code === "42883") return true;
  const msg = String(err.message || "").toLowerCase();
  return (
    msg.includes("could not find the function") ||
    (msg.includes("function") && msg.includes("does not exist"))
  );
}

/**
 * Sanitizes courier tracking scan entries before returning them to a Seller browser,
 * ensuring courier remarks (e.g., "Called 9876543210 - customer not reachable") never
 * expose raw customer phone numbers or email addresses.
 */
export function sanitizeTrackingScansForSeller(
  scans: Array<{ date: string; activity: string; location: string }> | null | undefined
): Array<{ date: string; activity: string; location: string }> {
  if (!Array.isArray(scans)) return [];
  return scans.map((s) => ({
    date: String(s?.date || "").slice(0, 64),
    activity: sanitizeErrorTextForSeller(String(s?.activity || "")),
    location: sanitizeErrorTextForSeller(String(s?.location || "")),
  }));
}

