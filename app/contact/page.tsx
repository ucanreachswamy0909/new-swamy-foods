"use client";

import Link from "next/link";
import { MapPin, MessageCircle, Phone, Store } from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";
import { useLanguage } from "@/components/i18n/LanguageProvider";

const WHATSAPP_URL =
  "https://wa.me/918328284650?text=" +
  encodeURIComponent(
    "Hello Swamy Foods! I have a question regarding Madugula Halwa."
  );

export default function ContactPage() {
  const { dict } = useLanguage();

  return (
    <main className="flex min-h-screen flex-col bg-[#fffaf0] text-[#2c160d]">
      <Header />

      <section className="bg-emerald-950 px-5 py-12 text-white md:py-16">
        <div className="mx-auto max-w-5xl">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-amber-300">
            {dict.contact.eyebrow}
          </p>
          <h1 className="mt-3 text-4xl font-black md:text-5xl">
            {dict.contact.heading}
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-emerald-100 sm:text-base">
            {dict.contact.subtitle}
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-5xl flex-1 px-5 py-12">
        <div className="grid gap-6 md:grid-cols-3">
          <article className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
              <Phone className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-black text-emerald-950">
              {dict.contact.phoneTitle}
            </h2>
            <p className="mt-2 text-xs text-stone-500">
              {dict.contact.phoneHours}
            </p>
            <a
              href="tel:+918499899868"
              className="mt-4 inline-block font-mono text-base font-extrabold text-emerald-800 hover:underline"
            >
              +91 84998 99868
            </a>
          </article>

          <article className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-green-100 text-green-700">
              <MessageCircle className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-black text-emerald-950">
              {dict.contact.whatsappTitle}
            </h2>
            <p className="mt-2 text-xs text-stone-500">
              {dict.contact.whatsappHours}
            </p>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-block font-mono text-base font-extrabold text-emerald-800 hover:underline"
            >
              +91 83282 84650
            </a>
          </article>

          <article className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-black text-emerald-950">
              {dict.contact.originTitle}
            </h2>
            <p className="mt-3 text-sm leading-6 text-stone-700">
              {dict.contact.originAddress}
            </p>
          </article>
        </div>

        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6">
            <h2 className="text-xl font-black text-emerald-950">
              {dict.contact.orderHelpTitle}
            </h2>
            <p className="mt-2 text-sm leading-6 text-stone-700">
              {dict.contact.orderHelpBody}
            </p>
            <Link
              href="/orders"
              className="mt-5 inline-flex items-center rounded-xl bg-emerald-900 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-950"
            >
              {dict.nav.myOrders} →
            </Link>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2 text-amber-800">
              <Store className="h-5 w-5" aria-hidden="true" />
              <h2 className="text-xl font-black text-emerald-950">
                {dict.contact.bulkTitle}
              </h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-stone-700">
              {dict.contact.bulkBody}
            </p>
            <Link
              href="/partner-register"
              className="mt-5 inline-flex items-center rounded-xl border border-emerald-800 px-5 py-3 text-sm font-bold text-emerald-900 hover:bg-emerald-50"
            >
              {dict.contact.partnerCta} →
            </Link>
          </div>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
