"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import { parseWeightGramsFromName } from "@/lib/shipping";
import {
  resolveBulkQuantityPrice,
  type BulkPriceSlab,
} from "@/lib/bulk-pricing";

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

type CartItem = Product & {
  quantity: number;
};

type PackagingPreference = "standard" | "gift";

type CartContextType = {
  cart: CartItem[];
  packagingPreference: PackagingPreference;
  setPackagingPreference: (mode: PackagingPreference) => void;
  addToCart: (product: Product, quantity?: number) => void;
  addItemsToCart: (entries: Array<{ product: Product; quantity: number }>) => void;
  replaceCartItem: (oldProductId: string, nextProduct: Product) => void;
  syncCartCatalog: (latestProducts: Product[]) => void;
  increaseQuantity: (productId: string) => void;
  decreaseQuantity: (productId: string) => void;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  cartCount: number;
  cartTotal: number;
  cartProductWeightGrams: number;
};

const CartContext = createContext<CartContextType | undefined>(
  undefined
);

const CART_STORAGE_KEY = "swamy-foods-cart";
const PACKAGING_STORAGE_KEY = "swamy-foods-packaging";

export function resolveItemMaxQty(item: {
  stock?: number | null;
  max_order_qty?: number | null;
  min_order_qty?: number | null;
}): number {
  const minQty = Math.max(1, Math.floor(Number(item.min_order_qty || 1)));
  const maxByConfig =
    item.max_order_qty != null && Number(item.max_order_qty) > 0
      ? Math.floor(Number(item.max_order_qty))
      : 99;
  const maxByStock =
    item.stock != null && Number(item.stock) > 0
      ? Math.floor(Number(item.stock))
      : 99;
  return Math.max(minQty, Math.min(99, maxByConfig, maxByStock));
}

