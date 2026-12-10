/**
 * SWAMY FOODS — Server-Authoritative Bulk Quantity & Price Slab Engine
 *
 * Supports unified Customer accounts (household, bulk buyers, small shops)
 * purchasing single or bulk quantities with Admin/Partner-configured price slabs,
 * minimum order quantities, and maximum order quantities.
 *
 * All calculations execute deterministically on the server so clients can never
 * tamper with unit prices, bulk discounts, or quantity limits.
 */

export type BulkPriceSlab = {
  min_qty: number;
  unit_price?: number | null;
  discount_pct?: number | null;
  label?: string | null;
};

export type NormalizedBulkPriceSlab = {
  min_qty: number;
  unit_price: number | null;
  discount_pct: number | null;
  label: string;
};

export type BulkPriceResolution = {
  quantity: number;
  baseUnitPrice: number;
  effectiveUnitPrice: number;
  lineSubtotal: number;
  regularSubtotal: number;
  bulkSavings: number;
  appliedSlab: NormalizedBulkPriceSlab | null;
};

function roundMoney(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Parses and validates raw bulk price slabs from database JSONB or Admin API input.
 * Invalid entries are discarded; valid slabs are deduplicated by `min_qty` and sorted ascending.
 */
export function normalizeBulkPriceSlabs(raw: unknown): NormalizedBulkPriceSlab[] {
  if (!Array.isArray(raw)) return [];

  const byMinQty = new Map<number, NormalizedBulkPriceSlab>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const minQty = Number(item.min_qty);
    if (!Number.isInteger(minQty) || minQty < 2 || minQty > 1000) continue;

    const rawUnitPrice =
      item.unit_price !== undefined && item.unit_price !== null && item.unit_price !== ""
        ? Number(item.unit_price)
        : null;
    const rawDiscountPct =
      item.discount_pct !== undefined && item.discount_pct !== null && item.discount_pct !== ""
        ? Number(item.discount_pct)
        : null;

    const hasValidPrice =
      rawUnitPrice !== null && Number.isFinite(rawUnitPrice) && rawUnitPrice > 0;
    const hasValidPct =
      rawDiscountPct !== null &&
      Number.isFinite(rawDiscountPct) &&
      rawDiscountPct > 0 &&
      rawDiscountPct <= 90;

    if (!hasValidPrice && !hasValidPct) continue;

    const unitPrice = hasValidPrice ? roundMoney(rawUnitPrice!) : null;
    const discountPct = hasValidPct ? Math.round(rawDiscountPct! * 100) / 100 : null;
    const rawLabel = typeof item.label === "string" ? item.label.trim().slice(0, 80) : "";

    byMinQty.set(minQty, {
      min_qty: minQty,
      unit_price: unitPrice,
      discount_pct: discountPct,
      label: rawLabel || `${minQty}+ packs bulk rate`,
    });
  }

  return Array.from(byMinQty.values()).sort((a, b) => a.min_qty - b.min_qty);
}

/**
 * Computes the effective unit price for a given slab against a base unit price.
 * Never allows a slab to exceed the product's base unit price.
 */
export function computeSlabUnitPrice(
  baseUnitPrice: number,
  slab: NormalizedBulkPriceSlab
): number {
  const base = roundMoney(Math.max(0, Number(baseUnitPrice || 0)));
  if (base <= 0) return 0;

  if (slab.unit_price !== null && slab.unit_price > 0) {
    return roundMoney(Math.min(base, slab.unit_price));
  }

  if (slab.discount_pct !== null && slab.discount_pct > 0 && slab.discount_pct <= 90) {
    return roundMoney(Math.max(0.01, base * (1 - slab.discount_pct / 100)));
  }

  return base;
}

/**
 * Validates quantity constraints (`min_order_qty`, `max_order_qty`) and resolves
 * the authoritative unit price and line subtotal for a product line.
 */
export function resolveBulkQuantityPrice(params: {
  productName?: string;
  baseUnitPrice: number;
  quantity: number;
  minOrderQty?: number | null;
  maxOrderQty?: number | null;
  slabs?: unknown;
  bulkQuantityEnabled?: boolean;
  bulkSlabsEnabled?: boolean;
}): BulkPriceResolution {
  const name = params.productName || "This product";
  const baseUnitPrice = roundMoney(Number(params.baseUnitPrice));
  const quantity = Number(params.quantity);

  if (!Number.isFinite(baseUnitPrice) || baseUnitPrice <= 0) {
    throw new Error(`Invalid price for ${name}.`);
  }

  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new Error(`Invalid quantity for ${name}.`);
  }

  const bulkQuantityEnabled = params.bulkQuantityEnabled !== false;
  const bulkSlabsEnabled = params.bulkSlabsEnabled !== false;

  const minQty =
    params.minOrderQty !== null &&
    params.minOrderQty !== undefined &&
    Number.isInteger(Number(params.minOrderQty)) &&
    Number(params.minOrderQty) >= 1
      ? Number(params.minOrderQty)
      : 1;

  const maxQty =
    params.maxOrderQty !== null &&
    params.maxOrderQty !== undefined &&
    Number.isInteger(Number(params.maxOrderQty)) &&
    Number(params.maxOrderQty) >= 1
      ? Number(params.maxOrderQty)
      : null;

  if (quantity < minQty) {
    throw new Error(`Minimum order quantity for ${name} is ${minQty}.`);
  }

  if (maxQty !== null && quantity > maxQty) {
    throw new Error(`Maximum order quantity for ${name} is ${maxQty}.`);
  }

  // When Admin turns Bulk Quantity Buying OFF, cap single-item order quantity at 5
  // (or product max_order_qty if smaller) while keeping regular shopping active.
  if (!bulkQuantityEnabled && quantity > 5) {
    throw new Error(
      `Bulk quantity buying (above 5 units) is currently paused by the administrator for ${name}.`
    );
  }

  const normalizedSlabs =
    bulkQuantityEnabled && bulkSlabsEnabled
      ? normalizeBulkPriceSlabs(params.slabs)
      : [];

  let appliedSlab: NormalizedBulkPriceSlab | null = null;
  for (const slab of normalizedSlabs) {
    if (quantity >= slab.min_qty) {
      appliedSlab = slab;
    }
  }

  const effectiveUnitPrice = appliedSlab
    ? computeSlabUnitPrice(baseUnitPrice, appliedSlab)
    : baseUnitPrice;

  const regularSubtotal = roundMoney(baseUnitPrice * quantity);
  const lineSubtotal = roundMoney(effectiveUnitPrice * quantity);
  const bulkSavings = roundMoney(Math.max(0, regularSubtotal - lineSubtotal));

  return {
    quantity,
    baseUnitPrice,
    effectiveUnitPrice,
    lineSubtotal,
    regularSubtotal,
    bulkSavings,
    appliedSlab: bulkSavings > 0 ? appliedSlab : null,
  };
}
