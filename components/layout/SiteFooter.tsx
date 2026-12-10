"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import ThemeToggle from "@/components/theme/ThemeToggle";
import { useLanguage } from "@/components/i18n/LanguageProvider";

const WHATSAPP_URL =
  "https://wa.me/918328284650?text=" +
  encodeURIComponent(
    "Hello Swamy Foods! I would like to know more about Madugula Halwa."
  );

export default function SiteFooter({
  hideNewsletter = false,
}: {
  hideNewsletter?: boolean;
} = {}) {
  const { dict, locale } = useLanguage();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState("");

  async function handleNewsletterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = email.trim();
    if (!cleaned || submitting) return;

    setSubmitting(true);
    setStatusMessage("");
    setStatusError("");

    try {
      const response = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleaned,
          locale,
          source: "footer",
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) {
        setStatusError(
          json?.error || "Could not save your subscription. Please try again."
        );
      } else {
        setStatusMessage(
          json.message ||
            "Thank you for subscribing to fresh Madugula Halwa updates and festive offers."
        );
        setEmail("");
      }
    } catch {
      setStatusError("Network issue while subscribing. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <footer className="mt-auto border-t-4 border-amber-400 bg-emerald-950 text-amber-50 dark:border-[#f4bd45] dark:bg-[#04110c]">
      {/* NEWSLETTER BAND */}
      {!hideNewsletter && (
        <div className="border-b border-emerald-800/80 bg-[#06291d] dark:border-[#1c3d2e] dark:bg-[#081b14]">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-8 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.22em] text-amber-300">
              Fresh Batch Alerts &amp; Festive Collections
            </p>
            <h2 className="swamy-serif mt-1.5 text-2xl font-bold text-white sm:text-3xl">
              Join the SWAMY FOODS Family
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-emerald-100/85">
              Receive genuine updates on seasonal Madugula Halwa batches, Sankranti
              &amp; Diwali gift boxes, and welcome offers. No spam, ever.
            </p>
          </div>

          <div className="w-full max-w-md">
            <form
              onSubmit={handleNewsletterSubmit}
              className="flex flex-col gap-2.5 sm:flex-row"
              noValidate
            >
              <label htmlFor="sf-newsletter-email" className="sr-only">
                Email address
              </label>
              <div className="relative flex-1">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-300/80"
                  aria-hidden="true"
                />
                <input
                  id="sf-newsletter-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email address"
                  autoComplete="email"
                  className="min-h-12 w-full rounded-xl border border-emerald-700 bg-emerald-950/90 pl-10 pr-4 text-sm text-white placeholder:text-emerald-200/60 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40 dark:border-[#25513e] dark:bg-[#06150f]"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !email.trim()}
                className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-[#f4bd45] px-6 py-3 text-sm font-extrabold text-[#1d1106] transition hover:bg-[#ffd166] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? "Subscribing..." : "Subscribe"}
              </button>
            </form>

            {statusMessage && (
              <p
                role="status"
                className="mt-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-200"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>{statusMessage}</span>
              </p>
            )}

            {statusError && (
              <p
                role="alert"
                className="mt-2.5 text-xs font-semibold text-rose-300"
              >
                {statusError}
              </p>
            )}
          </div>
        </div>
      </div>
      )}

      {/* MAIN FOOTER COLUMNS */}
      <div className="mx-auto max-w-7xl px-4 pb-20 pt-12 pr-14 sm:px-6 sm:pb-12 sm:pr-16 lg:pr-6">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">
              {dict.common.brandFull}
            </p>
            <h2 className="mt-2 font-serif text-2xl font-black text-white">
              {dict.common.brandName}
            </h2>
            <p className="mt-3 text-sm leading-6 text-emerald-100/90">
              {dict.footer.aboutCopy}
            </p>
            <div className="mt-4">
              <ThemeToggle variant="bar" />
            </div>
          </div>

          <div>
            <h3 className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">
              {dict.footer.quickLinks}
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <Link href="/" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.home}
                </Link>
              </li>
              <li>
                <Link href="/shop" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.shopHalwa}
                </Link>
              </li>
              <li>
                <Link href="/orders" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.myOrders}
                </Link>
              </li>
              <li>
                <Link href="/account" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.myAccount}
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">
              {dict.footer.customerCare}
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <Link href="/contact" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.contact}
                </Link>
              </li>
              <li>
                <Link href="/faq" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.faq}
                </Link>
              </li>
              <li>
                <Link href="/privacy-policy" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.privacy}
                </Link>
              </li>
              <li>
                <Link href="/login" className="text-emerald-100 hover:text-amber-300">
                  {dict.nav.login}
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-4">
            <h3 className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">
              {dict.footer.contactHeading}
            </h3>
            <div className="space-y-2.5 text-sm text-emerald-100/90">
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 hover:text-amber-300"
              >
                <MessageCircle className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                <span>{dict.common.whatsapp}: +91 83282 84650</span>
              </a>
              <a
                href="tel:+918499899868"
                className="flex items-center gap-2 hover:text-amber-300"
              >
                <Phone className="h-4 w-4 text-amber-300" aria-hidden="true" />
                <span>{dict.common.phone}: +91 84998 99868</span>
              </a>
              <p className="flex items-start gap-2 text-xs leading-5 text-emerald-200/80">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>{dict.contact.originAddress}</span>
              </p>
            </div>

            <div className="pt-2">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                {dict.footer.languageHeading}
              </p>
              <LanguageSelector variant="footer" />
            </div>
          </div>
        </div>

        <div className="mt-10 border-t border-emerald-800/80 pt-6 text-center text-xs text-emerald-200/80 dark:border-[#1c3d2e]">
          {dict.footer.copyright}
        </div>
      </div>
    </footer>
  );
}
