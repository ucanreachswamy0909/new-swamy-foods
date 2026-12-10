"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type TouchEvent,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Languages,
  List,
  Maximize2,
  Minimize2,
  RotateCcw,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  formatTeluguPageNumber,
  getDefaultReadingState,
  HALWA_BOOK_STORAGE_KEY,
  parseReadingState,
  resolveInitialPageIndex,
  splitTeluguParagraphs,
  togglePageBookmark,
  type BookFontScale,
  type BookReadingTheme,
  type HalwaBookDocument,
  type HalwaBookPage,
  type HalwaBookReadingState,
} from "@/lib/halwa-book";

const TELUGU_SERIF_FONT =
  '"Noto Serif Telugu", "Pothana2000", "Gautami", "Nirmala UI", var(--font-display), Georgia, serif';

const FONT_SCALE_ORDER: BookFontScale[] = ["sm", "md", "lg", "xl"];

const BODY_SIZE_CLASS: Record<BookFontScale, string> = {
  sm: "text-[15px] sm:text-[16px] leading-[2.0]",
  md: "text-[17px] sm:text-[18.5px] leading-[2.1]",
  lg: "text-[19px] sm:text-[21px] leading-[2.15]",
  xl: "text-[21px] sm:text-[23px] leading-[2.2]",
};

const HEADING_SIZE_CLASS: Record<BookFontScale, string> = {
  sm: "text-2xl sm:text-[1.75rem]",
  md: "text-2xl sm:text-3xl",
  lg: "text-[1.75rem] sm:text-[2.1rem]",
  xl: "text-3xl sm:text-[2.35rem]",
};

const GOLDEN_DUST_PARTICLES = [
  { left: "12%", top: "24%", size: 4, delay: 0.1, duration: 3.4 },
  { left: "26%", top: "68%", size: 3, delay: 0.4, duration: 4.1 },
  { left: "41%", top: "18%", size: 5, delay: 0.25, duration: 3.8 },
  { left: "58%", top: "74%", size: 3, delay: 0.55, duration: 4.3 },
  { left: "73%", top: "30%", size: 4, delay: 0.15, duration: 3.6 },
  { left: "86%", top: "60%", size: 3, delay: 0.65, duration: 4.0 },
  { left: "34%", top: "48%", size: 3, delay: 0.35, duration: 3.9 },
  { left: "66%", top: "44%", size: 4, delay: 0.5, duration: 3.5 },
];

export interface HalwaCharithraBookReaderProps {
  book: HalwaBookDocument;
  open: boolean;
  startFromBeginning?: boolean;
  onClose: () => void;
  onProgressChange?: (state: HalwaBookReadingState) => void;
}

