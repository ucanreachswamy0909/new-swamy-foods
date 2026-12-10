"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Globe } from "lucide-react";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n";
import { useLanguage } from "./LanguageProvider";

export type LanguageSelectorVariant = "header" | "mobile" | "footer" | "compact";

export default function LanguageSelector({
  variant = "compact",
  className = "",
}: {
  variant?: LanguageSelectorVariant;
  className?: string;
}) {
  const { locale, meta, dict, setLocale } = useLanguage();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  function selectLocale(next: Locale) {
    setLocale(next);
    setOpen(false);
  }

  if (variant === "mobile") {
    return (
      <div
        className={`rounded-xl border border-amber-300/40 bg-emerald-950/70 p-2.5 ${className}`}
        aria-label={dict.common.chooseLanguage}
      >
        <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-300">
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{dict.common.languageLabel}</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {SUPPORTED_LOCALES.map((item) => {
            const active = item.code === locale;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => selectLocale(item.code)}
                className={`flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-bold transition ${
                  active
                    ? "bg-amber-400 text-emerald-950 shadow-sm"
                    : "border border-emerald-700 bg-emerald-900/80 text-amber-50 hover:bg-emerald-800"
                }`}
                aria-pressed={active}
              >
                <span>{item.nativeName}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const isDarkTrigger = variant === "footer";

  return (
    <div
      ref={containerRef}
      className={`relative inline-block text-left ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={dict.common.chooseLanguage}
        className={
          variant === "header"
            ? "inline-flex items-center gap-1.5 rounded-full border border-amber-400/70 bg-white px-3 py-2 text-xs font-bold text-emerald-950 shadow-sm transition hover:border-amber-500 hover:bg-amber-50"
            : isDarkTrigger
              ? "inline-flex items-center gap-2 rounded-xl border border-amber-300/40 bg-emerald-900/70 px-3.5 py-2 text-xs font-bold text-amber-50 transition hover:border-amber-300 hover:bg-emerald-800"
              : "inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-950 shadow-sm transition hover:border-emerald-700 hover:bg-amber-50"
        }
      >
        <Globe
          className={`h-4 w-4 shrink-0 ${
            isDarkTrigger ? "text-amber-300" : "text-emerald-800"
          }`}
          aria-hidden="true"
        />
        <span>{meta.nativeName}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label={dict.common.chooseLanguage}
          className={`absolute right-0 z-50 w-48 overflow-hidden rounded-xl border border-amber-200 bg-white py-1 text-emerald-950 shadow-xl ${
            variant === "footer" ? "bottom-full mb-2" : "top-full mt-2"
          }`}
        >
          <div className="border-b border-amber-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
            {dict.common.chooseLanguage}
          </div>
          {SUPPORTED_LOCALES.map((item) => {
            const active = item.code === locale;
            return (
              <button
                key={item.code}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => selectLocale(item.code)}
                className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm transition ${
                  active
                    ? "bg-amber-50 font-bold text-emerald-950"
                    : "text-stone-700 hover:bg-stone-50"
                }`}
              >
                <span className="flex flex-col">
                  <span className="font-semibold text-emerald-950">
                    {item.nativeName}
                  </span>
                  <span className="text-[11px] text-stone-500">
                    {item.englishName}
                  </span>
                </span>
                {active ? (
                  <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
