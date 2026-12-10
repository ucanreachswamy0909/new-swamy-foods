import type {
  ShippingQuoteResult,
  WeightedProductInput,
} from "./shipping";
import { resolveBulkQuantityPrice } from "./bulk-pricing";

function roundMoney(amount: number): number {
  return Math.round((Number(amount || 0) + Number.EPSILON) * 100) / 100;
}

export type RawOrderItemInput = {
  id?: unknown;
  quantity?: unknown;
  name?: unknown;
  price?: unknown;
  sf_weight_grams?: unknown;
  sf_packaging?: unknown;
};

export type AggregatedCartItem = {
  id: string;
  quantity: number;
};

export type DatabaseProductRow = {
  id: string | number;
  name: string;
  price: number | string;
  stock: number | string | null;
  is_active: boolean | null;
  category?: string | null;
  owner_id?: string | null;
  seller_name?: string | null;
  commission_rate_pct?: number | string | null;
  min_order_qty?: number | string | null;
  max_order_qty?: number | string | null;
  bulk_price_slabs?: unknown;
  sf_halwa_type?: string | null;
  sf_accepting_orders?: boolean | null;
  sf_out_of_stock?: boolean | null;
  image_url?: string | null;
  deleted_at?: string | null;
  sf_weight_grams?: number | string | null;
  sf_packaging?: string | null;
  sf_length_cm?: number | string | null;
  sf_breadth_cm?: number | string | null;
  sf_height_cm?: number | string | null;
};

export type ValidatedProductSnapshot = {
  id: string;
  name: string;
  price: number;
  base_unit_price?: number;
  applied_bulk_slab_label?: string | null;
  quantity: number;
  image_url: string | null;
  category?: string | null;
  owner_id?: string | null;
  seller_name?: string | null;
  commission_rate_pct?: number | null;
  sf_halwa_type?: string | null;
  sf_weight_grams: number | null;
  sf_packaging: string | null;
  weight_grams: number;
  line_weight_grams: number;
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseStrictPositiveQuantity(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") {
    throw new Error("Cart contains an invalid product or quantity.");
  }
  if (typeof raw === "boolean" || typeof raw === "object") {
    throw new Error("Cart contains an invalid product or quantity.");
  }
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) {
    throw new Error("Cart contains an invalid product or quantity.");
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 99) {
    throw new Error("Cart contains an invalid product or quantity.");
  }

  return parsed;
}

export function normalizeAndAggregateCartItems(
  items: RawOrderItemInput[]
): AggregatedCartItem[] {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new Error("Cart items are required.");
  }

  const quantities = new Map<string, number>();

  for (const item of items) {
    const rawId = String(item?.id ?? "").trim();
    if (!rawId || rawId.length > 128) {
      throw new Error("Cart contains an invalid product or quantity.");
    }

    const normalizedId = UUID_REGEX.test(rawId) ? rawId.toLowerCase() : rawId;
    const quantity = parseStrictPositiveQuantity(item?.quantity);

    const combined = (quantities.get(normalizedId) || 0) + quantity;
    if (combined > 99) {
      throw new Error("Total quantity for a product cannot exceed 99.");
    }

    quantities.set(normalizedId, combined);
  }

  return Array.from(quantities.entries()).map(([id, quantity]) => ({
    id,
    quantity,
  }));
}

function parseOptionalDimensionNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : Number.NaN;
}

