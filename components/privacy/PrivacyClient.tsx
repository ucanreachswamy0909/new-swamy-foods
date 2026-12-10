"use client";

import Link from "next/link";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export default function PrivacyClient() {
  const { dict } = useLanguage();

  return (
    <main className="flex min-h-screen flex-col bg-[#fffaf0] text-[#2c160d]">
      <Header />

      <article className="mx-auto w-full max-w-4xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
        <p className="text-xs font-bold uppercase tracking-[.2em] text-[#9b5b16]">
          {dict.privacy.eyebrow}
        </p>
        <h1 className="swamy-serif mt-2 text-3xl font-bold sm:text-4xl">
          {dict.privacy.heading}
        </h1>
        <p className="mt-3 text-sm text-stone-600">{dict.privacy.lastUpdated}</p>
        <p className="mt-6 leading-7">{dict.privacy.intro}</p>

        <section className="mt-8 space-y-6">
          {dict.privacy.sections.map((section) => (
            <div key={section.title}>
              <h2 className="text-xl font-bold">{section.title}</h2>
              <p className="mt-2 leading-7">{section.body}</p>
            </div>
          ))}
        </section>

        <div className="mt-10 border-t border-[#ead9bb] pt-5">
          <Link
            href="/"
            className="font-bold text-[#754214] underline underline-offset-4"
          >
            {dict.privacy.returnHome}
          </Link>
        </div>
      </article>

      <SiteFooter />
    </main>
  );
}
