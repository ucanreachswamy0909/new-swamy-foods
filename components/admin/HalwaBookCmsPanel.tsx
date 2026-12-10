"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import {
  formatTeluguPageNumber,
  getDefaultHalwaBook,
  HERITAGE_GALLERY_PRESETS,
  reorderBookPages,
  splitTeluguParagraphs,
  type BookMediaKind,
  type BookPageStatus,
  type HalwaBookChapter,
  type HalwaBookDocument,
  type HalwaBookPage,
} from "@/lib/halwa-book";

const TELUGU_SERIF_FONT =
  '"Noto Serif Telugu", "Pothana2000", "Gautami", "Nirmala UI", var(--font-display), Georgia, serif';

interface HalwaBookCmsPanelProps {
  getToken: () => Promise<string | null>;
}

export default function HalwaBookCmsPanel({ getToken }: HalwaBookCmsPanelProps) {
  const [doc, setDoc] = useState<HalwaBookDocument>(() => getDefaultHalwaBook());
  const [selectedPageId, setSelectedPageId] = useState<string>(
    () => getDefaultHalwaBook().pages[0]?.id ?? ""
  );
  const [loading, setLoading] = useState(true);
  const [savingMode, setSavingMode] = useState<"draft" | "publish" | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [storageBackend, setStorageBackend] = useState<string>("default");
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState(false);
  const [showLivePreview, setShowLivePreview] = useState(true);
  const [showChapterManager, setShowChapterManager] = useState(false);
  const [newChapterTe, setNewChapterTe] = useState("");
  const [newChapterEn, setNewChapterEn] = useState("");
  const [confirmDeletePageId, setConfirmDeletePageId] = useState<string | null>(
    null
  );
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const loadBook = useCallback(async () => {
    setLoading(true);
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired. Please sign in again.");
        return;
      }
      const res = await fetch("/api/admin/halwa-book", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.document) {
        setError(json?.error || "Could not load Halwa Charithra book CMS.");
        return;
      }
      const loadedDoc = json.document as HalwaBookDocument;
      setDoc(loadedDoc);
      setStorageBackend(json.storageBackend || "default");
      setHasUnpublishedChanges(Boolean(json.hasUnpublishedChanges));
      setSelectedPageId((prev) =>
        loadedDoc.pages.some((p) => p.id === prev)
          ? prev
          : loadedDoc.pages[0]?.id ?? ""
      );
    } catch {
      setError("Network error while loading Halwa Charithra CMS.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadBook();
    });
    return () => {
      active = false;
    };
  }, [loadBook]);

  const selectedPageIndex = useMemo(
    () => doc.pages.findIndex((p) => p.id === selectedPageId),
    [doc.pages, selectedPageId]
  );

  const selectedPage: HalwaBookPage | undefined =
    selectedPageIndex >= 0 ? doc.pages[selectedPageIndex] : doc.pages[0];

  function updateSelectedPage(patch: Partial<HalwaBookPage>) {
    if (!selectedPage) return;
    setDoc((prev) => ({
      ...prev,
      pages: prev.pages.map((p) =>
        p.id === selectedPage.id ? { ...p, ...patch } : p
      ),
    }));
    setHasUnpublishedChanges(true);
  }

  function handleMovePage(fromIdx: number, delta: -1 | 1) {
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= doc.pages.length) return;
    setDoc((prev) => ({
      ...prev,
      pages: reorderBookPages(prev.pages, fromIdx, toIdx),
    }));
    setHasUnpublishedChanges(true);
  }

  function handleAddPage() {
    const nextOrder = doc.pages.length + 1;
    const newId = `pg-custom-${Date.now()}`;
    const defaultChapter = doc.chapters[0]?.id ?? "ch-intro";
    const newPage: HalwaBookPage = {
      id: newId,
      chapterId: selectedPage?.chapterId || defaultChapter,
      pageOrder: nextOrder,
      pageType: "content",
      chapterLabelTe: `అధ్యాయం · కొత్త పుట ${formatTeluguPageNumber(nextOrder)}`,
      headingTe: "కొత్త పుట శీర్షిక",
      headingEn: "New Page Title",
      bodyTe:
        "ఇక్కడ ధృవీకరించిన తెలుగు కథనాన్ని లేదా మాడుగుల హల్వా వివరాలను నమోదు చేయండి.\n\nకొత్త పేరా కోసం ఒక ఖాళీ లైన్ ఉంచండి.",
      bodyEn: "Add optional English summary here.",
      ornamentQuoteTe: "సంప్రదాయం · స్వచ్ఛత",
      imageUrl: null,
      imageCaptionTe: null,
      imageCaptionEn: null,
      imageKind: "photograph",
      status: "draft",
      isEditablePlaceholder: true,
      placeholderNote: "New draft page — edit and set status to Published.",
    };

    setDoc((prev) => ({
      ...prev,
      pages: [...prev.pages, newPage],
    }));
    setSelectedPageId(newId);
    setHasUnpublishedChanges(true);
    setSuccessMsg("New draft page added. Edit its Telugu content and Save Draft or Publish.");
  }

  function handleDeletePage(pageId: string) {
    if (doc.pages.length <= 1) {
      setError("The book must keep at least one page.");
      return;
    }
    const remaining = doc.pages
      .filter((p) => p.id !== pageId)
      .map((p, idx) => ({ ...p, pageOrder: idx + 1 }));
    setDoc((prev) => ({ ...prev, pages: remaining }));
    setSelectedPageId(remaining[0]?.id ?? "");
    setConfirmDeletePageId(null);
    setHasUnpublishedChanges(true);
  }

  function handleAddChapter() {
    const te = newChapterTe.trim();
    const en = newChapterEn.trim();
    if (!te && !en) {
      setError("Enter a chapter title in Telugu or English.");
      return;
    }
    const nextChapter: HalwaBookChapter = {
      id: `ch-${Date.now()}`,
      order: doc.chapters.length + 1,
      titleTe: te || en,
      titleEn: en || te,
    };
    setDoc((prev) => ({
      ...prev,
      chapters: [...prev.chapters, nextChapter],
    }));
    setNewChapterTe("");
    setNewChapterEn("");
    setHasUnpublishedChanges(true);
    setError("");
  }

  function handleUpdateChapter(id: string, patch: Partial<HalwaBookChapter>) {
    setDoc((prev) => ({
      ...prev,
      chapters: prev.chapters.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
    setHasUnpublishedChanges(true);
  }

  function handleDeleteChapter(id: string) {
    const inUse = doc.pages.some((p) => p.chapterId === id);
    if (inUse) {
      setError("Cannot remove a chapter while pages are still assigned to it.");
      return;
    }
    if (doc.chapters.length <= 1) return;
    setDoc((prev) => ({
      ...prev,
      chapters: prev.chapters
        .filter((c) => c.id !== id)
        .map((c, idx) => ({ ...c, order: idx + 1 })),
    }));
    setHasUnpublishedChanges(true);
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingImage(true);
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
      const res = await fetch("/api/admin/halwa-book", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.url) {
        setError(json?.error || "Image upload failed.");
        return;
      }
      updateSelectedPage({ imageUrl: json.url });
      setSuccessMsg("Historical image uploaded and attached to this page.");
    } catch {
      setError("Network error during image upload.");
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleSave(mode: "draft" | "publish") {
    setSavingMode(mode);
    setError("");
    setSuccessMsg("");
    try {
      const token = await getToken();
      if (!token) {
        setError("Admin session expired.");
        return;
      }
      const res = await fetch("/api/admin/halwa-book", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ document: doc, mode }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Could not save Halwa Charithra changes.");
        return;
      }
      setDoc(json.document as HalwaBookDocument);
      setStorageBackend(json.storageBackend || storageBackend);
      setHasUnpublishedChanges(Boolean(json.hasUnpublishedChanges));
      setSuccessMsg(
        mode === "publish"
          ? "Halwa Charithra published! Visitors now see your updated pages live."
          : "Draft saved safely. Click Publish Changes when ready to go live."
      );
    } catch {
      setError("Network error while saving Halwa Charithra changes.");
    } finally {
      setSavingMode(null);
    }
  }

  const publishedCount = doc.pages.filter((p) => p.status === "published").length;
  const draftCount = doc.pages.filter((p) => p.status === "draft").length;
  const hiddenCount = doc.pages.filter((p) => p.status === "hidden").length;

  if (loading) {
    return (
      <div className="mt-6 space-y-3">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className="h-24 animate-pulse rounded-2xl bg-stone-200 dark:bg-white/5"
          />
        ))}
      </div>
    );
  }

  return (
    <section className="mt-6 space-y-5">
      {/* Header & Save / Publish Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-300/70 bg-white p-5 shadow-sm dark:border-amber-400/25 dark:bg-[#121a1c] dark:shadow-none">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen
              className="h-5 w-5 text-amber-600 dark:text-amber-300"
              aria-hidden="true"
            />
            <h2 className="swamy-serif text-xl font-black text-stone-900 dark:text-white">
              HALWA CHARITHRA — Digital Book CMS
            </h2>
          </div>
          <p className="mt-1 text-xs text-stone-600 dark:text-slate-400">
            Edit Telugu &amp; English manuscript pages, reorder chapters, upload
            historical photographs, preview the antique parchment layout, and
            publish directly to visitors.
          </p>
          <p className="mt-1.5 text-[11px] text-amber-800 dark:text-amber-200/85">
            {publishedCount} Published · {draftCount} Draft · {hiddenCount}{" "}
            Hidden · Storage: <span className="font-mono">{storageBackend}</span>
            {hasUnpublishedChanges && (
              <span className="ml-2 font-bold text-amber-700 dark:text-amber-300">
                · Unsaved / Unpublished Changes
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadBook()}
            disabled={savingMode !== null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2 text-xs font-bold text-stone-800 hover:bg-stone-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Reload
          </button>

          <button
            type="button"
            onClick={() => setShowLivePreview((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              showLivePreview
                ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-300/50 dark:bg-amber-400/15 dark:text-amber-200"
                : "border-stone-300 bg-stone-50 text-stone-700 hover:bg-stone-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
            }`}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            {showLivePreview ? "Hide Antique Preview" : "Show Antique Preview"}
          </button>

          <button
            type="button"
            disabled={savingMode !== null}
            onClick={() => void handleSave("draft")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200 dark:hover:bg-amber-400/20"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {savingMode === "draft" ? "Saving Draft..." : "Save Draft"}
          </button>

          <button
            type="button"
            disabled={savingMode !== null}
            onClick={() => void handleSave("publish")}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-black text-white hover:bg-amber-600 disabled:opacity-50 dark:bg-amber-400 dark:text-[#1a1004] dark:hover:bg-amber-300"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            {savingMode === "publish" ? "Publishing..." : "Publish Changes"}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 dark:border-rose-400/40 dark:bg-rose-500/10 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-500/10 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Book Title & Chapters Collapsible Panel */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#101a1d] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid flex-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                Book Title (Telugu)
              </label>
              <input
                value={doc.bookTitleTe}
                onChange={(e) => {
                  setDoc((prev) => ({ ...prev, bookTitleTe: e.target.value }));
                  setHasUnpublishedChanges(true);
                }}
                style={{ fontFamily: TELUGU_SERIF_FONT }}
                className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-sm text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                Book Title (English)
              </label>
              <input
                value={doc.bookTitleEn}
                onChange={(e) => {
                  setDoc((prev) => ({ ...prev, bookTitleEn: e.target.value }));
                  setHasUnpublishedChanges(true);
                }}
                className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowChapterManager((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2 text-xs font-bold text-stone-800 hover:bg-stone-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            {showChapterManager
              ? "Hide Chapters"
              : `Manage Chapters (${doc.chapters.length})`}
          </button>
        </div>

        {showChapterManager && (
          <div className="mt-4 border-t border-stone-200 pt-4 dark:border-white/10">
            <div className="grid gap-2 sm:grid-cols-2">
              {doc.chapters.map((ch) => (
                <div
                  key={ch.id}
                  className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5 dark:border-white/10 dark:bg-[#0b1316]"
                >
                  <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                    {formatTeluguPageNumber(ch.order)}
                  </span>
                  <input
                    value={ch.titleTe}
                    onChange={(e) =>
                      handleUpdateChapter(ch.id, { titleTe: e.target.value })
                    }
                    style={{ fontFamily: TELUGU_SERIF_FONT }}
                    className="w-1/2 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs text-stone-900 dark:border-white/10 dark:bg-[#081012] dark:text-white"
                  />
                  <input
                    value={ch.titleEn}
                    onChange={(e) =>
                      handleUpdateChapter(ch.id, { titleEn: e.target.value })
                    }
                    className="w-1/2 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs text-stone-800 dark:border-white/10 dark:bg-[#081012] dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteChapter(ch.id)}
                    title="Delete unused chapter"
                    aria-label={`Delete chapter ${ch.titleEn}`}
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <input
                value={newChapterTe}
                onChange={(e) => setNewChapterTe(e.target.value)}
                placeholder="New Chapter Title (Telugu)"
                style={{ fontFamily: TELUGU_SERIF_FONT }}
                className="flex-1 rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:bg-white dark:border-white/10 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
              />
              <input
                value={newChapterEn}
                onChange={(e) => setNewChapterEn(e.target.value)}
                placeholder="New Chapter Title (English)"
                className="flex-1 rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:bg-white dark:border-white/10 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
              />
              <button
                type="button"
                onClick={handleAddChapter}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white hover:bg-emerald-700 dark:bg-emerald-400 dark:text-[#061c14] dark:hover:bg-emerald-300"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Chapter
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Split Workspace: Pages List + Page Editor + Optional Live Antique Preview */}
      <div
        className={`grid gap-5 ${
          showLivePreview
            ? "lg:grid-cols-[260px_minmax(0,1fr)_minmax(0,0.88fr)]"
            : "lg:grid-cols-[280px_minmax(0,1fr)]"
        }`}
      >
        {/* LEFT COLUMN: PAGE LIST & REORDERING */}
        <aside className="flex flex-col rounded-2xl border border-stone-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#101a1d] dark:shadow-none">
          <div className="flex items-center justify-between gap-2 pb-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-stone-700 dark:text-slate-300">
              Pages ({doc.pages.length})
            </h3>
            <button
              type="button"
              onClick={handleAddPage}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-black text-white hover:bg-emerald-700 dark:bg-emerald-400 dark:text-[#061c14] dark:hover:bg-emerald-300"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Page
            </button>
          </div>

          <div className="max-h-[680px] space-y-1.5 overflow-y-auto pr-1">
            {doc.pages.map((page, idx) => {
              const active = page.id === selectedPage?.id;
              const statusColor =
                page.status === "published"
                  ? "text-emerald-700 dark:text-emerald-300"
                  : page.status === "draft"
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-stone-500 dark:text-slate-400";
              return (
                <div
                  key={page.id}
                  className={`rounded-xl border p-2.5 transition ${
                    active
                      ? "border-amber-400 bg-amber-50 dark:border-amber-400/60 dark:bg-amber-400/10"
                      : "border-stone-200 bg-stone-50 hover:border-stone-300 dark:border-white/5 dark:bg-[#0b1316] dark:hover:border-white/15"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedPageId(page.id)}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        P.{formatTeluguPageNumber(idx + 1)}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase ${statusColor}`}
                      >
                        {page.status}
                      </span>
                    </div>
                    <p
                      style={{ fontFamily: TELUGU_SERIF_FONT }}
                      className="mt-1 truncate text-xs font-bold text-stone-900 dark:text-white"
                    >
                      {page.headingTe}
                    </p>
                    <p className="truncate text-[10px] text-stone-500 dark:text-slate-400">
                      {page.headingEn || page.chapterLabelTe}
                    </p>
                  </button>

                  <div className="mt-2 flex items-center justify-between border-t border-stone-200 pt-1.5 dark:border-white/5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMovePage(idx, -1)}
                        aria-label={`Move page ${idx + 1} up`}
                        className="rounded p-1 text-stone-600 hover:bg-stone-200 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === doc.pages.length - 1}
                        onClick={() => handleMovePage(idx, 1)}
                        aria-label={`Move page ${idx + 1} down`}
                        className="rounded p-1 text-stone-600 hover:bg-stone-200 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                    {page.isEditablePlaceholder && (
                      <span className="text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                        Editable Note
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* CENTER COLUMN: SELECTED PAGE EDITOR */}
        {selectedPage && (
          <div className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#101a1d] dark:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3 dark:border-white/10">
              <div>
                <p className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                  Editing Page {formatTeluguPageNumber(selectedPageIndex + 1)} of{" "}
                  {formatTeluguPageNumber(doc.pages.length)}
                </p>
                <h3
                  style={{ fontFamily: TELUGU_SERIF_FONT }}
                  className="text-base font-bold text-stone-900 dark:text-white"
                >
                  {selectedPage.headingTe}
                </h3>
              </div>

              {confirmDeletePageId === selectedPage.id ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDeletePage(selectedPage.id)}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-500 dark:bg-rose-500 dark:hover:bg-rose-400"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePageId(null)}
                    className="rounded-lg border border-stone-300 px-3 py-1.5 text-[11px] text-stone-700 hover:bg-stone-100 dark:border-white/15 dark:text-slate-300 dark:hover:bg-white/5"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeletePageId(selectedPage.id)}
                  disabled={doc.pages.length <= 1}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete Page
                </button>
              )}
            </div>

            {selectedPage.isEditablePlaceholder && selectedPage.placeholderNote && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-400/35 dark:bg-amber-400/10 dark:text-amber-200">
                <strong>Editorial Placeholder Note:</strong>{" "}
                {selectedPage.placeholderNote}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Chapter
                </label>
                <select
                  value={selectedPage.chapterId}
                  onChange={(e) =>
                    updateSelectedPage({ chapterId: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
                >
                  {doc.chapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatTeluguPageNumber(c.order)}. {c.titleEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Visibility Status
                </label>
                <select
                  value={selectedPage.status}
                  onChange={(e) =>
                    updateSelectedPage({
                      status: e.target.value as BookPageStatus,
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
                >
                  <option value="published">Published (Live)</option>
                  <option value="draft">Draft (Admin Only)</option>
                  <option value="hidden">Hidden</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Page Layout
                </label>
                <select
                  value={selectedPage.pageType}
                  onChange={(e) =>
                    updateSelectedPage({
                      pageType: e.target.value as HalwaBookPage["pageType"],
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
                >
                  <option value="cover">Cover Page</option>
                  <option value="content">Manuscript Page</option>
                  <option value="closing">Closing Page</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Top Chapter Label (Telugu)
                </label>
                <input
                  value={selectedPage.chapterLabelTe}
                  onChange={(e) =>
                    updateSelectedPage({ chapterLabelTe: e.target.value })
                  }
                  style={{ fontFamily: TELUGU_SERIF_FONT }}
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Page Heading (English)
                </label>
                <input
                  value={selectedPage.headingEn}
                  onChange={(e) =>
                    updateSelectedPage({ headingEn: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                Page Heading (Telugu) *
              </label>
              <input
                value={selectedPage.headingTe}
                onChange={(e) =>
                  updateSelectedPage({ headingTe: e.target.value })
                }
                style={{ fontFamily: TELUGU_SERIF_FONT }}
                className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-sm text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Telugu Manuscript Text (Separate paragraphs with a blank line) *
                </label>
                <span className="text-[10px] text-stone-500 dark:text-slate-400">
                  {splitTeluguParagraphs(selectedPage.bodyTe).length} paragraphs
                </span>
              </div>
              <textarea
                rows={7}
                value={selectedPage.bodyTe}
                onChange={(e) => updateSelectedPage({ bodyTe: e.target.value })}
                style={{ fontFamily: TELUGU_SERIF_FONT }}
                className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-sm leading-8 text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  English Summary (Optional toggle for visitors)
                </label>
                <textarea
                  rows={3}
                  value={selectedPage.bodyEn || ""}
                  onChange={(e) => updateSelectedPage({ bodyEn: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs leading-6 text-stone-800 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-600 dark:text-slate-400">
                  Ornamental Closing Line (Telugu)
                </label>
                <input
                  value={selectedPage.ornamentQuoteTe || ""}
                  onChange={(e) =>
                    updateSelectedPage({ ornamentQuoteTe: e.target.value })
                  }
                  style={{ fontFamily: TELUGU_SERIF_FONT }}
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#091214] dark:text-white"
                />
                <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-stone-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedPage.isEditablePlaceholder)}
                    onChange={(e) =>
                      updateSelectedPage({
                        isEditablePlaceholder: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-amber-500 dark:accent-amber-400"
                  />
                  Mark as Editable Placeholder
                </label>
              </div>
            </div>

            {/* Historical Photograph / Illustration Upload & Heritage Presets */}
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-white/10 dark:bg-[#0b1316]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-200">
                  <ImageIcon className="h-4 w-4" aria-hidden="true" />
                  Historical Photograph / Illustration
                </p>

                <div className="flex items-center gap-2">
                  <select
                    value={selectedPage.imageKind || "photograph"}
                    onChange={(e) =>
                      updateSelectedPage({
                        imageKind: e.target.value as BookMediaKind,
                      })
                    }
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-[11px] text-stone-900 dark:border-white/10 dark:bg-[#091214] dark:text-white"
                  >
                    <option value="photograph">Photograph</option>
                    <option value="illustration">Illustration</option>
                  </select>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-100 px-3 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-200/80 dark:border-amber-300/40 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {uploadingImage ? "Uploading..." : "Upload Image"}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleImageUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="mt-3 flex gap-2">
                <input
                  value={selectedPage.imageUrl || ""}
                  onChange={(e) =>
                    updateSelectedPage({
                      imageUrl: e.target.value.trim() || null,
                    })
                  }
                  placeholder="/madugula-halwa-original.png or https://..."
                  className="flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 dark:border-white/10 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                />
                {selectedPage.imageUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedPage({
                        imageUrl: null,
                        imageCaptionTe: null,
                        imageCaptionEn: null,
                      })
                    }
                    className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
                  >
                    Clear
                  </button>
                )}
              </div>

              {/* Verified SWAMY FOODS Heritage Gallery Presets */}
              <div className="mt-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-slate-400">
                  Or pick a verified SWAMY FOODS heritage photo
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {HERITAGE_GALLERY_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() =>
                        updateSelectedPage({
                          imageUrl: preset.url,
                          imageKind: preset.kind,
                          imageCaptionEn:
                            selectedPage.imageCaptionEn || preset.label,
                        })
                      }
                      className={`truncate rounded-lg border px-2 py-1.5 text-left text-[10px] font-semibold transition ${
                        selectedPage.imageUrl === preset.url
                          ? "border-amber-500 bg-amber-100 text-amber-950 dark:border-amber-300 dark:bg-amber-400/20 dark:text-amber-100"
                          : "border-stone-200 bg-white text-stone-700 hover:border-stone-400 dark:border-white/10 dark:bg-[#091214] dark:text-slate-300 dark:hover:border-white/25"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <input
                  value={selectedPage.imageCaptionTe || ""}
                  onChange={(e) =>
                    updateSelectedPage({
                      imageCaptionTe: e.target.value || null,
                    })
                  }
                  placeholder="Image Caption (Telugu)"
                  style={{ fontFamily: TELUGU_SERIF_FONT }}
                  className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 dark:border-white/10 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                />
                <input
                  value={selectedPage.imageCaptionEn || ""}
                  onChange={(e) =>
                    updateSelectedPage({
                      imageCaptionEn: e.target.value || null,
                    })
                  }
                  placeholder="Image Caption (English)"
                  className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 dark:border-white/10 dark:bg-[#091214] dark:text-white dark:placeholder:text-slate-500"
                />
              </div>
            </div>
          </div>
        )}

        {/* RIGHT COLUMN: LIVE ANTIQUE PARCHMENT MANUSCRIPT PREVIEW */}
        {showLivePreview && selectedPage && (
          <div className="rounded-2xl border border-[#cfa53d]/45 bg-[#1b0c07] p-4">
            <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.18em] text-[#f3ca68]">
              Live Antique Manuscript Preview
            </p>
            <div className="rounded-xl border-2 border-[#b88628] bg-gradient-to-b from-[#f6e8c8] via-[#efe0ba] to-[#e4cb95] p-3 text-[#2d180a] shadow-[inset_0_0_32px_rgba(116,70,22,0.26)]">
              <div className="rounded-lg border border-[#b88628]/80 px-4 py-5">
                <div className="flex items-center justify-between border-b border-[#b98b34]/35 pb-2 text-[10px] font-semibold text-[#7b4917]">
                  <span
                    style={{ fontFamily: TELUGU_SERIF_FONT }}
                    className="truncate"
                  >
                    {selectedPage.chapterLabelTe}
                  </span>
                  <span className="font-mono">
                    పుట {formatTeluguPageNumber(selectedPageIndex + 1)}
                  </span>
                </div>

                <div className="mt-4 text-center">
                  <p className="text-[10px] tracking-[0.26em] text-[#a76d1b]">
                    ❦ ✦ ❦
                  </p>
                  <h4
                    style={{ fontFamily: TELUGU_SERIF_FONT }}
                    className="mt-1.5 text-xl font-bold leading-snug text-[#4e1810]"
                  >
                    {selectedPage.headingTe}
                  </h4>
                  {selectedPage.headingEn && (
                    <p className="swamy-serif mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7c4d1e]">
                      {selectedPage.headingEn}
                    </p>
                  )}
                </div>

                <div className="mt-4 space-y-3">
                  {splitTeluguParagraphs(selectedPage.bodyTe).map((p, i) => (
                    <p
                      key={i}
                      style={{ fontFamily: TELUGU_SERIF_FONT }}
                      className="text-sm leading-[2.0] text-[#2d180a]"
                    >
                      {p}
                    </p>
                  ))}
                </div>

                {selectedPage.imageUrl && (
                  <div className="mt-4 overflow-hidden rounded-lg border-2 border-[#b58124] bg-[#241008] p-1.5">
                    <img
                      src={selectedPage.imageUrl}
                      alt={
                        selectedPage.imageCaptionEn || selectedPage.headingEn
                      }
                      referrerPolicy="no-referrer"
                      className="mx-auto max-h-40 w-full rounded object-contain"
                    />
                  </div>
                )}

                {selectedPage.ornamentQuoteTe && (
                  <p
                    style={{ fontFamily: TELUGU_SERIF_FONT }}
                    className="mt-4 text-center text-xs font-semibold text-[#733f14]"
                  >
                    ❧ {selectedPage.ornamentQuoteTe} ❧
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