export function verifyDatabaseProductsAgainstCart(
  aggregatedItems: AggregatedCartItem[],
  dbProducts: DatabaseProductRow[],
  options: {
    checkAvailability?: boolean;
    bulkQuantityEnabled?: boolean;
    bulkSlabsEnabled?: boolean;
  } = { checkAvailability: true }
): {
  subtotal: number;
  weightedInputs: WeightedProductInput[];
  snapshots: ValidatedProductSnapshot[];
} {
  if (!Array.isArray(aggregatedItems) || aggregatedItems.length === 0) {
    throw new Error("Cart items are required.");
  }

  const productById = new Map<string, DatabaseProductRow>();
  for (const row of dbProducts || []) {
    const rowId = String(row.id);
    const key = UUID_REGEX.test(rowId) ? rowId.toLowerCase() : rowId;
    productById.set(key, row);
  }

  if (productById.size < aggregatedItems.length) {
    throw new Error("Some products are unavailable. Please refresh your cart.");
  }

  let subtotal = 0;
  const snapshots: ValidatedProductSnapshot[] = [];
  const weightedInputs: WeightedProductInput[] = [];

  for (const entry of aggregatedItems) {
    const product = productById.get(entry.id);
    const quantity = parseStrictPositiveQuantity(entry.quantity);

    if (!product) {
      throw new Error("Some products are unavailable. Please refresh your cart.");
    }

    if (options.checkAvailability !== false) {
      if (
        (product.deleted_at !== null && product.deleted_at !== undefined) ||
        product.is_active === false ||
        product.sf_accepting_orders === false ||
        product.sf_out_of_stock === true
      ) {
        throw new Error(`${product.name || "A product"} is unavailable.`);
      }

      if (product.stock !== null && product.stock !== undefined) {
        const stockCount = Number(product.stock);
        if (!Number.isFinite(stockCount) || stockCount <= 0) {
          throw new Error(`${product.name || "A product"} is unavailable.`);
        }
        if (stockCount < quantity) {
          throw new Error(`Not enough stock for ${product.name}.`);
        }
      }
    }

    const baseUnitPrice = Number(product.price);
    if (!Number.isFinite(baseUnitPrice) || baseUnitPrice <= 0) {
      throw new Error(`Invalid price for ${product.name}.`);
    }

    const pricing = resolveBulkQuantityPrice({
      productName: product.name,
      baseUnitPrice,
      quantity,
      minOrderQty:
        product.min_order_qty !== null && product.min_order_qty !== undefined
          ? Number(product.min_order_qty)
          : null,
      maxOrderQty:
        product.max_order_qty !== null && product.max_order_qty !== undefined
          ? Number(product.max_order_qty)
          : null,
      slabs: product.bulk_price_slabs,
      bulkQuantityEnabled: options.bulkQuantityEnabled !== false,
      bulkSlabsEnabled: options.bulkSlabsEnabled !== false,
    });

    const price = pricing.effectiveUnitPrice;
    subtotal += pricing.lineSubtotal;

    const dbWeight =
      product.sf_weight_grams !== null && product.sf_weight_grams !== undefined
        ? Number(product.sf_weight_grams)
        : null;

    const ownerId =
      typeof product.owner_id === "string" && product.owner_id.trim()
        ? product.owner_id.trim()
        : null;

    const sellerName =
      typeof product.seller_name === "string" && product.seller_name.trim()
        ? product.seller_name.trim()
        : ownerId
          ? "Verified Business Partner"
          : "SWAMY FOODS";

    const commissionRatePct =
      product.commission_rate_pct !== null &&
      product.commission_rate_pct !== undefined &&
      Number.isFinite(Number(product.commission_rate_pct))
        ? Number(product.commission_rate_pct)
        : null;

    weightedInputs.push({
      id: String(product.id),
      name: product.name,
      quantity,
      price,
      sf_weight_grams: dbWeight,
      sf_packaging: product.sf_packaging ? String(product.sf_packaging) : null,
      sf_length_cm: parseOptionalDimensionNumber(product.sf_length_cm),
      sf_breadth_cm: parseOptionalDimensionNumber(product.sf_breadth_cm),
      sf_height_cm: parseOptionalDimensionNumber(product.sf_height_cm),
    });

    snapshots.push({
      id: String(product.id),
      name: product.name,
      price,
      base_unit_price: pricing.baseUnitPrice,
      applied_bulk_slab_label: pricing.appliedSlab?.label ?? null,
      quantity,
      image_url: product.image_url || null,
      category: product.category ?? null,
      owner_id: ownerId,
      seller_name: sellerName,
      commission_rate_pct: commissionRatePct,
      sf_halwa_type: product.sf_halwa_type ?? null,
      sf_weight_grams: dbWeight,
      sf_packaging: product.sf_packaging ? String(product.sf_packaging) : null,
      weight_grams: dbWeight && dbWeight > 0 ? Math.round(dbWeight) : 0,
      line_weight_grams:
        dbWeight && dbWeight > 0 ? Math.round(dbWeight) * quantity : 0,
    });
  }

  subtotal = roundMoney(subtotal);

  if (!Number.isFinite(subtotal) || subtotal <= 0 || subtotal > 10000000) {
    throw new Error("Invalid cart total.");
  }

  return { subtotal, weightedInputs, snapshots };
}