export default function HalwaCharithraBookReader({
  book,
  open,
  startFromBeginning = false,
  onClose,
  onProgressChange,
}: HalwaCharithraBookReaderProps) {
  const pages = useMemo(() => book.pages || [], [book.pages]);
  const chapterMap = useMemo(() => {
    const map = new Map<string, { titleTe: string; titleEn: string; order: number }>();
    for (const ch of book.chapters || []) {
      map.set(ch.id, { titleTe: ch.titleTe, titleEn: ch.titleEn, order: ch.order });
    }
    return map;
  }, [book.chapters]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageScrollRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const visitedPagesRef = useRef<Set<string>>(new Set());
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [phase, setPhase] = useState<"opening" | "reading">("opening");
  const [pageIndex, setPageIndex] = useState(0);
  const [turnDirection, setTurnDirection] = useState<1 | -1>(1);
  const [revealStage, setRevealStage] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [revealedParagraphs, setRevealedParagraphs] = useState(0);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const [theme, setTheme] = useState<BookReadingTheme>("antique");
  const [fontScale, setFontScale] = useState<BookFontScale>("md");
  const [showEnglish, setShowEnglish] = useState(false);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>([]);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocFilterBookmarks, setTocFilterBookmarks] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const currentPage: HalwaBookPage | undefined = pages[pageIndex] ?? pages[0];
  const currentParagraphs = useMemo(
    () => (currentPage ? splitTeluguParagraphs(currentPage.bodyTe) : []),
    [currentPage]
  );

  const clearScheduledTimers = useCallback(() => {
    for (const t of timersRef.current) {
      clearTimeout(t);
    }
    timersRef.current = [];
  }, []);

  const persistProgress = useCallback(
    (next: Partial<HalwaBookReadingState>) => {
      try {
        const current = parseReadingState(
          typeof window !== "undefined"
            ? window.localStorage.getItem(HALWA_BOOK_STORAGE_KEY)
            : null
        );
        const merged: HalwaBookReadingState = {
          ...current,
          ...next,
          updatedAt: new Date().toISOString(),
        };
        if (typeof window !== "undefined") {
          window.localStorage.setItem(
            HALWA_BOOK_STORAGE_KEY,
            JSON.stringify(merged)
          );
        }
        onProgressChange?.(merged);
      } catch {
        // Ignore storage quota or private mode issues gracefully
      }
    },
    [onProgressChange]
  );

  const runSixStageReveal = useCallback(
    (page: HalwaBookPage | undefined, options?: { forceReplay?: boolean; reduced?: boolean }) => {
      clearScheduledTimers();
      if (!page) return;

      const paragraphs = splitTeluguParagraphs(page.bodyTe);
      const reduced = options?.reduced ?? prefersReducedMotion;
      const alreadyVisited = visitedPagesRef.current.has(page.id);

      if (reduced || (alreadyVisited && !options?.forceReplay)) {
        visitedPagesRef.current.add(page.id);
        setRevealStage(6);
        setRevealedParagraphs(paragraphs.length);
        return;
      }

      // Stage 1: Blank antique parchment appears
      setRevealStage(1);
      setRevealedParagraphs(0);

      // Stage 2: Golden light sweeps gently across the page
      timersRef.current.push(
        setTimeout(() => {
          setRevealStage(2);
        }, 260)
      );

      // Stage 3: Chapter heading illuminates with warm glow
      timersRef.current.push(
        setTimeout(() => {
          setRevealStage(3);
        }, 640)
      );

      // Stage 4: Telugu text reveals line/paragraph by paragraph
      const paraStartMs = 980;
      const paraStepMs = 440;
      timersRef.current.push(
        setTimeout(() => {
          setRevealStage(4);
          if (paragraphs.length > 0) {
            setRevealedParagraphs(1);
          }
        }, paraStartMs)
      );

      for (let i = 1; i < paragraphs.length; i++) {
        timersRef.current.push(
          setTimeout(() => {
            setRevealedParagraphs(i + 1);
          }, paraStartMs + i * paraStepMs)
        );
      }

      // Stage 5: Ornamental separator & historical photograph/illustration fade in
      const stage5Ms = paraStartMs + Math.max(1, paragraphs.length) * paraStepMs + 220;
      timersRef.current.push(
        setTimeout(() => {
          setRevealStage(5);
        }, stage5Ms)
      );

      // Stage 6: Reveal completes and Next Page activates
      timersRef.current.push(
        setTimeout(() => {
          visitedPagesRef.current.add(page.id);
          setRevealStage(6);
          setRevealedParagraphs(paragraphs.length);
        }, stage5Ms + 340)
      );
    },
    [clearScheduledTimers, prefersReducedMotion]
  );

  const handleSkipAnimation = useCallback(() => {
    clearScheduledTimers();
    if (currentPage) {
      visitedPagesRef.current.add(currentPage.id);
    }
    setRevealStage(6);
    setRevealedParagraphs(currentParagraphs.length);
  }, [clearScheduledTimers, currentPage, currentParagraphs.length]);

  const navigateToPage = useCallback(
    (targetIndex: number, direction?: 1 | -1) => {
      if (pages.length === 0) return;
      const clamped = Math.min(Math.max(0, targetIndex), pages.length - 1);
      const nextDir: 1 | -1 = direction ?? (clamped >= pageIndex ? 1 : -1);
      const nextPage = pages[clamped];

      setTurnDirection(nextDir);
      setPageIndex(clamped);
      setTocOpen(false);

      if (pageScrollRef.current) {
        pageScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
      }

      if (nextPage) {
        persistProgress({
          lastPageId: nextPage.id,
          lastPageIndex: clamped,
        });
        runSixStageReveal(nextPage);
      }
    },
    [pageIndex, pages, persistProgress, runSixStageReveal]
  );

  const handleNextPage = useCallback(() => {
    if (revealStage < 6) {
      handleSkipAnimation();
      return;
    }
    if (pageIndex < pages.length - 1) {
      navigateToPage(pageIndex + 1, 1);
    }
  }, [handleSkipAnimation, navigateToPage, pageIndex, pages.length, revealStage]);

  const handlePrevPage = useCallback(() => {
    if (pageIndex > 0) {
      navigateToPage(pageIndex - 1, -1);
    }
  }, [navigateToPage, pageIndex]);

  const handleRestartReading = useCallback(() => {
    visitedPagesRef.current.clear();
    const first = pages[0];
    setTurnDirection(-1);
    setPageIndex(0);
    setTocOpen(false);
    if (first) {
      persistProgress({ lastPageId: first.id, lastPageIndex: 0 });
      runSixStageReveal(first, { forceReplay: true });
    }
  }, [pages, persistProgress, runSixStageReveal]);

  const handleToggleBookmark = useCallback(() => {
    if (!currentPage) return;
    setBookmarkedIds((prev) => {
      const updated = togglePageBookmark(prev, currentPage.id);
      persistProgress({ bookmarkedPageIds: updated });
      return updated;
    });
  }, [currentPage, persistProgress]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: BookReadingTheme = prev === "antique" ? "light" : "antique";
      persistProgress({ theme: next });
      return next;
    });
  }, [persistProgress]);

  const handleStepFontScale = useCallback(
    (delta: 1 | -1) => {
      setFontScale((prev) => {
        const idx = FONT_SCALE_ORDER.indexOf(prev);
        const nextIdx = Math.min(
          Math.max(0, idx + delta),
          FONT_SCALE_ORDER.length - 1
        );
        const next = FONT_SCALE_ORDER[nextIdx];
        persistProgress({ fontScale: next });
        return next;
      });
    },
    [persistProgress]
  );

  const handleToggleEnglish = useCallback(() => {
    setShowEnglish((prev) => {
      const next = !prev;
      persistProgress({ showEnglishTranslation: next });
      return next;
    });
  }, [persistProgress]);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (typeof document === "undefined") return;
      if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be restricted in embedded previews; ignore gracefully
    }
  }, []);

  // Initialize reader when opened (deferred via microtask for React 19 lint cleanliness)
  useEffect(() => {
    if (!open) {
      clearScheduledTimers();
      return;
    }

    let active = true;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const savedState =
      typeof window !== "undefined"
        ? parseReadingState(window.localStorage.getItem(HALWA_BOOK_STORAGE_KEY))
        : getDefaultReadingState();

    const initialIndex = startFromBeginning
      ? 0
      : resolveInitialPageIndex(pages, savedState);

    void Promise.resolve().then(() => {
      if (!active) return;
      setPrefersReducedMotion(reduced);
      setTheme(savedState.theme);
      setFontScale(savedState.fontScale);
      setShowEnglish(savedState.showEnglishTranslation);
      setBookmarkedIds(savedState.bookmarkedPageIds);
      setPageIndex(initialIndex);
      setTocOpen(false);

      const initialPage = pages[initialIndex] ?? pages[0];
      if (reduced) {
        setPhase("reading");
        runSixStageReveal(initialPage, { reduced: true });
      } else {
        setPhase("opening");
        timersRef.current.push(
          setTimeout(() => {
            if (!active) return;
            setPhase("reading");
            runSixStageReveal(initialPage, { reduced: false });
          }, 1450)
        );
      }
    });

    // Lock body scroll while book is open
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      active = false;
      clearScheduledTimers();
      document.body.style.overflow = originalOverflow;
    };
  }, [open, startFromBeginning, pages, clearScheduledTimers, runSixStageReveal]);

  // Listen to fullscreen state changes
  useEffect(() => {
    if (!open) return;
    function onFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [open]);

  // Keyboard navigation (Left/Right arrows + Escape)
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (tocOpen) {
          setTocOpen(false);
        } else {
          onClose();
        }
        return;
      }
      if (phase !== "reading" || tocOpen) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNextPage();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrevPage();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, phase, tocOpen, onClose, handleNextPage, handlePrevPage]);

  // Mobile touch swipe gesture support
  function handleTouchStart(e: TouchEvent<HTMLDivElement>) {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function handleTouchEnd(e: TouchEvent<HTMLDivElement>) {
    if (!touchStartRef.current || phase !== "reading" || tocOpen) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    touchStartRef.current = null;

    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.45) {
      if (dx < 0) {
        handleNextPage();
      } else {
        handlePrevPage();
      }
    }
  }

  function handleSkipOpening() {
    clearScheduledTimers();
    setPhase("reading");
    runSixStageReveal(pages[pageIndex] ?? pages[0]);
  }

  if (!open) return null;

  const isAntique = theme === "antique";
  const totalPages = Math.max(1, pages.length);
  const progressPct = Math.round(((pageIndex + 1) / totalPages) * 100);
  const currentChapter = currentPage ? chapterMap.get(currentPage.chapterId) : undefined;
  const isCurrentBookmarked = currentPage ? bookmarkedIds.includes(currentPage.id) : false;
  const isLastPage = pageIndex >= totalPages - 1;
  const isFirstPage = pageIndex <= 0;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label="Halwa Charithra Interactive Antique Digital Manuscript"
      className="fixed inset-0 z-[90] flex flex-col overflow-hidden bg-[#120805]/96 text-[#f7e7c2]"
    >
      {/* Ambient warm candlelight radial aura + lightweight CSS golden dust glints */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-75"
          style={{
            background:
              "radial-gradient(circle at 50% 35%, rgba(212, 162, 60, 0.18), rgba(45, 16, 8, 0.75) 56%, rgba(12, 5, 3, 0.96) 100%)",
          }}
        />
        {!prefersReducedMotion &&
          GOLDEN_DUST_PARTICLES.map((p, idx) => (
            <span
              key={idx}
              style={{
                left: p.left,
                top: p.top,
                width: `${p.size}px`,
                height: `${p.size}px`,
                animationDelay: `${p.delay}s`,
                animationDuration: `${p.duration}s`,
              }}
              className="absolute animate-pulse rounded-full bg-[#f5cf72]/70 shadow-[0_0_8px_rgba(245,207,114,0.75)]"
            />
          ))}
      </div>

      {/* =====================================================================
          PHASE 1: CINEMATIC ANCIENT BOOK OPENING ANIMATION
         ===================================================================== */}
      {phase === "opening" && (
        <div className="relative z-20 flex flex-1 flex-col items-center justify-center px-4 py-8">
          <div
            className="relative mx-auto w-full max-w-md"
            style={{ perspective: "1800px" }}
          >
            {/* Warm golden halo behind manuscript */}
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0.25, scale: 0.85 }}
              animate={{ opacity: 0.9, scale: 1.15 }}
              transition={{ duration: 1.3, ease: "easeOut" }}
              className="pointer-events-none absolute -inset-8 rounded-full blur-3xl"
              style={{
                background:
                  "radial-gradient(circle, rgba(235,184,78,0.42) 0%, rgba(168,94,28,0.12) 55%, transparent 75%)",
              }}
            />

            {/* Underlying aged parchment page revealed as cover swings open */}
            <div className="relative min-h-[420px] rounded-2xl border-2 border-[#c89634] bg-gradient-to-b from-[#f7ead0] via-[#efe0bc] to-[#e2c994] p-7 text-center text-[#3a200d] shadow-[0_28px_70px_rgba(0,0,0,0.65)]">
              <div className="flex h-full min-h-[364px] flex-col items-center justify-center rounded-xl border border-[#b88628]/60 px-5 py-8">
                <p className="text-xs font-bold tracking-[0.26em] text-[#9b6118]">
                  ❦ ✦ ❦
                </p>
                <p
                  style={{ fontFamily: TELUGU_SERIF_FONT }}
                  className="mt-4 text-3xl font-bold text-[#521b11]"
                >
                  {book.bookTitleTe}
                </p>
                <p className="mt-2 text-xs font-semibold uppercase tracking-[0.22em] text-[#7c4c1b]">
                  Opening Heritage Manuscript…
                </p>
              </div>

              {/* 3D Swinging Leather & Gold Embossed Cover */}
              <motion.div
                initial={{ rotateY: 0, opacity: 1 }}
                animate={{ rotateY: -122, opacity: 0.15 }}
                transition={{ duration: 1.35, ease: [0.22, 0.82, 0.25, 1] }}
                style={{
                  transformOrigin: "left center",
                  transformStyle: "preserve-3d",
                }}
                className="absolute inset-0 rounded-2xl border-2 border-[#d4a23c] bg-gradient-to-br from-[#3d170f] via-[#5e1d15] to-[#260e08] p-4 shadow-[0_24px_56px_rgba(0,0,0,0.7)]"
              >
                <div className="flex h-full flex-col items-center justify-center rounded-xl border-2 border-[#e0b24a] px-6 py-8 text-center">
                  <div className="flex h-full w-full flex-col items-center justify-center rounded-lg border border-[#e0b24a]/65 px-4 py-6">
                    <p className="text-xs tracking-[0.26em] text-[#f3ca68]">
                      ❦ ✦ ❦
                    </p>
                    <p
                      style={{ fontFamily: TELUGU_SERIF_FONT }}
                      className="mt-4 text-4xl font-bold text-[#f7cf6c] drop-shadow"
                    >
                      {book.bookTitleTe}
                    </p>
                    <p className="swamy-serif mt-3 text-base font-bold uppercase tracking-[0.24em] text-[#faebc3]">
                      {book.bookTitleEn}
                    </p>
                    <p className="mt-3 text-xs tracking-wider text-[#e2c284]">
                      SWAMY FOODS · Madugula
                    </p>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSkipOpening}
            className="mt-6 inline-flex items-center gap-1.5 rounded-lg border border-[#d4a23c]/50 bg-[#2a120a]/80 px-4 py-2 text-xs font-semibold text-[#f5d589] transition hover:bg-[#3f1b10]"
          >
            <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
            Skip Opening
          </button>
        </div>
      )}

      {/* =====================================================================
          PHASE 2: FULL INTERACTIVE PAGE-BY-PAGE GRANTHAM READER
         ===================================================================== */}
      {phase === "reading" && (
        <>
          {/* TOP READER TOOLBAR */}
          <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#cfa53d]/30 bg-[#1a0b07]/92 px-3 py-2.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setTocOpen((v) => !v)}
                aria-label="Open Table of Contents"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfa53d]/40 bg-[#2a130c] px-2.5 text-xs font-semibold text-[#f5d589] transition hover:bg-[#3c1b11]"
              >
                <List className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">విషయ సూచిక</span>
              </button>

              <div className="min-w-0">
                <p
                  style={{ fontFamily: TELUGU_SERIF_FONT }}
                  className="truncate text-sm font-bold text-[#f7cf6c] sm:text-base"
                >
                  {book.bookTitleTe}
                </p>
                {currentChapter && (
                  <p className="truncate text-[11px] text-[#d9bc82]">
                    {currentChapter.titleTe} · {currentChapter.titleEn}
                  </p>
                )}
              </div>
            </div>

            {/* Reader Utility Controls */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {/* Font size down / up */}
              <div
                className="inline-flex items-center rounded-lg border border-[#cfa53d]/35 bg-[#26110b]"
                aria-label="Font size controls"
              >
                <button
                  type="button"
                  onClick={() => handleStepFontScale(-1)}
                  disabled={fontScale === "sm"}
                  aria-label="Decrease font size"
                  className="px-2 py-1.5 text-xs font-bold text-[#f2d38a] transition hover:bg-[#3a1a10] disabled:opacity-35"
                >
                  A-
                </button>
                <span className="h-4 w-px bg-[#cfa53d]/25" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => handleStepFontScale(1)}
                  disabled={fontScale === "xl"}
                  aria-label="Increase font size"
                  className="px-2 py-1.5 text-xs font-bold text-[#f2d38a] transition hover:bg-[#3a1a10] disabled:opacity-35"
                >
                  A+
                </button>
              </div>

              {/* Antique Parchment vs Clean Light Paper */}
              <button
                type="button"
                onClick={handleToggleTheme}
                title={
                  isAntique
                    ? "Switch to Clean Light Paper"
                    : "Switch to Antique Parchment"
                }
                aria-label={
                  isAntique
                    ? "Switch to Clean Light Paper"
                    : "Switch to Antique Parchment"
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfa53d]/35 bg-[#26110b] px-2.5 text-xs font-semibold text-[#f2d38a] transition hover:bg-[#3a1a10]"
              >
                {isAntique ? (
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden md:inline">
                  {isAntique ? "Light Paper" : "Antique"}
                </span>
              </button>

              {/* English Summary Toggle */}
              <button
                type="button"
                onClick={handleToggleEnglish}
                aria-pressed={showEnglish}
                title="Toggle English translation note"
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                  showEnglish
                    ? "border-[#f3c65d] bg-[#f3c65d] text-[#220f06]"
                    : "border-[#cfa53d]/35 bg-[#26110b] text-[#f2d38a] hover:bg-[#3a1a10]"
                }`}
              >
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">EN</span>
              </button>

              {/* Bookmark Current Page */}
              <button
                type="button"
                onClick={handleToggleBookmark}
                aria-pressed={isCurrentBookmarked}
                aria-label={
                  isCurrentBookmarked
                    ? "Remove page bookmark"
                    : "Bookmark current page"
                }
                title={isCurrentBookmarked ? "Bookmarked" : "Bookmark this page"}
                className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
                  isCurrentBookmarked
                    ? "border-[#f3c65d] bg-[#d49d2a]/30 text-[#ffdf85]"
                    : "border-[#cfa53d]/35 bg-[#26110b] text-[#f2d38a] hover:bg-[#3a1a10]"
                }`}
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${isCurrentBookmarked ? "fill-[#ffdf85]" : ""}`}
                  aria-hidden="true"
                />
                <span className="hidden lg:inline">
                  {isCurrentBookmarked ? "Saved" : "Bookmark"}
                </span>
              </button>

              {/* Replay Golden Reveal */}
              {!prefersReducedMotion && revealStage === 6 && currentPage && (
                <button
                  type="button"
                  onClick={() => runSixStageReveal(currentPage, { forceReplay: true })}
                  title="Replay golden page reveal"
                  aria-label="Replay golden page reveal"
                  className="hidden h-9 items-center gap-1 rounded-lg border border-[#cfa53d]/35 bg-[#26110b] px-2.5 text-xs font-semibold text-[#f2d38a] transition hover:bg-[#3a1a10] sm:inline-flex"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              {/* Fullscreen Toggle */}
              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                title={isFullscreen ? "Exit Fullscreen" : "Fullscreen Reading Mode"}
                className="hidden h-9 items-center justify-center rounded-lg border border-[#cfa53d]/35 bg-[#26110b] px-2.5 text-[#f2d38a] transition hover:bg-[#3a1a10] sm:inline-flex"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              {/* Restart Reading */}
              <button
                type="button"
                onClick={handleRestartReading}
                title="Restart from Page 1"
                aria-label="Restart reading from Page 1"
                className="hidden h-9 items-center justify-center rounded-lg border border-[#cfa53d]/35 bg-[#26110b] px-2.5 text-[#f2d38a] transition hover:bg-[#3a1a10] md:inline-flex"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {/* Close Book */}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Halwa Charithra Book"
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#e3b54f]/50 bg-[#4b1a12] px-3 text-xs font-bold text-[#fff3d2] transition hover:bg-[#632318]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Close</span>
              </button>
            </div>
          </header>

          {/* MAIN SINGLE-PAGE ANTIQUE MANUSCRIPT STAGE */}
          <div
            ref={pageScrollRef}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative z-10 flex flex-1 items-start justify-center overflow-y-auto px-3 py-4 sm:items-center sm:px-6 sm:py-6"
            style={{ perspective: "1800px" }}
          >
            {currentPage && (
              <AnimatePresence mode="wait" initial={false}>
                <motion.article
                  key={currentPage.id}
                  initial={
                    prefersReducedMotion
                      ? { opacity: 0 }
                      : {
                          opacity: 0.15,
                          rotateY: turnDirection === 1 ? 22 : -22,
                          scale: 0.985,
                        }
                  }
                  animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                  exit={
                    prefersReducedMotion
                      ? { opacity: 0 }
                      : {
                          opacity: 0.15,
                          rotateY: turnDirection === 1 ? -22 : 22,
                          scale: 0.985,
                        }
                  }
                  transition={{
                    duration: prefersReducedMotion ? 0.15 : 0.45,
                    ease: [0.22, 0.72, 0.25, 1],
                  }}
                  style={{
                    transformOrigin:
                      turnDirection === 1 ? "left center" : "right center",
                  }}
                  className={`relative mx-auto my-auto w-full max-w-3xl overflow-hidden rounded-2xl border-2 transition-colors ${
                    isAntique
                      ? "border-[#b88628] bg-gradient-to-b from-[#f6e8c8] via-[#efe0ba] to-[#e4cb95] text-[#2e180b] shadow-[0_28px_72px_rgba(0,0,0,0.72),inset_0_0_52px_rgba(116,70,22,0.28)]"
                      : "border-[#d8c8a2] bg-[#fdfbf5] text-[#1e150e] shadow-[0_22px_56px_rgba(0,0,0,0.45)]"
                  }`}
                >
                  {/* Subtle Parchment Fiber Grain & Spine Depth Shadow */}
                  {isAntique && (
                    <>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 opacity-35"
                        style={{
                          backgroundImage:
                            "radial-gradient(rgba(118, 72, 24, 0.12) 1px, transparent 0), radial-gradient(rgba(82, 44, 12, 0.08) 1px, transparent 0)",
                          backgroundSize: "26px 26px",
                          backgroundPosition: "0 0, 13px 13px",
                        }}
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-[#5a3412]/28 via-[#87521d]/10 to-transparent"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 right-0 w-4 bg-gradient-to-l from-[#6b4118]/18 to-transparent"
                      />
                    </>
                  )}

                  {/* STAGE 2: GOLDEN LIGHT SWEEP ACROSS PARCHMENT */}
                  {!prefersReducedMotion && revealStage === 2 && (
                    <motion.div
                      aria-hidden="true"
                      initial={{ x: "-115%", opacity: 0.85 }}
                      animate={{ x: "130%", opacity: 0 }}
                      transition={{ duration: 0.72, ease: "easeInOut" }}
                      className="pointer-events-none absolute inset-0 z-20"
                      style={{
                        background:
                          "linear-gradient(105deg, transparent 22%, rgba(246, 206, 102, 0.48) 48%, rgba(255, 243, 198, 0.65) 52%, rgba(218, 160, 52, 0.32) 60%, transparent 80%)",
                      }}
                    />
                  )}

                  {/* DOUBLE TRADITIONAL GOLD MANUSCRIPT BORDER FRAME */}
                  <div className="relative z-10 p-3.5 sm:p-6">
                    <div
                      className={`relative rounded-xl border-2 p-1.5 sm:p-2 ${
                        isAntique ? "border-[#b58124]" : "border-[#cbb075]"
                      }`}
                    >
                      <div
                        className={`relative min-h-[470px] rounded-lg border px-5 py-7 sm:min-h-[540px] sm:px-10 sm:py-9 ${
                          isAntique
                            ? "border-[#c49234]/75"
                            : "border-[#dfd0ac]"
                        }`}
                      >
                        {/* Corner Traditional Diamond Motifs */}
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute left-2.5 top-2 text-xs text-[#b57f22]"
                        >
                          ❖
                        </span>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute right-2.5 top-2 text-xs text-[#b57f22]"
                        >
                          ❖
                        </span>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute bottom-2 left-2.5 text-xs text-[#b57f22]"
                        >
                          ❖
                        </span>
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute bottom-2 right-2.5 text-xs text-[#b57f22]"
                        >
                          ❖
                        </span>

                        {/* Top Decorative Folio Header */}
                        <div className="flex items-center justify-between gap-2 border-b border-[#b98b34]/35 pb-2.5 text-[11px] font-semibold tracking-wider text-[#7e4a18]">
                          <span
                            style={{ fontFamily: TELUGU_SERIF_FONT }}
                            className="truncate"
                          >
                            {currentPage.chapterLabelTe || currentChapter?.titleTe}
                          </span>
                          <span className="shrink-0 font-mono">
                            పుట {formatTeluguPageNumber(pageIndex + 1)} /{" "}
                            {formatTeluguPageNumber(totalPages)}
                          </span>
                        </div>

                        {/* STAGE 3: CHAPTER HEADING ILLUMINATION */}
                        <motion.div
                          initial={false}
                          animate={{
                            opacity: revealStage >= 3 ? 1 : 0,
                            y: revealStage >= 3 ? 0 : 10,
                          }}
                          transition={{ duration: 0.45, ease: "easeOut" }}
                          className="mt-6 text-center"
                        >
                          <p
                            aria-hidden="true"
                            className="text-xs tracking-[0.28em] text-[#a76d1b]"
                          >
                            ❦ ✦ ❦
                          </p>
                          <h2
                            style={{
                              fontFamily: TELUGU_SERIF_FONT,
                              textShadow:
                                revealStage === 3 && isAntique
                                  ? "0 0 18px rgba(226, 173, 62, 0.55)"
                                  : "none",
                            }}
                            className={`mt-2.5 font-bold leading-snug text-[#4e1810] transition-[text-shadow] duration-500 ${HEADING_SIZE_CLASS[fontScale]}`}
                          >
                            {currentPage.headingTe}
                          </h2>
                          {currentPage.headingEn && (
                            <p className="swamy-serif mt-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-[#7c4d1e]">
                              {currentPage.headingEn}
                            </p>
                          )}
                          <div className="mx-auto mt-4 flex items-center justify-center gap-3 text-[#b57f22]">
                            <span className="h-px w-16 bg-gradient-to-r from-transparent to-[#b57f22]" />
                            <span className="text-xs">✦</span>
                            <span className="h-px w-16 bg-gradient-to-l from-transparent to-[#b57f22]" />
                          </div>
                        </motion.div>

                        {/* STAGE 4: TELUGU MANUSCRIPT PARAGRAPH-BY-PARAGRAPH REVEAL */}
                        <div className="mx-auto mt-6 max-w-2xl space-y-5">
                          {currentParagraphs.map((paragraph, pIdx) => {
                            const visible =
                              revealStage >= 5 ||
                              (revealStage >= 4 && pIdx < revealedParagraphs);
                            return (
                              <motion.p
                                key={`${currentPage.id}-p-${pIdx}`}
                                initial={false}
                                animate={
                                  visible
                                    ? {
                                        opacity: 1,
                                        y: 0,
                                        clipPath: "inset(0 0% 0 0)",
                                      }
                                    : {
                                        opacity: 0,
                                        y: 6,
                                        clipPath: "inset(0 18% 0 0)",
                                      }
                                }
                                transition={{
                                  duration: prefersReducedMotion ? 0.1 : 0.52,
                                  ease: [0.22, 0.65, 0.3, 1],
                                }}
                                style={{ fontFamily: TELUGU_SERIF_FONT }}
                                className={`${BODY_SIZE_CLASS[fontScale]} ${
                                  currentPage.pageType === "cover" ||
                                  currentPage.pageType === "closing"
                                    ? "text-center"
                                    : "text-left"
                                } ${
                                  isAntique ? "text-[#2d180a]" : "text-[#1d140d]"
                                }`}
                              >
                                {paragraph}
                              </motion.p>
                            );
                          })}

                          {/* Optional Bilingual English Summary */}
                          {showEnglish && currentPage.bodyEn && revealStage >= 4 && (
                            <div
                              className={`mt-4 rounded-lg border px-4 py-3 text-xs leading-6 sm:text-sm ${
                                isAntique
                                  ? "border-[#b98a32]/45 bg-[#fbf1da]/75 text-[#513217]"
                                  : "border-[#e2d6bc] bg-[#f7f3e8] text-[#45311d]"
                              }`}
                            >
                              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#8d5417]">
                                English Summary
                              </p>
                              <p className="mt-1">{currentPage.bodyEn}</p>
                            </div>
                          )}
                        </div>

                        {/* STAGE 5: ORNAMENTAL SEPARATOR & HISTORICAL PHOTOGRAPH / ILLUSTRATION */}
                        <motion.div
                          initial={false}
                          animate={{
                            opacity: revealStage >= 5 ? 1 : 0,
                            y: revealStage >= 5 ? 0 : 12,
                          }}
                          transition={{ duration: 0.48, ease: "easeOut" }}
                          className="mt-7"
                        >
                          {currentPage.imageUrl && (
                            <figure className="mx-auto max-w-md">
                              <div
                                className={`overflow-hidden rounded-xl border-2 p-2 shadow-md ${
                                  isAntique
                                    ? "border-[#b58124] bg-gradient-to-b from-[#33170c] to-[#1e0d07]"
                                    : "border-[#d4bc89] bg-[#f4ebd6]"
                                }`}
                              >
                                {!failedImages[currentPage.id] ? (
                                  <div className="overflow-hidden rounded-lg bg-[#1b0e08]">
                                    <img
                                      src={currentPage.imageUrl}
                                      alt={
                                        currentPage.imageCaptionEn ||
                                        currentPage.imageCaptionTe ||
                                        currentPage.headingEn
                                      }
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setFailedImages((prev) => ({
                                          ...prev,
                                          [currentPage.id]: true,
                                        }))
                                      }
                                      className="mx-auto max-h-[260px] w-full object-contain"
                                    />
                                  </div>
                                ) : (
                                  <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-[#c79a3b]/60 bg-[#2a130b] px-4 text-center text-xs text-[#e3c68a]">
                                    Heritage image unavailable right now
                                  </div>
                                )}
                              </div>
                              {(currentPage.imageCaptionTe ||
                                currentPage.imageCaptionEn) && (
                                <figcaption className="mt-2.5 text-center">
                                  {currentPage.imageCaptionTe && (
                                    <p
                                      style={{ fontFamily: TELUGU_SERIF_FONT }}
                                      className="text-xs font-semibold text-[#6b3c14] sm:text-sm"
                                    >
                                      {currentPage.imageCaptionTe}
                                    </p>
                                  )}
                                  {currentPage.imageCaptionEn && (
                                    <p className="mt-0.5 text-[11px] text-[#83582c]">
                                      {currentPage.imageCaptionEn}
                                    </p>
                                  )}
                                </figcaption>
                              )}
                            </figure>
                          )}

                          {currentPage.ornamentQuoteTe && (
                            <div className="mt-6 text-center">
                              <div className="mx-auto flex items-center justify-center gap-2.5 text-[#b57f22]">
                                <span className="h-px w-10 bg-[#b57f22]/60" />
                                <span className="text-[11px]">❧</span>
                                <span className="h-px w-10 bg-[#b57f22]/60" />
                              </div>
                              <p
                                style={{ fontFamily: TELUGU_SERIF_FONT }}
                                className="mt-2 text-xs font-semibold tracking-wide text-[#733f14] sm:text-sm"
                              >
                                {currentPage.ornamentQuoteTe}
                              </p>
                            </div>
                          )}

                          {/* Closing page respectful call-to-action */}
                          {isLastPage && (
                            <div className="mt-6 flex flex-wrap items-center justify-center gap-3 pt-2">
                              <button
                                type="button"
                                onClick={handleRestartReading}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#a9761e] bg-[#f8ecd1] px-4 text-xs font-bold text-[#4a1a10] transition hover:bg-[#efddb5]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                మొదటి నుండి చదవండి (Restart)
                              </button>
                              <Link
                                href="/shop"
                                onClick={onClose}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#064531] px-5 text-xs font-bold text-[#fff8e7] shadow-sm transition hover:bg-[#085b40]"
                              >
                                Order Madugula Halwa →
                              </Link>
                            </div>
                          )}
                        </motion.div>

                        {/* Decorative Bottom Page Number */}
                        <div className="mt-8 pt-3 text-center">
                          <span className="text-xs font-bold tracking-[0.22em] text-[#8b571c]">
                            — {formatTeluguPageNumber(pageIndex + 1)} —
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.article>
              </AnimatePresence>
            )}
          </div>

          {/* BOTTOM NAVIGATION & PROGRESS BAR */}
          <footer className="relative z-20 border-t border-[#cfa53d]/30 bg-[#1a0b07]/95 px-3 py-3 sm:px-6">
            {/* Subtle Gold Reading Progress Bar */}
            <div className="mx-auto mb-3 h-1 w-full max-w-3xl overflow-hidden rounded-full bg-[#3a1c12]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#b88224] via-[#f0c258] to-[#f8df94] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
              <button
                type="button"
                onClick={handlePrevPage}
                disabled={isFirstPage}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#cfa53d]/45 bg-[#2a120b] px-3.5 text-xs font-bold text-[#f6d98e] transition hover:bg-[#3f1c11] disabled:cursor-not-allowed disabled:opacity-35 sm:px-5 sm:text-sm"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </button>

              {/* Center status & Skip Animation button while revealing */}
              <div className="flex flex-col items-center justify-center text-center">
                {revealStage < 6 ? (
                  <button
                    type="button"
                    onClick={handleSkipAnimation}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#f2c459]/55 bg-[#441c11] px-3 py-1.5 text-xs font-bold text-[#fde39b] transition hover:bg-[#5c2516]"
                  >
                    <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                    Skip Animation
                  </button>
                ) : (
                  <p className="text-xs font-semibold text-[#e2c282]">
                    పుట{" "}
                    <span className="font-mono text-[#fbd67b]">
                      {formatTeluguPageNumber(pageIndex + 1)}
                    </span>{" "}
                    /{" "}
                    <span className="font-mono">
                      {formatTeluguPageNumber(totalPages)}
                    </span>
                    <span className="ml-2 hidden text-[11px] text-[#b8975d] sm:inline">
                      ({progressPct}%)
                    </span>
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={handleNextPage}
                disabled={isLastPage || revealStage < 6}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition sm:px-5 sm:text-sm ${
                  !isLastPage && revealStage === 6
                    ? "bg-gradient-to-r from-[#d49d2d] to-[#f1c763] text-[#220f06] shadow-[0_6px_18px_rgba(232,182,72,0.3)] hover:brightness-105"
                    : "cursor-not-allowed border border-[#cfa53d]/30 bg-[#26110b] text-[#a58652] opacity-55"
                }`}
              >
                <span>{isLastPage ? "Finished" : "Next Page"}</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </footer>

          {/* TABLE OF CONTENTS & BOOKMARKS SLIDE-OVER DRAWER */}
          <AnimatePresence>
            {tocOpen && (
              <div className="fixed inset-0 z-30 flex">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setTocOpen(false)}
                  className="fixed inset-0 bg-black/65"
                />
                <motion.aside
                  initial={{ x: "-100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "-100%" }}
                  transition={{ duration: 0.28, ease: "easeOut" }}
                  aria-label="Table of Contents"
                  className="relative z-10 flex h-full w-full max-w-sm flex-col border-r border-[#cfa53d]/40 bg-[#1a0c08] text-[#f6e3b6] shadow-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[#cfa53d]/25 px-5 py-4">
                    <div>
                      <p
                        style={{ fontFamily: TELUGU_SERIF_FONT }}
                        className="text-lg font-bold text-[#f7cf6c]"
                      >
                        విషయ సూచిక
                      </p>
                      <p className="text-[11px] text-[#c7a86f]">
                        Table of Contents · {totalPages} Pages
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTocOpen(false)}
                      aria-label="Close Table of Contents"
                      className="rounded-lg border border-[#cfa53d]/35 p-1.5 text-[#f2d38a] hover:bg-[#31160e]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Filter: All Pages vs Bookmarked */}
                  <div className="flex gap-2 border-b border-[#cfa53d]/20 px-5 py-3">
                    <button
                      type="button"
                      onClick={() => setTocFilterBookmarks(false)}
                      className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        !tocFilterBookmarks
                          ? "bg-[#e3b247] text-[#220e05]"
                          : "bg-[#2a130c] text-[#d9bc82] hover:bg-[#391a10]"
                      }`}
                    >
                      All Chapters ({totalPages})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTocFilterBookmarks(true)}
                      className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        tocFilterBookmarks
                          ? "bg-[#e3b247] text-[#220e05]"
                          : "bg-[#2a130c] text-[#d9bc82] hover:bg-[#391a10]"
                      }`}
                    >
                      Bookmarks ({bookmarkedIds.length})
                    </button>
                  </div>

                  <nav className="flex-1 overflow-y-auto px-3 py-3">
                    {pages
                      .map((p, idx) => ({ p, idx }))
                      .filter(
                        ({ p }) =>
                          !tocFilterBookmarks || bookmarkedIds.includes(p.id)
                      )
                      .map(({ p, idx }) => {
                        const isActive = idx === pageIndex;
                        const isBookmarked = bookmarkedIds.includes(p.id);
                        const ch = chapterMap.get(p.chapterId);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => navigateToPage(idx)}
                            className={`mb-1.5 flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                              isActive
                                ? "border-[#e6b64b] bg-[#3b190f] text-[#fff2cd]"
                                : "border-transparent bg-[#24100a]/60 text-[#e5cba0] hover:border-[#cfa53d]/30 hover:bg-[#2f150d]"
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-[#c59a4a]">
                                పుట {formatTeluguPageNumber(idx + 1)}
                                {ch ? ` · ${ch.titleEn}` : ""}
                              </p>
                              <p
                                style={{ fontFamily: TELUGU_SERIF_FONT }}
                                className="mt-0.5 truncate text-sm font-semibold"
                              >
                                {p.headingTe}
                              </p>
                            </div>
                            {isBookmarked && (
                              <Bookmark
                                className="mt-1 h-3.5 w-3.5 shrink-0 fill-[#f7cf6c] text-[#f7cf6c]"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}

                    {tocFilterBookmarks && bookmarkedIds.length === 0 && (
                      <p className="px-4 py-8 text-center text-xs text-[#b5945d]">
                        No bookmarked pages yet. Tap the Bookmark button while
                        reading any page to save it here.
                      </p>
                    )}
                  </nav>

                  <div className="border-t border-[#cfa53d]/25 px-5 py-3">
                    <button
                      type="button"
                      onClick={handleRestartReading}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#cfa53d]/40 bg-[#2b130b] px-4 py-2 text-xs font-bold text-[#f3d184] hover:bg-[#3e1c11]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Restart Reading from Page 1
                    </button>
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}
