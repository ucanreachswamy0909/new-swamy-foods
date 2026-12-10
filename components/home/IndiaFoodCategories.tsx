"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock, UtensilsCrossed } from "lucide-react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { Locale } from "@/lib/i18n";

type LocalizedCategoryText = Record<
  Locale,
  {
    name: string;
    subtitle: string;
    location: string;
    description: string;
  }
>;

type FoodCategoryEntry = {
  id: string;
  imageUrl: string;
  status: "live" | "coming";
  text: LocalizedCategoryText;
};

const foodCategories: FoodCategoryEntry[] = [
  {
    id: "madugula-halwa",
    imageUrl: "/madugula-halwa-original.png",
    status: "live",
    text: {
      en: {
        name: "Madugula Halwa",
        subtitle: "Our signature Andhra sweet",
        location: "Madugula · Andhra Pradesh",
        description: "Traditional taste from Andhra Pradesh.",
      },
      te: {
        name: "మాడుగుల హల్వా",
        subtitle: "మా ప్రత్యేక ఆంధ్ర తీపి వంటకం",
        location: "మాడుగుల · ఆంధ్రప్రదేశ్",
        description: "ఆంధ్రప్రదేశ్ నుండి అసలైన సంప్రదాయ రుచి.",
      },
      hi: {
        name: "माडुगुला हलवा",
        subtitle: "हमारी विशेष आंध्र मिठाई",
        location: "माडुगुला · आंध्र प्रदेश",
        description: "आंध्र प्रदेश का प्रामाणिक पारंपरिक स्वाद।",
      },
    },
  },
  {
    id: "indian-sweets",
    imageUrl: "/images/heritage/indian-traditional-sweets.webp",
    status: "coming",
    text: {
      en: {
        name: "Indian Traditional Sweets",
        subtitle: "Famous sweets from every state",
        location: "Across India",
        description: "Regional sweets and traditional mithai.",
      },
      te: {
        name: "భారతీయ సంప్రదాయ స్వీట్లు",
        subtitle: "ప్రతి రాష్ట్రం నుండి ప్రసిద్ధ స్వీట్లు",
        location: "భారతదేశం అంతటా",
        description: "ప్రాంతీయ స్వీట్లు మరియు సంప్రదాయ మిఠాయిలు.",
      },
      hi: {
        name: "भारतीय पारंपरिक मिठाइयाँ",
        subtitle: "हर राज्य की प्रसिद्ध मिठाइयाँ",
        location: "पूरे भारत से",
        description: "क्षेत्रीय मिठाइयाँ और पारंपरिक मिठाई।",
      },
    },
  },
  {
    id: "snacks",
    imageUrl: "/images/heritage/snacks-and-savouries.webp",
    status: "coming",
    text: {
      en: {
        name: "Snacks & Savories",
        subtitle: "Traditional Indian snacks",
        location: "Across India",
        description: "Namkeen, mixtures, murukku and more.",
      },
      te: {
        name: "స్నాక్స్ & కారం వంటకాలు",
        subtitle: "సంప్రదాయ భారతీయ తినుబండారాలు",
        location: "భారతదేశం అంతటా",
        description: "నమ్కీన్, మిక్స్చర్, మురుకులు మరియు మరిన్ని.",
      },
      hi: {
        name: "स्नैक्स और नमकीन",
        subtitle: "पारंपरिक भारतीय स्नैक्स",
        location: "पूरे भारत से",
        description: "नमकीन, मिक्चर, मुरुक्कु और भी बहुत कुछ।",
      },
    },
  },
  {
    id: "dry-fruits",
    imageUrl: "/images/heritage/premium-dry-fruits.webp",
    status: "coming",
    text: {
      en: {
        name: "Premium Dry Fruits",
        subtitle: "Nuts, dates and natural fruits",
        location: "Across India",
        description: "Premium nuts and carefully sourced dry fruits.",
      },
      te: {
        name: "ప్రీమియం డ్రై ఫ్రూట్స్",
        subtitle: "జీడిపప్పు, బాదం, ఖర్జూరాలు",
        location: "భారతదేశం అంతటా",
        description: "జాగ్రత్తగా ఎంపిక చేసిన నాణ్యమైన డ్రై ఫ్రూట్స్.",
      },
      hi: {
        name: "प्रीमियम ड्राई फ्रूट्स",
        subtitle: "मेवे, खजूर और प्राकृतिक फल",
        location: "पूरे भारत से",
        description: "उत्कृष्ट मेवे और चुनिंदा ड्राई फ्रूट्स।",
      },
    },
  },
  {
    id: "village-pulses",
    imageUrl: "/images/heritage/rare-village-pulses.webp",
    status: "coming",
    text: {
      en: {
        name: "Rare Village Pulses",
        subtitle: "Traditional village legumes",
        location: "Indian Villages",
        description: "Ulavalu, bobbarlu and native pulse varieties.",
      },
      te: {
        name: "అరుదైన గ్రామీణ పప్పుధాన్యాలు",
        subtitle: "సంప్రదాయ దేశీ పప్పులు",
        location: "భారతీయ గ్రామాలు",
        description: "ఉలవలు, బొబ్బర్లు మరియు దేశవాళీ పప్పు రకాలు.",
      },
      hi: {
        name: "दुर्लभ ग्रामीण दालें",
        subtitle: "पारंपरिक देसी दालें और फलियाँ",
        location: "भारतीय गाँव",
        description: "कुल्थी, लोबिया और देसी दालों की किस्में।",
      },
    },
  },
  {
    id: "andhra-pickles",
    imageUrl: "/images/heritage/andhra-pickles.webp",
    status: "coming",
    text: {
      en: {
        name: "Andhra Pickles",
        subtitle: "Authentic homemade pachallu",
        location: "Andhra Pradesh",
        description: "Avakaya, gongura, usirikaya and more.",
      },
      te: {
        name: "ఆంధ్ర ఊరగాయలు (పచ్చళ్లు)",
        subtitle: "అసలైన ఇంటి వంట పచ్చళ్లు",
        location: "ఆంధ్రప్రదేశ్",
        description: "ఆవకాయ, గోంగూర, ఉసిరికాయ మరియు మరిన్ని.",
      },
      hi: {
        name: "आंध्र अचार (पचल्लु)",
        subtitle: "असली घर का बना अचार",
        location: "आंध्र प्रदेश",
        description: "आवकाया, गोंगुरा, आंवला और अन्य पारंपरिक अचार।",
      },
    },
  },
  {
    id: "regional-pickles",
    imageUrl: "/images/heritage/indian-regional-pickles.webp",
    status: "coming",
    text: {
      en: {
        name: "Indian Regional Pickles",
        subtitle: "Pickles from different states",
        location: "Across India",
        description: "Unique regional pickle varieties.",
      },
      te: {
        name: "భారతీయ ప్రాంతీయ ఊరగాయలు",
        subtitle: "వివిధ రాష్ట్రాల ప్రత్యేక పచ్చళ్లు",
        location: "భారతదేశం అంతటా",
        description: "విభిన్న ప్రాంతీయ ఊరగాయల రుచులు.",
      },
      hi: {
        name: "भारतीय क्षेत्रीय अचार",
        subtitle: "विभिन्न राज्यों के अचार",
        location: "पूरे भारत से",
        description: "अनोखे क्षेत्रीय अचार की किस्में।",
      },
    },
  },
  {
    id: "spices",
    imageUrl: "/images/heritage/spices-and-masalas.webp",
    status: "coming",
    text: {
      en: {
        name: "Spices & Masalas",
        subtitle: "Traditional spice collections",
        location: "Across India",
        description: "Regional masalas and authentic spice powders.",
      },
      te: {
        name: "మసాలాలు & సుగంధ ద్రవ్యాలు",
        subtitle: "సంప్రదాయ మసాలా దినుసులు",
        location: "భారతదేశం అంతటా",
        description: "ప్రాంతీయ మసాలాలు మరియు స్వచ్ఛమైన పొడులు.",
      },
      hi: {
        name: "मसाले और मसाला पाउडर",
        subtitle: "पारंपरिक मसाला संग्रह",
        location: "पूरे भारत से",
        description: "क्षेत्रीय मसाले और शुद्ध मसाला पाउडर।",
      },
    },
  },
  {
    id: "millets",
    imageUrl: "/images/heritage/millets-and-traditional-grains.webp",
    status: "coming",
    text: {
      en: {
        name: "Millets & Traditional Grains",
        subtitle: "Native grains and millets",
        location: "Indian Villages",
        description: "Ragi, jowar, korra and traditional grains.",
      },
      te: {
        name: "చిరుధాన్యాలు & సంప్రదాయ ధాన్యాలు",
        subtitle: "దేశీ చిరుధాన్యాలు",
        location: "భారతీయ గ్రామాలు",
        description: "రాగులు, జొన్నలు, కొర్రలు మరియు సంప్రదాయ ధాన్యాలు.",
      },
      hi: {
        name: "मोटे अनाज और पारंपरिक धान्य",
        subtitle: "देसी बाजरा, रागी और अनाज",
        location: "भारतीय गाँव",
        description: "रागी, ज्वार, कंगनी और पारंपरिक अनाज।",
      },
    },
  },
  {
    id: "forest-foods",
    imageUrl: "/images/heritage/forest-and-tribal-foods.webp",
    status: "coming",
    text: {
      en: {
        name: "Forest & Tribal Foods",
        subtitle: "Special regional food products",
        location: "Selected Regions",
        description: "Naturally sourced regional food products.",
      },
      te: {
        name: "అటవీ & గిరిజన ఉత్పత్తులు",
        subtitle: "సహజ ప్రాంతీయ ఆహార ఉత్పత్తులు",
        location: "ఎంపిక చేసిన ప్రాంతాలు",
        description: "సహజ సిద్ధంగా సేకరించిన నాణ్యమైన ఉత్పత్తులు.",
      },
      hi: {
        name: "वन एवं आदिवासी उत्पाद",
        subtitle: "विशेष क्षेत्रीय प्राकृतिक खाद्य",
        location: "चयनित क्षेत्र",
        description: "प्राकृतिक रूप से प्राप्त क्षेत्रीय उत्पाद।",
      },
    },
  },
  {
    id: "traditional-rice",
    imageUrl: "/images/heritage/traditional-rice.webp",
    status: "coming",
    text: {
      en: {
        name: "Traditional Rice",
        subtitle: "Native rice varieties",
        location: "Across India",
        description: "Traditional and regional rice varieties.",
      },
      te: {
        name: "సంప్రదాయ బియ్యం రకాలు",
        subtitle: "దేశీ వరి ధాన్యం రకాలు",
        location: "భారతదేశం అంతటా",
        description: "సంప్రదాయ మరియు ప్రాంతీయ బియ్యం రకాలు.",
      },
      hi: {
        name: "पारंपरिक चावल",
        subtitle: "देसी चावल की किस्में",
        location: "पूरे भारत से",
        description: "पारंपरिक और क्षेत्रीय चावल की किस्में।",
      },
    },
  },
  {
    id: "papad",
    imageUrl: "/images/heritage/papad-and-vadiyalu.webp",
    status: "coming",
    text: {
      en: {
        name: "Papad & Vadiyalu",
        subtitle: "Traditional homemade fryums",
        location: "Across India",
        description: "Appadalu, vadiyalu and regional varieties.",
      },
      te: {
        name: "అప్పడాలు & వడియాలు",
        subtitle: "సంప్రదాయ ఇంటి వంట వడియాలు",
        location: "భారతదేశం అంతటా",
        description: "అప్పడాలు, వడియాలు మరియు ప్రాంతీయ రకాలు.",
      },
      hi: {
        name: "पापड़ और वडियालु",
        subtitle: "पारंपरिक घर के बने पापड़",
        location: "पूरे भारत से",
        description: "अप्पडालु, वडियालु और क्षेत्रीय किस्में।",
      },
    },
  },
  {
    id: "podi",
    imageUrl: "/images/heritage/traditional-podi.webp",
    status: "coming",
    text: {
      en: {
        name: "Traditional Podi",
        subtitle: "Village-style podi collections",
        location: "South India",
        description: "Kandi podi, nuvvula podi and more.",
      },
      te: {
        name: "సంప్రదాయ కారప్పొడులు",
        subtitle: "పల్లెటూరి శైలి పొడులు",
        location: "దక్షిణ భారతదేశం",
        description: "కంది పొడి, నువ్వుల పొడి మరియు మరిన్ని.",
      },
      hi: {
        name: "पारंपरिक पोडी (चटनी पाउडर)",
        subtitle: "गाँव-शैली पोडी संग्रह",
        location: "दक्षिण भारत",
        description: "कंदी पोडी, तिल पोडी और अन्य किस्में।",
      },
    },
  },
  {
    id: "organic-foods",
    imageUrl: "/images/heritage/organic-and-natural-foods.webp",
    status: "coming",
    text: {
      en: {
        name: "Organic & Natural Foods",
        subtitle: "Traditional natural products",
        location: "Across India",
        description: "Selected natural and verified food products.",
      },
      te: {
        name: "ఆర్గానిక్ & సహజ ఆహారాలు",
        subtitle: "సంప్రదాయ సహజ ఉత్పత్తులు",
        location: "భారతదేశం అంతటా",
        description: "ఎంపిక చేసిన సహజ మరియు నాణ్యమైన ఆహారాలు.",
      },
      hi: {
        name: "ऑर्गेनिक और प्राकृतिक खाद्य",
        subtitle: "पारंपरिक प्राकृतिक उत्पाद",
        location: "पूरे भारत से",
        description: "चयनित प्राकृतिक और प्रमाणित खाद्य उत्पाद।",
      },
    },
  },
  {
    id: "gift-hampers",
    imageUrl: "/images/heritage/festival-gift-hampers.webp",
    status: "coming",
    text: {
      en: {
        name: "Festival Gift Hampers",
        subtitle: "Special occasion collections",
        location: "Swamy Foods",
        description: "Traditional food gift boxes and combo packs.",
      },
      te: {
        name: "పండుగ గిఫ్ట్ హాంపర్లు",
        subtitle: "శుభకార్యాల ప్రత్యేక సేకరణలు",
        location: "స్వామీ ఫుడ్స్",
        description: "సంప్రదాయ ఫుడ్ గిఫ్ట్ బాక్స్‌లు మరియు కాంబో ప్యాక్‌లు.",
      },
      hi: {
        name: "त्योहार गिफ्ट हैम्पर्स",
        subtitle: "विशेष अवसर संग्रह",
        location: "स्वामी फूड्स",
        description: "पारंपरिक फूड गिफ्ट बॉक्स और कॉम्बो पैक।",
      },
    },
  },
];

