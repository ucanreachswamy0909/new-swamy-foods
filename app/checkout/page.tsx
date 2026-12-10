"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Gift,
  MapPin,
  Minus,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  Wallet,
} from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { getCartItemUnitWeightGrams, useCart } from "@/hooks/useCart";
import {
  isValidIndianPincode,
  normalizePincode,
  parseWeightGramsFromName,
  roundMoney,
  type PackagingSelection,
  type PaymentType,
  type ShippingQuoteResult,
} from "@/lib/shipping";
import {
  INDIAN_STATES_AND_UTS,
  composeCityWithDistrict,
  getDistrictsForIndianState,
  normalizeIndianStateName,
  splitCityAndDistrict,
} from "@/lib/indian-states";

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (res: { error?: unknown }) => void) => void;
    };
  }
}

type CatalogProduct = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  category?: string | null;
  stock?: number | null;
  is_active?: boolean | null;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
  sf_halwa_type?: string | null;
  sf_variant_group?: string | null;
  sf_mrp?: number | null;
};

type AppliedCoupon = {
  code: string;
  displayName: string;
  subtotal: number;
  discount: number;
  discountedSubtotal: number;
  appliedOfferTitle?: string | null;
  stackingNote?: string | null;
};

type VisibleCheckoutCoupon = {
  code: string;
  display_name: string;
  description?: string | null;
  campaign_type?: string | null;
  discount_type?: string;
  discount_value?: number;
  min_order_amount?: number;
  max_discount?: number | null;
  min_eligible_weight_grams?: number | null;
  new_customer_only?: boolean;
  eligible_now?: boolean;
  eligibility_note?: string | null;
  estimated_discount?: number;
  is_currently_applicable?: boolean;
  progress_note?: string | null;
};

type AutoRefundNotice = {
  paymentId: string;
  refundId: string | null;
  status: string;
  message: string;
};

type PaymentResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type OrderDetails = {
  customer_name: string;
  customer_mobile: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  packaging_type: PackagingSelection;
  items: Array<{
    id: string;
    name: string;
    price: number;
    quantity: number;
    image_url?: string | null;
  }>;
};

type PendingRecovery = {
  paymentResponse: PaymentResponse;
  orderDetails: OrderDetails;
};

type SavedAddress = {
  id: string;
  label: string;
  customer_name: string;
  customer_mobile: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
  source: "saved" | "order_history";
};

type ShippingMeta = {
  pickupPincode: string;
  packagingWeightGrams: number;
  additionalPackagingWeightGrams: number;
  giftPackagingExtraGrams: number;
  giftPackagingCharge: number;
  freeShippingEnabled: boolean;
  freeShippingThreshold: number | null;
  freeShippingAppliesToDiscounted: boolean;
  serviceabilityMode: string;
  codEnabled: boolean;
  codCharge: number;
};

