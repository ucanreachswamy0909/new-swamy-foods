"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, Mail, Sparkles } from "lucide-react";
import { useLanguage } from "@/components/i18n/LanguageProvider";

const FAQ_ITEMS = [
  {
    q: "What is Madugula Halwa?",
    a: "Madugula Halwa is a traditional sweet from Madugula in Andhra Pradesh, prized for its glossy deep-amber finish, rich wheat-milk texture, pure desi ghee aroma, and roasted dry fruits.",
  },
  {
    q: "What varieties are available at SWAMY FOODS?",
    a: "We offer Normal Halwa, Kaju Halwa, Badam Halwa, Mixed Dry Fruits Halwa, Organic Bellam (Jaggery) Halwa, and festive Gift Box assortments subject to daily fresh batch availability.",
  },
  {
    q: "What pack weights can I order?",
    a: "Pack weights are clearly displayed on every product card and in the Custom Gift Box Builder (including 250 g, 500 g, 1 kg, and bulk 2 kg / 5 kg assortments depending on the variety).",
  },
  {
    q: "What packaging options do you provide?",
    a: "Every order is sealed in hygienic food-grade standard packaging for transit safety. You can also select our Festive Gift Box option for celebrations, weddings, and family gifting.",
  },
  {
    q: "How is shipping calculated and dispatched?",
    a: "Orders are dispatched directly from Madugula (PIN 531027). Shipping charges are calculated transparently at checkout using live weight-based Shiprocket courier rates for your exact delivery PIN code.",
  },
  {
    q: "Which payment methods are accepted?",
    a: "All online payments are processed securely through Razorpay, supporting UPI, Debit Cards, Credit Cards, and NetBanking with server-side payment verification.",
  },
  {
    q: "How can I track my order?",
    a: "Once your order is confirmed and dispatched, visit the My Orders page in your account to view live order status, shipment updates, and tracking details.",
  },
  {
    q: "Can I cancel my order?",
    a: "Orders can be cancelled before dispatch from the My Orders section or by reaching our customer support on WhatsApp (+91 83282 84650). Once dispatched with the courier, cancellations are not possible.",
  },
  {
    q: "What is your refund policy?",
    a: "Approved refunds for eligible pre-dispatch cancellations or verified issues are processed back to your original payment method through Razorpay and typically settle within 5–7 business days.",
  },
];

export default function HomepageFaqAndNewsletter() {
  const { locale } = useLanguage();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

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
          source: "homepage_section",
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) {
        setStatusError(
          json?.error ||
            "Could not save your subscription right now. Please try again."
        );
      } else {
        setStatusMessage(
          json.message ||
            "Thank you for subscribing to SWAMY FOODS fresh batch & festive box updates."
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
    <section
      id="faq"
      className="border-t border-[#ebd8b0] bg-[#fffaf0] py-10 sm:py-12 dark:border-[#1e4031] dark:bg-[#071711]"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:items-start">
          {/* SECTION 13 — FREQUENTLY ASKED QUESTIONS */}
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#b45309] dark:text-[#f4bd45]">
              Helpful Information
            </p>
            <h2 className="swamy-serif mt-1.5 text-2xl font-black tracking-tight text-[#064531] sm:text-3xl dark:text-[#fff3dc]">
              Frequently Asked Questions
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-[#5c4632] dark:text-[#c5d7cd]">
              Clear answers about varieties, pack weights, gift boxes, shipping,
              payments, cancellations, and refunds.
            </p>

            <div className="mt-5 divide-y divide-[#ebd7ae] rounded-2xl border border-[#e7d3a7] bg-white shadow-sm dark:divide-[#1e4031] dark:border-[#244e3c] dark:bg-[#0e261d]">
              {FAQ_ITEMS.map((item, index) => {
                const isOpen = openIndex === index;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenIndex(isOpen ? null : index)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition hover:bg-[#fff9ec] dark:hover:bg-[#133226]"
                    >
                      <span className="text-sm font-extrabold text-[#064531] dark:text-[#fff3dc]">
                        {item.q}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#b45309] transition-transform duration-200 dark:text-[#f4bd45] ${
                          isOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm leading-6 text-[#55402d] dark:text-[#c7d9ce]">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-4">
              <Link
                href="/faq"
                className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#064531] underline decoration-[#cfa53d] underline-offset-4 hover:text-[#b45309] dark:text-[#f4bd45]"
              >
                Read Complete FAQ &amp; Store Policies →
              </Link>
            </div>
          </div>

          {/* SECTION 14 — NEWSLETTER */}
          <div
            id="newsletter"
            className="rounded-3xl border-2 border-[#d4a846] bg-gradient-to-br from-[#053122] via-[#074430] to-[#042419] p-6 text-[#fff9ed] shadow-xl sm:p-8 lg:sticky lg:top-24"
          >
            <p className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.22em] text-[#f4bd45]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Fresh Batch &amp; Festival Alerts
            </p>
            <h2 className="swamy-serif mt-2 text-2xl font-black text-white sm:text-3xl">
              Stay Connected with SWAMY FOODS
            </h2>
            <p className="mt-2.5 text-sm leading-6 text-emerald-100/90">
              Subscribe for genuine seasonal announcements, Sankranti &amp; Diwali
              festive gift box openings, and eligible customer offers straight
              from our Madugula kitchen.
            </p>

            <form
              onSubmit={handleNewsletterSubmit}
              className="mt-5 flex flex-col gap-3"
              noValidate
            >
              <label htmlFor="home-newsletter-email" className="sr-only">
                Email address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#f4bd45]"
                  aria-hidden="true"
                />
                <input
                  id="home-newsletter-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email address"
                  autoComplete="email"
                  className="min-h-12 w-full rounded-xl border border-emerald-600/60 bg-[#05261b] pl-10 pr-4 text-sm text-white placeholder:text-emerald-200/65 focus:border-[#f4bd45] focus:outline-none focus:ring-2 focus:ring-[#f4bd45]/40"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !email.trim()}
                className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#f4bd45] to-[#e59819] px-6 text-sm font-black text-[#1a1004] shadow-lg transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {submitting ? "Subscribing..." : "Subscribe →"}
              </button>
            </form>

            {statusMessage && (
              <p
                role="status"
                className="mt-3 flex items-center gap-2 text-xs font-bold text-emerald-200"
              >
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[#f4bd45]"
                  aria-hidden="true"
                />
                <span>{statusMessage}</span>
              </p>
            )}

            {statusError && (
              <p role="alert" className="mt-3 text-xs font-bold text-rose-300">
                {statusError}
              </p>
            )}

            <p className="mt-4 border-t border-white/15 pt-4 text-[11px] leading-5 text-emerald-100/75">
              Zero spam. Only authentic SWAMY FOODS Madugula Halwa batch updates
              and festive announcements.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
