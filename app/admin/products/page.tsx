
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, History, Store } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import type { ProductTranslationsMap } from "@/lib/i18n";
import AdminBulkProductImportModal, {
  type BulkSellerOption,
} from "@/components/admin/AdminBulkProductImportModal";
import AdminProductHistoryModal from "@/components/admin/AdminProductHistoryModal";

type Product = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  stock: number | null;
  image_url: string | null;
  category: string | null;
  is_active: boolean | null;
  sf_variant_group?: string | null;
  sf_halwa_type?: string | null;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
  sf_length_cm?: number | null;
  sf_breadth_cm?: number | null;
  sf_height_cm?: number | null;
  sf_mrp?: number | null;
  sf_accepting_orders?: boolean | null;
  sf_out_of_stock?: boolean | null;
  sf_ingredients?: string | null;
  sf_product_info?: string | null;
  sf_packaging_details?: string | null;
  sf_shipping_info?: string | null;
  sf_translations?: ProductTranslationsMap | null;
  owner_id?: string | null;
  seller_id?: string | null;
  seller_business_name?: string | null;
  sku?: string | null;
  approval_status?: string | null;
  deleted_at?: string | null;
};

type CategoryOption = {
  id: string;
  name: string;
  slug: string;
  is_active?: boolean;
};

type ProductForm = {
  sellerUserId: string;
  sku: string;
  name: string;
  description: string;
  price: string;
  mrp: string;
  stock: string;
  image_url: string;
  category: string;
  halwaType: string;
  weightGrams: string;
  packaging: string;
  variantGroup: string;
  lengthCm: string;
  breadthCm: string;
  heightCm: string;
  acceptingOrders: boolean;
  outOfStock: boolean;
  ingredients: string;
  productInfo: string;
  packagingDetails: string;
  shippingInfo: string;
  teName: string;
  teDescription: string;
  teIngredients: string;
  hiName: string;
  hiDescription: string;
  hiIngredients: string;
};

type Filter = "all" | "visible" | "hidden" | "low" | "out";

const empty: ProductForm = {
  sellerUserId: "first_party",
  sku: "",
  name: "",
  description: "",
  price: "",
  mrp: "",
  stock: "0",
  image_url: "",
  category: "Halwa",
  halwaType: "",
  weightGrams: "",
  packaging: "",
  variantGroup: "",
  lengthCm: "",
  breadthCm: "",
  heightCm: "",
  acceptingOrders: true,
  outOfStock: false,
  ingredients: "",
  productInfo: "",
  packagingDetails: "",
  shippingInfo: "",
  teName: "",
  teDescription: "",
  teIngredients: "",
  hiName: "",
  hiDescription: "",
  hiIngredients: "",
};

const halwaTypes = [
  { value: "normal", label: "Normal Halwa" },
  { value: "kaju", label: "Kaju Halwa" },
  { value: "badam", label: "Badam Halwa" },
  { value: "mixed_dry_fruits", label: "Mixed Dry Fruits Halwa" },
  { value: "organic_bellam", label: "Organic Bellam Halwa" },
];

const weights = [
  { value: "250", label: "250 g" },
  { value: "500", label: "500 g" },
  { value: "750", label: "750 g" },
  { value: "1000", label: "1 kg" },
];

const money = (value: number) =>
  `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

type PageTokens = {
  panel: string;
  text: string;
  muted: string;
};

function Panel({
  title,
  children,
  page,
  className = "",
}: {
  title: string;
  children: ReactNode;
  page: PageTokens;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border p-5 shadow-sm ${page.panel} ${className}`}
    >
      <h2 className={`mb-4 text-base font-black ${page.text}`}>{title}</h2>
      {children}
    </section>
  );
}

