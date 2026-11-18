"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

type Product = {
  id: string;
  name: string;
  description: string;
  price: number;
  image_url: string | null;
  category?: string | null;
  category_name?: string | null;
  category_slug?: string | null;
  product_type?: string | null;
  is_active?: boolean | null;
  stock?: number | null;
};

type CartItem = Product & {
  quantity: number;
};

type CartContextType = {
  cart: CartItem[];
  addToCart: (product: Product) => void;
  increaseQuantity: (productId: string) => void;
  decreaseQuantity: (productId: string) => void;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  cartCount: number;
  cartTotal: number;
};

const CartContext = createContext<CartContextType | undefined>(
  undefined
);

const CART_STORAGE_KEY = "swamy-foods-cart";

/**
 * Only approved Madugula Halwa products
 * are allowed in the shopping cart.
 */
function isApprovedHalwa(product: Product): boolean {
  const productName = String(product.name || "").toLowerCase();

  const categoryDetails = [
    product.category,
    product.category_name,
    product.category_slug,
    product.product_type,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  const combinedText = `${productName} ${categoryDetails}`;

  const hasHalwaName = productName.includes("halwa");

  const hasApprovedIdentity =
    combinedText.includes("madugula") ||
    combinedText.includes("normal halwa") ||
    combinedText.includes("kaju halwa") ||
    combinedText.includes("badam halwa") ||
    combinedText.includes("mixed dry fruits") ||
    combinedText.includes("organic bellam");

  return hasHalwaName && hasApprovedIdentity;
}

function isValidCartItem(item: any): item is CartItem {
  if (!item || typeof item !== "object") return false;

  if (
    typeof item.id !== "string" ||
    typeof item.name !== "string" ||
    !Number.isFinite(Number(item.price)) ||
    !Number.isFinite(Number(item.quantity)) ||
    Number(item.quantity) <= 0
  ) {
    return false;
  }

  if (item.is_active === false) return false;

  if (
    item.stock !== undefined &&
    item.stock !== null &&
    Number(item.stock) <= 0
  ) {
    return false;
  }

  return isApprovedHalwa(item);
}

export function CartProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Load only approved products from browser storage.
  useEffect(() => {
    try {
      const savedCart = localStorage.getItem(CART_STORAGE_KEY);

      if (savedCart) {
        const parsedCart = JSON.parse(savedCart);

        if (Array.isArray(parsedCart)) {
          const approvedCart = parsedCart.filter(isValidCartItem);

          setCart(approvedCart);
        }
      }
    } catch (error) {
      console.error("Could not load cart:", error);

      localStorage.removeItem(CART_STORAGE_KEY);
    }

    setLoaded(true);
  }, []);

  // Save cart whenever it changes.
  useEffect(() => {
    if (!loaded) return;

    try {
      const approvedCart = cart.filter(isValidCartItem);

      localStorage.setItem(
        CART_STORAGE_KEY,
        JSON.stringify(approvedCart)
      );
    } catch (error) {
      console.error("Could not save cart:", error);
    }
  }, [cart, loaded]);

  // Add only approved Madugula Halwa products.
  const addToCart = (product: Product) => {
    if (!isApprovedHalwa(product)) {
      console.warn(
        "This product is Coming Soon and cannot be added to cart."
      );
      return;
    }

    if (product.is_active === false) {
      console.warn("This product is currently inactive.");
      return;
    }

    if (
      product.stock !== undefined &&
      product.stock !== null &&
      product.stock <= 0
    ) {
      console.warn("This product is out of stock.");
      return;
    }

    setCart((currentCart) => {
      const existingItem = currentCart.find(
        (item) => item.id === product.id
      );

      if (existingItem) {
        return currentCart.map((item) =>
          item.id === product.id
            ? {
                ...item,
                quantity: item.quantity + 1,
              }
            : item
        );
      }

      return [
        ...currentCart,
        {
          ...product,
          quantity: 1,
        },
      ];
    });
  };

  // Increase quantity.
  const increaseQuantity = (productId: string) => {
    setCart((currentCart) =>
      currentCart.map((item) =>
        item.id === productId && isValidCartItem(item)
          ? {
              ...item,
              quantity: item.quantity + 1,
            }
          : item
      )
    );
  };

  // Decrease quantity.
  const decreaseQuantity = (productId: string) => {
    setCart((currentCart) =>
      currentCart
        .map((item) =>
          item.id === productId
            ? {
                ...item,
                quantity: item.quantity - 1,
              }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  // Remove an item.
  const removeFromCart = (productId: string) => {
    setCart((currentCart) =>
      currentCart.filter(
        (item) => item.id !== productId
      )
    );
  };

  // Clear entire cart.
  const clearCart = () => {
    setCart([]);
  };

  const cartCount = cart.reduce(
    (total, item) => total + item.quantity,
    0
  );

  const cartTotal = cart.reduce(
    (total, item) =>
      total + Number(item.price) * item.quantity,
    0
  );

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        increaseQuantity,
        decreaseQuantity,
        removeFromCart,
        clearCart,
        cartCount,
        cartTotal,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);

  if (!context) {
    throw new Error(
      "useCart must be used inside CartProvider"
    );
  }

  return context;
}