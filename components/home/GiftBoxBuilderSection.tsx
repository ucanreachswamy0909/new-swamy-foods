"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Gift,
  Minus,
  Package,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import { useCart } from "@/hooks/useCart";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { parseWeightGramsFromName } from "@/lib/shipping";

export type GiftBuilderProduct = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  stock?: number | null;
  is_active?: boolean | null;
  category?: string | null;
  category_name?: string | null;
  category_slug?: string | null;
  product_type?: string | null;
  sf_weight_grams?: number | null;
  sf_halwa_type?: string | null;
  sf_packaging?: string | null;
};

type VerifiedBoxResponse = {
  success: boolean;
  error?: string;
  targetWeightGrams?: number;
  packagingType?: "standard" | "gift";
  totalProductWeightGrams?: number;
  remainingWeightGrams?: number;
  targetMet?: boolean;
  subtotal?: number;
  giftPackagingCharge?: number;
  giftPackagingExtraGrams?: number;
  configuredGiftFee?: number;
  estimatedTotalBeforeShipping?: number;
  items?: Array<{
    id: string;
    name: string;
    price: number;
    quantity: number;
    image_url: string | null;
    sf_weight_grams: number;
    sf_packaging: string | null;
    line_weight_grams: number;
    line_total: number;
  }>;
};

const BOX_TARGETS = [
  { grams: 1000, label: "1 KG", note: "Family Tasting Box" },
  { grams: 2000, label: "2 KG", note: "Festive Celebration Box" },
  { grams: 5000, label: "5 KG", note: "Grand Gifting & Bulk Box" },
] as const;