export function validateRazorpayPaymentIntegrity(params: {
  orderId: string;
  paymentId: string;
  payment: {
    id?: unknown;
    order_id?: unknown;
    status?: unknown;
    currency?: unknown;
    amount?: unknown;
  };
  razorpayOrder: {
    id?: unknown;
    currency?: unknown;
    amount?: unknown;
  };
}):
  | { ok: true; paidAmountPaise: number; paymentStatus: "captured" }
  | { ok: false; pending?: boolean; paymentStatus?: string; error: string } {
  const { orderId, paymentId, payment, razorpayOrder } = params;

  if (
    !payment ||
    !razorpayOrder ||
    String(payment.order_id || "") !== orderId ||
    String(razorpayOrder.id || "") !== orderId ||
    (payment.id !== undefined && String(payment.id) !== paymentId)
  ) {
    return {
      ok: false,
      error:
        "Payment does not match this order. If money was deducted, contact support before retrying.",
    };
  }

  const paymentCurrency = String(payment.currency || "").toUpperCase();
  const orderCurrency = String(razorpayOrder.currency || "").toUpperCase();

  if (paymentCurrency !== "INR" || orderCurrency !== "INR") {
    return {
      ok: false,
      error:
        "Invalid payment currency. Only INR payments are accepted. Contact support if charged.",
    };
  }

  const paidAmountPaise = Number(payment.amount);
  const orderAmountPaise = Number(razorpayOrder.amount);

  if (
    !Number.isInteger(paidAmountPaise) ||
    paidAmountPaise <= 0 ||
    !Number.isInteger(orderAmountPaise) ||
    paidAmountPaise !== orderAmountPaise
  ) {
    return {
      ok: false,
      error:
        "Payment amount mismatch. Contact support before placing another order.",
    };
  }

  const paymentStatus = String(payment.status || "").toLowerCase();

  if (paymentStatus === "authorized" || paymentStatus === "created") {
    return {
      ok: false,
      pending: true,
      paymentStatus,
      error:
        "Payment is authorized and awaiting final capture from Razorpay. Do not pay again; retry confirmation in a moment.",
    };
  }

  if (paymentStatus !== "captured") {
    return {
      ok: false,
      paymentStatus,
      error:
        paymentStatus === "failed"
          ? "This payment failed at the payment gateway. Please try paying again."
          : "Payment is not captured or does not match this order. If money was deducted, contact support.",
    };
  }

  return { ok: true, paidAmountPaise, paymentStatus: "captured" };
}

export type VerifiedPaymentIntentSnapshot = {
  subtotal_amount?: number | string | null;
  discount_amount?: number | string | null;
  shipping_amount?: number | string | null;
  packaging_charge?: number | string | null;
  total_amount?: number | string | null;
  courier_name?: string | null;
  rate_source?: string | null;
  destination_pincode?: string | null;
};

