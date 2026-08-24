"use client";

import { useEffect, useState } from "react";
import { useCart } from "@/hooks/useCart";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import type { User } from "@supabase/supabase-js";

export default function Header() {
  const { cartCount } = useCart();
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  // Check logged-in user
  useEffect(() => {
    let mounted = true;

    async function loadUser() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (mounted) {
        setUser(user);
      }
    }

    loadUser();

    // Listen for Login / Logout changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleCartClick = () => {
    router.push("/cart");
  };

  const handleLogin = () => {
    router.push("/login");
  };

  const handleLogout = async () => {
    try {
      setLoggingOut(true);

      const { error } = await supabase.auth.signOut();

      if (error) {
        console.error("Logout error:", error);
        return;
      }

      setUser(null);

      router.push("/login");
      router.refresh();
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      setLoggingOut(false);
    }
  };

  const userName =
    user?.user_metadata?.full_name ||
    user?.email?.split("@")[0] ||
    "Account";

  return (
    <>
      {/* Top Bar */}
      <div className="bg-green-800 text-white text-sm">
        <div className="max-w-7xl mx-auto flex justify-between items-center px-4 py-2">
          <p>🚚 Free Delivery Above ₹499</p>

          <div className="flex gap-6">
            <span>📞 +91 8499899868</span>
            <span>✉️ support@swamyshop.in</span>
          </div>
        </div>
      </div>

      {/* Main Header */}
      <header className="bg-white shadow-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto flex items-center justify-between py-4 px-4">

          {/* Logo */}
          <div>
            <h1 className="text-4xl font-extrabold text-green-700">
              SWAMY FOODS
            </h1>

            <p className="text-xs text-gray-500">
              Authentic Madugula Halwa & Traditional Foods
            </p>
          </div>

          {/* Search */}
          <div className="w-full max-w-xl mx-8">
            <input
              type="text"
              placeholder="Search products..."
              className="w-full border-2 border-green-700 rounded-full px-6 py-3 outline-none"
            />
          </div>

          {/* Right Menu */}
          <div className="flex items-center gap-4">

            {/* Login / Account */}
            {!user ? (
              <button
                onClick={handleLogin}
                className="border border-green-700 px-5 py-2 rounded-full hover:bg-green-700 hover:text-white transition"
              >
                Login
              </button>
            ) : (
              <div className="flex items-center gap-2">

                <span className="text-green-800 font-semibold whitespace-nowrap">
                  Hi, {userName}
                </span>

                <button
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="border border-red-500 text-red-600 px-5 py-2 rounded-full hover:bg-red-500 hover:text-white transition disabled:opacity-50"
                >
                  {loggingOut ? "Logging out..." : "Logout"}
                </button>

              </div>
            )}

            {/* Wishlist */}
            <button
              onClick={() => router.push("/wishlist")}
              className="border border-pink-500 px-5 py-2 rounded-full hover:bg-pink-500 hover:text-white transition"
            >
              ❤️ Wishlist
            </button>

            {/* Cart */}
            <button
              onClick={handleCartClick}
              className="bg-orange-500 hover:bg-orange-600 text-white px-6 py-2 rounded-full font-semibold"
            >
              🛒 Cart ({cartCount})
            </button>

          </div>
        </div>

        {/* Navigation */}
        <nav className="bg-green-700 text-white">
          <div className="max-w-7xl mx-auto flex gap-8 px-4 py-3 font-semibold">
            <a href="/">Home</a>
            <a href="/shop">Shop</a>
            <a href="/halwa">Halwa</a>
            <a href="/pickles">Pickles</a>
            <a href="/dry-fruits">Dry Fruits</a>
            <a href="/gift-boxes">Gift Boxes</a>
            <a href="/contact">Contact</a>
          </div>
        </nav>

      </header>
    </>
  );
}