function isApprovedHalwaBuilderProduct(product: GiftBuilderProduct): boolean {
  const name = String(product.name || "").toLowerCase();
  if (!name.includes("halwa")) return false;
  if (product.is_active === false) return false;
  if (
    product.stock !== undefined &&
    product.stock !== null &&
    Number(product.stock) <= 0
  ) {
    return false;
  }
  const combined = [
    name,
    product.category,
    product.category_name,
    product.category_slug,
    product.product_type,
    product.sf_halwa_type,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  return [
    "madugula",
    "normal halwa",
    "kaju halwa",
    "badam halwa",
    "mixed dry fruits",
    "organic bellam",
  ].some((k) => combined.includes(k));
}

function getUnitWeight(product: GiftBuilderProduct): number {
  const dbW = Number(product.sf_weight_grams);
  if (Number.isFinite(dbW) && dbW > 0) return Math.round(dbW);
  return parseWeightGramsFromName(product.name) ?? 500;
}

function formatWeight(grams: number): string {
  if (grams >= 1000) {
    const kg = grams / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(2)} kg`;
  }
  return `${grams} g`;
}

export default function GiftBoxBuilderSection({
  products,
}: {
  products: GiftBuilderProduct[];
}) {
  const { addItemsToCart } = useCart();
  const { formatCurrency, translateProduct } = useLanguage();

  const eligibleProducts = useMemo(
    () => products.filter(isApprovedHalwaBuilderProduct),
    [products]
  );

  const [targetWeightGrams, setTargetWeightGrams] = useState<number>(1000);
  const [packagingType, setPackagingType] = useState<"standard" | "gift">(
    "gift"
  );
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [configuredGiftFee, setConfiguredGiftFee] = useState<number>(0);
  const [verifiedData, setVerifiedData] = useState<VerifiedBoxResponse | null>(
    null
  );
  const [verifying, setVerifying] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [addedSuccess, setAddedSuccess] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Fetch Admin-configured gift box packaging surcharge on mount
  useEffect(() => {
    let active = true;
    fetch("/api/gift-box/verify", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json?.success && typeof json.configuredGiftFee === "number") {
          setConfiguredGiftFee(json.configuredGiftFee);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const selectedEntries = useMemo(() => {
    return Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([id, quantity]) => ({ id, quantity }));
  }, [quantities]);

  const localWeightGrams = useMemo(() => {
    const byId = new Map(eligibleProducts.map((p) => [p.id, p]));
    return selectedEntries.reduce((sum, entry) => {
      const prod = byId.get(entry.id);
      if (!prod) return sum;
      return sum + getUnitWeight(prod) * entry.quantity;
    }, 0);
  }, [eligibleProducts, selectedEntries]);

  const localSubtotal = useMemo(() => {
    const byId = new Map(eligibleProducts.map((p) => [p.id, p]));
    return selectedEntries.reduce((sum, entry) => {
      const prod = byId.get(entry.id);
      if (!prod) return sum;
      return sum + Number(prod.price) * entry.quantity;
    }, 0);
  }, [eligibleProducts, selectedEntries]);

  // Live server-side verification whenever selection changes
  useEffect(() => {
    if (selectedEntries.length === 0) {
      abortRef.current?.abort();
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setVerifying(true);
      setErrorMessage("");

      try {
        const response = await fetch("/api/gift-box/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: selectedEntries,
            targetWeightGrams,
            packagingType,
          }),
          signal: controller.signal,
        });
        const json = (await response.json().catch(() => null)) as
          | VerifiedBoxResponse
          | null;

        if (!response.ok || !json?.success) {
          setVerifiedData(null);
          setErrorMessage(
            json?.error || "Could not verify gift box pricing right now."
          );
        } else {
          setVerifiedData(json);
          if (typeof json.configuredGiftFee === "number") {
            setConfiguredGiftFee(json.configuredGiftFee);
          }
        }
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          setErrorMessage("Unable to reach server verification. Please retry.");
        }
      } finally {
        setVerifying(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [selectedEntries, targetWeightGrams, packagingType]);

  function adjustQty(product: GiftBuilderProduct, delta: number) {
    setAddedSuccess(false);
    setErrorMessage("");
    setQuantities((prev) => {
      const current = prev[product.id] || 0;
      const maxStock =
        product.stock !== undefined &&
        product.stock !== null &&
        Number(product.stock) > 0
          ? Math.min(20, Number(product.stock))
          : 20;
      const next = Math.max(0, Math.min(maxStock, current + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[product.id];
        if (Object.keys(copy).length === 0) {
          setVerifiedData(null);
          setVerifying(false);
        }
        return copy;
      }
      return { ...prev, [product.id]: next };
    });
  }

  async function handleAddCustomBoxToCart() {
    if (selectedEntries.length === 0 || submitting) return;

    setSubmitting(true);
    setErrorMessage("");
    setAddedSuccess(false);

    try {
      const response = await fetch("/api/gift-box/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: selectedEntries,
          targetWeightGrams,
          packagingType,
        }),
      });
      const json = (await response.json().catch(() => null)) as
        | VerifiedBoxResponse
        | null;

      if (!response.ok || !json?.success || !Array.isArray(json.items)) {
        setErrorMessage(
          json?.error || "Could not verify selected items before adding to cart."
        );
        return;
      }

      const productById = new Map(eligibleProducts.map((p) => [p.id, p]));
      const verifiedCartEntries: Array<{
        product: GiftBuilderProduct & { description: string };
        quantity: number;
      }> = [];

      for (const verifiedItem of json.items) {
        const base = productById.get(verifiedItem.id);
        if (!base) continue;
        verifiedCartEntries.push({
          product: {
            ...base,
            description: base.description || "",
            price: verifiedItem.price,
            sf_weight_grams: verifiedItem.sf_weight_grams,
          },
          quantity: verifiedItem.quantity,
        });
      }

      if (verifiedCartEntries.length === 0) {
        setErrorMessage("Please select at least one available Halwa pack.");
        return;
      }

      addItemsToCart(verifiedCartEntries);

      try {
        window.sessionStorage.setItem(
          "swamy_preferred_packaging",
          packagingType
        );
      } catch {
        // Non-blocking storage hint for checkout
      }

      setVerifiedData(json);
      setAddedSuccess(true);
    } catch {
      setErrorMessage("Network error while verifying custom gift box.");
    } finally {
      setSubmitting(false);
    }
  }

  const effectiveVerified = selectedEntries.length > 0 ? verifiedData : null;
  const displayWeight =
    effectiveVerified?.totalProductWeightGrams ?? localWeightGrams;
  const displaySubtotal = effectiveVerified?.subtotal ?? localSubtotal;
  const displayGiftFee =
    effectiveVerified?.giftPackagingCharge ??
    (packagingType === "gift" ? configuredGiftFee : 0);
  const displayTotal =
    effectiveVerified?.estimatedTotalBeforeShipping ??
    displaySubtotal + displayGiftFee;
  const progressPct = Math.min(
    100,
    Math.round((displayWeight / targetWeightGrams) * 100)
  );
  const targetMet = displayWeight >= targetWeightGrams;

  return (
    <section
      id="build-your-box"
      className="relative overflow-hidden border-y border-[#e7d3a7] bg-gradient-to-b from-[#fffdf7] via-[#fff6e3] to-[#fffaf0] py-10 sm:py-12 dark:border-[#1f4233] dark:from-[#081b14] dark:via-[#0b231a] dark:to-[#071711]"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
              Interactive Custom Assortment
            </p>
            <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl lg:text-4xl dark:text-[#fff3dc]">
              Build Your Own Halwa Gift Box
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#5b4430] dark:text-[#c7d9ce]">
              Mix your favourite Madugula Halwa varieties and weights into a
              personalised family box or festive gift hamper. Every weight and
              price is verified live from our store catalog.
            </p>
          </div>

          {/* Configurable Bundle Size Selector */}
          <div
            className="inline-flex flex-wrap gap-2 rounded-2xl border border-[#e3c78d] bg-white p-1.5 shadow-sm dark:border-[#254e3c] dark:bg-[#0e261d]"
            role="tablist"
            aria-label="Choose custom box target weight"
          >
            {BOX_TARGETS.map((target) => {
              const active = targetWeightGrams === target.grams;
              return (
                <button
                  key={target.grams}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTargetWeightGrams(target.grams)}
                  className={`rounded-xl px-4 py-2 text-left transition ${
                    active
                      ? "bg-[#064531] text-[#fff8e7] shadow-sm dark:bg-[#f4bd45] dark:text-[#161006]"
                      : "text-[#064531] hover:bg-[#fff3dc] dark:text-[#dceae2] dark:hover:bg-[#153528]"
                  }`}
                >
                  <span className="block text-sm font-black tabular-nums">
                    {target.label}
                  </span>
                  <span
                    className={`block text-[11px] font-medium ${
                      active
                        ? "text-[#f4bd45] dark:text-[#2a1a05]"
                        : "text-[#6b533b] dark:text-[#9eb7aa]"
                    }`}
                  >
                    {target.note}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {eligibleProducts.length === 0 ? (
          <div className="mt-10 rounded-3xl border border-[#e5cb95] bg-white p-8 text-center dark:border-[#244e3c] dark:bg-[#0e261d]">
            <p className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
              Fresh Madugula Halwa assortments are being restocked.
            </p>
            <Link
              href="/shop"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#064531] px-5 py-3 text-sm font-bold text-white hover:bg-[#085a40]"
            >
              Browse Shop Catalog
            </Link>
          </div>
        ) : (
          <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.85fr)] lg:items-start">
            {/* LEFT: HALWA VARIETY SELECTOR */}
            <div className="grid gap-4 sm:grid-cols-2">
              {eligibleProducts.slice(0, 8).map((product) => {
                const localized = translateProduct(product);
                const qty = quantities[product.id] || 0;
                const unitWeight = getUnitWeight(product);

                return (
                  <div
                    key={product.id}
                    className={`flex gap-4 rounded-2xl border p-4 transition-all ${
                      qty > 0
                        ? "border-2 border-[#064531] bg-white shadow-md ring-2 ring-[#064531]/10 dark:border-[#f4bd45] dark:bg-[#112e23] dark:ring-[#f4bd45]/20"
                        : "border-[#e8d5ae] bg-white/95 hover:border-[#cfa53d] dark:border-[#234a39] dark:bg-[#0e261d]"
                    }`}
                  >
                    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-[#ebd7ac] bg-[#1a1008] sm:h-28 sm:w-28 dark:border-[#26503e]">
                      <img
                        src={product.image_url || "/madugula-halwa-original.png"}
                        alt={localized.name}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (img.dataset.fb === "1") return;
                          img.dataset.fb = "1";
                          img.src = "/madugula-halwa-original.png";
                        }}
                        className="h-full w-full object-cover"
                      />
                      {qty > 0 && (
                        <span className="absolute right-1.5 top-1.5 rounded-md bg-[#064531] px-1.5 py-0.5 text-[10px] font-black text-[#f4bd45] shadow">
                          ×{qty}
                        </span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div>
                        <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#a66213] dark:text-[#f4bd45]">
                          {formatWeight(unitWeight)}
                        </p>
                        <h3 className="mt-1 line-clamp-2 text-sm font-extrabold leading-snug text-[#1b140d] sm:text-base dark:text-[#fff3dc]">
                          {localized.name}
                        </h3>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="text-lg font-black tabular-nums text-[#064531] dark:text-[#f4bd45]">
                          {formatCurrency(Number(product.price))}
                        </span>

                        {qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => adjustQty(product, 1)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#064531] px-4 text-xs font-extrabold text-[#fff8e7] transition hover:bg-[#085c41] dark:bg-[#f4bd45] dark:text-[#161006] dark:hover:bg-[#ffd166]"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            Add
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1 rounded-xl border border-[#064531]/35 bg-[#fff8e7] p-0.5 dark:border-[#f4bd45]/50 dark:bg-[#081b14]">
                            <button
                              type="button"
                              onClick={() => adjustQty(product, -1)}
                              aria-label={`Remove one ${localized.name}`}
                              className="grid h-8 w-8 place-items-center rounded-lg text-[#064531] transition hover:bg-[#f3e2bb] dark:text-[#fff3dc] dark:hover:bg-[#173b2d]"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <span className="min-w-6 text-center text-xs font-black tabular-nums text-[#064531] dark:text-[#f4bd45]">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => adjustQty(product, 1)}
                              aria-label={`Add one more ${localized.name}`}
                              className="grid h-8 w-8 place-items-center rounded-lg bg-[#064531] text-white transition hover:bg-[#095c41] dark:bg-[#f4bd45] dark:text-[#161006]"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* RIGHT: LIVE SERVER-VERIFIED BOX SUMMARY */}
            <aside className="rounded-3xl border-2 border-[#d9b25f] bg-[#063123] p-6 text-[#fff9ed] shadow-xl lg:sticky lg:top-24 dark:border-[#cfa53d]/60 dark:bg-[#092017]">
              <div className="flex items-center justify-between gap-3 border-b border-white/15 pb-4">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#f4bd45]">
                    Your Custom Box
                  </p>
                  <h3 className="swamy-serif mt-1 text-xl font-bold text-white">
                    {formatWeight(targetWeightGrams)} Assortment
                  </h3>
                </div>
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#f4bd45]/15 text-[#f4bd45]">
                  <Gift className="h-5 w-5" aria-hidden="true" />
                </span>
              </div>

              {/* Weight Progress Bar */}
              <div className="mt-5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-emerald-100/85">Selected Net Weight</span>
                  <span className="tabular-nums text-[#f4bd45]">
                    {formatWeight(displayWeight)} / {formatWeight(targetWeightGrams)}
                  </span>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      targetMet
                        ? "bg-gradient-to-r from-[#f4bd45] to-[#fbbf24]"
                        : "bg-gradient-to-r from-emerald-400 to-[#f4bd45]"
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-emerald-100/80">
                  {displayWeight === 0
                    ? "Select Halwa packs on the left to fill your custom box."
                    : targetMet
                      ? "Your custom assortment has reached your target box size."
                      : `Add ${formatWeight(targetWeightGrams - displayWeight)} more to reach your ${formatWeight(targetWeightGrams)} target (or add anytime).`}
                </p>
              </div>

              {/* Packaging Selector */}
              <div className="mt-5 border-t border-white/15 pt-4">
                <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#f4bd45]">
                  Gift Packaging Option
                </p>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPackagingType("standard")}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                      packagingType === "standard"
                        ? "border-[#f4bd45] bg-[#0b4431] text-white"
                        : "border-white/15 bg-white/5 text-emerald-100/80 hover:border-white/30"
                    }`}
                  >
                    <Package className="h-4 w-4 text-[#f4bd45]" aria-hidden="true" />
                    <span className="mt-1.5 text-xs font-extrabold">
                      Standard Pack
                    </span>
                    <span className="text-[11px] text-emerald-200/80">
                      Included
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPackagingType("gift")}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                      packagingType === "gift"
                        ? "border-[#f4bd45] bg-[#0b4431] text-white"
                        : "border-white/15 bg-white/5 text-emerald-100/80 hover:border-white/30"
                    }`}
                  >
                    <Sparkles className="h-4 w-4 text-[#f4bd45]" aria-hidden="true" />
                    <span className="mt-1.5 text-xs font-extrabold">
                      Festive Gift Box
                    </span>
                    <span className="text-[11px] tabular-nums text-emerald-200/80">
                      {configuredGiftFee > 0
                        ? `+${formatCurrency(configuredGiftFee)}`
                        : "Complimentary"}
                    </span>
                  </button>
                </div>
              </div>

              {/* Selected Line Items */}
              {selectedEntries.length > 0 && (
                <ul className="mt-4 max-h-40 space-y-2 overflow-y-auto border-t border-white/15 pt-4 text-xs">
                  {(verifiedData?.items || []).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 text-emerald-50"
                    >
                      <span className="truncate">
                        {item.quantity} × {item.name}
                      </span>
                      <span className="shrink-0 font-bold tabular-nums text-[#f4bd45]">
                        {formatCurrency(item.line_total)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Totals */}
              <div className="mt-5 space-y-2 border-t border-white/15 pt-4 text-sm">
                <div className="flex items-center justify-between text-emerald-100/85">
                  <span>Halwa Subtotal</span>
                  <span className="font-bold tabular-nums text-white">
                    {formatCurrency(displaySubtotal)}
                  </span>
                </div>
                {packagingType === "gift" && (
                  <div className="flex items-center justify-between text-emerald-100/85">
                    <span>Gift Box Packaging</span>
                    <span className="font-bold tabular-nums text-white">
                      {displayGiftFee > 0
                        ? formatCurrency(displayGiftFee)
                        : "Included"}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-white/15 pt-2.5 text-base font-black">
                  <span>Verified Box Total</span>
                  <span className="tabular-nums text-[#f4bd45]">
                    {verifying ? "Verifying..." : formatCurrency(displayTotal)}
                  </span>
                </div>
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-200/80">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#f4bd45]" aria-hidden="true" />
                  <span>
                    Prices &amp; stock verified server-side. Live Shiprocket
                    courier charge is calculated at checkout.
                  </span>
                </p>
              </div>

              {errorMessage && (
                <p
                  role="alert"
                  className="mt-3 rounded-xl border border-rose-400/40 bg-rose-950/60 px-3 py-2 text-xs font-semibold text-rose-200"
                >
                  {errorMessage}
                </p>
              )}

              {addedSuccess && (
                <div
                  role="status"
                  className="mt-3 rounded-xl border border-emerald-400/40 bg-emerald-950/70 p-3 text-xs text-emerald-100"
                >
                  <p className="flex items-center gap-1.5 font-bold text-[#f4bd45]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Custom Halwa Box added to your cart!
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <Link
                      href="/cart"
                      className="inline-flex flex-1 items-center justify-center rounded-lg border border-white/25 px-3 py-2 font-bold text-white hover:bg-white/10"
                    >
                      View Cart
                    </Link>
                    <Link
                      href="/checkout"
                      className="inline-flex flex-1 items-center justify-center rounded-lg bg-[#f4bd45] px-3 py-2 font-extrabold text-[#161006] hover:bg-[#ffd166]"
                    >
                      Checkout →
                    </Link>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={selectedEntries.length === 0 || submitting || verifying}
                onClick={handleAddCustomBoxToCart}
                className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#f4bd45] to-[#e59819] px-5 py-3 text-sm font-black text-[#1a1004] shadow-lg transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                {submitting
                  ? "Verifying & Adding..."
                  : "Add Custom Box to Cart"}
              </button>
            </aside>
          </div>
        )}
      </div>
    </section>
  );
}