function CategoryPhoto({
  src,
  alt,
  location,
}: {
  src: string;
  alt: string;
  location: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0a3c2b] via-[#134e38] to-[#5e3c11] p-4 text-center text-[#fff5df]"
      >
        <span className="grid h-10 w-10 place-items-center rounded-full border border-[#f4bd45]/50 bg-[#06291d]/70 text-[#f4bd45]">
          <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="swamy-serif mt-2 line-clamp-1 text-xs font-bold tracking-wide text-[#fff3dc]">
          {alt}
        </span>
        <span className="mt-0.5 line-clamp-1 text-[10px] font-semibold uppercase tracking-wider text-[#f4bd45]/90">
          {location}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
    />
  );
}

export default function IndiaFoodCategories() {
  const { locale, dict } = useLanguage();

  return (
    <section
      id="india-food-categories"
      aria-label={dict.home.heritageHeading}
      className="border-y border-[#e8d5ae] bg-[#fffaf0] px-4 py-12 sm:px-7 sm:py-16"
    >
      <div className="mx-auto max-w-[1450px]">
        <div className="mx-auto mb-9 max-w-3xl text-center">
          <span className="inline-flex rounded-full border border-[#d9b66b] bg-[#fff3dc] px-4 py-2 text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#80501b] sm:text-xs">
            {dict.home.heritageEyebrow}
          </span>

          <h2 className="swamy-serif mt-4 text-3xl font-bold text-[#173b2b] sm:text-4xl lg:text-5xl">
            {dict.home.heritageHeading}
          </h2>

          <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-[#715b46] sm:text-base">
            {dict.home.heritageLead}
          </p>
        </div>

        <div className="mb-7 flex flex-wrap items-center justify-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full bg-[#e6f4e9] px-4 py-2 text-xs font-bold text-[#176b35]">
            <span className="h-2 w-2 rounded-full bg-[#159447]" />
            {dict.home.badgeAvailable}
          </span>

          <span className="inline-flex items-center gap-2 rounded-full bg-[#fff0d5] px-4 py-2 text-xs font-bold text-[#945b13]">
            <span className="h-2 w-2 rounded-full bg-[#d99a27]" />
            {dict.home.badgeComingSoon}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {foodCategories.map((category) => {
            const isLive = category.status === "live";
            const copy = category.text[locale] || category.text.en;

            const card = (
              <article
                className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border transition duration-300 ${
                  isLive
                    ? "border-[#c49a43] bg-gradient-to-br from-[#103d2b] to-[#09251b] text-white shadow-lg hover:-translate-y-1 hover:shadow-xl"
                    : "border-[#eadcc1] bg-white text-[#2c160d] hover:border-[#d5b36e] hover:shadow-md"
                }`}
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#1a130b]">
                  <CategoryPhoto
                    src={category.imageUrl}
                    alt={copy.name}
                    location={copy.location}
                  />
                  {!isLive && (
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#052319]/45 via-transparent to-transparent" />
                  )}
                  <span
                    className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-black uppercase tracking-wider shadow-sm ${
                      isLive
                        ? "bg-[#0a6b49] text-white"
                        : "bg-[#f4bd45] text-[#171106]"
                    }`}
                  >
                    {isLive ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#7ee2b8]" />
                    ) : (
                      <Clock className="h-3 w-3" aria-hidden="true" />
                    )}
                    {isLive ? dict.home.badgeLive : dict.home.badgeComingSoon}
                  </span>
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <p
                    className={`text-[10px] font-bold uppercase tracking-wider ${
                      isLive ? "text-[#f5cf76]" : "text-[#a06c2b]"
                    }`}
                  >
                    {copy.location}
                  </p>

                  <h3
                    className={`swamy-serif mt-1.5 text-base font-extrabold ${
                      isLive ? "text-white" : "text-[#253c2e]"
                    }`}
                  >
                    {copy.name}
                  </h3>

                  <p
                    className={`mt-1 text-xs font-semibold ${
                      isLive ? "text-[#f6d99b]" : "text-[#876c50]"
                    }`}
                  >
                    {copy.subtitle}
                  </p>

                  <p
                    className={`mt-2 text-xs leading-5 ${
                      isLive ? "text-white/80" : "text-[#786b5b]"
                    }`}
                  >
                    {copy.description}
                  </p>

                  <div
                    className={`mt-auto flex items-center justify-between border-t pt-3.5 ${
                      isLive ? "border-white/15" : "border-[#eee4d3]"
                    }`}
                  >
                    <span className="text-xs font-bold">
                      {isLive
                        ? dict.home.exploreCollection
                        : dict.home.preparingForLaunch}
                    </span>

                    {isLive ? (
                      <ArrowRight
                        className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-[#a06c2b]" aria-hidden="true" />
                    )}
                  </div>
                </div>
              </article>
            );

            return isLive ? (
              <Link
                key={category.id}
                href="/shop"
                className="block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#c49a43]"
                aria-label={copy.name}
              >
                {card}
              </Link>
            ) : (
              <div
                key={category.id}
                className="h-full"
                aria-label={`${copy.name}, ${dict.home.badgeComingSoon}`}
              >
                {card}
              </div>
            );
          })}
        </div>

        <div className="mt-9 rounded-2xl border border-[#e5d2a9] bg-[#fff3dc] px-5 py-6 text-center sm:px-8">
          <p className="swamy-serif text-xl font-bold text-[#173b2b] sm:text-2xl">
            {dict.home.heritageBottomTitle}
          </p>

          <p className="mx-auto mt-2 max-w-2xl text-xs leading-6 text-[#725a40] sm:text-sm">
            {dict.home.heritageBottomBody}
          </p>
        </div>
      </div>
    </section>
  );
}
