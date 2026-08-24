"use client";

import { useState } from "react";
import Header from "@/components/layout/Header";
import { useCart } from "@/hooks/useCart";

declare global {
  interface Window {
    Razorpay: any;
  }
}

export default function CheckoutPage() {
  const { cart, cartTotal, clearCart } = useCart();

  const [loading, setLoading] = useState(false);

  const handlePlaceOrder = async (
    e: React.FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault();

    try {
      if (cart.length === 0) {
        alert("Your cart is empty.");
        return;
      }

      // Get actual values directly from the form
      const formData = new FormData(e.currentTarget);

      const customerName =
        String(formData.get("customer_name") || "").trim();

      const customerMobile =
        String(formData.get("customer_mobile") || "").trim();

      const address =
        String(formData.get("address") || "").trim();

      const city =
        String(formData.get("city") || "").trim();

      const state =
        String(formData.get("state") || "").trim();

      const pincode =
        String(formData.get("pincode") || "").trim();

      console.log("DELIVERY DETAILS =", {
        customerName,
        customerMobile,
        address,
        city,
        state,
        pincode,
      });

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

      setLoading(true);

      // Load Razorpay
      if (!window.Razorpay) {
        const script = document.createElement("script");

        script.src =
          "https://checkout.razorpay.com/v1/checkout.js";

        script.async = true;

        document.body.appendChild(script);

        await new Promise<void>((resolve, reject) => {
          script.onload = () => resolve();

          script.onerror = () =>
            reject(
              new Error("Razorpay could not be loaded.")
            );
        });
      }

      // Create Razorpay order
      const razorpayResponse = await fetch(
        "/api/razorpay/order",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            amount: cartTotal,
          }),
        }
      );

      const razorpayData =
        await razorpayResponse.json();

      if (!razorpayResponse.ok) {
        throw new Error(
          razorpayData.error ||
            "Unable to create payment order."
        );
      }

      const options = {
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,

        amount: razorpayData.amount,

        currency: razorpayData.currency,

        name: "SWAMY FOODS",

        description: "Swamy Foods Order",

        order_id: razorpayData.orderId,

        prefill: {
          name: customerName,
          contact: customerMobile,
        },

        theme: {
          color: "#008c3a",
        },

        handler: async function (
          paymentResponse: any
        ) {
          try {
            console.log(
              "RAZORPAY SUCCESS =",
              paymentResponse
            );

            // SAVE ORDER
            const orderResponse = await fetch(
              "/api/orders",
              {
                method: "POST",

                headers: {
                  "Content-Type": "application/json",
                },

                body: JSON.stringify({
                  razorpay_order_id:
                    paymentResponse.razorpay_order_id,

                  razorpay_payment_id:
                    paymentResponse.razorpay_payment_id,

                  razorpay_signature:
                    paymentResponse.razorpay_signature,

                  amount: cartTotal,

                  customer_name: customerName,

                  customer_mobile: customerMobile,

                  address: address,

                  city: city,

                  state: state,

                  pincode: pincode,

                  items: cart.map((item) => ({
                    id: item.id,
                    name: item.name,
                    price: item.price,
                    quantity: item.quantity,
                    image_url: item.image_url,
                  })),
                }),
              }
            );

            const orderData =
              await orderResponse.json();

            console.log(
              "ORDER SAVE RESPONSE =",
              orderData
            );

            if (
              !orderResponse.ok ||
              !orderData.success
            ) {
              alert(
                "Payment was successful, but order saving failed."
              );

              setLoading(false);

              return;
            }

            // SUCCESS
            clearCart();

            alert(
              "Payment successful! Your order has been received. 🎉"
            );

            window.location.href = "/";
          } catch (error) {
            console.error(
              "ORDER SAVE ERROR =",
              error
            );

            alert(
              "Payment was successful, but order saving failed."
            );

            setLoading(false);
          }
        },

        modal: {
          ondismiss: function () {
            setLoading(false);
          },
        },
      };

      const razorpay =
        new window.Razorpay(options);

      razorpay.on(
        "payment.failed",
        function (response: any) {
          console.error(
            "PAYMENT FAILED =",
            response.error
          );

          alert(
            "Payment failed. Please try again."
          );

          setLoading(false);
        }
      );

      razorpay.open();
    } catch (error: any) {
      console.error(
        "PAYMENT ERROR =",
        error
      );

      alert(
        error?.message ||
          "Something went wrong."
      );

      setLoading(false);
    }
  };

  return (
    <main className="bg-gray-100 min-h-screen">

      <Header />

      <section className="max-w-7xl mx-auto px-6 py-12">

        <h1 className="text-4xl font-bold mb-8">
          Checkout
        </h1>

        {cart.length === 0 ? (

          <div className="bg-white rounded-xl shadow p-10 text-center">

            <div className="text-6xl mb-4">
              🛒
            </div>

            <h2 className="text-2xl font-bold">
              Your cart is empty
            </h2>

            <p className="text-gray-500 mt-2">
              Please add products before checkout.
            </p>

            <a
              href="/"
              className="inline-block mt-6 bg-green-700 hover:bg-green-800 text-white px-8 py-3 rounded-lg"
            >
              Continue Shopping
            </a>

          </div>

        ) : (

          <form onSubmit={handlePlaceOrder}>

            <div className="grid lg:grid-cols-3 gap-8">

              {/* DELIVERY DETAILS */}

              <div className="lg:col-span-2 bg-white rounded-xl shadow p-8">

                <h2 className="text-2xl font-bold mb-6">
                  📦 Delivery Details
                </h2>

                <div className="grid md:grid-cols-2 gap-5">

                  <div>

                    <label className="block font-semibold mb-2">
                      Full Name *
                    </label>

                    <input
                      name="customer_name"
                      type="text"
                      required
                      placeholder="Enter your name"
                      autoComplete="name"
                      className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                    />

                  </div>

                  <div>

                    <label className="block font-semibold mb-2">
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
                      className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                    />

                  </div>

                </div>

                <div className="mt-5">

                  <label className="block font-semibold mb-2">
                    Complete Address *
                  </label>

                  <textarea
                    name="address"
                    required
                    rows={4}
                    autoComplete="street-address"
                    placeholder="Enter complete delivery address"
                    className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                  />

                </div>

                <div className="grid md:grid-cols-3 gap-5 mt-5">

                  <div>

                    <label className="block font-semibold mb-2">
                      City *
                    </label>

                    <input
                      name="city"
                      type="text"
                      required
                      autoComplete="address-level2"
                      placeholder="City"
                      className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                    />

                  </div>

                  <div>

                    <label className="block font-semibold mb-2">
                      State *
                    </label>

                    <input
                      name="state"
                      type="text"
                      required
                      autoComplete="address-level1"
                      placeholder="State"
                      className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                    />

                  </div>

                  <div>

                    <label className="block font-semibold mb-2">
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
                      className="w-full border rounded-lg px-4 py-3 outline-none focus:border-green-700"
                    />

                  </div>

                </div>

                <p className="text-sm text-gray-500 mt-4">
                  * All delivery details are required.
                </p>

              </div>

              {/* ORDER SUMMARY */}

              <div className="bg-white rounded-xl shadow p-6 h-fit">

                <h2 className="text-2xl font-bold mb-6">
                  🧾 Order Summary
                </h2>

                <div className="space-y-4">

                  {cart.map((item) => (

                    <div
                      key={item.id}
                      className="flex justify-between gap-4"
                    >

                      <div>

                        <p className="font-semibold">
                          {item.name}
                        </p>

                        <p className="text-sm text-gray-500">
                          Qty: {item.quantity}
                        </p>

                      </div>

                      <p className="font-semibold">
                        ₹
                        {(
                          item.price *
                          item.quantity
                        ).toLocaleString("en-IN")}
                      </p>

                    </div>

                  ))}

                </div>

                <div className="border-t my-6" />

                <div className="flex justify-between text-xl font-bold">

                  <span>
                    Total
                  </span>

                  <span className="text-green-700">
                    ₹
                    {cartTotal.toLocaleString(
                      "en-IN"
                    )}
                  </span>

                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-6 bg-orange-500 hover:bg-orange-600 disabled:bg-gray-400 text-white py-4 rounded-lg font-bold text-lg"
                >
                  {loading
                    ? "Opening Payment..."
                    : "Proceed to Payment"}
                </button>

              </div>

            </div>

          </form>

        )}

      </section>

    </main>
  );
}