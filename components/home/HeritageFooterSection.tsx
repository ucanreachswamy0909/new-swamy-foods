"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, MapPin, Play, Sparkles } from "lucide-react";
import HalwaCharithraBookReader from "@/components/heritage/HalwaCharithraBookReader";
import {
  filterPublishedHalwaBook,
  formatTeluguPageNumber,
  getDefaultHalwaBook,
  getDefaultReadingState,
  HALWA_BOOK_STORAGE_KEY,
  parseReadingState,
  type HalwaBookDocument,
  type HalwaBookReadingState,
} from "@/lib/halwa-book";

const TELUGU_SERIF_FONT =
  '"Noto Serif Telugu", "Pothana2000", "Gautami", "Nirmala UI", var(--font-display), Georgia, serif';

/**
 * SECTION 15 — FINAL HERITAGE SECTION IMMEDIATELY ABOVE SITE FOOTER
 *
 * Strict ordering & asset preservation:
 * 1. Original Founder Photograph (/swamy-founder.png) — Muchakarla Swamy,
 *    Founder / Owner — SWAMY FOODS — displayed FIRST (Left on desktop, Top on mobile),
 *    strictly preserved with object-contain inside a traditional gold frame.
 * 2. Original Sri Modha Kondamma Ammavaru Photograph (/modha-kondamma-ammavaru.png) —
 *    displayed SECOND (Right on desktop, Second on mobile), strictly preserved with
 *    object-contain inside a traditional gold frame, full photograph visible.
 * 3. Halwa Charithra Interactive Antique Digital Manuscript (హల్వా చరిత్ర / HALWA CHARITHRA) —
 *    displayed prominently BELOW BOTH photographs. Clicking the antique embossed cover
 *    or Open / Continue Reading buttons launches the cinematic page-by-page digital reader.
 */
