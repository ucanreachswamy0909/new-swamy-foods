
"use client";

import { useEffect, useMemo, useState } from "react";
import Header from "@/components/layout/Header";
import { useCart } from "@/hooks/useCart";
import { supabase } from "@/lib/supabase";

declare global {
  interface Window {
    Razorpay: any;
  }
}

type AppliedCoupon = {
  code: string;
  subtotal: number;
  discount: number;
  payableTotal: number;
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

export default function CheckoutPage() {
  const { cart, cartTotal, clearCart } = useCart();

  const [loading, setLoading] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [availableCoupons, setAvailableCoupons] = useState<
    Array<{
      code: string;
      discount_type?: string;
      discount_value?: number;
      min_order_amount?: number;
    }>
  >([]);
  const [couponListLoading, setCouponListLoading] = useState(false);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponMessage, setCouponMessage] = useState("");
  const [appliedCoupon, setAppliedCoupon] =
    useState<AppliedCoupon | null>(null);
  const [appliedCartSignature, setAppliedCartSignature] = useState("");

  const [pendingRecovery, setPendingRecovery] =
    useState<PendingRecovery | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [paymentMessage, setPaymentMessage] = useState("");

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

  useEffect(() => {
    let cancelled = false;

    const loadCoupons = async () => {
      setCouponListLoading(true);

      try {
        const response = await fetch("/api/coupons", {
          cache: "no-store",
        });
        const data = await response.json();

        if (
          !cancelled &&
          response.ok &&
          data.success === true &&
          Array.isArray(data.coupons)
        ) {
          setAvailableCoupons(data.coupons);
        }
      } catch (error) {
        console.error("AVAILABLE COUPONS LOAD ERROR =", error);
      } finally {
        if (!cancelled) setCouponListLoading(false);
      }
    };

    void loadCoupons();

    return () => {
      cancelled = true;
    };
  }, []);

  const activeCoupon =
    appliedCoupon && appliedCartSignature === cartSignature
      ? appliedCoupon
      : null;

  const discountAmount = activeCoupon?.discount || 0;
  const payableTotal = activeCoupon?.payableTotal ?? cartTotal;

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();

    if (!code) {
      setCouponMessage("Please enter a coupon code.");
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
      const response = await fetch("/api/razorpay/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "validate_coupon",
          couponCode: code,
          items: cart.map((item) => ({
            id: item.id,
            quantity: item.quantity || 1,
          })),
        }),
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error(
          data.error || "This coupon could not be applied."
        );
      }

      const subtotal = Number(data.subtotal);
      const discount = Number(data.discount);
      const payable = Number(data.payableTotal ?? data.payable);

      if (
        !Number.isFinite(subtotal) ||
        !Number.isFinite(discount) ||
        !Number.isFinite(payable) ||
        subtotal < 0 ||
        discount < 0 ||
        payable < 0 ||
        Math.round(subtotal * 100) !==
          Math.round(Number(cartTotal) * 100)
      ) {
        throw new Error(
          "Cart total changed. Please refresh and apply the coupon again."
        );
      }

      setAppliedCoupon({
        code: String(data.couponCode || code),
        subtotal,
        discount,
        payableTotal: payable,
      });

      setAppliedCartSignature(cartSignature);
      setCouponMessage(
        `Coupon ${String(data.couponCode || code)} applied successfully.`
      );
    } catch (error: any) {
      setAppliedCoupon(null);
      setAppliedCartSignature("");
      setCouponMessage(
        error?.message || "Unable to validate coupon."
      );
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setAppliedCartSignature("");
    setCouponInput("");
    setCouponMessage("Coupon removed.");
  };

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

    setPendingRecovery({
      paymentResponse,
      orderDetails,
    });

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        throw new Error(
          "Your session has expired. Sign in again, then retry saving this order. Do not pay again."
        );
      }

      const orderResponse = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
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
          items: orderDetails.items,
        }),
      });

      const orderData = await orderResponse.json();

      if (!orderResponse.ok || orderData.success !== true) {
        throw new Error(
          orderData.error ||
            "The payment was received, but order confirmation is still pending."
        );
      }

      setPendingRecovery(null);
      setRecoveryMessage("");
      setPaymentMessage("");

      clearCart();

      window.location.href =
        `/orders?success=1&order_id=${encodeURIComponent(
          String(orderData.order?.id || "")
        )}`;
    } catch (error: any) {
      console.error("ORDER SAVE / RECOVERY ERROR =", error);

      const message =
        error?.message ||
        "Order confirmation could not be completed.";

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

  const handlePlaceOrder = async (
    e: React.FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault();

    if (loading || pendingRecovery) return;

    const formElement = e.currentTarget;
    const formData = new FormData(formElement);

    try {
      setPaymentMessage("");
      setRecoveryMessage("");

      if (cart.length === 0) {
        alert("Your cart is empty.");
        return;
      }

      if (appliedCoupon && !activeCoupon) {
        alert(
          "Your cart changed after applying the coupon. Please apply the coupon again."
        );
        return;
      }

      const customerName = String(
        formData.get("customer_name") || ""
      ).trim();

      const customerMobile = String(
        formData.get("customer_mobile") || ""
      ).trim();

      const address = String(
        formData.get("address") || ""
      ).trim();

      const city = String(formData.get("city") || "").trim();
      const state = String(formData.get("state") || "").trim();
      const pincode = String(
        formData.get("pincode") || ""
      ).trim();

      if (
        !customerName ||
        !customerMobile ||
        !address ||
        !city ||
        !state ||
        !pincode
      ) {
        alert("Please fill all delivery details.");
        return;
      }

      if (!/^[0-9]{10}$/.test(customerMobile)) {
        alert("Please enter a valid 10-digit mobile number.");
        return;
      }

      if (!/^[0-9]{6}$/.test(pincode)) {
        alert("Please enter a valid 6-digit PIN code.");
        return;
      }

      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        alert("Please sign in before placing your order.");
        window.location.href = "/login?next=/checkout";
        return;
      }

      setLoading(true);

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
          script.src =
            "https://checkout.razorpay.com/v1/checkout.js";
          script.async = true;
          document.body.appendChild(script);

          await new Promise<void>((resolve, reject) => {
            script.onload = () => resolve();
            script.onerror = () =>
              reject(new Error("Razorpay could not be loaded."));
          });
        }
      }

      const razorpayResponse = await fetch("/api/razorpay/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: cart.map((item) => ({
            id: item.id,
            quantity: item.quantity || 1,
          })),
          ...(activeCoupon
            ? { couponCode: activeCoupon.code }
            : {}),
        }),
      });

      const razorpayData = await razorpayResponse.json();

      if (!razorpayResponse.ok || razorpayData.success !== true) {
        throw new Error(
          razorpayData.error || "Unable to create payment order."
        );
      }

      if (
        Math.round(Number(razorpayData.serverTotal) * 100) !==
        Math.round(Number(cartTotal) * 100)
      ) {
        throw new Error(
          "Product prices changed. Please refresh the cart and try again."
        );
      }

      if (
        Math.round(Number(razorpayData.amount)) !==
        Math.round(payableTotal * 100)
      ) {
        throw new Error(
          "The final payable amount changed. Please reapply the coupon and try again."
        );
      }

      const orderDetails: OrderDetails = {
        customer_name: customerName,
        customer_mobile: customerMobile,
        address,
        city,
        state,
        pincode,
        items: cart.map((item) => ({
          id: item.id,
          name: item.name,
          price: item.price,
          quantity: item.quantity || 1,
          image_url: item.image_url || null,
        })),
      };

      const options = {
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: razorpayData.amount,
        currency: razorpayData.currency,
        name: "SWAMY FOODS",
        description: activeCoupon
          ? `Swamy Foods Order (${activeCoupon.code})`
          : "Swamy Foods Order",
        order_id: razorpayData.orderId,
        prefill: {
          name: customerName,
          contact: customerMobile,
        },
        theme: { color: "#008c3a" },

        // Ask Razorpay Checkout to offer retry where supported.
        retry: {
          enabled: true,
          max_count: 4,
        },

        handler: async function (paymentResponse: PaymentResponse) {
          await savePaidOrder(paymentResponse, orderDetails);
        },

        modal: {
          ondismiss: function () {
            setLoading(false);
          },
        },
      };

      const razorpay = new window.Razorpay(options);

      razorpay.on("payment.failed", function (response: any) {
        console.error("PAYMENT FAILED =", response.error);

        setPaymentMessage(
          "This payment attempt failed. If money was deducted or the status is unclear, check with your bank before starting another payment. You can retry through Razorpay Checkout if it offers that option."
        );

        setLoading(false);
      });

      razorpay.open();
    } catch (error: any) {
      console.error("PAYMENT ERROR =", error);

      setPaymentMessage(
        error?.message || "Something went wrong."
      );

      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-gray-100">
      <Header />

      <section className="mx-auto max-w-7xl px-6 py-12">
        <h1 className="mb-8 text-4xl font-bold">Checkout</h1>

        {recoveryMessage && pendingRecovery && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-6 text-amber-950"
          >
            <h2 className="text-lg font-bold">
              Payment received — order confirmation pending
            </h2>

            <p className="mt-2 text-sm">
              {recoveryMessage}
            </p>

            <p className="mt-2 text-sm">
              Retry saves the order using the same payment details.
              It does not intentionally start a new payment.
            </p>

            <button
              type="button"
              onClick={handleRetryOrderSave}
              disabled={loading}
              className="mt-4 rounded-lg bg-amber-700 px-5 py-3 font-bold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              {loading ? "Retrying order save..." : "Retry Order Confirmation"}
            </button>
          </div>
        )}

        {paymentMessage && (
          <div
            role="status"
            className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
          >
            {paymentMessage}
          </div>
        )}

        {cart.length === 0 ? (
          <div className="rounded-xl bg-white p-10 text-center shadow">
            <div className="mb-4 text-6xl">🛒</div>
            <h2 className="text-2xl font-bold">
              Your cart is empty
            </h2>
            <p className="mt-2 text-gray-500">
              Please add products before checkout.
            </p>
            <a
              href="/shop"
              className="mt-6 inline-block rounded-lg bg-green-700 px-8 py-3 text-white hover:bg-green-800"
            >
              Continue Shopping
            </a>
          </div>
        ) : (
          <form onSubmit={handlePlaceOrder}>
            <div className="grid gap-8 lg:grid-cols-3">
              <div className="rounded-xl bg-white p-8 shadow lg:col-span-2">
                <h2 className="mb-6 text-2xl font-bold">
                  📦 Delivery Details
                </h2>

                <div className="grid gap-5 md:grid-cols-2">
                  <div>
                    <label className="mb-2 block font-semibold">
                      Full Name *
                    </label>
                    <input
                      name="customer_name"
                      type="text"
                      required
                      placeholder="Enter your name"
                      autoComplete="name"
                      className="w-full rounded-lg border px-4 py-3 outline-none focus:border-green-700"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block font-semibold">
                      Mobile Number *
                    </label>
                    <input
                      name="customer_mobile"
                      type="tel"
                      required
                      maxLength={10}
                      inputMode="numeric"
                      autoComplete="tel"
                      placeholder="Enter 10-digit mobile number"
                      className="w-full rounded-lg border px-4 py-3 outline-none focus:border-green-700"
                    />
                  </div>
                </div>

                <div className="mt-5">
                  <label className="mb-2 block font-semibold">
                    Complete Address *
                  </label>
                  <textarea
                    name="address"
                    required
                    rows={4}
                    autoComplete="street-address"
                    placeholder="Enter complete delivery address"
                    className="w-full rounded-lg border px-4 py-3 outline-none focus:border-green-700"
                  />
                </div>

                <div className="mt-5 grid gap-5 md:grid-cols-3">
                  <div>
                    <label className="mb-2 block font-semibold">
                      City *
                    </label>
                    <input
                      name="city"
                      type="text"
                      required
                      autoComplete="address-level2"
                      placeholder="City"
                      className="w-full rounded-lg border px-4 py-3 outline-none focus:border-green-700"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block font-semibold">
                      State *
                    </label>
                    <input
                      name="state"
                      type="text"
                      required
                      autoComplete="address-level1"
                      placeholder="State"
                      className="w-full rounded-lg border px-4 py-3 outline-none focus:border-green-700"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block font-semibold">
                      PIN Code *
                    </label>
                    <input
                      name="pincode"
                      type="text"
                      required
                      maxLength={6}
                      inputMode="numeric"
                      autoComplete="postal-code"
                      placeholder="6-digit PIN"
                      className="w-full rounded-lg border px-4 py-3 outline-none focus:border-green-700"
                    />
                  </div>
                </div>

                <p className="mt-4 text-sm text-gray-500">
                  * All delivery details are required.
                </p>
              </div>

              <div className="h-fit rounded-xl bg-white p-6 shadow">
                <h2 className="mb-6 text-2xl font-bold">
                  🧾 Order Summary
                </h2>

                <div className="space-y-4">
                  {cart.map((item) => (
                    <div
                      key={item.id}
                      className="flex justify-between gap-4"
                    >
                      <div>
                        <p className="font-semibold">{item.name}</p>
                        <p className="text-sm text-gray-500">
                          Qty: {item.quantity || 1}
                        </p>
                      </div>
                      <p className="font-semibold">
                        ₹
                        {(
                          item.price * (item.quantity || 1)
                        ).toLocaleString("en-IN")}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="my-6 border-t" />

                <div className="rounded-lg border border-dashed border-green-600 p-4">
                  <label
                    htmlFor="coupon-code"
                    className="mb-2 block font-semibold"
                  >
                    🎟️ Choose an Available Coupon
                  </label>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      id="coupon-code"
                      value={couponInput}
                      onChange={(event) => {
                        setCouponInput(event.target.value);

                        if (appliedCoupon) {
                          setAppliedCoupon(null);
                          setAppliedCartSignature("");
                          setCouponMessage("");
                        }
                      }}
                      disabled={
                        couponLoading ||
                        loading ||
                        !!pendingRecovery ||
                        couponListLoading ||
                        !!activeCoupon
                      }
                      className="min-w-0 flex-1 rounded-lg border bg-white px-3 py-2 outline-none focus:border-green-700"
                    >
                      <option value="">
                        {couponListLoading
                          ? "Loading coupons..."
                          : availableCoupons.length
                            ? "Select a coupon code"
                            : "No active coupons available"}
                      </option>

                      {availableCoupons.map((coupon) => (
                        <option
                          key={coupon.code}
                          value={coupon.code}
                        >
                          {coupon.code}
                          {coupon.discount_type &&
                          coupon.discount_value != null
                            ? ` — ${
                                coupon.discount_type === "percentage" ||
                                coupon.discount_type === "percent"
                                  ? `${coupon.discount_value}% off`
                                  : `₹${coupon.discount_value} off`
                              }`
                            : ""}
                          {coupon.min_order_amount
                            ? ` (Min order ₹${Number(
                                coupon.min_order_amount
                              ).toLocaleString("en-IN")})`
                            : ""}
                        </option>
                      ))}
                    </select>

                    {activeCoupon ? (
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        disabled={loading || !!pendingRecovery}
                        className="rounded-lg border px-4 py-2 font-semibold text-red-700 disabled:opacity-50"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        disabled={
                          !couponInput ||
                          couponLoading ||
                          loading ||
                          !!pendingRecovery ||
                          couponListLoading
                        }
                        className="rounded-lg bg-green-700 px-4 py-2 font-semibold text-white hover:bg-green-800 disabled:bg-gray-400"
                      >
                        {couponLoading ? "Checking..." : "Apply"}
                      </button>
                    )}
                  </div>

                  {availableCoupons.length === 0 &&
                    !couponListLoading && (
                      <p className="mt-2 text-xs text-gray-500">
                        No active coupons are currently available.
                        Please check again later.
                      </p>
                    )}

                  {couponMessage && (
                    <p
                      className={`mt-2 text-sm ${
                        activeCoupon
                          ? "text-green-700"
                          : "text-gray-600"
                      }`}
                    >
                      {couponMessage}
                    </p>
                  )}
                </div>

                <div className="mt-5 space-y-3">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>
                      ₹{cartTotal.toLocaleString("en-IN")}
                    </span>
                  </div>

                  <div className="flex justify-between text-green-700">
                    <span>Coupon Discount</span>
                    <span>
                      - ₹{discountAmount.toLocaleString("en-IN")}
                    </span>
                  </div>

                  <div className="my-3 border-t" />

                  <div className="flex justify-between text-xl font-bold">
                    <span>Total</span>
                    <span className="text-green-700">
                      ₹{payableTotal.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={
                    loading ||
                    !!pendingRecovery ||
                    couponLoading
                  }
                  className="mt-6 w-full rounded-lg bg-orange-500 py-4 text-lg font-bold text-white hover:bg-orange-600 disabled:bg-gray-400"
                >
                  {pendingRecovery
                    ? "Order Confirmation Pending"
                    : loading
                      ? "Opening Payment..."
                      : "Proceed to Payment"}
                </button>

                <p className="mt-3 text-xs text-gray-500">
                  Payment methods shown by Razorpay depend on your
                  account configuration and the methods available
                  for your transaction.
                </p>
              </div>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
