
"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { supabase } from "@/lib/supabase";

type Category = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  is_published: boolean;
  is_active: boolean;
  show_on_homepage: boolean;
  is_featured: boolean;
  display_order: number;
  seller_access_mode: "all" | "selected";
};

type Seller = {
  user_id: string;
  full_name: string | null;
  business_name: string | null;
  role: string;
  is_active: boolean;
};

type FormState = Omit<Category, "id"> & {
  id?: string;
  allowed_seller_ids: string[];
};

const emptyForm: FormState = {
  name: "",
  slug: "",
  description: "",
  image_url: "",
  is_published: false,
  is_active: true,
  show_on_homepage: true,
  is_featured: false,
  display_order: 100,
  seller_access_mode: "all",
  allowed_seller_ids: [],
};

function CategoryImage({
  src,
  alt,
  large = false,
}: {
  src: string | null | undefined;
  alt: string;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const size = large ? "h-32 w-full" : "h-20 w-20";

  if (!src?.trim() || failed) {
    return (
      <div
        className={`${size} flex shrink-0 items-center justify-center rounded-xl border border-stone-200 bg-amber-50 text-center text-xs text-stone-500`}
      >
        Image unavailable
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${size} shrink-0 rounded-xl border border-stone-200 bg-white object-cover`}
    />
  );
}

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [accessBySlug, setAccessBySlug] = useState<Record<string, string[]>>(
    {},
  );
  const [form, setForm] = useState<FormState>(emptyForm);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const api = useCallback(async (method: string, body?: unknown) => {
    const { data, error: sessionError } = await supabase.auth.getSession();

    if (sessionError || !data.session?.access_token) {
      throw new Error("Admin login session not found. Please sign in again.");
    }

    const response = await fetch("/api/admin/categories", {
      method,
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });

    const json = await response.json().catch(() => null);

    if (!response.ok || !json?.success) {
      throw new Error(
        json?.error || `Category request failed (${response.status})`,
      );
    }

    return json;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const result = await api("GET");
      setCategories(result.categories ?? []);
      setSellers(result.sellers ?? []);
      setAccessBySlug(result.access_by_slug ?? {});
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not load categories.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(
    () =>
      categories.filter((category) =>
        `${category.name} ${category.slug} ${category.description ?? ""}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [categories, query],
  );

  function edit(category: Category) {
    setForm({
      ...category,
      description: category.description ?? "",
      image_url: category.image_url ?? "",
      allowed_seller_ids: accessBySlug[category.slug] ?? [],
    });

    setMessage("");
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function reset() {
    setForm(emptyForm);
    setError("");
    setMessage("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");

    try {
      const body = {
        ...form,
        slug: form.slug.trim() || form.name,
        display_order: Number(form.display_order),
      };

      const result = await api(form.id ? "PATCH" : "POST", body);

      setMessage(
        result.warning ||
          (form.id ? "Category updated." : "Category created."),
      );

      reset();
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save category.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function quickToggle(
    category: Category,
    key:
      | "is_published"
      | "is_active"
      | "show_on_homepage"
      | "is_featured",
  ) {
    setError("");
    setMessage("");

    try {
      await api("PATCH", {
        ...category,
        allowed_seller_ids: accessBySlug[category.slug] ?? [],
        [key]: !category[key],
      });

      setMessage(`${category.name}: ${key.replaceAll("_", " ")} updated.`);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not update category.",
      );
    }
  }

  return (
    <main className="min-h-screen bg-stone-100 text-stone-900">
      <header className="bg-emerald-950 px-5 py-5 text-white md:px-10">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[.25em] text-amber-300">
              Swamy Foods · Admin
            </p>
            <h1 className="mt-1 text-2xl font-bold sm:text-3xl">
              Dynamic Categories
            </h1>
            <p className="mt-1 text-sm text-emerald-100">
              Manage storefront categories, images and seller access.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin"
              className="rounded-lg border border-white/30 px-4 py-2"
            >
              Dashboard
            </Link>
            <Link
              href="/admin/products"
              className="rounded-lg border border-white/30 px-4 py-2"
            >
              Products
            </Link>
            <button
              onClick={() => void load()}
              className="rounded-lg bg-amber-300 px-4 py-2 font-semibold text-emerald-950"
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 p-4 md:p-8 lg:grid-cols-[minmax(320px,.85fr)_minmax(0,1.4fr)]">
        <section className="h-fit rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-bold">
              {form.id ? "Edit category" : "Create category"}
            </h2>

            {form.id && (
              <button
                onClick={reset}
                type="button"
                className="text-sm font-semibold text-emerald-800 underline"
              >
                Cancel edit
              </button>
            )}
          </div>

          <form onSubmit={save} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold">
              Category name
              <input
                required
                minLength={2}
                maxLength={100}
                value={form.name}
                onChange={(e) =>
                  setForm({
                    ...form,
                    name: e.target.value,
                    slug: form.id
                      ? form.slug
                      : e.target.value
                          .toLowerCase()
                          .trim()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, ""),
                  })
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 font-normal"
                placeholder="e.g. Organic Bellam Halwa"
              />
            </label>

            <label className="block text-sm font-semibold">
              Slug
              <input
                required
                value={form.slug}
                onChange={(e) =>
                  setForm({ ...form, slug: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 font-normal"
                placeholder="organic-bellam-halwa"
              />
              <span className="mt-1 block text-xs font-normal text-stone-500">
                Unique URL-safe identifier. Keep it stable when possible.
              </span>
            </label>

            <label className="block text-sm font-semibold">
              Description
              <textarea
                rows={3}
                maxLength={2000}
                value={form.description ?? ""}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 font-normal"
              />
            </label>

            <div>
              <label className="block text-sm font-semibold">
                Category Image URL
                <input
                  type="url"
                  value={form.image_url ?? ""}
                  onChange={(e) =>
                    setForm({ ...form, image_url: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 font-normal"
                  placeholder="https://..."
                />
              </label>
              <p className="mt-1 text-xs text-stone-500">
                Paste a publicly accessible image URL.
              </p>

              {form.image_url?.trim() && (
                <div className="mt-3">
                  <p className="mb-2 text-xs font-semibold text-stone-600">
                    Image preview
                  </p>
                  <CategoryImage
                    key={form.image_url}
                    src={form.image_url}
                    alt={form.name || "Category image preview"}
                    large
                  />
                </div>
              )}
            </div>

            <label className="block text-sm font-semibold">
              Display order
              <input
                type="number"
                min={0}
                max={100000}
                step={1}
                value={form.display_order}
                onChange={(e) =>
                  setForm({
                    ...form,
                    display_order: Number(e.target.value),
                  })
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2.5 font-normal"
              />
            </label>

            <fieldset className="grid grid-cols-2 gap-3 rounded-xl bg-stone-50 p-3 text-sm">
              {(
                [
                  ["is_published", "Published"],
                  ["is_active", "Available"],
                  ["show_on_homepage", "Show on homepage"],
                  ["is_featured", "Featured"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form[key]}
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.checked })
                    }
                  />
                  {label}
                </label>
              ))}
            </fieldset>

            <label className="block text-sm font-semibold">
              Seller access
              <select
                value={form.seller_access_mode}
                onChange={(e) =>
                  setForm({
                    ...form,
                    seller_access_mode: e.target.value as "all" | "selected",
                  })
                }
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 font-normal"
              >
                <option value="all">All active sellers/retailers</option>
                <option value="selected">Selected sellers only</option>
              </select>
            </label>

            {form.seller_access_mode === "selected" && (
              <fieldset className="rounded-xl border border-stone-200 p-3">
                <legend className="px-1 text-sm font-semibold">
                  Allowed sellers
                </legend>

                {sellers.length === 0 ? (
                  <p className="text-sm text-stone-500">
                    No seller/retailer profiles were returned.
                  </p>
                ) : (
                  <div className="max-h-52 space-y-2 overflow-y-auto">
                    {sellers.map((seller) => (
                      <label
                        key={seller.user_id}
                        className="flex items-start gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={form.allowed_seller_ids.includes(
                            seller.user_id,
                          )}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              allowed_seller_ids: e.target.checked
                                ? [
                                    ...form.allowed_seller_ids,
                                    seller.user_id,
                                  ]
                                : form.allowed_seller_ids.filter(
                                    (id) => id !== seller.user_id,
                                  ),
                            })
                          }
                        />
                        <span>
                          {seller.full_name ||
                            seller.business_name ||
                            seller.user_id}
                          <span className="block text-xs text-stone-500">
                            {seller.role}
                            {seller.is_active ? " · active" : " · inactive"}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-lg bg-red-50 p-3 text-sm text-red-800"
              >
                {error}
              </p>
            )}

            {message && (
              <p
                role="status"
                className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"
              >
                {message}
              </p>
            )}

            <button
              disabled={saving}
              className="w-full rounded-lg bg-emerald-950 px-4 py-3 font-bold text-white disabled:opacity-50"
            >
              {saving
                ? "Saving…"
                : form.id
                  ? "Save category"
                  : "Create category"}
            </button>
          </form>
        </section>

        <section className="min-w-0 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">Existing categories</h2>
              <p className="mt-1 text-sm text-stone-500">
                Category photos, visibility and seller access.
              </p>
            </div>
            <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
              {categories.length} total
            </span>
          </div>

          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search categories…"
            className="mt-4 w-full rounded-lg border border-stone-300 px-3 py-2.5"
          />

          {loading ? (
            <p className="py-12 text-center text-stone-500">
              Loading categories…
            </p>
          ) : filtered.length === 0 ? (
            <p className="py-12 text-center text-stone-500">
              No categories found.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {filtered.map((category) => (
                <article
                  key={category.id}
                  className="rounded-xl border border-stone-200 p-3 sm:p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <CategoryImage
                      src={category.image_url}
                      alt={category.name}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="break-words font-bold">
                            {category.name}
                          </h3>
                          <p className="break-all text-xs text-stone-500">
                            /{category.slug} · Order {category.display_order}
                          </p>
                        </div>

                        <button
                          onClick={() => edit(category)}
                          className="shrink-0 rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold"
                        >
                          Edit
                        </button>
                      </div>

                      {category.description && (
                        <p className="mt-2 text-sm text-stone-600">
                          {category.description}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                        {category.is_published ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-1 text-emerald-800">
                            Published
                          </span>
                        ) : (
                          <span className="rounded-full bg-stone-100 px-2 py-1">
                            Unpublished
                          </span>
                        )}

                        {category.is_active ? (
                          <span className="rounded-full bg-blue-100 px-2 py-1 text-blue-800">
                            Available
                          </span>
                        ) : (
                          <span className="rounded-full bg-red-100 px-2 py-1 text-red-800">
                            Disabled
                          </span>
                        )}

                        {category.show_on_homepage && (
                          <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-900">
                            Homepage
                          </span>
                        )}

                        {category.is_featured && (
                          <span className="rounded-full bg-purple-100 px-2 py-1 text-purple-800">
                            Featured
                          </span>
                        )}
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        {(
                          [
                            [
                              "is_published",
                              category.is_published ? "Unpublish" : "Publish",
                            ],
                            [
                              "show_on_homepage",
                              category.show_on_homepage
                                ? "Hide from homepage"
                                : "Show on homepage",
                            ],
                            [
                              "is_active",
                              category.is_active ? "Disable" : "Enable",
                            ],
                            [
                              "is_featured",
                              category.is_featured ? "Unfeature" : "Feature",
                            ],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            onClick={() => void quickToggle(category, key)}
                            className="rounded-lg bg-stone-100 px-3 py-2 text-xs font-semibold hover:bg-stone-200"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