/**
 * Approved Madugula Halwa products and Admin-approved Business Partner
 * marketplace products are allowed in the shopping cart.
 * Coming-soon / unapproved / inactive products remain blocked.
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

export function isApprovedMarketplaceProduct(product: Product): boolean {
  if (isApprovedHalwa(product)) return true;

  const isPartnerOwned =
    Boolean(product.owner_id && String(product.owner_id).trim()) ||
    product.is_partner_product === true;
  if (!isPartnerOwned) return false;

  const approval = String(product.approval_status || "approved")
    .trim()
    .toLowerCase();
  return approval === "approved";
}

function isValidCartItem(raw: unknown): raw is CartItem {
  if (!raw || typeof raw !== "object") return false;
  const item = raw as Record<string, unknown>;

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

  return isApprovedMarketplaceProduct({
    id: item.id,
    name: item.name,
    price: Number(item.price),
    image_url: typeof item.image_url === "string" ? item.image_url : "",
    category: typeof item.category === "string" ? item.category : "",
    description: typeof item.description === "string" ? item.description : "",
    owner_id: typeof item.owner_id === "string" ? item.owner_id : null,
    is_partner_product: item.is_partner_product === true,
    approval_status:
      typeof item.approval_status === "string" ? item.approval_status : null,
  });
}

export function getCartItemUnitWeightGrams(item: {
  sf_weight_grams?: number | null;
  name?: string | null;
}): number | null {
  const dbWeight = Number(item.sf_weight_grams);
  if (Number.isFinite(dbWeight) && dbWeight > 0) {
    return Math.round(dbWeight);
  }
  return parseWeightGramsFromName(item.name);
}

export function CartProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [packagingPreference, setPackagingPreferenceState] =
    useState<PackagingPreference>("standard");
  const [loaded, setLoaded] = useState(false);

  // Load only approved products and packaging preference from browser storage.
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        const savedCart = localStorage.getItem(CART_STORAGE_KEY);

        if (savedCart) {
          const parsedCart: unknown = JSON.parse(savedCart);

          if (Array.isArray(parsedCart)) {
            const approvedCart = parsedCart.filter(isValidCartItem);
            setCart(approvedCart);
          }
        }

        const savedPackaging = localStorage.getItem(PACKAGING_STORAGE_KEY);
        if (savedPackaging === "gift" || savedPackaging === "standard") {
          setPackagingPreferenceState(savedPackaging);
        }
      } catch (error) {
        console.error("Could not load cart:", error);
        localStorage.removeItem(CART_STORAGE_KEY);
      }

      setLoaded(true);
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key === CART_STORAGE_KEY && event.newValue) {
        try {
          const parsed: unknown = JSON.parse(event.newValue);
          if (Array.isArray(parsed)) {
            setCart(parsed.filter(isValidCartItem));
          }
        } catch {
          // Ignore malformed cross-tab value
        }
      }
      if (event.key === PACKAGING_STORAGE_KEY) {
        if (event.newValue === "gift" || event.newValue === "standard") {
          setPackagingPreferenceState(event.newValue);
        }
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => {
      active = false;
      window.removeEventListener("storage", handleStorage);
    };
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

  const setPackagingPreference = (mode: PackagingPreference) => {
    const next: PackagingPreference = mode === "gift" ? "gift" : "standard";
    setPackagingPreferenceState(next);
    try {
      localStorage.setItem(PACKAGING_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  // Add approved Madugula Halwa or approved Business Partner products (single or bulk qty).
  const addToCart = (product: Product, requestedQuantity?: number) => {
    if (!isApprovedMarketplaceProduct(product)) {
      console.warn(
        "This product is Coming Soon or awaiting Admin approval and cannot be added to cart."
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

    const minQty = Math.max(1, Math.floor(Number(product.min_order_qty || 1)));
    const rawQty =
      typeof requestedQuantity === "number" && Number.isFinite(requestedQuantity)
        ? Math.floor(requestedQuantity)
        : minQty;
    const qtyToAdd = Math.max(1, rawQty);

    const hardCap = resolveItemMaxQty(product);

    setCart((currentCart) => {
      const existingItem = currentCart.find(
        (item) => item.id === product.id
      );

      if (existingItem) {
        const nextQuantity = Math.min(hardCap, existingItem.quantity + qtyToAdd);
        return currentCart.map((item) =>
          item.id === product.id
            ? {
                ...item,
                ...product,
                quantity: Math.max(minQty, nextQuantity),
              }
            : item
        );
      }

      return [
        ...currentCart,
        {
          ...product,
          quantity: Math.min(hardCap, Math.max(minQty, qtyToAdd)),
        },
      ];
    });
  };

  // Add multiple verified items atomically (used by Custom Gift Box Builder).
  const addItemsToCart = (
    entries: Array<{ product: Product; quantity: number }>
  ) => {
    const validEntries = entries.filter(({ product, quantity }) => {
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return false;
      }
      if (!isApprovedMarketplaceProduct(product) || product.is_active === false) {
        return false;
      }
      if (
        product.stock !== undefined &&
        product.stock !== null &&
        product.stock <= 0
      ) {
        return false;
      }
      return true;
    });

    if (validEntries.length === 0) return;

    setCart((currentCart) => {
      const nextCart = [...currentCart];
      for (const { product, quantity } of validEntries) {
        const cap = resolveItemMaxQty(product);
        const existingIndex = nextCart.findIndex(
          (item) => item.id === product.id
        );
        if (existingIndex >= 0) {
          const existing = nextCart[existingIndex];
          nextCart[existingIndex] = {
            ...existing,
            ...product,
            quantity: Math.min(cap, existing.quantity + quantity),
          };
        } else {
          nextCart.push({
            ...product,
            quantity: Math.min(cap, quantity),
          });
        }
      }
      return nextCart;
    });
  };

  // Switch an item in cart to a sibling variant (weight / packaging SKU).
  const replaceCartItem = (oldProductId: string, nextProduct: Product) => {
    if (!isApprovedMarketplaceProduct(nextProduct) || nextProduct.is_active === false) {
      return;
    }
    if (
      nextProduct.stock !== undefined &&
      nextProduct.stock !== null &&
      nextProduct.stock <= 0
    ) {
      return;
    }

    const minQty = Math.max(1, Math.floor(Number(nextProduct.min_order_qty || 1)));
    const hardCap = resolveItemMaxQty(nextProduct);

    setCart((currentCart) => {
      const oldItem = currentCart.find((item) => item.id === oldProductId);
      if (!oldItem) return currentCart;
      if (oldProductId === nextProduct.id) return currentCart;

      const qtyToKeep = Math.min(hardCap, Math.max(minQty, oldItem.quantity));
      const alreadyHasNext = currentCart.some(
        (item) => item.id === nextProduct.id
      );

      if (alreadyHasNext) {
        return currentCart
          .filter((item) => item.id !== oldProductId)
          .map((item) =>
            item.id === nextProduct.id
              ? {
                  ...item,
                  ...nextProduct,
                  quantity: Math.min(hardCap, item.quantity + qtyToKeep),
                }
              : item
          );
      }

      return currentCart.map((item) =>
        item.id === oldProductId
          ? {
              ...nextProduct,
              quantity: qtyToKeep,
            }
          : item
      );
    });
  };

  // Refresh live prices, stock, and variant metadata from /api/products without losing cart items.
  const syncCartCatalog = (latestProducts: Product[]) => {
    if (!Array.isArray(latestProducts) || latestProducts.length === 0) return;
    const byId = new Map(latestProducts.map((p) => [String(p.id), p]));
    setCart((currentCart) =>
      currentCart.map((item) => {
        const fresh = byId.get(String(item.id));
        if (!fresh) return item;
        const cap =
          fresh.stock != null && Number(fresh.stock) > 0
            ? resolveItemMaxQty(fresh)
            : resolveItemMaxQty(item);
        const clampedQty =
          fresh.stock != null && Number(fresh.stock) > 0
            ? Math.max(1, Math.min(cap, item.quantity))
            : item.quantity;
        return {
          ...item,
          ...fresh,
          description: fresh.description ?? item.description ?? "",
          quantity: clampedQty,
        };
      })
    );
  };

  // Increase quantity respecting live stock and max_order_qty limits.
  const increaseQuantity = (productId: string) => {
    setCart((currentCart) =>
      currentCart.map((item) => {
        if (item.id !== productId || !isValidCartItem(item)) return item;
        const hardCap = resolveItemMaxQty(item);
        if (item.quantity >= hardCap) return item;
        return {
          ...item,
          quantity: Math.min(hardCap, item.quantity + 1),
        };
      })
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

  const cartTotal = cart.reduce((total, item) => {
    try {
      const pricing = resolveBulkQuantityPrice({
        productName: item.name,
        baseUnitPrice: Number(item.price),
        quantity: item.quantity,
        slabs: item.bulk_price_slabs,
        minOrderQty: item.min_order_qty,
        maxOrderQty: item.max_order_qty,
        bulkQuantityEnabled: true,
        bulkSlabsEnabled: true,
      });
      return total + pricing.effectiveUnitPrice * item.quantity;
    } catch {
      return total + Number(item.price) * item.quantity;
    }
  }, 0);

  const cartProductWeightGrams = cart.reduce((total, item) => {
    const unitWeight = getCartItemUnitWeightGrams(item) ?? 0;
    return total + unitWeight * item.quantity;
  }, 0);

  return (
    <CartContext.Provider
      value={{
        cart,
        packagingPreference,
        setPackagingPreference,
        addToCart,
        addItemsToCart,
        replaceCartItem,
        syncCartCatalog,
        increaseQuantity,
        decreaseQuantity,
        removeFromCart,
        clearCart,
        cartCount,
        cartTotal,
        cartProductWeightGrams,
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