export default function CheckoutPage() {
  const router = useRouter();
  const { initialized, isAuthenticated, getValidAccessToken } = useAuth();
  const {
    cart,
    cartTotal,
    cartProductWeightGrams,
    packagingPreference,
    setPackagingPreference,
    clearCart,
    increaseQuantity,
    decreaseQuantity,
    removeFromCart,
    replaceCartItem,
  } = useCart();

  const {
    dict,
    t,
    formatCurrency,
    formatNumber,
    translateProduct,
    translatePackaging,
    translateWeight,
  } = useLanguage();

  // Delivery form state (controlled so saved addresses & live PIN recalculation stay in sync)
  const [customerName, setCustomerName] = useState("");
  const [customerMobile, setCustomerMobile] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [stateName, setStateName] = useState("");
  const [pincode, setPincode] = useState("");
  const packagingType: PackagingSelection = packagingPreference;
  const setPackagingType = useCallback(
    (next: PackagingSelection) => {
      setPackagingPreference(next);
    },
    [setPackagingPreference]
  );

  const availableDistricts = useMemo(
    () => getDistrictsForIndianState(stateName),
    [stateName]
  );
  const [paymentType, setPaymentType] = useState<PaymentType>("prepaid");

  // Saved addresses state
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [saveAddressChecked, setSaveAddressChecked] = useState(false);
  const [addressLabel, setAddressLabel] = useState("Home");
  const [isSignedIn, setIsSignedIn] = useState(false);

  // Catalog variants so customers can switch pack weights directly on checkout
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);

  // Shipping quote state (free shipping strictly OFF unless server reports enabled)
  const [shippingMeta, setShippingMeta] = useState<ShippingMeta>({
    pickupPincode: "531027",
    packagingWeightGrams: 100,
    additionalPackagingWeightGrams: 0,
    giftPackagingExtraGrams: 150,
    giftPackagingCharge: 0,
    freeShippingEnabled: false,
    freeShippingThreshold: null,
    freeShippingAppliesToDiscounted: true,
    serviceabilityMode: "all_indian_pincodes",
    codEnabled: false,
    codCharge: 0,
  });
  const [rawShippingQuote, setShippingQuote] =
    useState<ShippingQuoteResult | null>(null);
  const [rawQuoteLoading, setQuoteLoading] = useState(false);
  const [rawQuoteError, setQuoteError] = useState("");
  const [quoteRefreshNonce, setQuoteRefreshNonce] = useState(0);
  const quoteAbortRef = useRef<AbortController | null>(null);

  // Coupons & checkout state
  const [loading, setLoading] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [availableCoupons, setAvailableCoupons] = useState<
    VisibleCheckoutCoupon[]
  >([]);
  const [couponListLoading, setCouponListLoading] = useState(false);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponMessage, setCouponMessage] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(
    null
  );
  const [appliedCartSignature, setAppliedCartSignature] = useState("");
  const [checkoutOfferBanner, setCheckoutOfferBanner] = useState<string | null>(
    null
  );
  const [autoRefundNotice, setAutoRefundNotice] =
    useState<AutoRefundNotice | null>(null);

  const [pendingRecovery, setPendingRecovery] =
    useState<PendingRecovery | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryIsPendingCapture, setRecoveryIsPendingCapture] =
    useState(false);
  const [paymentMessage, setPaymentMessage] = useState("");

  // SWAMY FOODS Rewards Wallet (explicit opt-in only — never auto-applied)
  const [walletLoaded, setWalletLoaded] = useState(false);
  const [walletSpendable, setWalletSpendable] = useState(0);
  const [walletPending, setWalletPending] = useState(0);
  const [walletSuspended, setWalletSuspended] = useState(false);
  const [maxRedeemableReward, setMaxRedeemableReward] = useState(0);
  const [useRewards, setUseRewards] = useState(false);
  const [rewardInputAmount, setRewardInputAmount] = useState("");
  const [appliedRewardDiscount, setAppliedRewardDiscount] = useState(0);
  const [rewardError, setRewardError] = useState("");

  const parsedRewardAmount = useMemo(() => {
    const trimmed = rewardInputAmount.trim();
    if (!trimmed) return undefined;
    const val = Number(trimmed);
    return Number.isFinite(val) && val > 0 ? val : undefined;
  }, [rewardInputAmount]);

  // Load customer's SWAMY FOODS Rewards Wallet balance when signed in
  useEffect(() => {
    let cancelled = false;
    if (!initialized) return;
    if (!isAuthenticated) {
      const resetTimer = window.setTimeout(() => {
        if (cancelled) return;
        setWalletLoaded(false);
        setWalletSpendable(0);
        setWalletPending(0);
        setWalletSuspended(false);
        setUseRewards(false);
        setAppliedRewardDiscount(0);
        setRewardError("");
      }, 0);
      return () => {
        cancelled = true;
        window.clearTimeout(resetTimer);
      };
    }

    const timer = window.setTimeout(async () => {
      try {
        const token = await getValidAccessToken();
        if (!token || cancelled) return;
        const res = await fetch("/api/referrals/me", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const json = await res.json();
        if (!cancelled && res.ok && json?.wallet) {
          setWalletSpendable(Number(json.wallet.spendableAvailableRupees || 0));
          setWalletPending(Number(json.wallet.pendingRupees || 0));
          setWalletSuspended(Boolean(json.account?.is_suspended));
          setWalletLoaded(true);
        }
      } catch {
        // Non-blocking: checkout works seamlessly without wallet preview
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [initialized, isAuthenticated, getValidAccessToken, quoteRefreshNonce]);

  const cartSignature = useMemo(
    () =>
      JSON.stringify(
        cart
          .map((item) => ({
            id: String(item.id),
            quantity: Number(item.quantity || 1),
          }))
          .sort((a, b) => a.id.localeCompare(b.id))
      ),
    [cart]
  );

  const isAppliedCouponStale = Boolean(
    appliedCoupon && appliedCartSignature !== cartSignature
  );

  const activeCoupon = isAppliedCouponStale ? null : appliedCoupon;

  const discountAmount = activeCoupon?.discount || 0;

  const displayedCouponMessage = isAppliedCouponStale
    ? "Your cart changed, so the previous coupon was cleared. Re-apply a coupon if you wish, or continue without one."
    : couponMessage;

  // Load server-filtered eligible coupons whenever auth state or cart changes
  useEffect(() => {
    let cancelled = false;
    if (!initialized) return;

    const loadEligibleCoupons = async () => {
      setCouponListLoading(true);
      try {
        const token = await getValidAccessToken();
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }

        const response = await fetch("/api/coupons", {
          method: "POST",
          headers,
          cache: "no-store",
          body: JSON.stringify({
            items: cart.map((item) => ({
              id: item.id,
              quantity: item.quantity || 1,
            })),
          }),
        });
        const data = await response.json();
        if (
          !cancelled &&
          response.ok &&
          data.success === true &&
          Array.isArray(data.coupons)
        ) {
          setAvailableCoupons(data.coupons as VisibleCheckoutCoupon[]);
        }
      } catch (error) {
        console.error("AVAILABLE COUPONS LOAD ERROR =", error);
      } finally {
        if (!cancelled) setCouponListLoading(false);
      }
    };

    void loadEligibleCoupons();

    return () => {
      cancelled = true;
    };
  }, [initialized, isAuthenticated, getValidAccessToken, cart, cartSignature]);

  // Load shipping config metadata, product variants, active checkout offer banners, and saved addresses
  useEffect(() => {
    let cancelled = false;

    const loadOffers = async () => {
      try {
        const res = await fetch("/api/offers", { cache: "no-store" });
        const json = await res.json();
        if (
          !cancelled &&
          res.ok &&
          json.success === true &&
          Array.isArray(json.checkoutBanners) &&
          json.checkoutBanners.length > 0
        ) {
          const banner = json.checkoutBanners[0];
          setCheckoutOfferBanner(
            String(
              banner.banner_message || banner.banner_text || banner.title || ""
            ).trim() || null
          );
        }
      } catch {
        // Non-blocking promotional banner fetch
      }
    };

    const loadShippingMeta = async () => {
      try {
        const res = await fetch("/api/shipping/quote", { cache: "no-store" });
        const json = await res.json();
        if (!cancelled && res.ok && json.success) {
          const freeShippingEnabled = json.freeShippingEnabled === true;
          setShippingMeta({
            pickupPincode: String(json.pickupPincode || "531027"),
            packagingWeightGrams: Number(json.packagingWeightGrams ?? 100),
            additionalPackagingWeightGrams: Number(
              json.additionalPackagingWeightGrams ?? 0
            ),
            giftPackagingExtraGrams: Number(
              json.giftPackagingExtraGrams ?? 150
            ),
            giftPackagingCharge: Number(json.giftPackagingCharge ?? 0),
            freeShippingEnabled,
            freeShippingThreshold:
              freeShippingEnabled &&
              json.freeShippingThreshold !== null &&
              json.freeShippingThreshold !== undefined
                ? Number(json.freeShippingThreshold)
                : null,
            freeShippingAppliesToDiscounted:
              json.freeShippingAppliesToDiscounted !== false,
            serviceabilityMode: String(
              json.serviceabilityMode || "all_indian_pincodes"
            ),
            codEnabled: json.codEnabled === true,
            codCharge: Number(json.codCharge ?? 0),
          });
        }
      } catch (error) {
        console.error("SHIPPING META LOAD ERROR =", error);
      }
    };

    const loadCatalog = async () => {
      try {
        const res = await fetch("/api/products", { cache: "no-store" });
        const json = await res.json();
        if (!cancelled && res.ok && json.success && Array.isArray(json.products)) {
          setCatalogProducts(json.products);
        }
      } catch (error) {
        console.error("CATALOG LOAD ERROR =", error);
      }
    };

    const loadSavedAddresses = async () => {
      if (!initialized) return;
      setAddressesLoading(true);
      try {
        const token = await getValidAccessToken();

        if (!token) {
          if (!cancelled) setIsSignedIn(false);
          return;
        }

        if (!cancelled) setIsSignedIn(true);

        const res = await fetch("/api/addresses", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });

        const json = await res.json();
        if (
          !cancelled &&
          res.ok &&
          json.success === true &&
          Array.isArray(json.addresses) &&
          json.addresses.length > 0
        ) {
          const list: SavedAddress[] = json.addresses;
          setSavedAddresses(list);

          const defaultAddr =
            list.find((entry) => entry.is_default) || list[0];

          if (defaultAddr) {
            const normalizedState = normalizeIndianStateName(defaultAddr.state);
            const parsedLocation = splitCityAndDistrict(
              defaultAddr.city,
              normalizedState
            );
            setSelectedAddressId(defaultAddr.id);
            setCustomerName((prev) => prev || defaultAddr.customer_name);
            setCustomerMobile((prev) => prev || defaultAddr.customer_mobile);
            setAddress((prev) => prev || defaultAddr.address);
            setCity((prev) => prev || parsedLocation.city);
            setDistrict((prev) => prev || parsedLocation.district);
            setStateName((prev) => prev || normalizedState);
            setPincode((prev) => prev || normalizePincode(defaultAddr.pincode));
          }
        }
      } catch (error) {
        console.error("SAVED ADDRESSES LOAD ERROR =", error);
      } finally {
        if (!cancelled) setAddressesLoading(false);
      }
    };

    void loadOffers();
    void loadShippingMeta();
    void loadCatalog();
    void loadSavedAddresses();

    return () => {
      cancelled = true;
    };
  }, [initialized, isAuthenticated, getValidAccessToken]);

  const applySavedAddress = (saved: SavedAddress) => {
    const normalizedState = normalizeIndianStateName(saved.state);
    const parsedLocation = splitCityAndDistrict(saved.city, normalizedState);
    setSelectedAddressId(saved.id);
    setCustomerName(saved.customer_name);
    setCustomerMobile(saved.customer_mobile);
    setAddress(saved.address);
    setCity(parsedLocation.city);
    setDistrict(parsedLocation.district);
    setStateName(normalizedState);
    setPincode(normalizePincode(saved.pincode));
    setPaymentMessage("");
  };

  // Sibling variants lookup for checkout Order Summary
  const getVariantOptions = useCallback(
    (cartItemId: string, itemName: string) => {
      const current = catalogProducts.find(
        (p) => String(p.id) === String(cartItemId)
      );
      if (!current) return [];

      return catalogProducts
        .filter((candidate) => {
          if (current.sf_variant_group && candidate.sf_variant_group) {
            return candidate.sf_variant_group === current.sf_variant_group;
          }
          if (current.sf_halwa_type && candidate.sf_halwa_type) {
            return candidate.sf_halwa_type === current.sf_halwa_type;
          }
          return candidate.name === itemName;
        })
        .sort((a, b) => {
          const wA =
            Number(a.sf_weight_grams) ||
            parseWeightGramsFromName(a.name) ||
            500;
          const wB =
            Number(b.sf_weight_grams) ||
            parseWeightGramsFromName(b.name) ||
            500;
          if (wA !== wB) return wA - wB;
          return String(a.sf_packaging || "regular").localeCompare(
            String(b.sf_packaging || "regular")
          );
        });
    },
    [catalogProducts]
  );

  const activeCouponCode = activeCoupon?.code || "";

  // Live server-validated shipping quote whenever cart, PIN, packaging, payment type, or coupon changes
  useEffect(() => {
    const cleanPin = pincode.trim();
    if (cart.length === 0 || !isValidIndianPincode(cleanPin)) {
      return;
    }

    const timer = window.setTimeout(async () => {
      quoteAbortRef.current?.abort();
      const controller = new AbortController();
      quoteAbortRef.current = controller;

      setQuoteLoading(true);
      setQuoteError("");

      try {
        const token = await getValidAccessToken();
        const quoteTokenHeader: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (token) {
          quoteTokenHeader.Authorization = `Bearer ${token}`;
        }

        const res = await fetch("/api/shipping/quote", {
          method: "POST",
          headers: quoteTokenHeader,
          signal: controller.signal,
          body: JSON.stringify({
            destinationPincode: cleanPin,
            packagingType,
            paymentType,
            couponCode: activeCouponCode || undefined,
            useRewards,
            rewardAmount: useRewards ? parsedRewardAmount : undefined,
            items: cart.map((item) => ({
              id: item.id,
              quantity: item.quantity || 1,
            })),
          }),
        });

        const json = await res.json();
        if (controller.signal.aborted) return;

        if (!res.ok || json.success !== true || !json.quote) {
          throw new Error(json.error || "Unable to calculate shipping charge.");
        }

        const q = json.quote as ShippingQuoteResult;
        setShippingQuote(q);
        setQuoteError(
          q.serviceable ? "" : q.error || "Delivery unavailable for this PIN code."
        );
        if (typeof json.spendableRewardBalance === "number") {
          setWalletSpendable(json.spendableRewardBalance);
          setWalletLoaded(true);
        }
        if (typeof json.maxRedeemableReward === "number") {
          setMaxRedeemableReward(json.maxRedeemableReward);
        }
        setAppliedRewardDiscount(
          useRewards && typeof json.rewardDiscount === "number"
            ? json.rewardDiscount
            : 0
        );
        setRewardError(
          useRewards && typeof json.rewardError === "string" ? json.rewardError : ""
        );
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setShippingQuote(null);
        setQuoteError(
          err instanceof Error
            ? err.message
            : "Could not calculate delivery charge right now."
        );
      } finally {
        if (!controller.signal.aborted) {
          setQuoteLoading(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      quoteAbortRef.current?.abort();
    };
  }, [
    cart,
    cartSignature,
    pincode,
    packagingType,
    paymentType,
    activeCouponCode,
    useRewards,
    parsedRewardAmount,
    quoteRefreshNonce,
    getValidAccessToken,
  ]);

  const handleApplyCoupon = async (overrideCode?: string) => {
    const rawCode = typeof overrideCode === "string" ? overrideCode : couponInput;
    const code = rawCode.trim().toUpperCase();

    if (!code) {
      setCouponMessage("Please enter or select a coupon code.");
      setAppliedCoupon(null);
      setAppliedCartSignature("");
      return;
    }

    if (cart.length === 0) {
      setCouponMessage("Your cart is empty.");
      return;
    }

    setCouponLoading(true);
    setCouponMessage("");

    try {
      const token = await getValidAccessToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetch("/api/razorpay/order", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "validate_coupon",
          couponCode: code,
          packagingType,
          paymentType,
          ...(isValidIndianPincode(pincode.trim())
            ? { destinationPincode: pincode.trim() }
            : {}),
          items: cart.map((item) => ({
            id: item.id,
            quantity: item.quantity || 1,
          })),
        }),
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error(data.error || "This coupon could not be applied.");
      }

      const subtotal = Number(data.subtotal);
      const discount = Number(data.discount);
      const discountedSubtotal = roundMoney(subtotal - discount);

      if (
        !Number.isFinite(subtotal) ||
        !Number.isFinite(discount) ||
        subtotal < 0 ||
        discount < 0 ||
        discountedSubtotal < 0 ||
        Math.round(subtotal * 100) !== Math.round(Number(cartTotal) * 100)
      ) {
        throw new Error(
          "Cart total changed. Please refresh and apply the coupon again."
        );
      }

      const resolvedCode = String(data.couponCode || code);
      const resolvedDisplayName = String(
        data.couponDisplayName || resolvedCode
      );

      setCouponInput(resolvedDisplayName);
      setAppliedCoupon({
        code: resolvedCode,
        displayName: resolvedDisplayName,
        subtotal,
        discount,
        discountedSubtotal,
        appliedOfferTitle: data.appliedOfferTitle
          ? String(data.appliedOfferTitle)
          : null,
        stackingNote: data.stackingNote ? String(data.stackingNote) : null,
      });

      if (data.quote) {
        setShippingQuote(data.quote as ShippingQuoteResult);
      }

      setAppliedCartSignature(cartSignature);
      setCouponMessage(
        data.stackingNote
          ? String(data.stackingNote)
          : `Coupon ${resolvedDisplayName} applied successfully.`
      );
    } catch (error: unknown) {
      setAppliedCoupon(null);
      setAppliedCartSignature("");
      setCouponMessage(
        error instanceof Error ? error.message : "Unable to validate coupon."
      );
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setAppliedCartSignature("");
    setCouponInput("");
    setCouponMessage(
      "Coupon removed. You can continue checkout without a coupon or apply another eligible code."
    );
  };

  // Derived quote & totals for display (never show stale quote for incomplete/invalid PIN)
  const cleanPincodeInput = pincode.trim();
  const hasValidPincodeInput =
    cart.length > 0 && isValidIndianPincode(cleanPincodeInput);

  const shippingQuote =
    hasValidPincodeInput &&
    rawShippingQuote?.destinationPincode === cleanPincodeInput
      ? rawShippingQuote
      : null;

  const quoteLoading = hasValidPincodeInput ? rawQuoteLoading : false;

  const quoteError =
    cart.length === 0 || !cleanPincodeInput
      ? ""
      : cleanPincodeInput.length < 6
        ? dict.checkout.validationIncompletePin
        : !isValidIndianPincode(cleanPincodeInput)
          ? dict.checkout.validationInvalidPin
          : rawQuoteError;

  const currentGiftFee =
    packagingType === "gift" ? roundMoney(shippingMeta.giftPackagingCharge) : 0;

  const displayedPayableTotal =
    shippingQuote && shippingQuote.serviceable
      ? shippingQuote.payableTotal
      : null;

  const displayedProductWeight = shippingQuote
    ? shippingQuote.productWeightGrams
    : cartProductWeightGrams;

  const displayedStandardPackagingWeight = shippingQuote
    ? shippingQuote.standardPackagingWeightGrams
    : shippingMeta.packagingWeightGrams;

  const displayedAdditionalPackagingWeight = shippingQuote
    ? shippingQuote.additionalPackagingWeightGrams
    : shippingMeta.additionalPackagingWeightGrams;

  const displayedGiftPackagingWeight = shippingQuote
    ? shippingQuote.giftPackagingExtraGrams
    : packagingType === "gift"
      ? shippingMeta.giftPackagingExtraGrams
      : 0;

  const displayedPackagingWeight = shippingQuote
    ? shippingQuote.packagingWeightGrams
    : displayedStandardPackagingWeight +
      displayedAdditionalPackagingWeight +
      displayedGiftPackagingWeight;

  const displayedTotalWeight = shippingQuote
    ? shippingQuote.totalWeightGrams
    : displayedProductWeight + displayedPackagingWeight;

  const displayedChargeableWeight = shippingQuote
    ? shippingQuote.chargeableWeightGrams
    : displayedTotalWeight;

  /**
   * Verify and save the same successful Razorpay payment.
   * If saving fails, retain its payment identifiers so the
   * customer can retry saving without initiating another payment.
   */
  const savePaidOrder = async (
    paymentResponse: PaymentResponse,
    orderDetails: OrderDetails
  ) => {
    setLoading(true);
    setRecoveryMessage("");
    setRecoveryIsPendingCapture(false);

    setPendingRecovery({
      paymentResponse,
      orderDetails,
    });

    try {
      const accessToken = await getValidAccessToken();

      if (!accessToken) {
        throw new Error(
          "Your session has expired. Sign in again, then retry saving this order. Do not pay again."
        );
      }

      const orderResponse = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          razorpay_order_id: paymentResponse.razorpay_order_id,
          razorpay_payment_id: paymentResponse.razorpay_payment_id,
          razorpay_signature: paymentResponse.razorpay_signature,
          customer_name: orderDetails.customer_name,
          customer_mobile: orderDetails.customer_mobile,
          address: orderDetails.address,
          city: orderDetails.city,
          state: orderDetails.state,
          pincode: orderDetails.pincode,
          packaging_type: orderDetails.packaging_type,
          items: orderDetails.items,
        }),
      });

      const orderData = await orderResponse.json();

      if (orderResponse.status === 202 || orderData.paymentPending === true) {
        setRecoveryIsPendingCapture(true);
        setRecoveryMessage(
          `${
            orderData.error ||
            "Your payment is currently authorized and awaiting final bank/Razorpay confirmation."
          } Do not pay again. Wait a few seconds and click Check Status below. Payment ID: ${
            paymentResponse.razorpay_payment_id
          }`
        );
        return;
      }

      if (orderData.autoRefund?.initiated === true) {
        setPendingRecovery(null);
        setRecoveryMessage("");
        setRecoveryIsPendingCapture(false);
        setAutoRefundNotice({
          paymentId: paymentResponse.razorpay_payment_id,
          refundId: orderData.autoRefund.refundId
            ? String(orderData.autoRefund.refundId)
            : null,
          status: String(orderData.autoRefund.status || "initiated"),
          message: String(
            orderData.error ||
              "Your payment was received, but the order could not be created. An automatic Razorpay refund has been initiated."
          ),
        });
        return;
      }

      if (!orderResponse.ok || orderData.success !== true) {
        throw new Error(
          orderData.error ||
            "The payment was received, but order confirmation is still pending."
        );
      }

      setPendingRecovery(null);
      setRecoveryMessage("");
      setRecoveryIsPendingCapture(false);
      setPaymentMessage("");

      clearCart();

      window.location.href = `/orders?success=1&order_id=${encodeURIComponent(
        String(orderData.order?.id || "")
      )}`;
    } catch (error: unknown) {
      console.error("ORDER SAVE / RECOVERY ERROR =", error);

      const message =
        error instanceof Error
          ? error.message
          : "Order confirmation could not be completed.";

      setRecoveryIsPendingCapture(false);
      setRecoveryMessage(
        `${message} Do not pay again. Payment ID: ${paymentResponse.razorpay_payment_id}`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRetryOrderSave = async () => {
    if (!pendingRecovery || loading) return;

    await savePaidOrder(
      pendingRecovery.paymentResponse,
      pendingRecovery.orderDetails
    );
  };

  const handlePlaceOrder = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (loading || pendingRecovery) return;

    try {
      setPaymentMessage("");
      setRecoveryMessage("");

      if (cart.length === 0) {
        setPaymentMessage("Your cart is empty.");
        return;
      }

      const cleanName = customerName.trim();
      const cleanMobile = customerMobile.trim();
      const cleanAddress = address.trim();
      const cleanCity = composeCityWithDistrict(city, district);
      const cleanState = normalizeIndianStateName(stateName);
      const cleanPincode = pincode.trim();

      if (
        !cleanName ||
        !cleanMobile ||
        !cleanAddress ||
        !cleanCity ||
        !cleanState ||
        !cleanPincode
      ) {
        setPaymentMessage(
          !cleanName
            ? dict.checkout.validationName
            : !cleanAddress
              ? dict.checkout.validationAddress
              : !cleanCity
                ? dict.checkout.validationCity
                : !cleanState
                  ? dict.checkout.validationState
                  : dict.checkout.validationPincode
        );
        return;
      }

      if (!/^[0-9]{10}$/.test(cleanMobile)) {
        setPaymentMessage(dict.checkout.validationMobile);
        return;
      }

      if (!isValidIndianPincode(cleanPincode)) {
        setPaymentMessage(dict.checkout.validationPincode);
        return;
      }

      if (quoteLoading) {
        setPaymentMessage(dict.checkout.calculatingShipping);
        return;
      }

      if (!shippingQuote || !shippingQuote.serviceable) {
        setPaymentMessage(
          quoteError ||
            shippingQuote?.error ||
            dict.checkout.validationShippingRequired
        );
        return;
      }

      const accessToken = await getValidAccessToken();

      if (!accessToken) {
        setPaymentMessage("Please sign in before placing your order.");
        router.push("/login?next=/checkout");
        return;
      }

      setLoading(true);

      // Save customer's address if requested (non-blocking)
      if (saveAddressChecked) {
        void fetch("/api/addresses", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            label: addressLabel || "Home",
            customer_name: cleanName,
            customer_mobile: cleanMobile,
            address: cleanAddress,
            city: cleanCity,
            state: cleanState,
            pincode: cleanPincode,
            is_default: savedAddresses.length === 0,
          }),
        }).catch(() => {});
      }

      if (!window.Razorpay) {
        const existingScript = document.querySelector(
          'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
        ) as HTMLScriptElement | null;

        if (existingScript) {
          await new Promise<void>((resolve, reject) => {
            if (window.Razorpay) {
              resolve();
              return;
            }
            existingScript.addEventListener("load", () => resolve(), {
              once: true,
            });
            existingScript.addEventListener(
              "error",
              () => reject(new Error("Razorpay could not be loaded.")),
              { once: true }
            );
          });
        } else {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.async = true;
          document.body.appendChild(script);

          await new Promise<void>((resolve, reject) => {
            script.onload = () => resolve();
            script.onerror = () =>
              reject(new Error("Razorpay could not be loaded."));
          });
        }
      }

      if (paymentType === "cod") {
        setPaymentMessage(
          "Online checkout currently accepts Prepaid payments via Razorpay. Please select Prepaid to proceed."
        );
        setLoading(false);
        return;
      }

      const razorpayResponse = await fetch("/api/razorpay/order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          destinationPincode: cleanPincode,
          packagingType,
          paymentType,
          quoteToken: shippingQuote.quoteToken || undefined,
          useRewards,
          rewardAmount: useRewards ? parsedRewardAmount : undefined,
          delivery: {
            customer_name: cleanName,
            customer_mobile: cleanMobile,
            address: cleanAddress,
            city: cleanCity,
            state: cleanState,
          },
          items: cart.map((item) => ({
            id: item.id,
            quantity: item.quantity || 1,
          })),
          ...(activeCoupon ? { couponCode: activeCoupon.code } : {}),
        }),
      });

      const razorpayData = await razorpayResponse.json();

      if (razorpayData.quote) {
        setShippingQuote(razorpayData.quote as ShippingQuoteResult);
      }

      if (!razorpayResponse.ok || razorpayData.success !== true) {
        throw new Error(
          razorpayData.error || "Unable to create payment order."
        );
      }

      const activeRazorpayOrderId = String(razorpayData.orderId || "").trim();
      const reservedRewardForOrder =
        useRewards && Number(razorpayData.rewardDiscount || 0) > 0;

      const releaseRewardReservation = async (reason: string) => {
        if (!reservedRewardForOrder || !activeRazorpayOrderId) return;
        try {
          const freshToken = (await getValidAccessToken()) || accessToken;
          await fetch("/api/referrals/wallet/release-reservation", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${freshToken}`,
            },
            body: JSON.stringify({
              razorpayOrderId: activeRazorpayOrderId,
              reason,
            }),
          });
        } catch {
          // Best-effort release; reservation also expires automatically
        } finally {
          setQuoteRefreshNonce((n) => n + 1);
        }
      };

      if (
        Math.round(Number(razorpayData.serverTotal) * 100) !==
        Math.round(Number(cartTotal) * 100)
      ) {
        await releaseRewardReservation("Product price mismatch before payment");
        throw new Error(
          "Product prices changed. Please refresh the cart and try again."
        );
      }

      if (
        Math.round(Number(razorpayData.amount)) !==
        Math.round(Number(shippingQuote.payableTotal) * 100)
      ) {
        await releaseRewardReservation("Server payable total refreshed before payment");
        throw new Error(
          "Shipping charges or payable total updated on the server. Please review the updated summary and click Proceed to Payment again."
        );
      }

      const razorpayKeyId = String(
        razorpayData.keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || ""
      ).trim();

      if (!razorpayKeyId) {
        await releaseRewardReservation("Payment gateway key missing");
        throw new Error(
          "Online payment gateway key is not configured on this server. Please contact Swamy Foods support."
        );
      }

      const orderDetails: OrderDetails = {
        customer_name: cleanName,
        customer_mobile: cleanMobile,
        address: cleanAddress,
        city: cleanCity,
        state: cleanState,
        pincode: cleanPincode,
        packaging_type: packagingType,
        items: cart.map((item) => ({
          id: item.id,
          name: item.name,
          price: item.price,
          quantity: item.quantity || 1,
          image_url: item.image_url || null,
        })),
      };

      const options = {
        key: razorpayKeyId,
        amount: razorpayData.amount,
        currency: razorpayData.currency,
        name: "SWAMY FOODS",
        description: activeCoupon
          ? `Swamy Foods Order (${activeCoupon.code})`
          : "Swamy Foods Order",
        order_id: razorpayData.orderId,
        prefill: {
          name: cleanName,
          contact: cleanMobile,
        },
        theme: { color: "#008c3a" },
        retry: {
          enabled: true,
          max_count: 4,
        },
        handler: async function (paymentResponse: PaymentResponse) {
          await savePaidOrder(paymentResponse, orderDetails);
        },
        modal: {
          ondismiss: function () {
            void releaseRewardReservation("Customer dismissed payment window");
            setPaymentMessage(
              "Payment window was closed before completion. Any reserved SWAMY FOODS rewards have been returned to your wallet — you can retry payment whenever you are ready."
            );
            setLoading(false);
          },
        },
      };

      const razorpay = new window.Razorpay(options);

      razorpay.on("payment.failed", function (response: { error?: unknown }) {
        console.error("PAYMENT FAILED =", response.error);
        void releaseRewardReservation("Razorpay payment failed");
        const errObj =
          response.error && typeof response.error === "object"
            ? (response.error as {
                description?: string;
                reason?: string;
              })
            : null;
        const safeDetail = errObj?.description
          ? ` (${errObj.description})`
          : "";
        setPaymentMessage(
          `Payment attempt failed${safeDetail}. No order was confirmed and any reserved SWAMY FOODS rewards have been released. If money was debited, check your bank statement or Orders page before retrying.`
        );
        setLoading(false);
      });

      razorpay.open();
    } catch (error: unknown) {
      console.error("PAYMENT ERROR =", error);
      setPaymentMessage(
        error instanceof Error ? error.message : "Something went wrong."
      );
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col bg-stone-100 text-stone-900">
      <Header />

      <section className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:py-12">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-800">
              {dict.common.brandFull}
            </p>
            <h1 className="mt-1 text-3xl font-black text-stone-900 sm:text-4xl">
              {dict.checkout.heading}
            </h1>
            <p className="mt-1 text-xs text-stone-600">
              {dict.checkout.subtitle}
            </p>
          </div>
          <Link
            href="/cart"
            className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-bold text-stone-700 transition hover:bg-stone-50"
          >
            ← {dict.nav.cart}
          </Link>
        </div>

        {autoRefundNotice && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-sky-300 bg-sky-50 p-6 text-sky-950 shadow-sm"
          >
            <h2 className="text-lg font-bold">
              Order Could Not Be Confirmed — Automatic Refund{" "}
              {autoRefundNotice.status === "processed"
                ? "Completed"
                : autoRefundNotice.status === "failed"
                  ? "Queued for Support Review"
                  : "Initiated"}
            </h2>
            <p className="mt-2 text-sm">{autoRefundNotice.message}</p>
            <div className="mt-3 flex flex-wrap gap-4 font-mono text-xs text-sky-900">
              <span>Payment ID: {autoRefundNotice.paymentId}</span>
              {autoRefundNotice.refundId && (
                <span>Refund ID: {autoRefundNotice.refundId}</span>
              )}
              <span>Status: {autoRefundNotice.status}</span>
            </div>
            <p className="mt-2 text-xs text-sky-800">
              Please do not pay again until you verify stock or retry checkout.
            </p>
          </div>
        )}

        {recoveryMessage && pendingRecovery && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-6 text-amber-950 shadow-sm"
          >
            <h2 className="text-lg font-bold">
              {recoveryIsPendingCapture
                ? "Payment Pending Final Confirmation"
                : dict.checkout.pendingRecoveryTitle}
            </h2>
            <p className="mt-2 text-sm">{recoveryMessage}</p>
            <button
              type="button"
              onClick={handleRetryOrderSave}
              disabled={loading}
              className="mt-4 rounded-xl bg-amber-700 px-5 py-3 text-sm font-bold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              {loading
                ? dict.checkout.retryingSave
                : recoveryIsPendingCapture
                  ? "Check Payment Status & Confirm Order"
                  : dict.checkout.retryOrderSave}
            </button>
          </div>
        )}

        {paymentMessage && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-900 shadow-sm"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <p>{paymentMessage}</p>
          </div>
        )}

        {cart.length === 0 ? (
          <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
            <Package className="mx-auto mb-4 h-14 w-14 text-emerald-700" />
            <h2 className="text-2xl font-bold">{dict.checkout.emptyCartTitle}</h2>
            <p className="mt-2 text-stone-500">{dict.checkout.emptyCartBody}</p>
            <Link
              href="/shop"
              className="mt-6 inline-block rounded-xl bg-emerald-800 px-8 py-3 font-bold text-white hover:bg-emerald-900"
            >
              {dict.common.continueShopping}
            </Link>
          </div>
        ) : (
          <form onSubmit={handlePlaceOrder}>
            <div className="grid gap-8 lg:grid-cols-12">
              {/* LEFT COLUMN: ADDRESSES, FORM & PACKAGING */}
              <div className="space-y-6 lg:col-span-7">
                {/* SAVED / PREVIOUS ADDRESSES */}
                {(addressesLoading || savedAddresses.length > 0) && (
                  <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <h2 className="flex items-center gap-2 text-lg font-bold text-stone-900">
                        <MapPin className="h-5 w-5 text-emerald-700" />
                        {dict.checkout.savedAddressesHeading}
                      </h2>
                      {addressesLoading ? (
                        <span className="text-xs text-stone-500">
                          {dict.common.loading}
                        </span>
                      ) : (
                        <span className="text-xs text-stone-500">
                          {dict.checkout.manageAtOrderHint}
                        </span>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {savedAddresses.map((saved) => {
                        const active = selectedAddressId === saved.id;
                        return (
                          <button
                            key={saved.id}
                            type="button"
                            onClick={() => applySavedAddress(saved)}
                            className={`rounded-xl border p-4 text-left transition ${
                              active
                                ? "border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700/20"
                                : "border-stone-200 bg-white hover:border-emerald-400 hover:bg-stone-50"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                                {saved.label}
                              </span>
                              <span className="font-mono text-xs font-bold text-stone-700">
                                {dict.invoice.pinLabel} {saved.pincode}
                              </span>
                            </div>
                            <p className="mt-2 font-bold text-stone-900">
                              {saved.customer_name}
                            </p>
                            <p className="mt-1 line-clamp-2 text-xs text-stone-600">
                              {saved.address}, {saved.city}, {saved.state}
                            </p>
                            <p className="mt-1 text-xs font-medium text-stone-500">
                              {dict.invoice.mobileLabel} {saved.customer_mobile}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* DELIVERY ADDRESS INPUT FORM */}
                <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
                  <h2 className="mb-6 flex items-center gap-2 text-2xl font-bold text-stone-900">
                    <Truck className="h-6 w-6 text-emerald-700" />
                    {dict.checkout.deliveryDetails}
                  </h2>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="checkout-name"
                        className="mb-2 block text-sm font-semibold text-stone-800"
                      >
                        {dict.checkout.fullNameLabel}
                      </label>
                      <input
                        id="checkout-name"
                        name="customer_name"
                        type="text"
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder={dict.checkout.fullNamePlaceholder}
                        autoComplete="name"
                        className="w-full rounded-xl border border-stone-300 px-4 py-3 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="checkout-mobile"
                        className="mb-2 block text-sm font-semibold text-stone-800"
                      >
                        {dict.checkout.mobileLabel}
                      </label>
                      <input
                        id="checkout-mobile"
                        name="customer_mobile"
                        type="tel"
                        required
                        maxLength={10}
                        inputMode="numeric"
                        autoComplete="tel"
                        value={customerMobile}
                        onChange={(e) =>
                          setCustomerMobile(
                            e.target.value.replace(/\D/g, "").slice(0, 10)
                          )
                        }
                        placeholder={dict.checkout.mobilePlaceholder}
                        className="w-full rounded-xl border border-stone-300 px-4 py-3 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <div className="mt-5">
                    <label
                      htmlFor="checkout-address"
                      className="mb-2 block text-sm font-semibold text-stone-800"
                    >
                      {dict.checkout.addressLabel}
                    </label>
                    <textarea
                      id="checkout-address"
                      name="address"
                      required
                      rows={3}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      autoComplete="street-address"
                      placeholder={dict.checkout.addressPlaceholder}
                      className="w-full rounded-xl border border-stone-300 px-4 py-3 text-sm outline-none focus:border-emerald-700"
                    />
                  </div>

                  <div className="mt-5 grid gap-5 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="checkout-state"
                        className="mb-2 block text-sm font-semibold text-stone-800"
                      >
                        {dict.checkout.stateLabel}
                      </label>
                      <select
                        id="checkout-state"
                        name="state"
                        required
                        value={stateName}
                        onChange={(e) => {
                          const nextState = e.target.value;
                          setSelectedAddressId("");
                          setStateName(nextState);
                          setDistrict("");
                        }}
                        autoComplete="address-level1"
                        className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-700"
                      >
                        <option value="">Select Indian State / UT</option>
                        {stateName &&
                          !INDIAN_STATES_AND_UTS.some(
                            (s) => s.name === stateName
                          ) && <option value={stateName}>{stateName}</option>}
                        <optgroup label="States">
                          {INDIAN_STATES_AND_UTS.filter(
                            (s) => s.type === "state"
                          ).map((st) => (
                            <option key={st.code} value={st.name}>
                              {st.name}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="Union Territories">
                          {INDIAN_STATES_AND_UTS.filter(
                            (s) => s.type === "ut"
                          ).map((ut) => (
                            <option key={ut.code} value={ut.name}>
                              {ut.name}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="checkout-district"
                        className="mb-2 block text-sm font-semibold text-stone-800"
                      >
                        District
                      </label>
                      {availableDistricts.length > 0 ? (
                        <select
                          id="checkout-district"
                          name="district"
                          value={district}
                          onChange={(e) => {
                            setSelectedAddressId("");
                            setDistrict(e.target.value);
                          }}
                          className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-700"
                        >
                          <option value="">Select District (Optional)</option>
                          {district && !availableDistricts.includes(district) && (
                            <option value={district}>{district}</option>
                          )}
                          {availableDistricts.map((dist) => (
                            <option key={dist} value={dist}>
                              {dist}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="checkout-district"
                          name="district"
                          type="text"
                          value={district}
                          onChange={(e) => {
                            setSelectedAddressId("");
                            setDistrict(e.target.value);
                          }}
                          placeholder="Enter District"
                          className="w-full rounded-xl border border-stone-300 px-4 py-3 text-sm outline-none focus:border-emerald-700"
                        />
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="checkout-city"
                        className="mb-2 block text-sm font-semibold text-stone-800"
                      >
                        {dict.checkout.cityLabel}
                      </label>
                      <input
                        id="checkout-city"
                        name="city"
                        type="text"
                        required
                        value={city}
                        onChange={(e) => {
                          setSelectedAddressId("");
                          setCity(e.target.value);
                        }}
                        autoComplete="address-level2"
                        placeholder={dict.checkout.cityPlaceholder}
                        className="w-full rounded-xl border border-stone-300 px-4 py-3 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="checkout-pincode"
                        className="mb-2 block text-sm font-semibold text-stone-800"
                      >
                        {dict.checkout.pincodeLabel}
                      </label>
                      <input
                        id="checkout-pincode"
                        name="pincode"
                        type="text"
                        required
                        maxLength={6}
                        inputMode="numeric"
                        autoComplete="postal-code"
                        value={pincode}
                        onChange={(e) => {
                          setSelectedAddressId("");
                          setPincode(normalizePincode(e.target.value));
                        }}
                        placeholder={dict.checkout.pincodePlaceholder}
                        className="w-full rounded-xl border border-stone-300 px-4 py-3 font-mono text-sm font-bold outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  {/* LIVE PIN SERVICEABILITY BANNER */}
                  <div className="mt-4">
                    {quoteLoading ? (
                      <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xs font-medium text-stone-700">
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-700 border-t-transparent" />
                        {dict.checkout.calculatingShipping} ({pincode})
                      </div>
                    ) : shippingQuote && shippingQuote.serviceable ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                        <div className="flex items-center gap-2 font-semibold">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                          <span>
                            PIN <strong>{shippingQuote.destinationPincode}</strong>
                            {shippingQuote.courierName
                              ? ` · ${shippingQuote.courierName}`
                              : shippingQuote.zone?.name
                                ? ` · ${shippingQuote.zone.name}`
                                : ""}
                            {shippingQuote.estimatedDays
                              ? ` · ${shippingQuote.estimatedDays}`
                              : ""}
                          </span>
                        </div>
                        <span className="font-bold text-emerald-800">
                          {shippingQuote.freeShippingApplied
                            ? dict.common.free
                            : formatCurrency(shippingQuote.shippingCharge)}
                        </span>
                      </div>
                    ) : quoteError ? (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800"
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                          <span>{quoteError}</span>
                        </div>
                        {isValidIndianPincode(pincode.trim()) && (
                          <button
                            type="button"
                            onClick={() => setQuoteRefreshNonce((n) => n + 1)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Retry Quote
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-stone-500">
                        {dict.checkout.enterSixDigitPin} ({dict.checkout.pickupOrigin}{" "}
                        <span className="font-mono font-semibold">
                          {shippingMeta.pickupPincode}
                        </span>
                        )
                      </p>
                    )}
                  </div>

                  {/* SAVE ADDRESS OPTION */}
                  {isSignedIn && (
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3">
                      <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-stone-800">
                        <input
                          type="checkbox"
                          checked={saveAddressChecked}
                          onChange={(e) =>
                            setSaveAddressChecked(e.target.checked)
                          }
                          className="h-4 w-4 accent-emerald-700"
                        />
                        {dict.checkout.saveAddressCheckbox}
                      </label>

                      {saveAddressChecked && (
                        <select
                          aria-label={dict.checkout.addressLabelInput}
                          value={addressLabel}
                          onChange={(e) => setAddressLabel(e.target.value)}
                          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800"
                        >
                          <option value="Home">Home</option>
                          <option value="Work">Work</option>
                          <option value="Family">Family</option>
                          <option value="Other">Other</option>
                        </select>
                      )}
                    </div>
                  )}
                </section>

                {/* PACKAGING SELECTION */}
                <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
                  <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-stone-900">
                    <Gift className="h-5 w-5 text-amber-600" />
                    {dict.checkout.packagingHeading}
                  </h2>
                  <p className="mb-4 text-xs text-stone-500">
                    {dict.checkout.shippingPreviewHeading}
                  </p>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setPackagingType("standard")}
                      aria-pressed={packagingType === "standard"}
                      className={`rounded-xl border p-4 text-left transition ${
                        packagingType === "standard"
                          ? "border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700/20"
                          : "border-stone-200 bg-white hover:border-stone-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-stone-900">
                          {dict.checkout.standardPackTitle}
                        </span>
                        <span className="text-xs font-bold text-emerald-800">
                          {dict.common.free}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-stone-600">
                        {dict.checkout.standardPackDesc} (+
                        {translateWeight(shippingMeta.packagingWeightGrams)})
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPackagingType("gift")}
                      aria-pressed={packagingType === "gift"}
                      className={`rounded-xl border p-4 text-left transition ${
                        packagingType === "gift"
                          ? "border-amber-600 bg-amber-50 ring-2 ring-amber-600/20"
                          : "border-stone-200 bg-white hover:border-stone-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-stone-900">
                          {dict.checkout.giftPackTitle}
                        </span>
                        <span className="text-xs font-bold text-amber-800">
                          {shippingMeta.giftPackagingCharge > 0
                            ? `+${formatCurrency(shippingMeta.giftPackagingCharge)}`
                            : dict.common.free}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-stone-600">
                        {dict.checkout.giftPackDesc} (+
                        {translateWeight(
                          shippingMeta.packagingWeightGrams +
                            shippingMeta.giftPackagingExtraGrams
                        )}
                        )
                      </p>
                    </button>
                  </div>

                  {shippingMeta.codEnabled && (
                    <div className="mt-5 border-t border-stone-200 pt-5">
                      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-stone-700">
                        Payment Type (Affects Shipping Quote)
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => setPaymentType("prepaid")}
                          aria-pressed={paymentType === "prepaid"}
                          className={`rounded-xl border px-4 py-3 text-left text-xs font-bold transition ${
                            paymentType === "prepaid"
                              ? "border-emerald-700 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-700/20"
                              : "border-stone-200 bg-white text-stone-700 hover:border-stone-300"
                          }`}
                        >
                          Prepaid (UPI / Card / NetBanking)
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaymentType("cod")}
                          aria-pressed={paymentType === "cod"}
                          className={`rounded-xl border px-4 py-3 text-left text-xs font-bold transition ${
                            paymentType === "cod"
                              ? "border-amber-600 bg-amber-50 text-amber-900 ring-2 ring-amber-600/20"
                              : "border-stone-200 bg-white text-stone-700 hover:border-stone-300"
                          }`}
                        >
                          Cash on Delivery (COD Quote Preview)
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {/* RIGHT COLUMN: ORDER SUMMARY, COUPON & SHIPPING BREAKDOWN */}
              <div className="lg:col-span-5">
                <div className="sticky top-6 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
                  <h2 className="mb-5 text-2xl font-bold text-stone-900">
                    {dict.checkout.orderSummaryHeading}
                  </h2>

                  <div className="space-y-4">
                    {cart.map((item) => {
                      const unitWeight = getCartItemUnitWeightGrams(item);
                      const qty = item.quantity || 1;
                      const lineWeight =
                        unitWeight !== null ? unitWeight * qty : null;
                      const variantOptions = getVariantOptions(
                        item.id,
                        item.name
                      );
                      const localizedItem = translateProduct(item);

                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5"
                        >
                          <div className="flex justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-stone-900">
                                {localizedItem.name}
                              </p>
                              <p className="mt-0.5 text-xs text-stone-600">
                                {formatCurrency(Number(item.price))}{" "}
                                {dict.cart.eachSuffix}
                                {unitWeight !== null && (
                                  <span>
                                    {" "}
                                    · {translateWeight(unitWeight)}
                                  </span>
                                )}
                              </p>
                              {lineWeight !== null && (
                                <p className="mt-0.5 text-xs font-semibold text-emerald-800">
                                  {dict.cart.itemWeight}:{" "}
                                  {translateWeight(lineWeight)}
                                </p>
                              )}
                            </div>

                            <p className="shrink-0 font-bold text-stone-900">
                              {formatCurrency(Number(item.price) * qty)}
                            </p>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-1.5 py-1">
                              <button
                                type="button"
                                aria-label="-"
                                onClick={() => decreaseQuantity(item.id)}
                                className="rounded p-1 text-stone-700 hover:bg-stone-100"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-6 text-center text-xs font-bold">
                                {qty}
                              </span>
                              <button
                                type="button"
                                aria-label="+"
                                onClick={() => increaseQuantity(item.id)}
                                className="rounded p-1 text-stone-700 hover:bg-stone-100"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={dict.cart.remove}
                                onClick={() => removeFromCart(item.id)}
                                className="ml-1 rounded p-1 text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            {variantOptions.length > 1 && (
                              <select
                                aria-label={dict.checkout.switchVariantLabel}
                                value={item.id}
                                onChange={(e) => {
                                  const next = variantOptions.find(
                                    (opt) =>
                                      String(opt.id) === e.target.value
                                  );
                                  if (next) {
                                    replaceCartItem(item.id, {
                                      ...next,
                                      description: next.description || "",
                                    });
                                  }
                                }}
                                className="max-w-[200px] rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-800 outline-none focus:border-emerald-700"
                              >
                                {variantOptions.map((opt) => {
                                  const optW =
                                    Number(opt.sf_weight_grams) ||
                                    parseWeightGramsFromName(opt.name);
                                  const pack = translatePackaging(opt.sf_packaging);
                                  return (
                                    <option key={opt.id} value={opt.id}>
                                      {optW
                                        ? translateWeight(optW)
                                        : translateProduct(opt).name}{" "}
                                      ({pack}) - {formatCurrency(Number(opt.price))}
                                    </option>
                                  );
                                })}
                              </select>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* ACTIVE CHECKOUT OFFER BANNER (ADMIN-CONFIGURED) */}
                  {checkoutOfferBanner && (
                    <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-950">
                      <Gift className="h-4 w-4 shrink-0 text-amber-700" />
                      <span>{checkoutOfferBanner}</span>
                    </div>
                  )}

                  {/* COUPON BOX (OPTIONAL — NEVER AUTO-APPLIED) */}
                  <div className="my-5 rounded-xl border border-dashed border-emerald-600 bg-emerald-50/30 p-4">
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="coupon-code"
                        className="flex items-center gap-1.5 text-sm font-bold text-stone-800"
                      >
                        <Tag className="h-4 w-4 text-emerald-700" />
                        {dict.checkout.couponsHeading}
                      </label>
                      <span className="text-[11px] font-semibold text-stone-500">
                        Optional
                      </span>
                    </div>
                    <p className="mb-3 text-[11px] text-stone-600">
                      Coupons are optional. You can proceed straight to payment without one, or apply an eligible offer below.
                    </p>

                    {/* Server-filtered eligible offers (MADUGULA HALWA only shown to eligible newly registered customers) */}
                    {!couponListLoading && availableCoupons.length > 0 && (
                      <div className="mb-3 space-y-2">
                        {availableCoupons.map((coupon) => {
                          const isApplied = activeCoupon?.code === coupon.code;
                          const discountText =
                            coupon.discount_type === "percentage" ||
                            coupon.discount_type === "percent"
                              ? `${coupon.discount_value}% OFF`
                              : coupon.discount_value != null
                                ? `${formatCurrency(coupon.discount_value)} OFF`
                                : "Special Offer";
                          const isApplicable =
                            typeof coupon.eligible_now === "boolean"
                              ? coupon.eligible_now
                              : coupon.is_currently_applicable !== false;
                          const noteText =
                            coupon.eligibility_note || coupon.progress_note || null;

                          return (
                            <div
                              key={coupon.code}
                              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                                isApplied
                                  ? "border-emerald-600 bg-emerald-100/70"
                                  : "border-emerald-200 bg-white"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs font-black tracking-wide text-emerald-900">
                                    {coupon.display_name}
                                  </span>
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                    {discountText}
                                  </span>
                                  {coupon.new_customer_only && (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                      New Customer Welcome
                                    </span>
                                  )}
                                </div>
                                {coupon.description && (
                                  <p className="mt-1 text-[11px] text-stone-600">
                                    {coupon.description}
                                  </p>
                                )}
                                {noteText && (
                                  <p className="mt-1 text-[11px] font-semibold text-amber-800">
                                    {noteText}
                                  </p>
                                )}
                              </div>
                              {isApplied ? (
                                <button
                                  type="button"
                                  disabled={loading || !!pendingRecovery}
                                  onClick={handleRemoveCoupon}
                                  className="shrink-0 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-[11px] font-bold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {dict.checkout.removeCoupon}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={
                                    couponLoading ||
                                    loading ||
                                    !!pendingRecovery ||
                                    !isApplicable
                                  }
                                  onClick={() => {
                                    setCouponInput(coupon.display_name);
                                    void handleApplyCoupon(coupon.code);
                                  }}
                                  className="shrink-0 rounded-lg bg-emerald-800 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-900 disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-600"
                                >
                                  {isApplicable ? "Apply" : "Not Eligible Yet"}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="coupon-code"
                        type="text"
                        value={couponInput}
                        onChange={(event) => {
                          setCouponInput(event.target.value.toUpperCase());
                          if (appliedCoupon) {
                            setAppliedCoupon(null);
                            setAppliedCartSignature("");
                            setCouponMessage("");
                          }
                        }}
                        placeholder={
                          couponListLoading
                            ? dict.common.loading
                            : "Enter coupon code (optional)"
                        }
                        disabled={
                          couponLoading ||
                          loading ||
                          !!pendingRecovery ||
                          !!activeCoupon
                        }
                        className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm uppercase outline-none focus:border-emerald-700"
                      />

                      {activeCoupon ? (
                        <button
                          type="button"
                          onClick={handleRemoveCoupon}
                          disabled={loading || !!pendingRecovery}
                          className="rounded-xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          {dict.checkout.removeCoupon}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleApplyCoupon()}
                          disabled={
                            !couponInput.trim() ||
                            couponLoading ||
                            loading ||
                            !!pendingRecovery
                          }
                          className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:bg-stone-300"
                        >
                          {couponLoading
                            ? dict.checkout.applyingCoupon
                            : dict.checkout.applyCoupon}
                        </button>
                      )}
                    </div>

                    {displayedCouponMessage && (
                      <p
                        className={`mt-2 text-xs font-medium ${
                          activeCoupon
                            ? "text-emerald-700"
                            : displayedCouponMessage.startsWith("Coupon removed") ||
                                displayedCouponMessage.startsWith("Your cart changed")
                              ? "text-stone-700"
                              : "text-rose-700"
                        }`}
                      >
                        {displayedCouponMessage}
                        {!activeCoupon &&
                          !displayedCouponMessage.startsWith("Coupon removed") &&
                          !displayedCouponMessage.startsWith("Your cart changed") && (
                            <span className="ml-1 font-normal text-stone-600">
                              You can still complete your order without a coupon.
                            </span>
                          )}
                      </p>
                    )}
                  </div>

                  {/* SWAMY FOODS REWARDS WALLET (OPT-IN STORE CREDIT ONLY) */}
                  {isAuthenticated &&
                    walletLoaded &&
                    (walletSpendable > 0 || walletPending > 0) && (
                      <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <label className="flex cursor-pointer items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={useRewards}
                              disabled={walletSpendable <= 0 || walletSuspended}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setUseRewards(checked);
                                if (!checked) {
                                  setAppliedRewardDiscount(0);
                                  setRewardError("");
                                }
                              }}
                              className="mt-0.5 h-4 w-4 rounded border-emerald-600 text-emerald-700 focus:ring-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                            />
                            <div>
                              <span className="flex items-center gap-1.5 text-sm font-extrabold text-emerald-950">
                                <Wallet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                                Use My SWAMY FOODS Rewards
                              </span>
                              <p className="mt-0.5 text-xs text-emerald-900/80">
                                Available store credit:{" "}
                                <strong className="font-mono font-bold">
                                  {formatCurrency(walletSpendable)}
                                </strong>
                                {walletPending > 0 && (
                                  <span className="ml-1.5 text-amber-800">
                                    ({formatCurrency(walletPending)} pending unlock)
                                  </span>
                                )}
                              </p>
                            </div>
                          </label>
                          {useRewards && appliedRewardDiscount > 0 && (
                            <span className="shrink-0 rounded-md bg-emerald-800 px-2 py-0.5 font-mono text-xs font-bold text-white">
                              − {formatCurrency(appliedRewardDiscount)}
                            </span>
                          )}
                        </div>

                        {walletSuspended && (
                          <p className="mt-2 text-xs font-semibold text-rose-700">
                            Your rewards wallet is currently under admin review and cannot be
                            redeemed right now.
                          </p>
                        )}

                        {useRewards && walletSpendable > 0 && !walletSuspended && (
                          <div className="mt-3 space-y-2 border-t border-emerald-200/80 pt-3">
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min={1}
                                step="1"
                                max={maxRedeemableReward || walletSpendable}
                                value={rewardInputAmount}
                                onChange={(e) => setRewardInputAmount(e.target.value)}
                                placeholder={
                                  maxRedeemableReward > 0
                                    ? `Up to ₹${maxRedeemableReward} (leave blank for max)`
                                    : "Amount in ₹ (blank = max eligible)"
                                }
                                className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-stone-900 focus:border-emerald-700 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setRewardInputAmount("")}
                                className="shrink-0 rounded-lg border border-emerald-700 bg-white px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-50"
                              >
                                Use Max
                              </button>
                            </div>
                            {rewardError && (
                              <p className="text-xs font-semibold text-rose-700">
                                {rewardError}
                              </p>
                            )}
                          </div>
                        )}

                        <p className="mt-2 text-[11px] text-emerald-900/75">
                          Store credit only — redeemable strictly on SWAMY FOODS purchases
                          after eligible coupons. Never auto-applied without your selection.
                        </p>
                      </div>
                    )}

                  {/* FREE SHIPPING NUDGE (ONLY WHEN ADMIN EXPLICITLY ENABLED FREE SHIPPING) */}
                  {shippingMeta.freeShippingEnabled &&
                    shippingMeta.freeShippingThreshold !== null &&
                    shippingQuote?.serviceable &&
                    shippingQuote.freeShippingEnabled &&
                    !shippingQuote.freeShippingApplied &&
                    shippingQuote.amountForFreeShipping !== null &&
                    shippingQuote.amountForFreeShipping > 0 && (
                      <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
                        <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>
                          {t(dict.checkout.freeShippingNudge, {
                            amount: formatNumber(
                              shippingQuote.amountForFreeShipping
                            ),
                          })}
                        </span>
                      </div>
                    )}

                  {/* WEIGHT & SHIPPING DETAILS PANEL */}
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs text-stone-700">
                    <div className="mb-2 flex items-center justify-between gap-2 font-bold text-stone-900">
                      <span>{dict.checkout.shippingPreviewHeading}</span>
                      {shippingQuote?.serviceable ? (
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            shippingQuote.rateSource === "verified_courier_api"
                              ? "bg-emerald-100 text-emerald-900"
                              : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {shippingQuote.rateSource === "verified_courier_api"
                            ? "Shiprocket Live"
                            : "Admin Estimated Fallback"}
                        </span>
                      ) : (
                        <span className="font-mono">
                          {shippingQuote?.pickupPincode ||
                            shippingMeta.pickupPincode}{" "}
                          →{" "}
                          {isValidIndianPincode(pincode.trim())
                            ? pincode.trim()
                            : "______"}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span>Pickup PIN</span>
                        <span className="font-mono font-semibold">
                          {shippingQuote?.pickupPincode ||
                            shippingMeta.pickupPincode}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Delivery PIN</span>
                        <span className="font-mono font-semibold">
                          {isValidIndianPincode(pincode.trim())
                            ? pincode.trim()
                            : "Enter 6-digit PIN"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>{dict.checkout.productWeightLabel}</span>
                        <span className="font-semibold">
                          {translateWeight(displayedProductWeight)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          {dict.checkout.packagingWeightLabel}
                          {displayedAdditionalPackagingWeight > 0 ||
                          displayedGiftPackagingWeight > 0
                            ? ` (${displayedStandardPackagingWeight}g${
                                displayedAdditionalPackagingWeight > 0
                                  ? ` + ${displayedAdditionalPackagingWeight}g`
                                  : ""
                              }${
                                displayedGiftPackagingWeight > 0
                                  ? ` + ${displayedGiftPackagingWeight}g gift`
                                  : ""
                              })`
                            : ""}
                        </span>
                        <span className="font-semibold">
                          {translateWeight(displayedPackagingWeight)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-stone-200 pt-1.5 font-semibold text-stone-900">
                        <span>Total Actual Weight</span>
                        <span>{translateWeight(displayedTotalWeight)}</span>
                      </div>

                      {shippingQuote?.volumetricWeightGrams != null && (
                        <div className="flex justify-between">
                          <span>
                            Volumetric Weight
                            {shippingQuote.dimensions
                              ? ` (${shippingQuote.dimensions.lengthCm}×${shippingQuote.dimensions.breadthCm}×${shippingQuote.dimensions.heightCm} cm)`
                              : ""}
                          </span>
                          <span className="font-semibold">
                            {translateWeight(shippingQuote.volumetricWeightGrams)}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between font-bold text-stone-900">
                        <span>Chargeable Weight</span>
                        <span>
                          {translateWeight(displayedChargeableWeight)}
                        </span>
                      </div>

                      {shippingQuote?.serviceable && (
                        <>
                          {shippingQuote.courierName && (
                            <div className="flex justify-between pt-1">
                              <span>Courier Partner</span>
                              <span className="font-semibold text-emerald-800">
                                {shippingQuote.courierName}
                              </span>
                            </div>
                          )}
                          {shippingQuote.zone && (
                            <div className="flex justify-between">
                              <span>{dict.checkout.serviceableZoneLabel}</span>
                              <span className="font-semibold text-emerald-800">
                                {shippingQuote.zone.name}
                              </span>
                            </div>
                          )}
                          {shippingQuote.slab && (
                            <div className="flex justify-between">
                              <span>{dict.checkout.weightSlabLabel}</span>
                              <span className="font-semibold">
                                {shippingQuote.slab.label}
                              </span>
                            </div>
                          )}
                          {shippingQuote.estimatedDays && (
                            <div className="flex justify-between">
                              <span>{dict.checkout.estimatedDelivery}</span>
                              <span className="font-semibold">
                                {shippingQuote.estimatedDays}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between gap-2 text-[11px] text-stone-500">
                            <span className="shrink-0">
                              {dict.checkout.rateSourceLabel}
                            </span>
                            <span className="text-right font-semibold text-stone-700">
                              {shippingQuote.rateSource === "verified_courier_api"
                                ? "Shiprocket Live"
                                : "Admin Estimated Fallback"}
                            </span>
                          </div>
                          {shippingQuote.dimensionsWarning && (
                            <p className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                              {shippingQuote.dimensionsWarning}
                            </p>
                          )}
                          {shippingQuote.fallbackNotice && (
                            <p className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                              {shippingQuote.fallbackNotice}
                            </p>
                          )}
                        </>
                      )}

                      {quoteError && (
                        <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-800">
                          <span>{quoteError}</span>
                          {isValidIndianPincode(pincode.trim()) && (
                            <button
                              type="button"
                              onClick={() => setQuoteRefreshNonce((n) => n + 1)}
                              className="shrink-0 font-bold underline"
                            >
                              Retry
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* PRICE SUMMARY */}
                  <div className="mt-5 space-y-2.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-stone-600">
                        {dict.checkout.productSubtotal}
                      </span>
                      <span className="font-semibold">
                        {formatCurrency(cartTotal)}
                      </span>
                    </div>

                    <div className="flex justify-between text-emerald-700">
                      <span>
                        {dict.checkout.couponDiscount}
                        {activeCoupon
                          ? ` (${activeCoupon.displayName})`
                          : ""}
                      </span>
                      <span className="font-semibold">
                        − {formatCurrency(discountAmount)}
                      </span>
                    </div>

                    {useRewards && appliedRewardDiscount > 0 && (
                      <div className="flex justify-between text-emerald-800">
                        <span className="font-semibold">
                          SWAMY FOODS Rewards Credit
                        </span>
                        <span className="font-bold">
                          − {formatCurrency(appliedRewardDiscount)}
                        </span>
                      </div>
                    )}

                    {currentGiftFee > 0 && (
                      <div className="flex justify-between text-stone-700">
                        <span>{dict.checkout.giftPackagingFee}</span>
                        <span className="font-semibold">
                          {formatCurrency(currentGiftFee)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between">
                      <span className="text-stone-600">
                        {dict.checkout.deliveryChargeLabel}
                        {isValidIndianPincode(pincode.trim())
                          ? ` (${pincode.trim()})`
                          : ""}
                      </span>
                      {quoteLoading ? (
                        <span className="text-xs font-medium text-stone-500">
                          {dict.checkout.calculatingShipping}
                        </span>
                      ) : shippingQuote && shippingQuote.serviceable ? (
                        shippingQuote.freeShippingApplied ? (
                          <span className="flex items-center gap-2 font-bold text-emerald-700">
                            {shippingQuote.baseShippingCharge > 0 && (
                              <span className="text-xs font-normal text-stone-400 line-through">
                                {formatCurrency(shippingQuote.baseShippingCharge)}
                              </span>
                            )}
                            {dict.common.free}
                          </span>
                        ) : (
                          <span className="font-bold text-stone-900">
                            {formatCurrency(shippingQuote.shippingCharge)}
                          </span>
                        )
                      ) : (
                        <span className="text-xs font-semibold text-rose-700">
                          {isValidIndianPincode(pincode.trim())
                            ? quoteError
                              ? "Unable to calculate"
                              : dict.shop.unavailable
                            : dict.checkout.pincodePlaceholder}
                        </span>
                      )}
                    </div>

                    {shippingQuote?.serviceable && shippingQuote.codCharge > 0 && (
                      <div className="flex justify-between text-stone-700">
                        <span>COD Handling Charge</span>
                        <span className="font-semibold">
                          {formatCurrency(shippingQuote.codCharge)}
                        </span>
                      </div>
                    )}

                    <div className="my-3 border-t border-stone-200" />

                    <div className="flex items-baseline justify-between text-xl font-black text-stone-900">
                      <span>{dict.checkout.finalPayable}</span>
                      {displayedPayableTotal !== null ? (
                        <span className="text-emerald-800">
                          {formatCurrency(displayedPayableTotal)}
                        </span>
                      ) : (
                        <span className="text-sm font-bold text-amber-800">
                          Pending delivery charge
                        </span>
                      )}
                    </div>
                    {displayedPayableTotal === null && (
                      <p className="text-xs text-stone-500">
                        Final payable amount will appear once a serviceable
                        6-digit delivery PIN code is verified.
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={
                      loading ||
                      !!pendingRecovery ||
                      couponLoading ||
                      quoteLoading ||
                      !shippingQuote?.serviceable ||
                      displayedPayableTotal === null
                    }
                    className="mt-6 w-full rounded-xl bg-orange-500 py-4 text-base font-black text-white shadow-sm transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500"
                  >
                    {pendingRecovery
                      ? dict.checkout.pendingRecoveryTitle
                      : loading
                        ? dict.checkout.processingPayment
                        : quoteLoading
                          ? dict.checkout.calculatingShipping
                          : !isValidIndianPincode(pincode.trim())
                            ? dict.checkout.validationPincode
                            : !shippingQuote?.serviceable ||
                                displayedPayableTotal === null
                              ? dict.checkout.deliveryUnavailableTitle
                              : t(dict.checkout.payNowButton, {
                                  amount: formatNumber(displayedPayableTotal),
                                })}
                  </button>

                  <p className="mt-3 flex items-center gap-1.5 text-xs text-stone-500">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
                    {dict.checkout.securePaymentNote}
                  </p>
                </div>
              </div>
            </div>
          </form>
        )}
      </section>

      <SiteFooter />
    </main>
  );
}