function Metric({
  title,
  value,
  detail,
  icon,
  accent,
  page,
  dark,
}: {
  title: string;
  value: string | number;
  detail: string;
  icon: string;
  accent: string;
  page: PageTokens;
  dark: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 ${
        dark ? "border-white/10 bg-white/[0.035]" : "border-stone-200 bg-white"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={`text-xs font-semibold ${page.muted}`}>{title}</p>
        <span
          className={`flex h-9 w-9 items-center justify-center rounded-xl text-lg ${accent}`}
        >
          {icon}
        </span>
      </div>
      <p className={`mt-4 text-2xl font-black ${page.text}`}>{value}</p>
      <p className={`mt-1 text-[10px] ${page.muted}`}>{detail}</p>
    </div>
  );
}

export default function AdminProductsPage() {
  const router = useRouter();
  const { logout: authLogout } = useAuth();
  const { dict } = useLanguage();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [sellers, setSellers] = useState<BulkSellerOption[]>([]);
  const [form, setForm] = useState<ProductForm>(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { theme, setTheme } = useTheme();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [sellerFilter, setSellerFilter] = useState("all");
  const [showTrash, setShowTrash] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [historyProduct, setHistoryProduct] = useState<{ id: string; name: string } | null>(null);

  const dark = theme === "dark";

  // Honor ?seller=<user_id> deep-link from Admin Seller Management ("Add Product for Seller")
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        const params = new URLSearchParams(window.location.search);
        const sellerParam = params.get("seller")?.trim();
        if (sellerParam) {
          setForm((prev) => ({ ...prev, sellerUserId: sellerParam }));
          setSellerFilter(sellerParam);
        }
      } catch {
        // ignore
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const getToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Please sign in as admin.");
    return token;
  }, []);

  async function api(path: string, init: RequestInit = {}) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;

    if (!token) throw new Error("Please sign in as admin.");

    const res = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });

    const json = await res.json().catch(() => null);

    if (!res.ok || !json?.success) {
      throw new Error(json?.error || "Request failed");
    }

    return json;
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token || "";

      const [res, catRes, partnersRes] = await Promise.all([
        fetch(showTrash ? "/api/products?trash=true" : "/api/products", {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: "no-store",
        }),
        accessToken
          ? fetch("/api/admin/categories", {
              headers: { Authorization: `Bearer ${accessToken}` },
              cache: "no-store",
            }).catch(() => null)
          : Promise.resolve(null),
        accessToken
          ? fetch("/api/admin/partners", {
              headers: { Authorization: `Bearer ${accessToken}` },
              cache: "no-store",
            }).catch(() => null)
          : Promise.resolve(null),
      ]);

      const json = await res.json();

      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load products");
      }

      setProducts(Array.isArray(json.products) ? json.products : []);

      if (catRes && catRes.ok) {
        const catJson = await catRes.json().catch(() => null);
        if (catJson?.success && Array.isArray(catJson.categories)) {
          setCategories(catJson.categories);
        }
      }

      if (partnersRes && partnersRes.ok) {
        const pJson = await partnersRes.json().catch(() => null);
        if (pJson?.success && Array.isArray(pJson.partners)) {
          const validSellers: BulkSellerOption[] = (
            pJson.partners as Array<Record<string, unknown>>
          )
            .filter((p) => typeof p.user_id === "string" && p.user_id.trim())
            .map((p) => ({
              user_id: String(p.user_id),
              seller_code: String(p.seller_code || "SELLER"),
              business_name: String(p.business_name || p.owner_name || "Business Partner"),
              status: String(p.status || "pending_approval"),
            }));
          setSellers(validSellers);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load products");
    } finally {
      setLoading(false);
    }
  }, [showTrash]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  function beginEdit(p: Product) {
    setEditing(p.id);
    const te = p.sf_translations?.te;
    const hi = p.sf_translations?.hi;

    setForm({
      sellerUserId: p.owner_id || p.seller_id || "first_party",
      sku: p.sku || "",
      name: p.name || "",
      description: p.description || "",
      price: String(p.price ?? ""),
      mrp: p.sf_mrp == null ? "" : String(p.sf_mrp),
      stock: String(p.stock ?? 0),
      image_url: p.image_url || "",
      category: p.category || "Halwa",
      halwaType: p.sf_halwa_type || "",
      weightGrams:
        p.sf_weight_grams == null ? "" : String(p.sf_weight_grams),
      packaging: p.sf_packaging || "",
      variantGroup: p.sf_variant_group || "",
      lengthCm: p.sf_length_cm == null ? "" : String(p.sf_length_cm),
      breadthCm: p.sf_breadth_cm == null ? "" : String(p.sf_breadth_cm),
      heightCm: p.sf_height_cm == null ? "" : String(p.sf_height_cm),
      acceptingOrders: p.sf_accepting_orders !== false,
      outOfStock: p.sf_out_of_stock === true,
      ingredients: p.sf_ingredients || "",
      productInfo: p.sf_product_info || "",
      packagingDetails: p.sf_packaging_details || "",
      shippingInfo: p.sf_shipping_info || "",
      teName: te?.name || "",
      teDescription: te?.description || "",
      teIngredients: te?.ingredients || "",
      hiName: hi?.name || "",
      hiDescription: hi?.description || "",
      hiIngredients: hi?.ingredients || "",
    });

    setMessage("");
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function reset() {
    setEditing(null);
    setForm({ ...empty });
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");

    try {
      const price = Number(form.price);
      const stock = Number(form.stock);
      const mrp = form.mrp.trim() === "" ? null : Number(form.mrp);

      if (!form.name.trim()) {
        throw new Error("Please enter the product name.");
      }

      if (!Number.isFinite(price) || price <= 0) {
        throw new Error("Please enter a valid selling price.");
      }

      if (!Number.isInteger(stock) || stock < 0) {
        throw new Error("Stock must be a whole number of 0 or more.");
      }

      if (mrp !== null && (!Number.isFinite(mrp) || mrp <= 0)) {
        throw new Error("Please enter a valid MRP or leave it empty.");
      }

      if (mrp !== null && mrp < price) {
        throw new Error("MRP should not be less than the selling price.");
      }

      if (
        form.halwaType &&
        !halwaTypes.some((x) => x.value === form.halwaType)
      ) {
        throw new Error("Please select a valid Halwa type.");
      }

      if (form.weightGrams.trim() !== "") {
        const parsedWeight = Number(form.weightGrams);
        if (
          !Number.isInteger(parsedWeight) ||
          parsedWeight < 1 ||
          parsedWeight > 100000
        ) {
          throw new Error(
            "Product weight must be a whole number between 1 and 100,000 grams."
          );
        }
      }

      const hasLen = form.lengthCm.trim() !== "";
      const hasBrd = form.breadthCm.trim() !== "";
      const hasHgt = form.heightCm.trim() !== "";
      if ((hasLen || hasBrd || hasHgt) && !(hasLen && hasBrd && hasHgt)) {
        throw new Error(
          "Enter all three package dimensions (Length, Breadth, and Height in cm), or leave all three blank."
        );
      }
      if (hasLen && hasBrd && hasHgt) {
        const l = Number(form.lengthCm);
        const b = Number(form.breadthCm);
        const h = Number(form.heightCm);
        if (
          !Number.isFinite(l) ||
          !Number.isFinite(b) ||
          !Number.isFinite(h) ||
          l <= 0 ||
          b <= 0 ||
          h <= 0 ||
          l > 300 ||
          b > 300 ||
          h > 300
        ) {
          throw new Error(
            "Package dimensions (Length, Breadth, Height) must each be greater than 0 and up to 300 cm."
          );
        }
      }

      if (
        form.packaging &&
        !["regular", "gift"].includes(form.packaging)
      ) {
        throw new Error("Please select valid packaging.");
      }

      const sfTranslations: ProductTranslationsMap = {};
      if (
        form.teName.trim() ||
        form.teDescription.trim() ||
        form.teIngredients.trim()
      ) {
        sfTranslations.te = {
          ...(form.teName.trim() ? { name: form.teName.trim() } : {}),
          ...(form.teDescription.trim()
            ? { description: form.teDescription.trim() }
            : {}),
          ...(form.teIngredients.trim()
            ? { ingredients: form.teIngredients.trim() }
            : {}),
        };
      }
      if (
        form.hiName.trim() ||
        form.hiDescription.trim() ||
        form.hiIngredients.trim()
      ) {
        sfTranslations.hi = {
          ...(form.hiName.trim() ? { name: form.hiName.trim() } : {}),
          ...(form.hiDescription.trim()
            ? { description: form.hiDescription.trim() }
            : {}),
          ...(form.hiIngredients.trim()
            ? { ingredients: form.hiIngredients.trim() }
            : {}),
        };
      }

      const hasTranslationPayload =
        Object.keys(sfTranslations).length > 0 || Boolean(editing);

      const payload = {
        seller_user_id: form.sellerUserId || "first_party",
        sku: form.sku.trim() || null,
        name: form.name.trim(),
        description: form.description.trim(),
        price,
        stock,
        image_url: form.image_url.trim(),
        category: form.category.trim() || "Halwa",
        sf_halwa_type: form.halwaType || null,
        sf_weight_grams: form.weightGrams.trim()
          ? Number(form.weightGrams)
          : null,
        sf_packaging: form.packaging || null,
        sf_variant_group: form.variantGroup.trim() || null,
        sf_length_cm: hasLen ? Number(form.lengthCm) : null,
        sf_breadth_cm: hasBrd ? Number(form.breadthCm) : null,
        sf_height_cm: hasHgt ? Number(form.heightCm) : null,
        sf_mrp: mrp,
        sf_accepting_orders: form.acceptingOrders,
        sf_out_of_stock: form.outOfStock,
        ...(form.ingredients.trim() || editing
          ? { sf_ingredients: form.ingredients.trim() || null }
          : {}),
        ...(form.productInfo.trim() || editing
          ? { sf_product_info: form.productInfo.trim() || null }
          : {}),
        ...(form.packagingDetails.trim() || editing
          ? { sf_packaging_details: form.packagingDetails.trim() || null }
          : {}),
        ...(form.shippingInfo.trim() || editing
          ? { sf_shipping_info: form.shippingInfo.trim() || null }
          : {}),
        ...(hasTranslationPayload ? { sf_translations: sfTranslations } : {}),
      };

      if (editing) {
        const res = await api("/api/products", {
          method: "PATCH",
          body: JSON.stringify({ id: editing, ...payload }),
        });
        setMessage(
          res.warning
            ? `Product updated. (${res.warning})`
            : "Product updated successfully."
        );
      } else {
        const res = await api("/api/products", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setMessage(
          res.warning
            ? `Product added. (${res.warning})`
            : "Product added successfully."
        );
      }

      reset();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(p: Product) {
    setBusyId(p.id);
    setError("");
    setMessage("");

    try {
      await api("/api/products", {
        method: "PATCH",
        body: JSON.stringify({
          id: p.id,
          is_active: p.is_active === false,
        }),
      });

      setMessage(
        p.is_active === false
          ? "Product is now visible."
          : "Product is now hidden."
      );

      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function moveToTrash(p: Product) {
    const confirmed = window.confirm(
      `Move "${p.name}" to Trash? It will no longer appear in the normal product catalog. You can restore it later.`
    );
    if (!confirmed) return;

    setBusyId(p.id);
    setError("");
    setMessage("");
    try {
      await api("/api/products", {
        method: "DELETE",
        body: JSON.stringify({ id: p.id }),
      });
      setMessage(`"${p.name}" moved to Trash.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not move product to Trash.");
    } finally {
      setBusyId(null);
    }
  }

  async function restoreProduct(p: Product) {
    const confirmed = window.confirm(`Restore "${p.name}" to the product catalog?`);
    if (!confirmed) return;

    setBusyId(p.id);
    setError("");
    setMessage("");
    try {
      await api("/api/products", {
        method: "PATCH",
        body: JSON.stringify({ id: p.id, action: "restore" }),
      });
      setMessage(`"${p.name}" restored. Its previous visibility and stock settings are unchanged.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not restore product.");
    } finally {
      setBusyId(null);
    }
  }

  async function logout() {
    await authLogout();
    router.replace("/login");
  }

  function update<K extends keyof ProductForm>(
    key: K,
    value: ProductForm[K]
  ) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function handleHalwaTypeChange(value: string) {
    setForm((previous) => ({
      ...previous,
      halwaType: value,
      variantGroup: value
        ? previous.variantGroup.trim() || "madugula-halwa"
        : previous.variantGroup === "madugula-halwa"
          ? ""
          : previous.variantGroup,
    }));
  }

  const visibleCount = products.filter((p) => p.is_active !== false).length;
  const hiddenCount = products.filter((p) => p.is_active === false).length;
  const outCount = products.filter(
    (p) => p.sf_out_of_stock === true || Number(p.stock || 0) <= 0
  ).length;
  const lowCount = products.filter(
    (p) =>
      Number(p.stock || 0) > 0 &&
      Number(p.stock || 0) <= 10 &&
      p.sf_out_of_stock !== true
  ).length;

  const totalStock = products.reduce(
    (sum, p) => sum + Math.max(0, Number(p.stock || 0)),
    0
  );

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();

    return products.filter((p) => {
      const matchesSearch =
        !query ||
        [
          p.name,
          p.sku,
          p.seller_business_name,
          p.description,
          p.category,
          p.sf_halwa_type,
          p.sf_weight_grams,
          p.sf_packaging,
          p.sf_variant_group,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query);

      const matchesType =
        typeFilter === "all" || p.sf_halwa_type === typeFilter;

      const ownerKey = p.owner_id || p.seller_id || "first_party";
      const matchesSeller =
        sellerFilter === "all" ||
        (sellerFilter === "first_party" ? !p.owner_id && !p.seller_id : ownerKey === sellerFilter);

      const stock = Number(p.stock || 0);

      const matchesFilter =
        filter === "all" ||
        (filter === "visible" && p.is_active !== false) ||
        (filter === "hidden" && p.is_active === false) ||
        (filter === "low" &&
          stock > 0 &&
          stock <= 10 &&
          p.sf_out_of_stock !== true) ||
        (filter === "out" && (stock <= 0 || p.sf_out_of_stock === true));

      return matchesSearch && matchesType && matchesSeller && matchesFilter;
    });
  }, [products, search, filter, typeFilter, sellerFilter]);

  const page = dark
    ? {
        bg: "bg-[#080e10]",
        header: "border-white/[0.08] bg-[#0b1214]",
        panel: "border-white/[0.09] bg-[#101a1b]",
        field:
          "border-white/10 bg-[#0a1214] text-white placeholder:text-slate-500 focus:border-emerald-400",
        text: "text-white",
        muted: "text-slate-400",
        sub: "text-slate-300",
        line: "border-white/[0.08]",
        soft: "bg-white/[0.035]",
        button: "border-white/10 bg-white/[0.04] text-slate-200 hover:bg-white/10",
      }
    : {
        bg: "bg-[#f5f7f5]",
        header: "border-emerald-900/10 bg-white",
        panel: "border-stone-200 bg-white",
        field:
          "border-stone-200 bg-white text-stone-900 placeholder:text-stone-400 focus:border-emerald-600",
        text: "text-stone-900",
        muted: "text-stone-500",
        sub: "text-stone-700",
        line: "border-stone-200",
        soft: "bg-stone-50",
        button: "border-stone-200 bg-white text-stone-700 hover:bg-stone-100",
      };

  const inputClass = `mt-1.5 w-full rounded-xl border px-3.5 py-3 text-sm font-normal outline-none transition focus:ring-2 focus:ring-emerald-500/15 ${page.field}`;
  const labelClass = `block text-xs font-bold ${page.sub}`;

  return (
    <main className={`min-h-screen transition-colors duration-300 ${page.bg} ${page.text}`}>
      <header className={`sticky top-0 z-30 border-b backdrop-blur-xl ${page.header}`}>
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 via-orange-400 to-orange-500 font-black text-emerald-950 shadow-md">
              SF
            </div>
            <div>
              <p className={`text-sm font-black tracking-[0.14em] ${page.text}`}>
                SWAMY FOODS
              </p>
              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-amber-600">
                Product Studio
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/admin"
              className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${page.button}`}
            >
              ← {dict.admin.backToDashboard}
            </a>

            <LanguageSelector variant="compact" />

            <button
              type="button"
              onClick={() => setTheme(dark ? "light" : "dark")}
              aria-label={`Switch to ${dark ? "light" : "dark"} mode`}
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-bold transition ${
                dark
                  ? "border-amber-300/25 bg-amber-300/10 text-amber-200 hover:bg-amber-300/20"
                  : "border-emerald-700/15 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
              }`}
            >
              <span>{dark ? "☀️" : "🌙"}</span>
              {dark ? dict.common.lightMode : dict.common.darkMode}
            </button>

            <button
              type="button"
              onClick={() => void logout()}
              className="rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 px-4 py-2.5 text-xs font-black text-emerald-950 transition hover:brightness-105"
            >
              {dict.admin.signOut} ↗
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <section
          className={`relative overflow-hidden rounded-3xl border p-5 sm:p-8 ${
            dark
              ? "border-emerald-300/15 bg-gradient-to-br from-[#102d27] via-[#0c211f] to-[#11191f]"
              : "border-emerald-900/10 bg-gradient-to-br from-white via-emerald-50 to-amber-50"
          }`}
        >
          <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border border-amber-400/15" />
          <div className="relative">
            <span
              className={`inline-flex rounded-full border px-3 py-1.5 text-[9px] font-black uppercase tracking-[0.2em] ${
                dark
                  ? "border-amber-200/25 bg-amber-200/[0.07] text-amber-200"
                  : "border-amber-300 bg-amber-100 text-amber-900"
              }`}
            >
              ✦ Premium product control
            </span>

            <div className="mt-4 flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
              <div>
                <h1 className={`text-3xl font-black tracking-tight sm:text-5xl ${page.text}`}>
                  Product <span className="text-emerald-500">Management.</span>
                </h1>
                <p className={`mt-3 max-w-2xl text-xs leading-6 sm:text-sm ${page.muted}`}>
                  Manage your Madugula Halwa collection, prices, stock,
                  packaging and product visibility in one place.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setBulkImportOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-xs font-black text-[#151006] transition hover:bg-amber-300"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Bulk CSV / Excel Import
                </button>
                <button
                  type="button"
                  onClick={() => void load()}
                  disabled={loading}
                  className="rounded-xl bg-emerald-500 px-5 py-3 text-xs font-black text-[#052016] transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {loading ? "Refreshing..." : "↻ Refresh Products"}
                </button>
              </div>
            </div>

            <div className="mt-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Metric
                title="Total Products"
                value={products.length}
                detail="Products in your catalog"
                icon="▦"
                accent="bg-emerald-500/10 text-emerald-500"
                page={page}
                dark={dark}
              />
              <Metric
                title="Visible Products"
                value={visibleCount}
                detail="Currently marked visible"
                icon="✓"
                accent="bg-sky-500/10 text-sky-500"
                page={page}
                dark={dark}
              />
              <Metric
                title="Low Stock"
                value={lowCount}
                detail="1–10 units remaining"
                icon="!"
                accent="bg-amber-500/10 text-amber-500"
                page={page}
                dark={dark}
              />
              <Metric
                title="Stock Units"
                value={totalStock.toLocaleString("en-IN")}
                detail={`${outCount} products out of stock · ${hiddenCount} hidden`}
                icon="◇"
                accent="bg-violet-500/10 text-violet-500"
                page={page}
                dark={dark}
              />
            </div>
          </div>
        </section>

        {(message || error) && (
          <div
            role="status"
            className={`mt-5 rounded-xl border p-4 text-sm ${
              error
                ? "border-rose-500/25 bg-rose-500/10 text-rose-600"
                : "border-emerald-500/25 bg-emerald-500/10 text-emerald-600"
            }`}
          >
            {error || message}
            <button
              type="button"
              onClick={() => {
                setMessage("");
                setError("");
              }}
              className="float-right font-bold"
            >
              ✕
            </button>
          </div>
        )}

        <div className="mt-6 grid items-start gap-5 xl:grid-cols-[390px_minmax(0,1fr)]">
          <Panel title={editing ? "✎ Edit Product" : "＋ Add a Product"} page={page}>
            <p className={`-mt-2 mb-5 text-xs leading-5 ${page.muted}`}>
              Add product details carefully. Existing products can be edited
              without changing their IDs.
            </p>

            <form onSubmit={submit} className="space-y-4">
              {/* Strict Product Seller Ownership Selector */}
              <label className={labelClass}>
                <span className="inline-flex items-center gap-1.5">
                  <Store className="h-3.5 w-3.5 text-amber-500" />
                  Product Owner / Seller *
                </span>
                <select
                  value={form.sellerUserId}
                  onChange={(e) => update("sellerUserId", e.target.value)}
                  className={inputClass}
                >
                  <option value="first_party">
                    SWAMY FOODS (Official First-Party Store)
                  </option>
                  {sellers.map((s) => (
                    <option key={s.user_id} value={s.user_id}>
                      {s.business_name} ({s.seller_code}) — {s.status}
                    </option>
                  ))}
                </select>
                <span className={`mt-1 block text-[10px] font-normal ${page.muted}`}>
                  Admin-added products are strictly locked to the selected Seller ID.
                </span>
              </label>

              <label className={labelClass}>
                Product Name *
                <input
                  required
                  value={form.name}
                  onChange={(e) => update("name", e.target.value)}
                  className={inputClass}
                  placeholder="e.g. Madugula Badam Halwa"
                />
              </label>

              <label className={labelClass}>
                SKU Code (Optional — used for duplicate check)
                <input
                  value={form.sku}
                  onChange={(e) => update("sku", e.target.value)}
                  className={inputClass}
                  placeholder="e.g. SF-BADAM-500-REG"
                />
              </label>

              <label className={labelClass}>
                Description
                <textarea
                  value={form.description}
                  onChange={(e) => update("description", e.target.value)}
                  rows={3}
                  className={inputClass}
                  placeholder="Describe the product..."
                />
              </label>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                <label className={labelClass}>
                  Halwa Type
                  <select
                    value={form.halwaType}
                    onChange={(e) => handleHalwaTypeChange(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Not assigned / Select</option>
                    {halwaTypes.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={labelClass}>
                  Weight (grams)
                  <input
                    type="number"
                    min="1"
                    max="100000"
                    step="1"
                    value={form.weightGrams}
                    onChange={(e) => update("weightGrams", e.target.value)}
                    className={inputClass}
                    placeholder="e.g. 500"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {weights.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => update("weightGrams", item.value)}
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-bold transition ${
                          form.weightGrams === item.value
                            ? "border-emerald-500 bg-emerald-500/20 text-emerald-400"
                            : `${page.line} ${page.button}`
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </label>

                <label className={labelClass}>
                  Packaging
                  <select
                    value={form.packaging}
                    onChange={(e) => update("packaging", e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Not assigned / Select</option>
                    <option value="regular">Regular Pack</option>
                    <option value="gift">Gift Box</option>
                  </select>
                </label>

                <label className={labelClass}>
                  Category
                  {categories.length > 0 ? (
                    <select
                      value={form.category}
                      onChange={(e) => update("category", e.target.value)}
                      className={inputClass}
                    >
                      {form.category &&
                        !categories.some((c) => c.name === form.category) && (
                          <option value={form.category}>{form.category}</option>
                        )}
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.name}>
                          {cat.name}
                          {cat.is_active === false ? " (Inactive)" : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={form.category}
                      onChange={(e) => update("category", e.target.value)}
                      className={inputClass}
                      placeholder="Halwa"
                    />
                  )}
                </label>
              </div>

              <div className={`rounded-xl border p-3.5 ${page.line} ${page.soft}`}>
                <p className={`text-xs font-bold ${page.sub}`}>
                  Package Dimensions (cm) — Shiprocket Volumetric Weight
                </p>
                <p className={`mt-0.5 text-[10px] ${page.muted}`}>
                  Enter all three (L × B × H) for accurate volumetric billing, or leave all blank to use default parcel dimensions.
                </p>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  <label className={labelClass}>
                    Length (cm)
                    <input
                      type="number"
                      min="0.01"
                      max="300"
                      step="0.01"
                      value={form.lengthCm}
                      onChange={(e) => update("lengthCm", e.target.value)}
                      className={inputClass}
                      placeholder="20"
                    />
                  </label>
                  <label className={labelClass}>
                    Breadth (cm)
                    <input
                      type="number"
                      min="0.01"
                      max="300"
                      step="0.01"
                      value={form.breadthCm}
                      onChange={(e) => update("breadthCm", e.target.value)}
                      className={inputClass}
                      placeholder="15"
                    />
                  </label>
                  <label className={labelClass}>
                    Height (cm)
                    <input
                      type="number"
                      min="0.01"
                      max="300"
                      step="0.01"
                      value={form.heightCm}
                      onChange={(e) => update("heightCm", e.target.value)}
                      className={inputClass}
                      placeholder="10"
                    />
                  </label>
                </div>
              </div>

              <label className={labelClass}>
                Variant Group
                <input
                  value={form.variantGroup}
                  onChange={(e) => update("variantGroup", e.target.value)}
                  className={inputClass}
                  placeholder="madugula-halwa"
                />
                <span className={`mt-1 block text-[10px] font-normal ${page.muted}`}>
                  Auto-filled when you choose a Halwa type.
                </span>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className={labelClass}>
                  Selling Price (₹) *
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.price}
                    onChange={(e) => update("price", e.target.value)}
                    className={inputClass}
                    placeholder="500"
                  />
                </label>

                <label className={labelClass}>
                  MRP (₹)
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.mrp}
                    onChange={(e) => update("mrp", e.target.value)}
                    className={inputClass}
                    placeholder="Optional"
                  />
                </label>
              </div>

              <label className={labelClass}>
                Stock Quantity *
                <input
                  required
                  type="number"
                  min="0"
                  step="1"
                  value={form.stock}
                  onChange={(e) => update("stock", e.target.value)}
                  className={inputClass}
                />
              </label>

              <label className={labelClass}>
                Product Image URL
                <input
                  value={form.image_url}
                  onChange={(e) => update("image_url", e.target.value)}
                  className={inputClass}
                  placeholder="https://..."
                />
              </label>

              {form.image_url && (
                <div className={`overflow-hidden rounded-xl border p-2 ${page.line}`}>
                  <p className={`mb-2 text-[10px] font-bold ${page.muted}`}>
                    Image Preview
                  </p>
                  <img
                    src={form.image_url}
                    alt="Product preview"
                    className="h-40 w-full rounded-lg object-cover"
                    onError={(e) => {
                      e.currentTarget.style.visibility = "hidden";
                    }}
                  />
                </div>
              )}

              <div className={`space-y-3 rounded-xl border p-4 ${page.line} ${page.soft}`}>
                <label className={`flex cursor-pointer items-center gap-3 text-xs font-bold ${page.sub}`}>
                  <input
                    type="checkbox"
                    checked={form.acceptingOrders}
                    onChange={(e) => update("acceptingOrders", e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  Accepting Orders
                </label>

                <label className={`flex cursor-pointer items-center gap-3 text-xs font-bold ${page.sub}`}>
                  <input
                    type="checkbox"
                    checked={form.outOfStock}
                    onChange={(e) => update("outOfStock", e.target.checked)}
                    className="h-4 w-4 accent-rose-500"
                  />
                  Mark as Out of Stock
                </label>
              </div>

              <details className={`rounded-xl border p-4 ${page.line} ${page.soft}`}>
                <summary className={`cursor-pointer text-xs font-black ${page.text}`}>
                  🌐 {dict.partner.multilangHeading}
                </summary>
                <p className={`mt-1.5 text-[11px] leading-5 ${page.muted}`}>
                  {dict.partner.multilangHint}
                </p>

                <div className="mt-3 space-y-3">
                  <label className={labelClass}>
                    Default Ingredients (EN)
                    <input
                      value={form.ingredients}
                      onChange={(e) => update("ingredients", e.target.value)}
                      className={inputClass}
                      placeholder="Wheat milk, pure ghee, jaggery, cardamom..."
                    />
                  </label>

                  <label className={labelClass}>
                    Product Info / Shelf Life Note (EN)
                    <input
                      value={form.productInfo}
                      onChange={(e) => update("productInfo", e.target.value)}
                      className={inputClass}
                      placeholder="Best within 12–15 days..."
                    />
                  </label>

                  <label className={labelClass}>
                    Packaging Details (EN)
                    <input
                      value={form.packagingDetails}
                      onChange={(e) => update("packagingDetails", e.target.value)}
                      className={inputClass}
                      placeholder="Food-grade airtight sealed container..."
                    />
                  </label>

                  <label className={labelClass}>
                    Shipping Info Note (EN)
                    <input
                      value={form.shippingInfo}
                      onChange={(e) => update("shippingInfo", e.target.value)}
                      className={inputClass}
                      placeholder="Dispatched fresh from Madugula..."
                    />
                  </label>

                  <div className={`border-t pt-3 ${page.line}`}>
                    <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-amber-500">
                      తెలుగు (Telugu)
                    </p>
                    <div className="space-y-2.5">
                      <label className={labelClass}>
                        Product Name (తెలుగు)
                        <input
                          value={form.teName}
                          onChange={(e) => update("teName", e.target.value)}
                          className={inputClass}
                          placeholder="ఉదా. మాడుగుల బాదం హల్వా"
                        />
                      </label>
                      <label className={labelClass}>
                        Description (తెలుగు)
                        <textarea
                          rows={2}
                          value={form.teDescription}
                          onChange={(e) => update("teDescription", e.target.value)}
                          className={inputClass}
                        />
                      </label>
                      <label className={labelClass}>
                        Ingredients (తెలుగు)
                        <input
                          value={form.teIngredients}
                          onChange={(e) => update("teIngredients", e.target.value)}
                          className={inputClass}
                        />
                      </label>
                    </div>
                  </div>

                  <div className={`border-t pt-3 ${page.line}`}>
                    <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-amber-500">
                      हिन्दी (Hindi)
                    </p>
                    <div className="space-y-2.5">
                      <label className={labelClass}>
                        Product Name (हिन्दी)
                        <input
                          value={form.hiName}
                          onChange={(e) => update("hiName", e.target.value)}
                          className={inputClass}
                          placeholder="उदा. माडुगुला बादाम हलवा"
                        />
                      </label>
                      <label className={labelClass}>
                        Description (हिन्दी)
                        <textarea
                          rows={2}
                          value={form.hiDescription}
                          onChange={(e) => update("hiDescription", e.target.value)}
                          className={inputClass}
                        />
                      </label>
                      <label className={labelClass}>
                        Ingredients (हिन्दी)
                        <input
                          value={form.hiIngredients}
                          onChange={(e) => update("hiIngredients", e.target.value)}
                          className={inputClass}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </details>

              <div className="flex gap-2 pt-1">
                <button
                  disabled={saving}
                  className="flex-1 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-400 px-4 py-3 text-sm font-black text-[#052016] transition hover:brightness-105 disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editing
                      ? "Save Changes"
                      : "＋ Add Product"}
                </button>

                {editing && (
                  <button
                    type="button"
                    onClick={reset}
                    className={`rounded-xl border px-4 text-xs font-bold ${page.button}`}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </Panel>

          <section className="min-w-0">
            <Panel title={`${showTrash ? "Product Trash" : "Product Catalog"} · ${filteredProducts.length}`} page={page}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className={`text-xs ${page.muted}`}>
                  {showTrash
                    ? "Deleted products are stored here and can be restored."
                    : "Active catalog products. Use Delete to move a product to Trash."}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowTrash((value) => !value);
                    setSearch("");
                    setFilter("all");
                    setTypeFilter("all");
                    reset();
                  }}
                  className={`rounded-xl border px-4 py-2.5 text-xs font-black transition ${
                    showTrash
                      ? "border-emerald-500 bg-emerald-500 text-[#052016]"
                      : `${page.line} ${page.button}`
                  }`}
                >
                  {showTrash ? "← Back to Products" : "🗑 View Trash"}
                </button>
              </div>

              <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_200px_220px]">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={`w-full rounded-xl border px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-emerald-500/15 ${page.field}`}
                  placeholder="⌕ Search product, SKU, type, weight, packaging..."
                  aria-label="Search products"
                />

                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className={`rounded-xl border px-3 py-3 text-xs outline-none ${page.field}`}
                  aria-label="Filter by Halwa type"
                >
                  <option value="all">All Halwa Types</option>
                  {halwaTypes.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>

                <select
                  value={sellerFilter}
                  onChange={(e) => setSellerFilter(e.target.value)}
                  className={`rounded-xl border px-3 py-3 text-xs outline-none ${page.field}`}
                  aria-label="Filter by Seller"
                >
                  <option value="all">All Sellers &amp; Official</option>
                  <option value="first_party">SWAMY FOODS (Official)</option>
                  {sellers.map((s) => (
                    <option key={s.user_id} value={s.user_id}>
                      {s.business_name} ({s.seller_code})
                    </option>
                  ))}
                </select>
              </div>

              {!showTrash && (
                <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
                  {(
                    [
                      ["all", "All Products", products.length],
                      ["visible", "Visible", visibleCount],
                      ["hidden", "Hidden", hiddenCount],
                      ["low", "Low Stock", lowCount],
                      ["out", "Out of Stock", outCount],
                    ] as [Filter, string, number][]
                  ).map(([value, label, count]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setFilter(value)}
                      className={`shrink-0 rounded-full border px-3.5 py-2 text-[10px] font-black transition ${
                        filter === value
                          ? "border-emerald-500 bg-emerald-500 text-[#052016]"
                          : `${page.line} ${page.button}`
                      }`}
                    >
                      {label} ({count})
                    </button>
                  ))}
                </div>
              )}

              {loading ? (
                <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  {[1, 2, 3, 4].map((n) => (
                    <div
                      key={n}
                      className={`h-64 animate-pulse rounded-2xl border ${page.line} ${page.soft}`}
                    />
                  ))}
                </div>
              ) : products.length === 0 ? (
                <div className={`rounded-xl border border-dashed p-10 text-center ${page.line}`}>
                  <p className="text-3xl">📦</p>
                  <p className={`mt-3 font-bold ${page.text}`}>{showTrash ? "Trash is empty" : "No products found"}</p>
                  <p className={`mt-2 text-xs ${page.muted}`}>
                    {showTrash ? "Products you delete will appear here." : "Check your product API or add your first product."}
                  </p>
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className={`rounded-xl border border-dashed p-10 text-center ${page.line}`}>
                  <p className="text-2xl">⌕</p>
                  <p className={`mt-3 font-bold ${page.text}`}>No matching products</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setFilter("all");
                      setTypeFilter("all");
                    }}
                    className="mt-3 text-xs font-bold text-emerald-500"
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                <div className="grid items-start gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  {filteredProducts.map((p) => {
                    const halwaLabel =
                      halwaTypes.find((item) => item.value === p.sf_halwa_type)
                        ?.label || p.sf_halwa_type || "Type not assigned";

                    const weightLabel =
                      weights.find(
                        (item) => item.value === String(p.sf_weight_grams)
                      )?.label ||
                      (p.sf_weight_grams
                        ? `${p.sf_weight_grams} g`
                        : "Weight not assigned");

                    const packagingLabel =
                      p.sf_packaging === "regular"
                        ? "Regular Pack"
                        : p.sf_packaging === "gift"
                          ? "Gift Box"
                          : "Packaging not assigned";

                    const stock = Number(p.stock || 0);
                    const out = p.sf_out_of_stock === true || stock <= 0;
                    const low = stock > 0 && stock <= 10 && !out;
                    const hidden = p.is_active === false;
                    const discount =
                      p.sf_mrp != null && p.sf_mrp > p.price
                        ? Math.round(((p.sf_mrp - p.price) / p.sf_mrp) * 100)
                        : 0;

                    return (
                      <article
                        key={p.id}
                        className={`group overflow-hidden rounded-2xl border transition duration-300 hover:-translate-y-1 ${
                          dark
                            ? "border-white/10 bg-[#111b1d] hover:border-emerald-400/30 hover:shadow-[0_16px_40px_rgba(0,0,0,0.25)]"
                            : "border-stone-200 bg-white hover:border-emerald-400 hover:shadow-lg"
                        }`}
                      >
                        <div className="relative">
                          <div className={`h-44 overflow-hidden ${dark ? "bg-[#0b1315]" : "bg-stone-100"}`}>
                            <img
                              src={
                                p.image_url ||
                                "/halwa-heritage-hero.webp"
                              }
                              alt={p.name}
                              loading="lazy"
                              className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                              onError={(e) => {
                                e.currentTarget.style.opacity = "0.25";
                              }}
                            />
                          </div>

                          <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                            <span
                              className={`rounded-full border px-2.5 py-1 text-[9px] font-black backdrop-blur ${
                                hidden
                                  ? "border-rose-300/30 bg-rose-950/85 text-rose-200"
                                  : "border-emerald-300/30 bg-emerald-950/85 text-emerald-200"
                              }`}
                            >
                              {hidden ? "HIDDEN" : "VISIBLE"}
                            </span>
                            {discount > 0 && (
                              <span className="rounded-full bg-amber-300 px-2.5 py-1 text-[9px] font-black text-amber-950">
                                {discount}% OFF MRP
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-4">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[9px] font-black uppercase tracking-[0.16em] text-amber-500">
                              {halwaLabel}
                            </p>
                            <span className="truncate rounded bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-500">
                              {p.seller_business_name ||
                                (p.owner_id
                                  ? sellers.find((s) => s.user_id === p.owner_id)?.business_name ||
                                    "Seller Product"
                                  : "SWAMY FOODS")}
                            </span>
                          </div>
                          <h3 className={`mt-1 line-clamp-2 min-h-10 text-sm font-black leading-5 ${page.text}`}>
                            {p.name}
                          </h3>
                          <p className={`mt-1 text-[10px] ${page.muted}`}>
                            {weightLabel} · {packagingLabel}
                            {p.sku ? ` · SKU: ${p.sku}` : ""}
                            {p.sf_length_cm && p.sf_breadth_cm && p.sf_height_cm
                              ? ` · ${p.sf_length_cm}×${p.sf_breadth_cm}×${p.sf_height_cm} cm`
                              : ""}
                          </p>

                          <div className={`mt-4 flex items-end justify-between gap-3 border-t pt-3 ${page.line}`}>
                            <div>
                              <p className={`text-[10px] ${page.muted}`}>
                                Selling Price
                              </p>
                              <p className="mt-1 text-xl font-black text-emerald-500">
                                {money(Number(p.price || 0))}
                              </p>
                              {p.sf_mrp != null && (
                                <p className={`text-[10px] ${page.muted}`}>
                                  MRP{" "}
                                  <span className="line-through">
                                    {money(Number(p.sf_mrp))}
                                  </span>
                                </p>
                              )}
                            </div>

                            <div className="text-right">
                              <p className={`text-[10px] ${page.muted}`}>Stock</p>
                              <p
                                className={`mt-1 text-lg font-black ${
                                  out
                                    ? "text-rose-500"
                                    : low
                                      ? "text-amber-500"
                                      : "text-emerald-500"
                                }`}
                              >
                                {stock}
                              </p>
                              <p className={`text-[9px] font-bold ${
                                out ? "text-rose-500" : low ? "text-amber-500" : page.muted
                              }`}>
                                {out ? "Out of Stock" : low ? "Low Stock" : "In Stock"}
                              </p>
                            </div>
                          </div>

                          <div className={`mt-3 flex items-center justify-between gap-2 rounded-xl px-3 py-2 ${page.soft}`}>
                            <span className={`text-[10px] font-semibold ${page.muted}`}>
                              {p.sf_accepting_orders === false
                                ? "Orders Paused"
                                : "Accepting Orders"}
                            </span>
                            <span className={`h-2 w-2 rounded-full ${
                              p.sf_accepting_orders === false
                                ? "bg-amber-500"
                                : "bg-emerald-500"
                            }`} />
                          </div>

                          <div className="mt-4 grid grid-cols-2 gap-2">
                            {showTrash ? (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => void restoreProduct(p)}
                                className="col-span-2 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-black text-[#052016] transition hover:bg-emerald-400 disabled:opacity-50"
                              >
                                {busyId === p.id ? "Restoring..." : "↶ Restore Product"}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => beginEdit(p)}
                                  className={`rounded-xl border px-3 py-2.5 text-xs font-black transition ${
                                    dark
                                      ? "border-white/10 bg-white/[0.04] text-white hover:border-emerald-400/40 hover:bg-emerald-400/10"
                                      : "border-stone-200 bg-white text-stone-800 hover:bg-emerald-50"
                                  }`}
                                >
                                  ✎ Edit Product
                                </button>

                                <button
                                  type="button"
                                  disabled={busyId === p.id}
                                  onClick={() => void toggle(p)}
                                  className={`rounded-xl px-3 py-2.5 text-xs font-black transition disabled:opacity-50 ${
                                    hidden
                                      ? "bg-emerald-500 text-[#052016] hover:bg-emerald-400"
                                      : dark
                                        ? "bg-white/10 text-slate-200 hover:bg-rose-500/15 hover:text-rose-300"
                                        : "bg-stone-100 text-stone-700 hover:bg-rose-50 hover:text-rose-700"
                                  }`}
                                >
                                  {busyId === p.id
                                    ? "Updating..."
                                    : hidden
                                      ? "Show Product"
                                      : "Hide Product"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setHistoryProduct({ id: p.id, name: p.name })}
                                  className={`inline-flex items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${page.button}`}
                                >
                                  <History className="h-3.5 w-3.5" />
                                  History
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === p.id}
                                  onClick={() => void moveToTrash(p)}
                                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs font-black text-rose-500 transition hover:bg-rose-500/20 disabled:opacity-50"
                                >
                                  {busyId === p.id ? "Moving..." : "🗑 Archive"}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </Panel>
          </section>
        </div>

        <footer className={`mt-8 flex flex-col justify-between gap-3 border-t py-6 sm:flex-row ${page.line}`}>
          <div>
            <p className={`text-xs font-black tracking-[0.16em] ${page.text}`}>
              SWAMY FOODS
            </p>
            <p className={`mt-1 text-[10px] ${page.muted}`}>
              Madugula Halwa · Product Management Studio
            </p>
          </div>
          <div className={`text-[10px] ${page.muted}`}>
            {theme === "dark" ? "🌙 Dark Mode" : "☀️ Light Mode"} ·{" "}
            {products.length} products loaded
          </div>
        </footer>
      </div>

      {bulkImportOpen && (
        <AdminBulkProductImportModal
          sellers={sellers}
          defaultSellerId={sellerFilter !== "all" ? sellerFilter : undefined}
          getToken={getToken}
          onClose={() => setBulkImportOpen(false)}
          onImported={async (msg) => {
            setMessage(msg);
            await load();
          }}
        />
      )}

      {historyProduct && (
        <AdminProductHistoryModal
          productId={historyProduct.id}
          productName={historyProduct.name}
          getToken={getToken}
          onClose={() => setHistoryProduct(null)}
        />
      )}
    </main>
  );
}
