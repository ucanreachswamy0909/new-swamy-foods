"use client";

import Link from "next/link";
import { useCart } from "@/hooks/useCart";

export default function TodaysDeals() {
  const { addToCart } = useCart();

  const deals = [
    {
      id: 1,
      name: "Original Madugula Halwa",
      image: "/madugula-halwa-original.png",
      price: 399,
      oldPrice: 499,
      discount: "20% OFF",
    },
    {
      id: 2,
      name: "Premium Kaju Madugula Halwa",
      image: "/swamy-madugula-halwa-premium.png",
      price: 499,
      oldPrice: 599,
      discount: "17% OFF",
    },
    {
      id: 3,
      name: "Mixed Dry Fruits Madugula Halwa",
      image: "/halwa-heritage-hero.webp",
      price: 699,
      oldPrice: 899,
      discount: "22% OFF",
    },
    {
      id: 4,
      name: "Festival Gift Box Madugula Halwa",
      image: "/halwa-gift-boxes.webp",
      price: 999,
      oldPrice: 1299,
      discount: "25% OFF",
    },
  ];

  return (
    <section className="max-w-7xl mx-auto px-6 py-16">

      {/* Section Header */}
      <div className="flex items-center justify-between mb-8">
        <h2 className="text-4xl font-bold">
          Today&apos;s Deals
        </h2>

        <Link href="/shop" className="text-green-700 font-semibold hover:underline">
          View All →
        </Link>
      </div>

      {/* Deals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">

        {deals.map((item) => (
          <div
            key={item.id}
            className="bg-white rounded-2xl shadow hover:shadow-xl transition overflow-hidden"
          >

            {/* Product Image */}
            <div className="relative">
              <img
                src={item.image}
                alt={item.name}
                className="w-full h-60 object-cover"
              />

              <span className="absolute top-3 left-3 bg-red-600 text-white px-3 py-1 rounded-full text-sm font-bold">
                {item.discount}
              </span>
            </div>

            {/* Product Details */}
            <div className="p-5">

              <h3 className="font-bold text-lg">
                {item.name}
              </h3>

              <div className="flex items-center gap-3 mt-3">

                <span className="text-2xl font-bold text-green-700">
                  ₹{item.price}
                </span>

                <span className="line-through text-gray-500">
                  ₹{item.oldPrice}
                </span>

              </div>

              {/* Add To Cart */}
              <button
                onClick={() =>
                  addToCart({
                    id: String(item.id),
                    name: item.name,
                    description: "Today's Deal",
                    price: item.price,
                    image_url: item.image,
                  })
                }
                className="mt-5 w-full bg-green-700 hover:bg-green-800 text-white py-3 rounded-xl font-semibold"
              >
                Add to Cart
              </button>

            </div>
          </div>
        ))}

      </div>
    </section>
  );
}