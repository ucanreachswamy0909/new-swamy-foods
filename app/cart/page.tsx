"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Gift, Package, ShieldCheck, Truck, AlertTriangle } from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import {
  getCartItemUnitWeightGrams,
  resolveItemMaxQty,
  useCart,
} from "@/hooks/useCart";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { resolveBulkQuantityPrice, type BulkPriceSlab } from "@/lib/bulk-pricing";

type CatalogProduct = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  category?: string | null;
  is_active?: boolean | null;
  stock?: number | null;
  owner_id?: string | null;
  seller_name?: string | null;
  is_partner_product?: boolean;
  approval_status?: string | null;
  min_order_qty?: number | null;
  max_order_qty?: number | null;
  bulk_price_slabs?: BulkPriceSlab[] | null;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
  sf_halwa_type?: string | null;
  sf_variant_group?: string | null;
  sf_mrp?: number | null;
};

type ShippingEstimate = {
  serviceable: boolean;
  shippingCharge: number;
  packagingCharge: number;
  payableTotal: number;
  courierName?: string | null;
  estimatedDays?: string | null;
  error?: string | null;
};

export default function CartPage() {
  const {
    cart,
    cartTotal,
    cartProductWeightGrams,
    packagingPreference,
    setPackagingPreference,
    replaceCartItem,
    syncCartCatalog,
    removeFromCart,
    clearCart,
    increaseQuantity,
    decreaseQuantity,
  } = useCart();

  const {
    dict,
    formatCurrency,
    translateProduct,
    translatePackaging,
    translateWeight,
  } = useLanguage();

  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [giftPackagingEnabled, setGiftPackagingEnabled] = useState(true);
  const [giftPackagingCharge, setGiftPackagingCharge] = useState(0);
  const [estimatePincode, setEstimatePincode] = useState("");
  const [estimating, setEstimating] = useState(false);
  const [estimate, setEstimate] = useState<ShippingEstimate | null>(null);
  const [estimateError, setEstimateError] = useState("");
  const syncedRef = useRef(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [prodRes, metaRes] = await Promise.all([
          fetch("/api/products", { cache: "no-store" }),
          fetch("/api/shipping/quote", { cache: "no-store" }),
        ]);

        const prodJson = await prodRes.json().catch(() => null);
        if (active && prodRes.ok && prodJson?.success && Array.isArray(prodJson.products)) {
          const list = prodJson.products as CatalogProduct[];
          setCatalog(list);
          if (!syncedRef.current) {
            syncedRef.current = true;
            syncCartCatalog(
              list.map((p) => ({
                ...p,
                description: p.description || "",
              }))
            );
          }
        }

        const metaJson = await metaRes.json().catch(() => null);
        if (active && metaRes.ok && metaJson?.success) {
          setGiftPackagingEnabled(metaJson.giftPackagingEnabled !== false);
          setGiftPackagingCharge(Number(metaJson.giftPackagingCharge || 0));
        }
      } catch {
        // Non-blocking catalog refresh
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const catalogById = useMemo(
    () => new Map(catalog.map((p) => [String(p.id), p])),
    [catalog]
  );

  const hasUnavailableItem = useMemo(() => {
    return cart.some((item) => {
      const live = catalogById.get(String(item.id));
      if (!live) return false;
      return (
        live.is_active === false ||
        (live.stock != null && Number(live.stock) <= 0)
      );
    });
  }, [cart, catalogById]);

  const getSiblingVariants = (item: (typeof cart)[number]): CatalogProduct[] => {
    const live = catalogById.get(String(item.id));
    const groupKey = live?.sf_variant_group || item.sf_variant_group;
    const halwaType = live?.sf_halwa_type || item.sf_halwa_type;

    if (groupKey) {
      const groupMatches = catalog
        .filter(
          (p) =>
            p.is_active !== false &&
            (p.stock == null || Number(p.stock) > 0) &&
            p.sf_variant_group === groupKey
        )
        .sort(
          (a, b) => Number(a.sf_weight_grams || 0) - Number(b.sf_weight_grams || 0)
        );
      if (groupMatches.length > 1) return groupMatches;
    }

    if (halwaType) {
      const halwaMatches = catalog
        .filter(
          (p) =>
            p.is_active !== false &&
            (p.stock == null || Number(p.stock) > 0) &&
            p.sf_halwa_type === halwaType
        )
        .sort(
          (a, b) => Number(a.sf_weight_grams || 0) - Number(b.sf_weight_grams || 0)
        );
      if (halwaMatches.length > 1) return halwaMatches;
    }

    return [];
  };

  async function handleCheckDeliveryEstimate(e: React.FormEvent) {
    e.preventDefault();
    const cleanPin = estimatePincode.replace(/\D/g, "").slice(0, 6);
    setEstimatePincode(cleanPin);
    setEstimateError("");
    setEstimate(null);

    if (!/^[1-9][0-9]{5}$/.test(cleanPin)) {
      setEstimateError("Please enter a valid 6-digit Indian PIN code.");
      return;
    }
    if (cart.length === 0) return;

    setEstimating(true);
    try {
      const res = await fetch("/api/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          destinationPincode: cleanPin,
          packagingType:
            packagingPreference === "gift" && giftPackagingEnabled
              ? "gift"
              : "standard",
          paymentType: "prepaid",
          items: cart.map((item) => ({
            id: item.id,
            quantity: item.quantity,
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json?.quote) {
        throw new Error(json?.error || "Unable to fetch delivery estimate right now.");
      }
      setEstimate({
        serviceable: Boolean(json.quote.serviceable),
        shippingCharge: Number(json.quote.shippingCharge || 0),
        packagingCharge: Number(json.quote.packagingCharge || 0),
        payableTotal: Number(json.quote.payableTotal || cartTotal),
        courierName: json.quote.courierName || null,
        estimatedDays: json.quote.estimatedDays || null,
        error: json.quote.error || null,
      });
    } catch (err) {
      setEstimateError(
        err instanceof Error ? err.message : "Could not check delivery estimate."
      );
    } finally {
      setEstimating(false);
    }
  }

  const effectivePackagingCharge =
    packagingPreference === "gift" && giftPackagingEnabled
      ? giftPackagingCharge
      : 0;

  return (
    <main className="flex min-h-screen flex-col bg-[#fffdf8] text-stone-900 dark:bg-[#071711] dark:text-[#f6efe0]">
      <Header />

      <section className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6 lg:py-12">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-700 dark:text-[#f4bd45]">
              SWAMY FOODS · SHOPPING CART
            </p>
            <h1 className="mt-1 text-3xl font-black text-emerald-950 dark:text-[#fff3dc] sm:text-4xl">
              {dict.cart.heading}
            </h1>
          </div>

          {cart.length > 0 && (
            <button
              type="button"
              onClick={clearCart}
              className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/40"
            >
              {dict.cart.clearCart}
            </button>
          )}
        </div>

        {cart.length === 0 ? (
          <div className="rounded-2xl border border-amber-100 bg-white p-12 text-center shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d]">
            <Package className="mx-auto h-14 w-14 text-emerald-700 dark:text-[#f4bd45]" aria-hidden="true" />

            <h2 className="mt-5 text-3xl font-bold text-emerald-950 dark:text-[#fff3dc]">
              {dict.cart.emptyTitle}
            </h2>

            <p className="mt-3 text-stone-600 dark:text-[#c5d7cd]">
              {dict.cart.emptyBody}
            </p>

            <Link
              href="/shop"
              className="mt-7 inline-block rounded-xl bg-emerald-900 px-8 py-3.5 font-bold text-white transition hover:bg-emerald-950 dark:bg-[#f4bd45] dark:text-[#171106] dark:hover:brightness-105"
            >
              {dict.common.continueShopping}
            </Link>
          </div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              {hasUnavailableItem && (
                <div
                  role="alert"
                  className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                  <p>
                    One or more items in your cart are currently out of stock or inactive. Remove or switch to an available pack size before checkout.
                  </p>
                </div>
              )}

              {cart.map((item) => {
                const live = catalogById.get(String(item.id));
                const liveStock = live?.stock ?? item.stock;
                const isInactive = live?.is_active === false || item.is_active === false;
                const isOutOfStock = liveStock != null && Number(liveStock) <= 0;
                const hardCap = resolveItemMaxQty({
                  stock: liveStock,
                  max_order_qty: live?.max_order_qty ?? item.max_order_qty,
                  min_order_qty: live?.min_order_qty ?? item.min_order_qty,
                });
                const atMaxCap = item.quantity >= hardCap;
                const siblings = getSiblingVariants(item);

                const unitWeight = getCartItemUnitWeightGrams(live || item);
                const lineWeight =
                  unitWeight !== null ? unitWeight * item.quantity : null;
                const localized = translateProduct(item);

                let effectiveUnitPrice = Number(live?.price ?? item.price);
                let appliedBulkLabel: string | null = null;
                try {
                  const pricing = resolveBulkQuantityPrice({
                    productName: item.name,
                    baseUnitPrice: effectiveUnitPrice,
                    quantity: item.quantity,
                    slabs: live?.bulk_price_slabs ?? item.bulk_price_slabs,
                    minOrderQty: live?.min_order_qty ?? item.min_order_qty,
                    maxOrderQty: live?.max_order_qty ?? item.max_order_qty,
                    bulkQuantityEnabled: true,
                    bulkSlabsEnabled: true,
                  });
                  effectiveUnitPrice = pricing.effectiveUnitPrice;
                  appliedBulkLabel = pricing.appliedSlab?.label || null;
                } catch {
                  // Keep base unit price
                }

                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-amber-100 bg-white p-5 shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d]"
                  >
                    <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                      <Link
                        href={`/products/${encodeURIComponent(item.id)}`}
                        className="shrink-0 overflow-hidden rounded-xl bg-amber-50 dark:bg-[#091c15]"
                      >
                        <img
                          src={item.image_url || "/halwa-heritage-hero.webp"}
                          alt={localized.name}
                          className="h-32 w-full object-cover sm:w-32"
                        />
                      </Link>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <Link
                              href={`/products/${encodeURIComponent(item.id)}`}
                              className="text-lg font-bold text-emerald-950 hover:text-emerald-800 dark:text-[#fff3dc] dark:hover:text-[#f4bd45]"
                            >
                              {localized.name}
                            </Link>

                            <p className="mt-1 text-sm text-stone-600 dark:text-[#c5d7cd]">
                              <span className="font-semibold">
                                {formatCurrency(effectiveUnitPrice)}
                              </span>{" "}
                              {dict.cart.eachSuffix}
                              {unitWeight !== null && (
                                <span> · {translateWeight(unitWeight)}</span>
                              )}
                              {item.sf_packaging && (
                                <span>
                                  {" "}
                                  · {translatePackaging(item.sf_packaging)}
                                </span>
                              )}
                            </p>

                            {appliedBulkLabel && (
                              <span className="mt-1 inline-block rounded bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
                                Bulk tier applied: {appliedBulkLabel}
                              </span>
                            )}
                          </div>

                          <div className="text-right">
                            <p className="text-xl font-extrabold tabular-nums text-emerald-800 dark:text-[#f4bd45]">
                              {formatCurrency(effectiveUnitPrice * item.quantity)}
                            </p>
                            {lineWeight !== null && (
                              <p className="mt-0.5 text-xs font-medium text-stone-500 dark:text-[#b4c8bd]">
                                {dict.cart.itemWeight}: {translateWeight(lineWeight)}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Live stock warning */}
                        {(isInactive || isOutOfStock) ? (
                          <p className="mt-2 text-xs font-bold text-red-600 dark:text-red-300">
                            Out of stock — please remove or select another variant.
                          </p>
                        ) : liveStock != null && Number(liveStock) <= 5 ? (
                          <p className="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                            Only {liveStock} pack{Number(liveStock) === 1 ? "" : "s"} left in stock.
                          </p>
                        ) : null}

                        {/* In-cart variant switcher */}
                        {siblings.length > 1 && (
                          <div className="mt-3">
                            <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-stone-600 dark:text-[#c5d7cd]">
                              <span>Pack Variant:</span>
                              <select
                                aria-label={`Switch variant for ${localized.name}`}
                                value={item.id}
                                onChange={(e) => {
                                  const next = siblings.find(
                                    (s) => String(s.id) === e.target.value
                                  );
                                  if (next) {
                                    replaceCartItem(item.id, {
                                      ...next,
                                      description: next.description || "",
                                    });
                                    setEstimate(null);
                                  }
                                }}
                                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-900 outline-none focus:border-emerald-700 dark:border-[#2c5e49] dark:bg-[#091c15] dark:text-[#fff3dc]"
                              >
                                {siblings.map((v) => {
                                  const w = v.sf_weight_grams
                                    ? translateWeight(v.sf_weight_grams)
                                    : v.name;
                                  const pkg = v.sf_packaging
                                    ? ` (${translatePackaging(v.sf_packaging)})`
                                    : "";
                                  return (
                                    <option key={v.id} value={v.id}>
                                      {w}
                                      {pkg} — {formatCurrency(Number(v.price))}
                                    </option>
                                  );
                                })}
                              </select>
                            </label>
                          </div>
                        )}

                        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-stone-100 pt-3 dark:border-[#1c4031]">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                decreaseQuantity(item.id);
                                setEstimate(null);
                              }}
                              aria-label={`Decrease quantity for ${localized.name}`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 text-lg font-bold transition hover:bg-stone-100 dark:border-[#2c5e49] dark:hover:bg-[#15372a]"
                            >
                              −
                            </button>

                            <span className="min-w-6 text-center text-base font-bold tabular-nums">
                              {item.quantity}
                            </span>

                            <button
                              type="button"
                              disabled={atMaxCap || isOutOfStock || isInactive}
                              onClick={() => {
                                increaseQuantity(item.id);
                                setEstimate(null);
                              }}
                              aria-label={`Increase quantity for ${localized.name}`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 text-lg font-bold transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#2c5e49] dark:hover:bg-[#15372a]"
                            >
                              +
                            </button>

                            {atMaxCap && !isOutOfStock && (
                              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                                Max available ({hardCap})
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              removeFromCart(item.id);
                              setEstimate(null);
                            }}
                            className="text-sm font-semibold text-red-600 hover:underline dark:text-red-300"
                          >
                            {dict.cart.remove}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}

              {/* Packaging selector synced to Checkout */}
              <div className="rounded-2xl border border-amber-100 bg-white p-5 shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d]">
                <div className="flex items-center gap-2">
                  <Gift className="h-5 w-5 text-amber-600 dark:text-[#f4bd45]" aria-hidden="true" />
                  <h2 className="text-base font-bold text-emerald-950 dark:text-[#fff3dc]">
                    Packaging Option
                  </h2>
                </div>
                <p className="mt-1 text-xs text-stone-600 dark:text-[#c5d7cd]">
                  Your selection carries straight into checkout and shipping weight calculation.
                </p>

                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPackagingPreference("standard");
                      setEstimate(null);
                    }}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      packagingPreference === "standard"
                        ? "border-emerald-800 bg-emerald-50 dark:border-[#34d399] dark:bg-[#143729]"
                        : "border-stone-200 hover:border-emerald-600 dark:border-[#244e3c]"
                    }`}
                  >
                    <p className="text-sm font-bold text-emerald-950 dark:text-[#fff3dc]">
                      Standard Safe Packaging
                    </p>
                    <p className="mt-0.5 text-xs text-stone-600 dark:text-[#c5d7cd]">
                      Food-grade sealed &amp; transit-cushioned (Included)
                    </p>
                  </button>

                  {giftPackagingEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setPackagingPreference("gift");
                        setEstimate(null);
                      }}
                      className={`rounded-xl border p-3.5 text-left transition ${
                        packagingPreference === "gift"
                          ? "border-amber-600 bg-amber-50 dark:border-[#f4bd45] dark:bg-[#232010]"
                          : "border-stone-200 hover:border-amber-500 dark:border-[#244e3c]"
                      }`}
                    >
                      <p className="text-sm font-bold text-emerald-950 dark:text-[#fff3dc]">
                        Festive Gift Box Packaging
                      </p>
                      <p className="mt-0.5 text-xs text-stone-600 dark:text-[#c5d7cd]">
                        Ribbon-sealed gifting presentation
                        {giftPackagingCharge > 0
                          ? ` (+${formatCurrency(giftPackagingCharge)})`
                          : ""}
                      </p>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <aside className="h-fit rounded-2xl border border-amber-100 bg-white p-6 shadow-sm dark:border-[#244e3c] dark:bg-[#0e261d]">
              <h2 className="mb-5 text-2xl font-black text-emerald-950 dark:text-[#fff3dc]">
                {dict.cart.orderSummary}
              </h2>

              <div className="space-y-3 text-sm">
                <div className="flex justify-between text-base">
                  <span>{dict.cart.subtotal}</span>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(cartTotal)}
                  </span>
                </div>

                {cartProductWeightGrams > 0 && (
                  <div className="flex justify-between text-stone-600 dark:text-[#c5d7cd]">
                    <span>{dict.cart.productsNetWeight}</span>
                    <span className="font-semibold">
                      {translateWeight(cartProductWeightGrams)}
                    </span>
                  </div>
                )}

                {effectivePackagingCharge > 0 && (
                  <div className="flex justify-between text-stone-600 dark:text-[#c5d7cd]">
                    <span>Gift Box Packaging</span>
                    <span className="font-semibold tabular-nums">
                      {formatCurrency(effectivePackagingCharge)}
                    </span>
                  </div>
                )}

                <div className="flex justify-between text-stone-600 dark:text-[#c5d7cd]">
                  <span>{dict.cart.shipping}</span>
                  <span className="font-semibold">
                    {estimate?.serviceable
                      ? formatCurrency(estimate.shippingCharge)
                      : dict.cart.calculatedAtCheckout}
                  </span>
                </div>
              </div>

              {/* Live PIN Delivery Estimator */}
              <form
                onSubmit={handleCheckDeliveryEstimate}
                className="mt-5 rounded-xl border border-stone-200 bg-stone-50 p-3.5 dark:border-[#244e3c] dark:bg-[#091c15]"
              >
                <label
                  htmlFor="cart-pincode-estimate"
                  className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-900 dark:text-[#f4bd45]"
                >
                  <Truck className="h-4 w-4" aria-hidden="true" />
                  Estimate Delivery &amp; Shipping
                </label>
                <div className="mt-2 flex gap-2">
                  <input
                    id="cart-pincode-estimate"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={estimatePincode}
                    onChange={(e) =>
                      setEstimatePincode(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="Enter 6-digit PIN"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-700 dark:border-[#2c5e49] dark:bg-[#0e261d] dark:text-[#fff3dc]"
                  />
                  <button
                    type="submit"
                    disabled={estimating || estimatePincode.length !== 6}
                    className="shrink-0 rounded-lg bg-emerald-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-950 disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#171106]"
                  >
                    {estimating ? "Checking..." : "Check"}
                  </button>
                </div>

                {estimateError && (
                  <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-300">
                    {estimateError}
                  </p>
                )}

                {estimate && (
                  <div className="mt-2.5 text-xs">
                    {estimate.serviceable ? (
                      <div className="space-y-1 text-emerald-900 dark:text-emerald-200">
                        <p className="font-bold">
                          Deliverable via {estimate.courierName || "Shiprocket"}
                          {estimate.estimatedDays ? ` · Est. ${estimate.estimatedDays}` : ""}
                        </p>
                        <p>
                          Shipping: {formatCurrency(estimate.shippingCharge)}
                          {estimate.packagingCharge > 0
                            ? ` · Gift Box: ${formatCurrency(estimate.packagingCharge)}`
                            : ""}
                        </p>
                      </div>
                    ) : (
                      <p className="font-semibold text-red-600 dark:text-red-300">
                        {estimate.error || "PIN code currently not serviceable."}
                      </p>
                    )}
                  </div>
                )}
              </form>

              <div className="my-5 border-t border-stone-200 dark:border-[#244e3c]" />

              <div className="flex justify-between text-xl font-black">
                <span>
                  {estimate?.serviceable ? "Estimated Total" : dict.cart.subtotal}
                </span>
                <span className="tabular-nums text-emerald-800 dark:text-[#f4bd45]">
                  {formatCurrency(
                    estimate?.serviceable
                      ? estimate.payableTotal
                      : cartTotal + effectivePackagingCharge
                  )}
                </span>
              </div>

              <p className="mt-2 text-xs text-stone-500 dark:text-[#b4c8bd]">
                {dict.cart.shippingFormulaNote}
              </p>

              <div className="mt-3 flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Coupons &amp; Rewards Wallet can be applied at checkout.</span>
              </div>

              <Link
                href="/checkout"
                aria-disabled={hasUnavailableItem}
                className={`mt-6 block w-full rounded-xl py-4 text-center text-base font-extrabold text-white shadow-sm transition ${
                  hasUnavailableItem
                    ? "pointer-events-none bg-stone-400"
                    : "bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700"
                }`}
              >
                {dict.cart.proceedToCheckout}
              </Link>

              <Link
                href="/shop"
                className="mt-3 block w-full rounded-xl border-2 border-emerald-800 py-3 text-center text-sm font-bold text-emerald-900 transition hover:bg-emerald-900 hover:text-white dark:border-[#34d399] dark:text-[#d1fae5] dark:hover:bg-[#173f30]"
              >
                {dict.common.continueShopping}
              </Link>
            </aside>
          </div>
        )}
      </section>

      <SiteFooter />
    </main>
  );
}
