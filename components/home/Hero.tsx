
import Link from "next/link";

const WHATSAPP_URL =
  "https://wa.me/918328284650?text=" +
  encodeURIComponent("నమస్కారం! నాకు మాడుగుల హల్వా ఆర్డర్ చేయాలి.");

export default function Hero() {
  return (
    <section className="relative isolate overflow-hidden bg-[#063b2d] text-white">
      {/* Decorative background */}
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -left-24 top-10 h-72 w-72 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="absolute right-0 top-0 h-96 w-96 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="absolute inset-0 opacity-[0.08] [background-image:radial-gradient(#facc15_1px,transparent_1px)] [background-size:24px_24px]" />
      </div>

      <div className="mx-auto grid max-w-7xl items-center gap-8 px-5 py-12 sm:px-8 sm:py-16 lg:grid-cols-2 lg:gap-12 lg:px-10 lg:py-20">
        {/* LEFT: BRAND MESSAGE */}
        <div className="relative z-10">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-white/5 px-4 py-2 text-xs font-bold tracking-wide text-amber-200 sm:text-sm">
            <span aria-hidden="true">✦</span>
            మన సంప్రదాయం · మన మాడుగుల హల్వా
          </div>

          <p className="mb-3 text-sm font-bold uppercase tracking-[0.2em] text-emerald-200">
            SWAMY FOODS PRESENTS
          </p>

          <h1 className="max-w-2xl text-4xl font-black leading-tight tracking-tight sm:text-5xl lg:text-6xl">
            మాడుగుల హల్వా
            <span className="mt-2 block text-amber-300">
              అసలైన రుచి!
            </span>
          </h1>

          <p className="mt-5 max-w-xl text-lg font-semibold leading-8 text-white sm:text-xl">
            సంప్రదాయ రుచిని మీ ఇంటికి తీసుకెళ్లండి.
          </p>

          <p className="mt-2 max-w-xl text-sm leading-7 text-emerald-100 sm:text-base">
            మీ కుటుంబ వేడుకలకు, ఆత్మీయుల బహుమతులకు మాడుగుల హల్వా.
            మీకు నచ్చిన వెరైటీ, బరువు ఎంచుకుని ఆన్‌లైన్‌లో ఆర్డర్ చేయండి.
          </p>

          {/* SHOPPING BUTTONS */}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link
              href="/shop"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-amber-400 px-7 py-3.5 text-base font-extrabold text-emerald-950 shadow-lg shadow-amber-950/20 transition hover:-translate-y-0.5 hover:bg-amber-300"
            >
              హల్వా కొనండి
              <span aria-hidden="true">→</span>
            </Link>

            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-emerald-200/50 bg-white/5 px-7 py-3.5 text-base font-bold text-white transition hover:bg-white/10"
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

          {/* QUICK BENEFITS */}
          <div className="mt-8 flex flex-wrap gap-x-5 gap-y-3 text-xs font-semibold text-emerald-100 sm:text-sm">
            <span className="inline-flex items-center gap-2">
              <span className="text-amber-300">✓</span>
              సంప్రదాయ మిఠాయి
            </span>

            <span className="inline-flex items-center gap-2">
              <span className="text-amber-300">✓</span>
              గిఫ్ట్ ప్యాకింగ్ ఎంపికలు
            </span>

            <span className="inline-flex items-center gap-2">
              <span className="text-amber-300">✓</span>
              సురక్షిత ఆర్డర్ ప్రక్రియ
            </span>
          </div>
        </div>

        {/* RIGHT: MASCOT IMAGE */}
        <div className="relative mx-auto w-full max-w-lg">
          <div className="absolute inset-5 rounded-[2.5rem] border border-amber-300/40 rotate-3" />

          <div className="relative overflow-hidden rounded-[2rem] border border-amber-300/40 bg-gradient-to-br from-amber-200 via-amber-400 to-orange-600 p-5 shadow-2xl shadow-black/20 sm:p-8">
            <div className="absolute right-4 top-4 rounded-full border border-white/50 bg-white/90 px-3 py-1.5 text-xs font-extrabold text-emerald-950 shadow">
              SWAMY FOODS
            </div>

            <div className="relative mx-auto flex min-h-[300px] items-end justify-center sm:min-h-[380px]">
              <img
                src="/swamy-halva-mascot.png"
                alt="మాడుగుల హల్వా ప్లేట్ పట్టుకున్న Swamy Foods AI మాస్కట్"
                className="relative z-10 max-h-[380px] w-full object-contain drop-shadow-xl sm:max-h-[440px]"
              />

              <div className="absolute bottom-3 left-1/2 z-20 w-max max-w-[90%] -translate-x-1/2 rounded-2xl border border-amber-200 bg-[#fffdf5] px-4 py-3 text-center shadow-xl">
                <p className="text-[10px] font-extrabold tracking-[0.18em] text-amber-700">
                  SWAMY FOODS
                </p>

                <p className="mt-1 text-sm font-black text-emerald-950 sm:text-base">
                  ప్రేమతో అందించే సంప్రదాయ రుచి
                </p>
              </div>
            </div>
          </div>

          <div className="absolute -bottom-5 -left-2 z-20 rounded-2xl border border-amber-200/70 bg-[#fffdf5] px-4 py-3 text-emerald-950 shadow-xl sm:-left-5">
            <p className="text-xs font-bold text-stone-500">
              మీ కుటుంబ వేడుకలకు
            </p>
            <p className="mt-1 text-sm font-black">
              మధురమైన బహుమతి 🎁
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
