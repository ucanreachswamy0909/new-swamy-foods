
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";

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
  sf_mrp?: number | null;
  sf_accepting_orders?: boolean | null;
  sf_out_of_stock?: boolean | null;
};

type ProductForm = {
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
  acceptingOrders: boolean;
  outOfStock: boolean;
};

const empty: ProductForm = {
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
  acceptingOrders: true,
  outOfStock: false,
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

export default function AdminProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [form, setForm] = useState<ProductForm>(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function api(path: string, init: RequestInit = {}) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;

    if (!token) {
      throw new Error("Please sign in as admin.");
    }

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

  async function load() {
    setLoading(true);
    setError("");

    try {
      const { data } = await supabase.auth.getSession();

      const res = await fetch("/api/products", {
        headers: {
          Authorization: `Bearer ${data.session?.access_token || ""}`,
        },
      });

      const json = await res.json();

      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load products");
      }

      setProducts(json.products || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load products");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function beginEdit(p: Product) {
    setEditing(p.id);

    setForm({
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
      acceptingOrders: p.sf_accepting_orders !== false,
      outOfStock: p.sf_out_of_stock === true,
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

      if (
        mrp !== null &&
        mrp < price
      ) {
        throw new Error("MRP should not be less than the selling price.");
      }

      if (form.halwaType && !halwaTypes.some((x) => x.value === form.halwaType)) {
        throw new Error("Please select a valid Halwa type.");
      }

      if (form.weightGrams && !weights.some((x) => x.value === form.weightGrams)) {
        throw new Error("Please select a valid weight.");
      }

      if (form.packaging && !["regular", "gift"].includes(form.packaging)) {
        throw new Error("Please select valid packaging.");
      }

      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        price,
        stock,
        image_url: form.image_url.trim(),
        category: form.category.trim() || "Halwa",
        sf_halwa_type: form.halwaType || null,
        sf_weight_grams: form.weightGrams
          ? Number(form.weightGrams)
          : null,
        sf_packaging: form.packaging || null,
        sf_variant_group: form.variantGroup.trim() || null,
        sf_mrp: mrp,
        sf_accepting_orders: form.acceptingOrders,
        sf_out_of_stock: form.outOfStock,
      };

      if (editing) {
        await api("/api/products", {
          method: "PATCH",
          body: JSON.stringify({ id: editing, ...payload }),
        });
        setMessage("Product updated successfully.");
      } else {
        await api("/api/products", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setMessage("Product added successfully.");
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
    }
  }

  async function logout() {
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  function update<K extends keyof ProductForm>(
    key: K,
    value: ProductForm[K]
  ) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  return (
    <main className="min-h-screen bg-stone-100">
      <header className="bg-emerald-950 px-5 py-5 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <a href="/admin" className="text-sm text-amber-300">
              ← Admin dashboard
            </a>
            <h1 className="mt-1 text-2xl font-bold">
              Product Management
            </h1>
            <p className="text-sm text-emerald-100">
              Manage Halwa types, weights, packaging, prices and stock.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-lg border border-white/30 px-4 py-2"
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 p-4 md:grid-cols-[380px_1fr] md:p-8">
        <form
          onSubmit={submit}
          className="h-fit rounded-2xl border bg-white p-5 shadow-sm"
        >
          <h2 className="text-lg font-bold">
            {editing ? "Edit product" : "Add a product"}
          </h2>

          <p className="mt-1 text-xs text-stone-500">
            Fields left empty will remain unassigned for older products.
          </p>

          <div className="mt-4 space-y-3">
            <label className="block text-sm font-semibold">
              Product name *
              <input
                required
                value={form.name}
                onChange={(e) => update("name", e.target.value)}
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <label className="block text-sm font-semibold">
              Description
              <textarea
                value={form.description}
                onChange={(e) => update("description", e.target.value)}
                rows={3}
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <label className="block text-sm font-semibold">
              Halwa Type
              <select
                value={form.halwaType}
                onChange={(e) => update("halwaType", e.target.value)}
                className="mt-1 w-full rounded-lg border bg-white p-3 font-normal"
              >
                <option value="">Not assigned / Select</option>
                {halwaTypes.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm font-semibold">
              Weight
              <select
                value={form.weightGrams}
                onChange={(e) => update("weightGrams", e.target.value)}
                className="mt-1 w-full rounded-lg border bg-white p-3 font-normal"
              >
                <option value="">Not assigned / Select</option>
                {weights.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm font-semibold">
              Packaging
              <select
                value={form.packaging}
                onChange={(e) => update("packaging", e.target.value)}
                className="mt-1 w-full rounded-lg border bg-white p-3 font-normal"
              >
                <option value="">Not assigned / Select</option>
                <option value="regular">Regular Pack</option>
                <option value="gift">Gift Box</option>
              </select>
            </label>

            <label className="block text-sm font-semibold">
              Variant Group (optional)
              <input
                value={form.variantGroup}
                onChange={(e) => update("variantGroup", e.target.value)}
                placeholder="Example: madugula-halwa"
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
              <span className="mt-1 block text-xs font-normal text-stone-500">
                Use the same group name for related variants only.
              </span>
            </label>

            <label className="block text-sm font-semibold">
              Selling Price (₹) *
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                value={form.price}
                onChange={(e) => update("price", e.target.value)}
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <label className="block text-sm font-semibold">
              MRP (₹)
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={form.mrp}
                onChange={(e) => update("mrp", e.target.value)}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <label className="block text-sm font-semibold">
              Stock Quantity *
              <input
                required
                type="number"
                min="0"
                step="1"
                value={form.stock}
                onChange={(e) => update("stock", e.target.value)}
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <label className="block text-sm font-semibold">
              Image URL
              <input
                value={form.image_url}
                onChange={(e) => update("image_url", e.target.value)}
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <label className="block text-sm font-semibold">
              Category
              <input
                value={form.category}
                onChange={(e) => update("category", e.target.value)}
                className="mt-1 w-full rounded-lg border p-3 font-normal"
              />
            </label>

            <div className="space-y-3 rounded-xl bg-stone-50 p-3">
              <label className="flex items-center gap-3 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={form.acceptingOrders}
                  onChange={(e) =>
                    update("acceptingOrders", e.target.checked)
                  }
                  className="h-4 w-4"
                />
                Accepting Orders
              </label>

              <label className="flex items-center gap-3 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={form.outOfStock}
                  onChange={(e) => update("outOfStock", e.target.checked)}
                  className="h-4 w-4"
                />
                Out of Stock
              </label>
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <button
              disabled={saving}
              className="flex-1 rounded-xl bg-emerald-800 px-4 py-3 font-bold text-white disabled:opacity-50"
            >
              {saving
                ? "Saving..."
                : editing
                  ? "Save changes"
                  : "Add product"}
            </button>

            {editing && (
              <button
                type="button"
                onClick={reset}
                className="rounded-xl border px-4"
              >
                Cancel
              </button>
            )}
          </div>

          {message && (
            <p className="mt-3 text-sm text-green-800">{message}</p>
          )}

          {error && (
            <p className="mt-3 whitespace-pre-wrap text-sm text-red-700">
              {error}
            </p>
          )}
        </form>

        <section className="rounded-2xl border bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">
              Products ({products.length})
            </h2>

            <button
              type="button"
              onClick={() => void load()}
              className="rounded-lg border px-3 py-2 text-sm"
            >
              Refresh
            </button>
          </div>

          {loading ? (
            <p>Loading products...</p>
          ) : products.length === 0 ? (
            <p className="text-stone-500">
              No products returned. Check your Supabase table.
            </p>
          ) : (
            <div className="space-y-3">
              {products.map((p) => {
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

                return (
                  <article
                    key={p.id}
                    className="flex flex-wrap items-center gap-4 rounded-xl border p-3"
                  >
                    <img
                      src={
                        p.image_url ||
                        "https://placehold.co/120x100/f5ead3/634323?text=Halwa"
                      }
                      alt={p.name}
                      className="h-20 w-24 rounded-lg object-cover"
                    />

                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold">{p.name}</h3>

                      <p className="text-sm text-stone-600">
                        {halwaLabel} · {weightLabel} · {packagingLabel}
                      </p>

                      <p className="text-sm text-stone-500">
                        {p.category || "Halwa"} · Stock: {p.stock ?? 0} ·
                        Selling price: ₹
                        {Number(p.price).toLocaleString("en-IN")}
                        {p.sf_mrp != null && (
                          <> · MRP: ₹{Number(p.sf_mrp).toLocaleString("en-IN")}</>
                        )}
                      </p>

                      <p
                        className={`text-xs font-semibold ${
                          p.is_active === false
                            ? "text-red-700"
                            : "text-emerald-800"
                        }`}
                      >
                        {p.is_active === false ? "Hidden" : "Visible"}
                      </p>

                      <p className="mt-1 text-xs text-stone-600">
                        {p.sf_out_of_stock
                          ? "Out of Stock"
                          : p.sf_accepting_orders === false
                            ? "Orders Paused"
                            : "Accepting Orders"}
                      </p>
                    </div>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => beginEdit(p)}
                        className="rounded-lg border px-3 py-2 text-sm"
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggle(p)}
                        className="rounded-lg bg-stone-100 px-3 py-2 text-sm"
                      >
                        {p.is_active === false ? "Show" : "Hide"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
