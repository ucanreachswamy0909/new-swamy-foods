
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const WHATSAPP_URL =
  "https://wa.me/918328284650?text=" +
  encodeURIComponent("నమస్కారం! నాకు మాడుగుల హల్వా ఆర్డర్ చేయాలి.");

const slides = [
  {
    eyebrow: "SWAMY FOODS PRESENTS",
    title: "మాడుగుల హల్వా",
    highlight: "అసలైన సంప్రదాయ రుచి!",
    subtitle:
      "మన ఆంధ్రప్రదేశ్ ప్రత్యేకమైన మధురమైన రుచిని మీ కుటుంబంతో పంచుకోండి.",
    english: "Authentic Madugula Halwa · A Taste of Tradition",
    button: "హల్వా కొనండి",
    bg: "from-[#063b2d] via-[#07533b] to-[#123b2a]",
  },
  {
    eyebrow: "GIFT SOMETHING SWEET",
    title: "ప్రేమతో పంచే",
    highlight: "మధురమైన బహుమతి!",
    subtitle:
      "పండుగలకు, పుట్టినరోజులకు, కుటుంబ వేడుకలకు గిఫ్ట్ ప్యాకింగ్ ఎంపికలను చూడండి.",
    english: "Traditional Sweets for Special Moments",
    button: "గిఫ్ట్ ఎంపికలు చూడండి",
    bg: "from-[#3b160e] via-[#78350f] to-[#9a3412]",
  },
  {
    eyebrow: "YOUR FAVOURITE HALWA",
    title: "మీకు నచ్చిన",
    highlight: "హల్వా ఎంచుకోండి!",
    subtitle:
      "నార్మల్, కాజు, బాదం, మిక్స్‌డ్ డ్రై ఫ్రూట్స్, ఆర్గానిక్ బెల్లం హల్వా వెరైటీలను చూడండి.",
    english: "Explore Our Halwa Varieties and Pack Sizes",
    button: "వెరైటీలు చూడండి",
    bg: "from-[#142c23] via-[#365314] to-[#854d0e]",
  },
];

