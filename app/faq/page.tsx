"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, HelpCircle } from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export default function FaqPage() {
  const { dict } = useLanguage();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <main className="flex min-h-screen flex-col bg-[#fffaf0] text-[#2c160d]">
      <Header />

      <section className="bg-emerald-950 px-5 py-12 text-white md:py-16">
        <div className="mx-auto max-w-4xl">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-amber-300">
            {dict.faq.eyebrow}
          </p>
          <h1 className="mt-3 text-4xl font-black md:text-5xl">
            {dict.faq.heading}
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-emerald-100 sm:text-base">
            {dict.faq.subtitle}
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-4xl flex-1 px-5 py-12">
        <div className="space-y-4">
          {dict.faq.items.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={item.question}
                className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left font-bold text-emerald-950 hover:bg-amber-50/60"
                >
                  <span className="flex items-center gap-3 text-base">
                    <HelpCircle
                      className="h-5 w-5 shrink-0 text-amber-600"
                      aria-hidden="true"
                    />
                    <span>{item.question}</span>
                  </span>
                  <ChevronDown
                    className={`h-5 w-5 shrink-0 text-emerald-800 transition-transform ${
                      isOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-amber-100 px-6 pb-5 pt-4 text-sm leading-7 text-stone-700">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-10 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 text-center">
          <h2 className="text-xl font-black text-emerald-950">
            {dict.faq.stillNeedHelpTitle}
          </h2>
          <p className="mt-2 text-sm text-stone-700">
            {dict.faq.stillNeedHelpBody}
          </p>
          <Link
            href="/contact"
            className="mt-5 inline-flex items-center rounded-xl bg-emerald-900 px-6 py-3 text-sm font-bold text-white hover:bg-emerald-950"
          >
            {dict.faq.contactUsButton} →
          </Link>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