export default function HeritageFooterSection() {
  const [book, setBook] = useState<HalwaBookDocument>(() =>
    filterPublishedHalwaBook(getDefaultHalwaBook())
  );
  const [readerOpen, setReaderOpen] = useState(false);
  const [startFromBeginning, setStartFromBeginning] = useState(false);
  const [readingState, setReadingState] = useState<HalwaBookReadingState>(() =>
    getDefaultReadingState()
  );

  useEffect(() => {
    let active = true;

    // Load saved local reading progress without blocking render
    void Promise.resolve().then(() => {
      if (!active || typeof window === "undefined") return;
      const saved = parseReadingState(
        window.localStorage.getItem(HALWA_BOOK_STORAGE_KEY)
      );
      setReadingState(saved);
    });

    // Hydrate latest published manuscript from server CMS (non-blocking)
    fetch("/api/halwa-book", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.success || !json.book?.pages?.length) return;
        setBook(json.book as HalwaBookDocument);
      })
      .catch(() => {
        // Keep verified built-in manuscript if offline
      });

    return () => {
      active = false;
    };
  }, []);

  const totalPages = Math.max(1, book.pages.length);
  const savedPageIndex = Math.min(
    Math.max(0, readingState.lastPageIndex),
    totalPages - 1
  );
  const hasSavedProgress =
    Boolean(readingState.lastPageId) && savedPageIndex > 0;

  function openBook(fromStart: boolean) {
    setStartFromBeginning(fromStart);
    setReaderOpen(true);
  }

  return (
    <section
      id="swamy-heritage-tribute"
      aria-label="SWAMY FOODS Heritage — Founder, Sri Modha Kondamma Ammavaru, and Halwa Charithra"
      className="relative overflow-hidden border-t-4 border-[#cfa53d] bg-gradient-to-b from-[#f7ecd6] via-[#f2e2c2] to-[#e8d1a2] text-[#241509] dark:from-[#062218] dark:via-[#07291d] dark:to-[#041811] dark:text-[#fff8e7]"
    >
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
        {/* Reverent Section Heading */}
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-extrabold uppercase tracking-[0.26em] text-[#8d4508] dark:text-[#f4bd45]">
            ॥ శ్రీ మోదకొండమ్మ తల్లి ఆశీస్సులతో ॥
          </p>
          <div className="mt-2 flex items-center justify-center gap-3">
            <span
              aria-hidden="true"
              className="hidden h-[2px] w-16 bg-gradient-to-r from-transparent to-[#b88628] sm:inline-block"
            />
            <h2 className="swamy-serif text-3xl font-black leading-tight text-[#064531] sm:text-4xl dark:text-[#fff6e2]">
              Our Heritage &amp; Blessings
            </h2>
            <span
              aria-hidden="true"
              className="hidden h-[2px] w-16 bg-gradient-to-l from-transparent to-[#b88628] sm:inline-block"
            />
          </div>
          <p className="mt-2.5 text-sm leading-7 text-[#573e24] sm:text-base dark:text-emerald-100/85">
            Rooted in devotion to Sri Modha Kondamma Ammavaru and the personal
            dedication of our founder in Madugula, Andhra Pradesh.
          </p>
        </div>

        {/* ================================================================
            ROW 1 (DESKTOP: TWO BALANCED SIDE-BY-SIDE CARDS | MOBILE: STACKED)
            1. FIRST (LEFT): Founder Original Photograph (Muchakarla Swamy)
            2. SECOND (RIGHT): Sri Modha Kondamma Ammavaru Original Photograph
            ================================================================ */}
        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:gap-8">
          {/* 1. FOUNDER ORIGINAL PHOTOGRAPH — STRICT IDENTITY & PROPORTION PRESERVATION */}
          <article className="flex h-full flex-col overflow-hidden rounded-3xl border-2 border-[#cfa53d] bg-[#fffaf0]/95 p-5 shadow-[0_14px_36px_rgba(44,26,8,0.14)] sm:p-6 dark:border-[#cfa53d]/70 dark:bg-[#082c1f]/95">
            <div className="mx-auto w-full max-w-[360px]">
              <div className="rounded-2xl border-[5px] border-[#c8962e] bg-gradient-to-b from-[#2b1a0c] to-[#1a1007] p-2 shadow-[0_12px_28px_rgba(32,20,5,0.3)] ring-2 ring-[#f3cd67]/85">
                <div className="overflow-hidden rounded-lg border border-[#e8c468]/60 bg-[#1a1108]">
                  <img
                    src="/swamy-founder.png"
                    alt="Muchakarla Swamy — Founder / Owner — SWAMY FOODS"
                    referrerPolicy="no-referrer"
                    className="mx-auto h-[340px] w-full object-contain sm:h-[380px]"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-1 flex-col text-center">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#9b4e0b] dark:text-[#f4bd45]">
                Founder / Owner — SWAMY FOODS
              </p>
              <h3 className="swamy-serif mt-1.5 text-2xl font-black text-[#064531] sm:text-[1.75rem] dark:text-white">
                Muchakarla Swamy
              </h3>
              <p className="mx-auto mt-2.5 max-w-md text-sm leading-6 text-[#553e27] dark:text-emerald-100/85">
                Dedicated to bringing authentic, freshly prepared Madugula Halwa
                directly from our hometown kitchen in Madugula to families across
                India with honest ingredients and personal care.
              </p>
              <p className="mt-auto pt-4 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[#064531] dark:text-[#f4bd45]">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Madugula, Anakapalli District, Andhra Pradesh — 531027</span>
              </p>
            </div>
          </article>

          {/* 2. SRI MODHA KONDAMMA AMMAVARU ORIGINAL PHOTOGRAPH — FULL IMAGE VISIBLE */}
          <article className="flex h-full flex-col overflow-hidden rounded-3xl border-2 border-[#cfa53d] bg-[#fffaf0]/95 p-5 shadow-[0_14px_36px_rgba(44,26,8,0.14)] sm:p-6 dark:border-[#cfa53d]/70 dark:bg-[#082c1f]/95">
            <div className="mx-auto w-full max-w-[360px]">
              <div className="rounded-2xl border-[5px] border-[#c8962e] bg-gradient-to-b from-[#2b1a0c] to-[#1a1007] p-2 shadow-[0_12px_28px_rgba(32,20,5,0.3)] ring-2 ring-[#f3cd67]/85">
                <div className="overflow-hidden rounded-lg border border-[#e8c468]/60 bg-[#1a1108]">
                  <img
                    src="/modha-kondamma-ammavaru.png"
                    alt="Sri Modha Kondamma Ammavaru — Madugula, Andhra Pradesh"
                    referrerPolicy="no-referrer"
                    className="mx-auto h-[340px] w-full object-contain sm:h-[380px]"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-1 flex-col text-center">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#9b4e0b] dark:text-[#f4bd45]">
                Divine Blessings &amp; Devotion
              </p>
              <h3 className="swamy-serif mt-1.5 text-2xl font-black text-[#064531] sm:text-[1.75rem] dark:text-white">
                Sri Modha Kondamma Ammavaru
              </h3>
              <p className="mx-auto mt-2.5 max-w-md text-sm leading-6 text-[#553e27] dark:text-emerald-100/85">
                With humble devotion and gratitude to Sri Modha Kondamma
                Ammavaru, SWAMY FOODS begins every day&apos;s preparation in the
                spirit of purity, honesty, and warm Telugu hospitality.
              </p>
              <p className="mt-auto pt-4 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[#064531] dark:text-[#f4bd45]">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Madugula · Andhra Pradesh</span>
              </p>
            </div>
          </article>
        </div>

        {/* ================================================================
            ROW 2 (PROMINENTLY DISPLAYED DIRECTLY BELOW BOTH PHOTOGRAPHS)
            HALWA CHARITHRA — INTERACTIVE ANTIQUE TELUGU DIGITAL MANUSCRIPT
            ================================================================ */}
        <div
          id="halwa-charithra-book"
          className="mt-8 overflow-hidden rounded-3xl border-2 border-[#b88628] bg-gradient-to-br from-[#2b120a] via-[#4a1712] to-[#210d08] text-[#f9e7be] shadow-[0_22px_50px_rgba(32,12,6,0.36)]"
        >
          <div className="grid items-center gap-7 p-6 sm:p-8 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] lg:gap-10">
            {/* Clickable Antique Dark Brown & Maroon Leather-Bound Grandham Cover */}
            <div className="mx-auto w-full max-w-md">
              <button
                type="button"
                onClick={() => openBook(false)}
                aria-label="Open Halwa Charithra Interactive Antique Digital Manuscript"
                className="group relative block w-full cursor-pointer rounded-2xl border-2 border-[#d4a23c] bg-gradient-to-br from-[#3b170f] via-[#5c1c15] to-[#260e08] p-3.5 text-left shadow-[0_20px_44px_rgba(0,0,0,0.58)] transition-all duration-500 hover:-translate-y-1.5 hover:border-[#f4cc6c] hover:shadow-[0_26px_58px_rgba(218,162,56,0.3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f4cc6c]"
              >
                {/* Aged Parchment Page Edges on Right */}
                <div
                  aria-hidden="true"
                  className="absolute bottom-3 right-0 top-3 w-3 rounded-r-lg border-l border-[#8f6724] bg-gradient-to-b from-[#f0ddb4] via-[#dec082] to-[#c99e57]"
                />
                {/* Embossed Spine Binding on Left */}
                <div
                  aria-hidden="true"
                  className="absolute bottom-2 left-2 top-2 w-3.5 rounded-l-lg border-r border-[#d4a23c]/65 bg-gradient-to-b from-[#210c07] via-[#3d160e] to-[#1b0905]"
                />

                {/* Double Antique Gold Ornamental Border Frame */}
                <div className="relative ml-3.5 mr-2.5 rounded-xl border-2 border-[#e0b24a] bg-gradient-to-b from-[#4c1912]/95 via-[#38120c]/95 to-[#260c08]/95 px-5 py-7 text-center shadow-inner transition-colors duration-500 group-hover:border-[#f7d378]">
                  <div className="relative rounded-lg border border-[#e0b24a]/65 px-4 py-6">
                    {/* Corner Antique Gold Ornaments */}
                    <span
                      aria-hidden="true"
                      className="absolute left-2 top-1.5 text-xs text-[#e0b24a]"
                    >
                      ❖
                    </span>
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-1.5 text-xs text-[#e0b24a]"
                    >
                      ❖
                    </span>
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 left-2 text-xs text-[#e0b24a]"
                    >
                      ❖
                    </span>
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 right-2 text-xs text-[#e0b24a]"
                    >
                      ❖
                    </span>

                    <p className="text-xs font-bold tracking-[0.26em] text-[#f2c967]">
                      ❦ ✦ ❦
                    </p>

                    <p
                      style={{ fontFamily: TELUGU_SERIF_FONT }}
                      className="mt-3 text-3xl font-bold tracking-wide text-[#f7cf6c] drop-shadow sm:text-4xl"
                    >
                      {book.bookTitleTe}
                    </p>

                    <div className="mx-auto my-3.5 flex items-center justify-center gap-2.5 text-[#e0b24a]">
                      <span className="h-px w-12 bg-[#e0b24a]/75" />
                      <span className="text-xs">✦</span>
                      <span className="h-px w-12 bg-[#e0b24a]/75" />
                    </div>

                    <p className="swamy-serif text-lg font-extrabold uppercase tracking-[0.22em] text-[#faebc3] sm:text-xl">
                      {book.bookTitleEn}
                    </p>

                    <p className="mt-2.5 text-xs font-semibold tracking-wider text-[#e4c88c]">
                      SWAMY FOODS · Madugula, Andhra Pradesh
                    </p>

                    <p className="mt-4 inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-[#f6cf70] transition-transform duration-300 group-hover:scale-105">
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>తెరవండి · Click to Open Manuscript</span>
                    </p>
                  </div>
                </div>
              </button>
            </div>

            {/* Aged Parchment Interactive Presentation Panel */}
            <div className="rounded-2xl border-2 border-[#cfa53d]/70 bg-gradient-to-b from-[#f8ecd4] via-[#f1e1bf] to-[#e6cfa0] p-6 text-[#2d1a0d] shadow-inner sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#c59b49]/55 pb-3">
                <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#7c320a]">
                  Interactive Telugu Heritage Grantham
                </span>
                <span className="font-mono text-[11px] font-bold text-[#6e3a10]">
                  {book.chapters.length} Chapters · {totalPages} Pages
                </span>
              </div>

              <h3
                style={{ fontFamily: TELUGU_SERIF_FONT }}
                className="mt-3.5 text-2xl font-bold text-[#471813] sm:text-3xl"
              >
                {book.bookTitleTe} ·{" "}
                <span className="swamy-serif font-black">{book.bookTitleEn}</span>
              </h3>

              <p
                style={{ fontFamily: TELUGU_SERIF_FONT }}
                className="mt-3 text-base leading-[1.95] text-[#3f2410]"
              >
                {book.subtitleTe} — పుట పుట తిప్పుతూ మాడుగుల హల్వా సంప్రదాయం,
                పాక విధానం మరియు స్వామీ ఫుడ్స్ వారసత్వాన్ని ఆస్వాదించండి.
              </p>

              <p className="mt-2 text-xs leading-6 text-[#5f3d1e] sm:text-sm">
                Experience our page-by-page antique Telugu digital book with
                golden manuscript illumination, bookmarks, chapter navigation, and
                automatic reading progress—no login required.
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => openBook(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#5a1c13] via-[#712317] to-[#4a160e] px-6 text-sm font-extrabold text-[#fce5a8] shadow-[0_8px_22px_rgba(74,22,14,0.3)] transition hover:brightness-110"
                >
                  <BookOpen className="h-4 w-4 text-[#f5ca64]" aria-hidden="true" />
                  <span>గ్రంథం తెరవండి · Open Book</span>
                </button>

                {hasSavedProgress && (
                  <button
                    type="button"
                    onClick={() => openBook(false)}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border-2 border-[#b58124] bg-[#fff8e6] px-5 text-sm font-extrabold text-[#4d1b11] transition hover:bg-[#f6e6be]"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    <span>
                      Continue Reading (పుట{" "}
                      {formatTeluguPageNumber(savedPageIndex + 1)})
                    </span>
                  </button>
                )}

                <Link
                  href="/shop"
                  className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#064531] px-5 text-sm font-extrabold text-[#fff8e7] shadow-sm transition hover:bg-[#085c41]"
                >
                  Order Authentic Madugula Halwa →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Interactive Antique Digital Book Reader */}
      <HalwaCharithraBookReader
        book={book}
        open={readerOpen}
        startFromBeginning={startFromBeginning}
        onClose={() => setReaderOpen(false)}
        onProgressChange={(nextState) => setReadingState(nextState)}
      />
    </section>
  );
}