export default function HeroSlider() {
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrent((prev) => (prev + 1) % slides.length);
    }, 6000);

    return () => window.clearInterval(timer);
  }, []);

  const slide = slides[current];

  return (
    <section
      className={`relative isolate overflow-hidden bg-gradient-to-br ${slide.bg} text-white transition-colors duration-700`}
    >
      {/* Decorative background */}
      <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute -left-20 top-10 h-72 w-72 rounded-full bg-emerald-300/10 blur-3xl" />
        <div className="absolute right-0 top-0 h-96 w-96 rounded-full bg-amber-300/10 blur-3xl" />

        <div className="absolute inset-0 opacity-[0.07] [background-image:radial-gradient(#facc15_1px,transparent_1px)] [background-size:24px_24px]" />
      </div>

      <div className="mx-auto grid max-w-7xl items-center gap-8 px-5 py-10 sm:px-8 sm:py-14 lg:grid-cols-2 lg:gap-12 lg:px-10 lg:py-16">
        {/* LEFT SIDE: CONTENT */}
        <div key={current} className="animate-[swamyHeroEnter_700ms_ease-out_both]">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-white/5 px-4 py-2 text-xs font-bold tracking-wider text-amber-200 sm:text-sm">
            <span aria-hidden="true">✦</span>
            {slide.eyebrow}
          </p>

          <h1 className="text-4xl font-black leading-tight tracking-tight sm:text-5xl lg:text-6xl">
            {slide.title}
            <span className="mt-2 block text-amber-300">
              {slide.highlight}
            </span>
          </h1>

          <p className="mt-5 max-w-xl text-base font-semibold leading-8 text-white sm:text-lg">
            {slide.subtitle}
          </p>

          <p className="mt-3 text-sm font-medium leading-6 text-emerald-100">
            {slide.english}
          </p>

          {/* ACTION BUTTONS */}
          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link
              href="/shop"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-amber-400 px-7 py-3.5 text-base font-extrabold text-emerald-950 shadow-lg transition hover:-translate-y-0.5 hover:bg-amber-300"
            >
              {slide.button}
              <span aria-hidden="true">→</span>
            </Link>

            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-white/40 bg-white/5 px-6 py-3.5 text-sm font-bold text-white transition hover:bg-white/10 sm:text-base"
            >
              <svg
                width="21"
                height="21"
                viewBox="0 0 32 32"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M16.02 3A12.88 12.88 0 0 0 4.94 22.45L3.2 28.8l6.5-1.7A12.9 12.9 0 1 0 16.02 3Zm0 23.45a10.5 10.5 0 0 1-5.35-1.46l-.38-.23-3.86 1.01 1.03-3.76-.25-.39a10.52 10.52 0 1 1 8.81 4.83Zm5.77-7.88c-.32-.16-1.9-.94-2.2-1.05-.3-.11-.51-.16-.73.16-.21.32-.83 1.05-1.02 1.27-.19.21-.38.24-.7.08-.32-.16-1.36-.5-2.58-1.6-.95-.85-1.6-1.9-1.79-2.22-.19-.32-.02-.5.14-.66.14-.14.32-.38.48-.56.16-.19.21-.32.32-.54.11-.21.05-.4-.03-.56-.08-.16-.73-1.75-1-2.39-.26-.63-.53-.54-.73-.55h-.62c-.22 0-.57.08-.86.4-.3.32-1.13 1.1-1.13 2.68s1.16 3.11 1.32 3.33c.16.21 2.28 3.48 5.53 4.88.77.33 1.37.53 1.84.68.77.24 1.47.2 2.02.12.62-.1 1.9-.78 2.17-1.53.27-.75.27-1.4.19-1.53-.08-.14-.3-.22-.62-.38Z" />
              </svg>
              WhatsAppలో అడగండి
            </a>
          </div>

          {/* BENEFITS */}
          <div className="mt-7 flex flex-wrap gap-x-5 gap-y-3 text-xs font-semibold text-emerald-100 sm:text-sm">
            <span>✓ సంప్రదాయ మిఠాయి</span>
            <span>✓ గిఫ్ట్ ప్యాకింగ్ ఎంపికలు</span>
            <span>✓ సులభమైన ఆర్డర్</span>
          </div>

          {/* SLIDE INDICATORS */}
          <div className="mt-8 flex items-center gap-3">
            {slides.map((item, index) => (
              <button
                key={item.eyebrow}
                type="button"
                onClick={() => setCurrent(index)}
                aria-label={`స్లైడ్ ${index + 1} చూడండి`}
                aria-current={current === index ? "true" : undefined}
                className={`h-2.5 rounded-full transition-all duration-300 ${
                  current === index
                    ? "w-9 bg-amber-300"
                    : "w-2.5 bg-white/40 hover:bg-white/70"
                }`}
              />
            ))}

            <span className="ml-2 text-xs font-bold text-white/70">
              0{current + 1} / 0{slides.length}
            </span>
          </div>
        </div>

        {/* RIGHT SIDE: MASCOT IMAGE */}
        <div className="relative mx-auto w-full max-w-lg">
          <div className="absolute inset-4 rotate-3 rounded-[2rem] border border-amber-300/50 sm:inset-6" />

          <div className="relative overflow-hidden rounded-[2rem] border border-amber-200/50 bg-gradient-to-br from-amber-200 via-amber-400 to-orange-600 p-4 shadow-2xl shadow-black/20 sm:p-7">
            <div className="absolute right-4 top-4 z-20 rounded-full border border-white/60 bg-white/90 px-3 py-2 text-xs font-black text-emerald-950 shadow">
              SWAMY FOODS
            </div>

            <div className="relative flex min-h-[280px] items-end justify-center sm:min-h-[390px]">
              <img
                src="/swamy-halva-mascot.png"
                alt="మాడుగుల హల్వా ప్లేట్ పట్టుకున్న Swamy Foods మాస్కట్"
                className="relative z-10 max-h-[340px] w-full object-contain drop-shadow-xl sm:max-h-[430px]"
              />

              <div className="absolute bottom-2 left-1/2 z-20 w-max max-w-[90%] -translate-x-1/2 rounded-2xl border border-amber-200 bg-[#fffdf5] px-3 py-2.5 text-center shadow-xl sm:px-5 sm:py-3">
                <p className="text-[10px] font-extrabold tracking-widest text-amber-700">
                  SWAMY FOODS
                </p>
                <p className="mt-1 text-xs font-black text-emerald-950 sm:text-base">
                  మధురమైన రుచి · ఆత్మీయమైన బహుమతి
                </p>
              </div>
            </div>
          </div>

          <div className="absolute -bottom-4 -left-1 z-20 rounded-2xl border border-amber-200 bg-[#fffdf5] px-4 py-3 text-emerald-950 shadow-xl sm:-left-5">
            <p className="text-xs font-bold text-stone-500">
              మీ ఆత్మీయుల కోసం
            </p>
            <p className="mt-1 text-sm font-black">
              మధురమైన బహుమతి 🎁
            </p>
          </div>
        </div>
      </div>

      <style jsx global>{`
        @keyframes swamyHeroEnter {
          from {
            opacity: 0;
            transform: translateY(12px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .animate-\\[swamyHeroEnter_700ms_ease-out_both\\] {
            animation: none !important;
          }
        }
      `}</style>
    </section>
  );
}