export function validateOrderFinancials(params: {
  calculatedSubtotal: number;
  discountAmount: number;
  shippingQuote: ShippingQuoteResult;
  noteShipping: number;
  notePackagingCharge: number;
  noteCodCharge?: number;
  noteRateSource?: string | null;
  noteCourierName?: string | null;
  paymentIntent?: VerifiedPaymentIntentSnapshot | null;
  razorpayOrderAmountPaise: number;
  clientSuppliedShipping?: unknown;
  clientSuppliedPackagingCharge?: unknown;
  clientSuppliedCodCharge?: unknown;
  clientSuppliedTotal?: unknown;
}):
  | {
      ok: true;
      shippingAmount: number;
      packagingCharge: number;
      codCharge: number;
      payableTotal: number;
    }
  | { ok: false; error: string } {
  const {
    calculatedSubtotal,
    discountAmount,
    shippingQuote,
    noteShipping,
    notePackagingCharge,
    noteCodCharge = 0,
    noteRateSource,
    noteCourierName,
    paymentIntent,
    razorpayOrderAmountPaise,
    clientSuppliedShipping,
    clientSuppliedPackagingCharge,
    clientSuppliedCodCharge,
    clientSuppliedTotal,
  } = params;

  const isLockedLiveCourierQuote = noteRateSource === "verified_courier_api";

  if (!isLockedLiveCourierQuote) {
    return {
      ok: false,
      error:
        "A verified live Shiprocket courier quote is required before order confirmation.",
    };
  }

  if (
    noteCourierName !== undefined &&
    !String(noteCourierName || "").trim()
  ) {
    return {
      ok: false,
      error: "Verified Shiprocket courier name is missing from the payment order.",
    };
  }

  const verifiedNoteShipping = roundMoney(noteShipping);
  const verifiedNotePackaging = roundMoney(notePackagingCharge);
  const verifiedNoteCod = roundMoney(noteCodCharge);
  const serverPackagingCharge = roundMoney(shippingQuote.packagingCharge);
  const serverCodCharge = verifiedNoteCod;

  // For live courier API quotes locked server-side into Razorpay order notes at
  // order creation time, honor the server-signed noteShipping so transient
  // courier rate fluctuations after capture cannot reject a valid paid order.
  const serverShipping = verifiedNoteShipping;

  // Never allow missing, zero, or negative shipping on live courier checkout orders.
  if (
    !Number.isFinite(verifiedNoteShipping) ||
    verifiedNoteShipping <= 0 ||
    !Number.isFinite(verifiedNotePackaging) ||
    verifiedNotePackaging < 0 ||
    !Number.isFinite(verifiedNoteCod) ||
    verifiedNoteCod < 0 ||
    Math.round(verifiedNotePackaging * 100) !==
      Math.round(serverPackagingCharge * 100)
  ) {
    return {
      ok: false,
      error:
        !Number.isFinite(verifiedNoteShipping) || verifiedNoteShipping <= 0
          ? "Missing or zero shipping charge on live courier order."
          : "Shipping charge validation mismatch.",
    };
  }

  // If a server-persisted sf_payment_intents row is supplied, verify exact financial
  // and courier parity against the intent created at Razorpay order creation time.
  if (paymentIntent) {
    if (
      paymentIntent.rate_source &&
      String(paymentIntent.rate_source) !== "verified_courier_api"
    ) {
      return {
        ok: false,
        error: "Payment intent does not use a verified live Shiprocket quote.",
      };
    }

    const intentSubtotal = Number(paymentIntent.subtotal_amount);
    const intentDiscount = Number(paymentIntent.discount_amount);
    const intentShipping = Number(paymentIntent.shipping_amount);
    const intentPackaging = Number(paymentIntent.packaging_charge);
    const intentTotal = Number(paymentIntent.total_amount);

    if (
      !Number.isFinite(intentSubtotal) ||
      !Number.isFinite(intentDiscount) ||
      !Number.isFinite(intentShipping) ||
      !Number.isFinite(intentPackaging) ||
      !Number.isFinite(intentTotal) ||
      Math.round(intentSubtotal * 100) !== Math.round(calculatedSubtotal * 100) ||
      Math.round(intentDiscount * 100) !== Math.round(discountAmount * 100) ||
      Math.round(intentShipping * 100) !== Math.round(serverShipping * 100) ||
      Math.round(intentPackaging * 100) !==
        Math.round(serverPackagingCharge * 100) ||
      Math.round(intentTotal * 100) !== Number(razorpayOrderAmountPaise)
    ) {
      return {
        ok: false,
        error:
          "Order totals do not match the server-verified payment intent.",
      };
    }

    if (
      paymentIntent.courier_name &&
      noteCourierName &&
      String(paymentIntent.courier_name).trim() !==
        String(noteCourierName).trim()
    ) {
      return {
        ok: false,
        error: "Courier details do not match the verified payment intent.",
      };
    }
  }

  if (
    clientSuppliedShipping !== undefined &&
    clientSuppliedShipping !== null &&
    clientSuppliedShipping !== ""
  ) {
    const clientShip = Number(clientSuppliedShipping);
    if (
      !Number.isFinite(clientShip) ||
      Math.round(clientShip * 100) !== Math.round(serverShipping * 100)
    ) {
      return {
        ok: false,
        error: "Submitted shipping amount does not match server calculation.",
      };
    }
  }

  if (
    clientSuppliedPackagingCharge !== undefined &&
    clientSuppliedPackagingCharge !== null &&
    clientSuppliedPackagingCharge !== ""
  ) {
    const clientPack = Number(clientSuppliedPackagingCharge);
    if (
      !Number.isFinite(clientPack) ||
      Math.round(clientPack * 100) !== Math.round(serverPackagingCharge * 100)
    ) {
      return {
        ok: false,
        error: "Submitted packaging charge does not match server calculation.",
      };
    }
  }

  if (
    clientSuppliedCodCharge !== undefined &&
    clientSuppliedCodCharge !== null &&
    clientSuppliedCodCharge !== ""
  ) {
    const clientCod = Number(clientSuppliedCodCharge);
    if (
      !Number.isFinite(clientCod) ||
      Math.round(clientCod * 100) !== Math.round(serverCodCharge * 100)
    ) {
      return {
        ok: false,
        error: "Submitted COD charge does not match server calculation.",
      };
    }
  }

  // Packaging charge & COD charge are excluded from serverShipping and added strictly once here.
  const payableTotal = roundMoney(
    calculatedSubtotal -
      discountAmount +
      serverShipping +
      serverPackagingCharge +
      serverCodCharge
  );

  if (
    !Number.isFinite(payableTotal) ||
    payableTotal <= 0 ||
    Math.round(payableTotal * 100) !== Number(razorpayOrderAmountPaise)
  ) {
    return {
      ok: false,
      error:
        "Order total including shipping does not match the verified Razorpay payment.",
    };
  }

  if (
    clientSuppliedTotal !== undefined &&
    clientSuppliedTotal !== null &&
    clientSuppliedTotal !== ""
  ) {
    const clientTotal = Number(clientSuppliedTotal);
    if (
      !Number.isFinite(clientTotal) ||
      Math.round(clientTotal * 100) !== Math.round(payableTotal * 100)
    ) {
      return {
        ok: false,
        error: "Submitted order total does not match server verification.",
      };
    }
  }

  return {
    ok: true,
    shippingAmount: serverShipping,
    packagingCharge: serverPackagingCharge,
    codCharge: serverCodCharge,
    payableTotal,
  };
}
