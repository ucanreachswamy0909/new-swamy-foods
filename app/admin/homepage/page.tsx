"use client";

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  LayoutTemplate,
  Mail,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import HalwaBookCmsPanel from "@/components/admin/HalwaBookCmsPanel";
import type {
  HomepageSectionConfig,
  VideoReviewItem,
} from "@/lib/homepage-config";

type AdminProductOption = {
  id: string;
  name: string;
  price: number;
};

type NewsletterRow = {
  id: string;
  email: string;
  locale?: string | null;
  source?: string | null;
  is_active: boolean;
  created_at: string;
};

type Tab = "sections" | "videos" | "newsletter" | "halwa_book";

export default function AdminHomepageManagerPage() {
  const [tab, setTab] = useState<Tab>("sections");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [sections, setSections] = useState<HomepageSectionConfig[]>([]);
  const [products, setProducts] = useState<AdminProductOption[]>([]);
  const [videos, setVideos] = useState<VideoReviewItem[]>([]);
  const [subscribers, setSubscribers] = useState<NewsletterRow[]>([]);

  // New video review form state
  const [customerName, setCustomerName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [productId, setProductId] = useState("");
  const [uploadingVideo, setUploadingVideo] = useState(false);

  const getToken = useCallback(async (): Promise<string | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) return session.access_token;
    const { data } = await supabase.auth.refreshSession();
    return data.session?.access_token ?? null;
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    setSuccessMsg("");

    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired. Please sign in again.");
        return;
      }

      const [homeRes, videoRes] = await Promise.all([
        fetch("/api/admin/homepage", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
        fetch("/api/admin/video-reviews", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
      ]);

      const homeJson = await homeRes.json().catch(() => null);
      const videoJson = await videoRes.json().catch(() => null);

      if (!homeRes.ok || !homeJson?.success) {
        setError(homeJson?.error || "Could not load homepage configuration.");
        return;
      }

      setSections(homeJson.sections || []);
      setProducts(homeJson.products || []);
      setSubscribers(homeJson.newsletterSubscribers || []);
      setNotice(homeJson.notice || videoJson?.notice || null);
      setVideos(Array.isArray(videoJson?.videoReviews) ? videoJson.videoReviews : []);
    } catch {
      setError("Network error while loading homepage CMS data.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  function updateSectionField(
    key: string,
    field: keyof HomepageSectionConfig,
    value: unknown
  ) {
    setSections((prev) =>
      prev.map((sec) =>
        sec.section_key === key ? { ...sec, [field]: value } : sec
      )
    );
  }

  async function handleSaveSections() {
    setSaving(true);
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired.");
        return;
      }

      const res = await fetch("/api/admin/homepage", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ sections }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Failed to save homepage sections.");
        return;
      }
      setSections(json.sections || sections);
      setSuccessMsg("Homepage sections saved successfully.");
    } catch {
      setError("Network error while saving sections.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleSubscriber(sub: NewsletterRow) {
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired.");
        return;
      }
      const res = await fetch("/api/admin/homepage", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "toggle_subscriber",
          subscriber_id: sub.id,
          is_active: !sub.is_active,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Unable to update subscriber status.");
        return;
      }
      setSubscribers((prev) =>
        prev.map((row) =>
          row.id === sub.id ? { ...row, is_active: !sub.is_active } : row
        )
      );
      setSuccessMsg(json.message || "Subscriber updated.");
    } catch {
      setError("Network error while updating subscriber.");
    }
  }

  function handleExportSubscribersCsv() {
    if (subscribers.length === 0) return;
    const escapeCsv = (val: unknown) => {
      const raw = String(val ?? "");
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
      return safe;
    };
    const header = ["email", "status", "source", "locale", "subscribed_at"];
    const lines = [
      header.join(","),
      ...subscribers.map((s) =>
        [
          escapeCsv(s.email),
          escapeCsv(s.is_active ? "active" : "unsubscribed"),
          escapeCsv(s.source || "homepage"),
          escapeCsv(s.locale || "en"),
          escapeCsv(s.created_at),
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `swamy-foods-newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleVideoFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setUploadingVideo(true);
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired.");
        return;
      }
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/video-reviews", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.video_url) {
        setError(json?.error || "Video upload failed.");
        return;
      }
      setVideoUrl(json.video_url);
      setSuccessMsg("Video uploaded! Fill details below and save review.");
    } catch {
      setError("Could not upload video file.");
    } finally {
      setUploadingVideo(false);
    }
  }

  async function handleAddVideo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccessMsg("");

    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired.");
        return;
      }

      const res = await fetch("/api/admin/video-reviews", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          customer_name: customerName,
          title,
          description,
          video_url: videoUrl,
          thumbnail_url: thumbnailUrl,
          product_id: productId || null,
          status: "approved",
          is_published: true,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Could not create video review.");
        return;
      }

      setVideos((prev) => [json.videoReview, ...prev]);
      setCustomerName("");
      setTitle("");
      setDescription("");
      setVideoUrl("");
      setThumbnailUrl("");
      setProductId("");
      setSuccessMsg("Customer video review added and published.");
    } catch {
      setError("Network error while saving video review.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleVideo(
    video: VideoReviewItem,
    patch: Partial<VideoReviewItem>
  ) {
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) return;

      const res = await fetch("/api/admin/video-reviews", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: video.id, ...patch }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Could not update video review.");
        return;
      }
      setVideos((prev) =>
        prev.map((item) => (item.id === video.id ? json.videoReview : item))
      );
      setSuccessMsg("Video review updated.");
    } catch {
      setError("Network error updating video review.");
    }
  }

  async function handleDeleteVideo(id: string) {
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) return;
      const res = await fetch(
        `/api/admin/video-reviews?id=${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Could not delete video review.");
        return;
      }
      setVideos((prev) => prev.filter((item) => item.id !== id));
      setSuccessMsg("Video review deleted.");
    } catch {
      setError("Network error deleting video review.");
    }
  }

  return (
    <main className="min-h-screen bg-stone-100 px-4 py-8 text-stone-900 dark:bg-[#080e10] dark:text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-6 dark:border-white/10">
          <div>
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 hover:underline dark:text-amber-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Admin Dashboard
            </Link>
            <h1 className="swamy-serif mt-2 text-3xl font-black text-stone-900 dark:text-white">
              Homepage CMS &amp; Video Reviews
            </h1>
            <p className="mt-1 text-xs text-stone-600 dark:text-slate-400">
              Manage SWAMY FOODS homepage sections, approved customer video
              testimonials, and newsletter subscribers.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>

        {notice && (
          <div className="mt-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-400/35 dark:bg-amber-400/10 dark:text-amber-200">
            {notice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-semibold text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/10 dark:text-rose-200"
          >
            {error}
          </div>
        )}

        {successMsg && (
          <div
            role="status"
            className="mt-5 flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-xs font-semibold text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/10 dark:text-emerald-200"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Tabs */}
        <div className="mt-6 flex flex-wrap gap-2 rounded-2xl border border-stone-200 bg-white p-2 shadow-sm dark:border-white/10 dark:bg-[#10191c] dark:shadow-none">
          <button
            type="button"
            onClick={() => setTab("sections")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              tab === "sections"
                ? "bg-emerald-600 text-white dark:bg-emerald-400 dark:text-[#061c14]"
                : "text-stone-700 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-white/5"
            }`}
          >
            <LayoutTemplate className="h-4 w-4" aria-hidden="true" />
            Homepage Sections ({sections.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("videos")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              tab === "videos"
                ? "bg-emerald-600 text-white dark:bg-emerald-400 dark:text-[#061c14]"
                : "text-stone-700 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-white/5"
            }`}
          >
            <Video className="h-4 w-4" aria-hidden="true" />
            Customer Video Reviews ({videos.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("newsletter")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              tab === "newsletter"
                ? "bg-emerald-600 text-white dark:bg-emerald-400 dark:text-[#061c14]"
                : "text-stone-700 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-white/5"
            }`}
          >
            <Mail className="h-4 w-4" aria-hidden="true" />
            Newsletter Subscribers ({subscribers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("halwa_book")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              tab === "halwa_book"
                ? "bg-amber-500 text-white dark:bg-amber-400 dark:text-[#181004]"
                : "text-amber-800 hover:bg-amber-50 dark:text-amber-200 dark:hover:bg-white/5"
            }`}
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Halwa Charithra Book
          </button>
        </div>

        {loading ? (
          <div className="mt-6 space-y-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-24 animate-pulse rounded-2xl bg-stone-200 dark:bg-white/5"
              />
            ))}
          </div>
        ) : (
          <>
            {/* SECTIONS TAB */}
            {tab === "sections" && (
              <section className="mt-6 space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-stone-600 dark:text-slate-400">
                    Toggle section visibility and customize copy across the
                    homepage.
                  </p>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveSections()}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-black text-white hover:bg-amber-600 disabled:opacity-50 dark:bg-amber-400 dark:text-[#181004] dark:hover:bg-amber-300"
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    {saving ? "Saving..." : "Save All Changes"}
                  </button>
                </div>

                {sections.map((section) => (
                  <div
                    key={section.section_key}
                    className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#101a1d] dark:shadow-none"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                          {section.section_key}
                        </span>
                        <h2 className="text-base font-bold text-stone-900 dark:text-white">
                          {section.label}
                        </h2>
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-stone-800 dark:text-slate-100">
                        <input
                          type="checkbox"
                          checked={section.is_enabled}
                          onChange={(e) =>
                            updateSectionField(
                              section.section_key,
                              "is_enabled",
                              e.target.checked
                            )
                          }
                          className="h-4 w-4 accent-emerald-600 dark:accent-emerald-400"
                        />
                        <span>{section.is_enabled ? "Visible" : "Hidden"}</span>
                      </label>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                          Eyebrow
                        </label>
                        <input
                          value={section.eyebrow}
                          onChange={(e) =>
                            updateSectionField(
                              section.section_key,
                              "eyebrow",
                              e.target.value
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white dark:focus:border-emerald-400"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                          Heading
                        </label>
                        <input
                          value={section.heading}
                          onChange={(e) =>
                            updateSectionField(
                              section.section_key,
                              "heading",
                              e.target.value
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white dark:focus:border-emerald-400"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                          Description
                        </label>
                        <textarea
                          rows={2}
                          value={section.description}
                          onChange={(e) =>
                            updateSectionField(
                              section.section_key,
                              "description",
                              e.target.value
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white dark:focus:border-emerald-400"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {/* VIDEO REVIEWS TAB */}
            {tab === "videos" && (
              <section className="mt-6 space-y-6">
                <form
                  onSubmit={handleAddVideo}
                  className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm dark:border-emerald-400/25 dark:bg-[#101d1c] dark:shadow-none"
                >
                  <h2 className="flex items-center gap-2 text-base font-black text-stone-900 dark:text-white">
                    <Plus
                      className="h-4 w-4 text-emerald-600 dark:text-emerald-300"
                      aria-hidden="true"
                    />
                    Add Approved Customer Video Review
                  </h2>
                  <p className="mt-1 text-xs text-stone-600 dark:text-slate-400">
                    Upload an MP4/WebM video (up to 25 MB) or paste an approved
                    HTTPS video / YouTube / Vimeo URL.
                  </p>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-bold text-stone-700 dark:text-slate-300">
                        Customer Name *
                      </label>
                      <input
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="e.g., Ramesh Kumar, Visakhapatnam"
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-stone-700 dark:text-slate-300">
                        Review Title *
                      </label>
                      <input
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g., Fresh Kaju Madugula Halwa Unboxing"
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-stone-700 dark:text-slate-300">
                        Video URL (HTTPS MP4/WebM, YouTube, or Vimeo) *
                      </label>
                      <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                        <input
                          required
                          value={videoUrl}
                          onChange={(e) => setVideoUrl(e.target.value)}
                          placeholder="https://..."
                          className="flex-1 rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                        />
                        <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800 hover:bg-amber-100 dark:border-amber-300/40 dark:bg-amber-400/10 dark:text-amber-200 dark:hover:bg-amber-400/20">
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {uploadingVideo ? "Uploading..." : "Upload Video"}
                          </span>
                          <input
                            type="file"
                            accept="video/mp4,video/webm,video/quicktime"
                            onChange={handleVideoFileUpload}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-stone-700 dark:text-slate-300">
                        Thumbnail URL (optional)
                      </label>
                      <input
                        value={thumbnailUrl}
                        onChange={(e) => setThumbnailUrl(e.target.value)}
                        placeholder="https://... or /madugula-halwa-original.png"
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-stone-700 dark:text-slate-300">
                        Tagged Product (optional)
                      </label>
                      <select
                        value={productId}
                        onChange={(e) => setProductId(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#091214] dark:text-white"
                      >
                        <option value="">General SWAMY FOODS Review</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-stone-700 dark:text-slate-300">
                        Short Caption / Description
                      </label>
                      <textarea
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="What did the customer share about the Halwa?"
                        className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={saving || uploadingVideo}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-black text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-400 dark:text-[#061c14] dark:hover:bg-emerald-300"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {saving ? "Saving..." : "Save & Publish Video Review"}
                  </button>
                </form>

                {/* Existing Video List */}
                <div className="space-y-3">
                  {videos.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-stone-300 bg-white/70 p-8 text-center text-xs text-stone-500 dark:border-white/15 dark:bg-transparent dark:text-slate-400">
                      No customer video reviews added yet.
                    </div>
                  ) : (
                    videos.map((v) => (
                      <div
                        key={v.id}
                        className="flex flex-col justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#101a1d] dark:shadow-none sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                            {v.customer_name} ·{" "}
                            <span className="uppercase">{v.status}</span>
                          </p>
                          <h3 className="mt-0.5 truncate text-sm font-black text-stone-900 dark:text-white">
                            {v.title}
                          </h3>
                          <p className="mt-1 truncate text-xs text-stone-500 dark:text-slate-400">
                            {v.video_url}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleVideo(v, {
                                status: "approved",
                                is_published: !v.is_published,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs font-bold text-stone-800 hover:bg-stone-100 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
                          >
                            {v.is_published ? (
                              <>
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                Hide
                              </>
                            ) : (
                              <>
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                Publish
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteVideo(v.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}

            {/* NEWSLETTER TAB */}
            {tab === "newsletter" && (
              <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#101a1d] dark:shadow-none">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-black text-stone-900 dark:text-white">
                      Newsletter Subscribers ({subscribers.length})
                    </h2>
                    <p className="mt-0.5 text-xs text-stone-600 dark:text-slate-400">
                      Active: {subscribers.filter((s) => s.is_active).length} · Unsubscribed:{" "}
                      {subscribers.filter((s) => !s.is_active).length}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportSubscribersCsv}
                    disabled={subscribers.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Export CSV
                  </button>
                </div>
                {subscribers.length === 0 ? (
                  <p className="mt-4 text-xs text-stone-500 dark:text-slate-400">
                    No subscribers recorded yet.
                  </p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-stone-200 text-[10px] uppercase tracking-wider text-stone-500 dark:border-white/10 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2.5">Email</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Source</th>
                          <th className="px-3 py-2.5">Locale</th>
                          <th className="px-3 py-2.5">Subscribed</th>
                          <th className="px-3 py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {subscribers.map((sub) => (
                          <tr
                            key={sub.id}
                            className="border-b border-stone-100 hover:bg-stone-50 dark:border-white/5 dark:hover:bg-white/[0.02]"
                          >
                            <td className="px-3 py-2.5 font-bold text-stone-900 dark:text-white">
                              {sub.email}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  sub.is_active
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                                    : "bg-stone-200 text-stone-600 dark:bg-slate-500/20 dark:text-slate-400"
                                }`}
                              >
                                {sub.is_active ? "Active" : "Unsubscribed"}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-stone-600 dark:text-slate-400">
                              {sub.source || "homepage"}
                            </td>
                            <td className="px-3 py-2.5 uppercase text-stone-600 dark:text-slate-400">
                              {sub.locale || "en"}
                            </td>
                            <td className="px-3 py-2.5 text-stone-600 dark:text-slate-400">
                              {new Date(sub.created_at).toLocaleDateString(
                                "en-IN"
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => void handleToggleSubscriber(sub)}
                                className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                                  sub.is_active
                                    ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
                                    : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20"
                                }`}
                              >
                                {sub.is_active ? "Unsubscribe" : "Reactivate"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
            {/* HALWA CHARITHRA DIGITAL BOOK CMS TAB */}
            {tab === "halwa_book" && <HalwaBookCmsPanel getToken={getToken} />}
          </>
        )}
      </div>
    </main>
  );
}
