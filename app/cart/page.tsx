"use client";

import Header from "@/components/layout/Header";
import { useCart } from "@/hooks/useCart";

export default function CartPage() {
  const {
    cart,
    cartTotal,
    removeFromCart,
    clearCart,
    increaseQuantity,
    decreaseQuantity,
  } = useCart();

  return (
    <main className="bg-gray-100 min-h-screen">
      <Header />

      <section className="max-w-7xl mx-auto px-6 py-12">

        {/* Page Title */}
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-4xl font-bold flex items-center gap-3">
            🛒 Your Cart
          </h1>

          {cart.length > 0 && (
            <button
              onClick={clearCart}
              className="text-red-600 font-semibold hover:underline"
            >
              Clear Cart
            </button>
          )}
        </div>

        {/* Empty Cart */}
        {cart.length === 0 ? (
          <div className="bg-white rounded-xl shadow p-12 text-center">

            <div className="text-7xl mb-5">
              🛒
            </div>

            <h2 className="text-3xl font-bold">
              Your cart is empty
            </h2>

            <p className="text-gray-500 mt-3">
              Add some delicious products to your cart.
            </p>

            <a
              href="/"
              className="inline-block mt-7 bg-green-700 hover:bg-green-800 text-white px-8 py-3 rounded-lg font-semibold"
            >
              Continue Shopping
            </a>

          </div>
        ) : (

          /* Cart With Products */
          <div className="grid lg:grid-cols-3 gap-8">

            {/* Products */}
            <div className="lg:col-span-2 space-y-5">

              {cart.map((item: any) => (

                <div
                  key={item.id}
                  className="bg-white rounded-xl shadow p-5"
                >

                  <div className="flex gap-5 items-center">

                    {/* Product Image */}
                    <img
                      src={
                        item.image_url ||
                        "https://placehold.co/300x300?text=Product"
                      }
                      alt={item.name}
                      className="w-32 h-32 object-cover rounded-lg"
                    />

                    {/* Product Details */}
                    <div className="flex-1">

                      <h2 className="text-xl font-bold">
                        {item.name}
                      </h2>

                      <p className="text-gray-500 mt-2">
                        ₹{item.price} each
                      </p>

                      {/* Quantity */}
                      <div className="flex items-center gap-4 mt-5">

                        <button
                          onClick={() =>
                            decreaseQuantity(item.id)
                          }
                          className="border-2 border-gray-300 w-10 h-10 rounded-lg text-xl hover:bg-gray-100"
                        >
                          −
                        </button>

                        <span className="text-lg font-semibold">
                          {item.quantity}
                        </span>

                        <button
                          onClick={() =>
                            increaseQuantity(item.id)
                          }
                          className="border-2 border-gray-300 w-10 h-10 rounded-lg text-xl hover:bg-gray-100"
                        >
                          +
                        </button>

                      </div>

                    </div>

                    {/* Price + Remove */}
                    <div className="text-right">

                      <p className="text-xl font-bold text-green-700">
                        ₹{item.price * item.quantity}
                      </p>

                      <button
                        onClick={() =>
                          removeFromCart(item.id)
                        }
                        className="text-red-600 mt-5 hover:underline"
                      >
                        Remove
                      </button>

                    </div>

                  </div>

                </div>

              ))}

            </div>

            {/* Order Summary */}
            <div className="bg-white rounded-xl shadow p-6 h-fit">

              <h2 className="text-2xl font-bold mb-7">
                Order Summary
              </h2>

              <div className="flex justify-between text-lg">
                <span>Subtotal</span>

                <span>
                  ₹{cartTotal}
                </span>
              </div>

              <div className="border-t my-6" />

              <div className="flex justify-between text-2xl font-bold">

                <span>
                  Total
                </span>

                <span className="text-green-700">
                  ₹{cartTotal}
                </span>

              </div>

              {/* CHECKOUT BUTTON */}
              <a
                href="/checkout"
                className="block w-full mt-7 bg-orange-500 hover:bg-orange-600 text-white text-center py-4 rounded-lg font-bold text-lg"
              >
                Proceed to Checkout
              </a>

              {/* Continue Shopping */}
              <a
                href="/"
                className="block w-full mt-4 border-2 border-green-700 text-green-700 hover:bg-green-700 hover:text-white text-center py-3 rounded-lg font-semibold"
              >
                Continue Shopping
              </a>

            </div>

          </div>

        )}

      </section>
    </main>
  );
}