import type { TranslationDictionary } from "./types";

export type Locale = "en" | "te" | "hi";

export type TextDirection = "ltr" | "rtl";

export interface LocaleDefinition {
  code: Locale;
  nativeName: string;
  englishName: string;
  bcp47: string;
  dir: TextDirection;
  shortLabel: string;
}

export const SUPPORTED_LOCALES: readonly LocaleDefinition[] = [
  {
    code: "en",
    nativeName: "English",
    englishName: "English",
    bcp47: "en-IN",
    dir: "ltr",
    shortLabel: "EN",
  },
  {
    code: "te",
    nativeName: "తెలుగు",
    englishName: "Telugu",
    bcp47: "te-IN",
    dir: "ltr",
    shortLabel: "తె",
  },
  {
    code: "hi",
    nativeName: "हिन्दी",
    englishName: "Hindi",
    bcp47: "hi-IN",
    dir: "ltr",
    shortLabel: "हि",
  },
] as const;

export const DEFAULT_LOCALE: Locale = "en";
export const LANGUAGE_COOKIE_NAME = "swamy_lang";
export const LANGUAGE_STORAGE_KEY = "swamy-foods-language";
export const LANGUAGE_EXPLICIT_KEY = "swamy-foods-language-explicit";

const LOCALE_MAP: Record<Locale, LocaleDefinition> = {
  en: SUPPORTED_LOCALES[0],
  te: SUPPORTED_LOCALES[1],
  hi: SUPPORTED_LOCALES[2],
};

export function isSupportedLocale(value: unknown): value is Locale {
  return value === "en" || value === "te" || value === "hi";
}

export function normalizeLocale(value: unknown): Locale {
  if (typeof value !== "string") return DEFAULT_LOCALE;
  const cleaned = value.trim().toLowerCase().split(/[-_]/)[0];
  return isSupportedLocale(cleaned) ? cleaned : DEFAULT_LOCALE;
}

export function getLocaleMeta(locale: Locale): LocaleDefinition {
  return LOCALE_MAP[locale] || LOCALE_MAP[DEFAULT_LOCALE];
}

export function formatLocalizedCurrency(
  amount: number,
  locale: Locale = DEFAULT_LOCALE,
  options?: { maximumFractionDigits?: number; minimumFractionDigits?: number }
): string {
  const numeric = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const meta = getLocaleMeta(locale);
  try {
    return new Intl.NumberFormat(meta.bcp47, {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: options?.maximumFractionDigits ?? 2,
      minimumFractionDigits: options?.minimumFractionDigits ?? 0,
    }).format(numeric);
  } catch {
    return `₹${numeric.toLocaleString("en-IN", {
      maximumFractionDigits: options?.maximumFractionDigits ?? 2,
      minimumFractionDigits: options?.minimumFractionDigits ?? 0,
    })}`;
  }
}

export function formatLocalizedNumber(
  value: number,
  locale: Locale = DEFAULT_LOCALE
): string {
  const numeric = Number.isFinite(Number(value)) ? Number(value) : 0;
  const meta = getLocaleMeta(locale);
  try {
    return numeric.toLocaleString(meta.bcp47);
  } catch {
    return numeric.toLocaleString("en-IN");
  }
}

export function formatLocalizedDate(
  input: string | Date | number | null | undefined,
  locale: Locale = DEFAULT_LOCALE,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!input) return "-";
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "-";
  const meta = getLocaleMeta(locale);
  try {
    return date.toLocaleDateString(
      meta.bcp47,
      options || { day: "numeric", month: "long", year: "numeric" }
    );
  } catch {
    return date.toLocaleDateString("en-IN");
  }
}

export function formatLocalizedDateTime(
  input: string | Date | number | null | undefined,
  locale: Locale = DEFAULT_LOCALE
): string {
  if (!input) return "-";
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "-";
  const meta = getLocaleMeta(locale);
  try {
    return date.toLocaleString(meta.bcp47, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return date.toLocaleString("en-IN");
  }
}

// =============================================================================
// DYNAMIC PRODUCT & CATEGORY TRANSLATION HELPERS (WITH SAFE FALLBACKS)
// =============================================================================

export interface ProductLocaleFields {
  name?: string;
  description?: string;
  ingredients?: string;
  product_info?: string;
  packaging_details?: string;
  shipping_info?: string;
}

export type ProductTranslationsMap = Partial<Record<Locale, ProductLocaleFields>>;

export interface ProductTranslationSource {
  id?: string;
  name?: string | null;
  description?: string | null;
  category?: string | null;
  sf_halwa_type?: string | null;
  sf_packaging?: string | null;
  sf_weight_grams?: number | null;
  sf_ingredients?: string | null;
  sf_product_info?: string | null;
  sf_packaging_details?: string | null;
  sf_shipping_info?: string | null;
  sf_translations?: ProductTranslationsMap | Record<string, unknown> | null;
}

export interface LocalizedProductContent {
  name: string;
  description: string;
  ingredients: string;
  productInfo: string;
  packagingDetails: string;
  shippingInfo: string;
}

const HALWA_NAME_PHRASES: Array<{
  pattern: RegExp;
  te: string;
  hi: string;
}> = [
  {
    pattern: /\bmixed\s*dry\s*fruits?\s*halwa\b/i,
    te: "మిక్స్‌డ్ డ్రై ఫ్రూట్స్ హల్వా",
    hi: "मिक्स्ड ड्राई फ्रूट्स हलवा",
  },
  {
    pattern: /\borganic\s*bellam\s*halwa\b/i,
    te: "ఆర్గానిక్ బెల్లం హల్వా",
    hi: "ऑर्गेनिक गुड़ हलवा",
  },
  {
    pattern: /\bkaju\s*halwa\b/i,
    te: "కాజు హల్వా",
    hi: "काजू हलवा",
  },
  {
    pattern: /\bbadam\s*halwa\b/i,
    te: "బాదం హల్వా",
    hi: "बादाम हलवा",
  },
  {
    pattern: /\bnormal\s*halwa\b/i,
    te: "నార్మల్ హల్వా",
    hi: "पारंपरिक सादा हलवा",
  },
  {
    pattern: /\bmadugula\s*halwa\b/i,
    te: "మాడుగుల హల్వా",
    hi: "माडुगुला हलवा",
  },
  {
    pattern: /\bgift\s*box\b/i,
    te: "గిఫ్ట్ బాక్స్",
    hi: "गिफ्ट बॉक्स",
  },
  {
    pattern: /\bregular\s*pack\b/i,
    te: "రెగ్యులర్ ప్యాక్",
    hi: "रेगुलर पैक",
  },
];

const DEFAULT_HALWA_DESCRIPTIONS: Record<string, Record<Locale, string>> = {
  normal: {
    en: "Authentic traditional Madugula Halwa slow-cooked with wheat milk essence, pure ghee, and natural jaggery syrup.",
    te: "గోధుమ పాల సారం, స్వచ్ఛమైన నెయ్యి మరియు సహజ బెల్లం పాకంతో నెమ్మదిగా వండిన అసలైన సంప్రదాయ మాడుగుల హల్వా.",
    hi: "गेहूं के दूध के अर्क, शुद्ध घी और प्राकृतिक गुड़ की चाशनी के साथ धीमी आंच पर पकाया गया पारंपरिक माडुगुला हलवा।",
  },
  kaju: {
    en: "Rich Madugula Halwa enriched with generous roasted cashews, pure ghee, and authentic slow-stirred sweetness.",
    te: "సమృద్ధిగా వేయించిన జీడిపప్పు, స్వచ్ఛమైన నెయ్యి మరియు సంప్రదాయ తియ్యదనంతో తయారైన మాడుగుల కాజు హల్వా.",
    hi: "भुने हुए काजू, शुद्ध घी और पारंपरिक मिठास से भरपूर स्वादिष्ट माडुगुला काजू हलवा।",
  },
  badam: {
    en: "Traditional Madugula Halwa crafted with finely blended almonds, pure cow ghee, and timeless Andhra heritage flavour.",
    te: "సన్నగా తరిగిన బాదం పప్పులు, స్వచ్ఛమైన నెయ్యితో సంప్రదాయ మాడుగుల శైలిలో తయారైన బాదం హల్వా.",
    hi: "बारीक बादाम, शुद्ध घी और आंध्र की पारंपरिक विधि से तैयार स्वादिष्ट माडुगुला बादाम हलवा।",
  },
  mixed_dry_fruits: {
    en: "Celebration-grade Madugula Halwa loaded with cashews, almonds, pistachios, and rich traditional dry fruits.",
    te: "జీడిపప్పు, బాదం, పిస్తా మరియు ఎంపిక చేసిన డ్రై ఫ్రూట్స్‌తో పండుగల కోసం ప్రత్యేకంగా తయారైన మిక్స్‌డ్ డ్రై ఫ్రూట్స్ హల్వా.",
    hi: "काजू, बादाम, पिस्ता और चुनिंदा ड्राई फ्रूट्स से सजा उत्सव विशेष माडुगुला ड्राई फ्रूट हलवा।",
  },
  organic_bellam: {
    en: "Wholesome Madugula Halwa prepared exclusively with organic palm & cane jaggery for deep earthy sweetness.",
    te: "సహజమైన ఆర్గానిక్ బెల్లం మరియు సంప్రదాయ గోధుమ పాలతో ఆరోగ్యకరంగా తయారైన ఆర్గానిక్ బెల్లం హల్వా.",
    hi: "शुद्ध ऑर्गेनिक गुड़ और पारंपरिक गेहूं के अर्क से बना सेहतमंद माडुगुला गुड़ हलवा।",
  },
};

const DEFAULT_INGREDIENTS_BY_TYPE: Record<string, Record<Locale, string>> = {
  normal: {
    en: "Wheat milk extract, pure ghee, natural jaggery/sugar, cardamom.",
    te: "గోధుమ పాల సారం, స్వచ్ఛమైన నెయ్యి, సహజ బెల్లం/చక్కెర, యాలకులు.",
    hi: "गेहूं के दूध का अर्क, शुद्ध घी, प्राकृतिक गुड़/चीनी, इलायची।",
  },
  kaju: {
    en: "Wheat milk extract, roasted cashew nuts (Kaju), pure ghee, natural jaggery/sugar, cardamom.",
    te: "గోధుమ పాల సారం, వేయించిన జీడిపప్పు (కాజు), స్వచ్ఛమైన నెయ్యి, బెల్లం/చక్కెర, యాలకులు.",
    hi: "गेहूं के दूध का अर्क, भुना काजू, शुद्ध घी, गुड़/चीनी, इलायची।",
  },
  badam: {
    en: "Wheat milk extract, California almonds (Badam), pure ghee, natural jaggery/sugar, cardamom.",
    te: "గోధుమ పాల సారం, బాదం పప్పు, స్వచ్ఛమైన నెయ్యి, బెల్లం/చక్కెర, యాలకులు.",
    hi: "गेहूं के दूध का अर्क, बादाम, शुद्ध घी, गुड़/चीनी, इलायची।",
  },
  mixed_dry_fruits: {
    en: "Wheat milk extract, cashews, almonds, pistachios, pure ghee, natural jaggery/sugar, cardamom.",
    te: "గోధుమ పాల సారం, జీడిపప్పు, బాదం, పిస్తా, స్వచ్ఛమైన నెయ్యి, బెల్లం/చక్కెర, యాలకులు.",
    hi: "गेहूं के दूध का अर्क, काजू, बादाम, पिस्ता, शुद्ध घी, गुड़/चीनी, इलायची।",
  },
  organic_bellam: {
    en: "Wheat milk extract, certified organic jaggery (Bellam), pure ghee, dry fruits, cardamom.",
    te: "గోధుమ పాల సారం, ఆర్గానిక్ బెల్లం, స్వచ్ఛమైన నెయ్యి, డ్రై ఫ్రూట్స్, యాలకులు.",
    hi: "गेहूं के दूध का अर्क, ऑर्गेनिक गुड़, शुद्ध घी, ड्राई फ्रूट्स, इलायची।",
  },
};

export const PACKAGING_DETAILS_BY_LOCALE: Record<"regular" | "gift", Record<Locale, string>> = {
  regular: {
    en: "Food-grade airtight sealed container inside moisture-resistant transit cushioning.",
    te: "గాలి చొరబడని ఫుడ్-గ్రేడ్ సీల్డ్ కంటైనర్ మరియు సురక్షిత ట్రాన్సిట్ ప్యాకేజింగ్.",
    hi: "नमी से सुरक्षित ट्रांजिट कुशनिंग के साथ फूड-ग्रेड एयरटाइट सील्ड कंटेनर।",
  },
  gift: {
    en: "Festive presentation gift box with tamper-evident inner seal, ideal for weddings and celebrations.",
    te: "వివాహాలు, పండుగలు మరియు శుభకార్యాలకు అనువైన ప్రీమియం గిఫ్ట్ బాక్స్ & ట్యాంపర్-ప్రూఫ్ ఇన్నర్ సీల్.",
    hi: "शादी, त्योहार और विशेष अवसरों के लिए टैंपर-प्रूफ इनर सील वाला प्रीमियम गिफ्ट बॉक्स।",
  },
};

export const SHIPPING_INFO_BY_LOCALE: Record<Locale, string> = {
  en: "Dispatched fresh from Madugula (PIN 531027). Final delivery fee is calculated at checkout by total weight and delivery PIN code.",
  te: "మాడుగుల (పిన్ 531027) నుండి తాజాగా పంపబడుతుంది. చెకౌట్ వద్ద మొత్తం బరువు మరియు మీ పిన్ కోడ్ ఆధారంగా డెలివరీ ఛార్జీ లెక్కించబడుతుంది.",
  hi: "माडुगुला (पिन 531027) से ताज़ा भेजा जाता है। चेकआउट पर कुल वज़न और पिन कोड के अनुसार डिलीवरी शुल्क की गणना की जाती है।",
};

function readProductTranslationEntry(
  raw: ProductTranslationSource["sf_translations"],
  locale: Locale
): ProductLocaleFields | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = (raw as Record<string, unknown>)[locale];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const obj = entry as Record<string, unknown>;
  const clean = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim() : undefined;

  return {
    name: clean(obj.name),
    description: clean(obj.description),
    ingredients: clean(obj.ingredients),
    product_info: clean(obj.product_info),
    packaging_details: clean(obj.packaging_details),
    shipping_info: clean(obj.shipping_info),
  };
}

function translateKnownProductTitle(name: string, locale: Locale): string {
  if (locale === "en") return name;
  let translated = name;
  for (const rule of HALWA_NAME_PHRASES) {
    if (rule.pattern.test(translated)) {
      translated = translated.replace(
        rule.pattern,
        locale === "te" ? rule.te : rule.hi
      );
    }
  }
  return translated;
}

export function getLocalizedProductContent(
  product: ProductTranslationSource | null | undefined,
  locale: Locale
): LocalizedProductContent {
  const baseName = String(product?.name || "").trim() || "Madugula Halwa";
  const baseDescription =
    String(product?.description || "").trim() ||
    "Authentic Madugula Halwa, prepared with care.";

  const explicitEntry = readProductTranslationEntry(
    product?.sf_translations,
    locale
  );
  const halwaType = String(product?.sf_halwa_type || "").trim();
  const packagingKey: "regular" | "gift" =
    product?.sf_packaging === "gift" ? "gift" : "regular";

  const localizedName =
    explicitEntry?.name ||
    (locale === "en"
      ? baseName
      : translateKnownProductTitle(baseName, locale)) ||
    baseName;

  const localizedDescription =
    explicitEntry?.description ||
    (locale !== "en" && halwaType && DEFAULT_HALWA_DESCRIPTIONS[halwaType]?.[locale]) ||
    baseDescription;

  const baseIngredients = String(product?.sf_ingredients || "").trim();
  const localizedIngredients =
    explicitEntry?.ingredients ||
    (locale === "en" && baseIngredients) ||
    (halwaType && DEFAULT_INGREDIENTS_BY_TYPE[halwaType]?.[locale]) ||
    baseIngredients ||
    DEFAULT_INGREDIENTS_BY_TYPE.normal[locale];

  const baseProductInfo = String(product?.sf_product_info || "").trim();
  const defaultProductInfo: Record<Locale, string> = {
    en: "Slow-crafted traditional Andhra sweet. Store in a cool, dry place away from moisture; best enjoyed within 12–15 days of dispatch.",
    te: "సంప్రదాయ ఆంధ్ర పద్ధతిలో నెమ్మదిగా వండిన తీపి. తేమ లేని చల్లని ప్రదేశంలో ఉంచండి; తయారీ నుండి 12–15 రోజుల్లోపు తాజాగా ఆస్వాదించండి.",
    hi: "पारंपरिक आंध्र विधि से धीमी आंच पर तैयार मिठाई। ठंडी और सूखी जगह पर रखें; 12–15 दिनों के भीतर सेवन के लिए उत्तम।",
  };

  const localizedProductInfo =
    explicitEntry?.product_info ||
    (locale === "en" && baseProductInfo) ||
    baseProductInfo ||
    defaultProductInfo[locale];

  const basePackaging = String(product?.sf_packaging_details || "").trim();
  const localizedPackagingDetails =
    explicitEntry?.packaging_details ||
    (locale === "en" && basePackaging) ||
    basePackaging ||
    PACKAGING_DETAILS_BY_LOCALE[packagingKey][locale];

  const baseShipping = String(product?.sf_shipping_info || "").trim();
  const localizedShippingInfo =
    explicitEntry?.shipping_info ||
    (locale === "en" && baseShipping) ||
    baseShipping ||
    SHIPPING_INFO_BY_LOCALE[locale];

  return {
    name: localizedName,
    description: localizedDescription,
    ingredients: localizedIngredients,
    productInfo: localizedProductInfo,
    packagingDetails: localizedPackagingDetails,
    shippingInfo: localizedShippingInfo,
  };
}

const KNOWN_CATEGORY_TRANSLATIONS: Record<string, Record<Locale, string>> = {
  all: { en: "All", te: "అన్నీ", hi: "सभी" },
  halwa: { en: "Halwa", te: "హల్వా", hi: "हलवा" },
  "madugula halwa": {
    en: "Madugula Halwa",
    te: "మాడుగుల హల్వా",
    hi: "माडुगुला हलवा",
  },
  "normal halwa": {
    en: "Normal Halwa",
    te: "నార్మల్ హల్వా",
    hi: "नॉर्मल हलवा",
  },
  "kaju halwa": {
    en: "Kaju Halwa",
    te: "కాజు హల్వా",
    hi: "काजू हलवा",
  },
  "badam halwa": {
    en: "Badam Halwa",
    te: "బాదం హల్వా",
    hi: "बादाम हलवा",
  },
  "mixed dry fruits": {
    en: "Mixed Dry Fruits",
    te: "మిక్స్‌డ్ డ్రై ఫ్రూట్స్",
    hi: "मिक्स्ड ड्राई फ्रूट्स",
  },
  "mixed dry fruits halwa": {
    en: "Mixed Dry Fruits Halwa",
    te: "మిక్స్‌డ్ డ్రై ఫ్రూట్స్ హల్వా",
    hi: "मिक्स्ड ड्राई फ्रूट्स हलवा",
  },
  "organic bellam": {
    en: "Organic Bellam",
    te: "ఆర్గానిక్ బెల్లం",
    hi: "ऑर्गेनिक गुड़",
  },
  "organic bellam halwa": {
    en: "Organic Bellam Halwa",
    te: "ఆర్గానిక్ బెల్లం హల్వా",
    hi: "ऑर्गेनिक गुड़ हलवा",
  },
  "gift boxes": {
    en: "Gift Boxes",
    te: "గిఫ్ట్ బాక్స్‌లు",
    hi: "गिफ्ट बॉक्स",
  },
};

export function getLocalizedCategoryName(
  categoryName: string,
  locale: Locale,
  sfTranslations?: Record<string, unknown> | null
): string {
  const clean = String(categoryName || "").trim();
  if (!clean) return "";

  if (sfTranslations && typeof sfTranslations === "object") {
    const entry = sfTranslations[locale];
    if (entry && typeof entry === "object") {
      const nameVal = (entry as Record<string, unknown>).name;
      if (typeof nameVal === "string" && nameVal.trim()) {
        return nameVal.trim();
      }
    }
  }

  const mapped = KNOWN_CATEGORY_TRANSLATIONS[clean.toLowerCase()];
  if (mapped?.[locale]) return mapped[locale];
  return clean;
}

export function getLocalizedHalwaType(
  halwaType: string | null | undefined,
  locale: Locale
): string {
  const key = String(halwaType || "").trim().toLowerCase();
  const labels: Record<string, Record<Locale, string>> = {
    normal: {
      en: "Normal Halwa",
      te: "నార్మల్ హల్వా",
      hi: "सादा हलवा",
    },
    kaju: {
      en: "Kaju Halwa",
      te: "కాజు హల్వా",
      hi: "काजू हलवा",
    },
    badam: {
      en: "Badam Halwa",
      te: "బాదం హల్వా",
      hi: "बादाम हलवा",
    },
    mixed_dry_fruits: {
      en: "Mixed Dry Fruits Halwa",
      te: "మిక్స్‌డ్ డ్రై ఫ్రూట్స్ హల్వా",
      hi: "मिक्स्ड ड्राई फ्रूट्स हलवा",
    },
    organic_bellam: {
      en: "Organic Bellam Halwa",
      te: "ఆర్గానిక్ బెల్లం హల్వా",
      hi: "ऑर्गेनिक गुड़ हलवा",
    },
  };
  return labels[key]?.[locale] || (halwaType || "");
}

export function getLocalizedPackagingLabel(
  packaging: string | null | undefined,
  locale: Locale
): string {
  const key = String(packaging || "").trim().toLowerCase();
  if (key === "gift") {
    return locale === "te"
      ? "గిఫ్ట్ బాక్స్"
      : locale === "hi"
        ? "गिफ्ट बॉक्स"
        : "Gift Box";
  }
  return locale === "te"
    ? "రెగ్యులర్ ప్యాక్"
    : locale === "hi"
      ? "रेगुलर पैक"
      : "Regular Pack";
}

export function getLocalizedWeightLabel(
  grams: number | null | undefined,
  locale: Locale
): string {
  const numeric = Number(grams || 0);
  if (!Number.isFinite(numeric) || numeric <= 0) return "";
  if (numeric >= 1000) {
    const kg = Number((numeric / 1000).toFixed(2));
    const unit = locale === "te" ? "కిలో" : locale === "hi" ? "किलो" : "kg";
    return `${kg} ${unit}`;
  }
  const unit = locale === "te" ? "గ్రా" : locale === "hi" ? "ग्राम" : "g";
  return `${Math.round(numeric)} ${unit}`;
}

export function interpolate(
  template: string,
  params: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  );
}

export function getLocalizedOrderStatusLabel(
  status: string | null | undefined,
  dict: TranslationDictionary
): string {
  const normalized = String(status || "confirmed").trim().toLowerCase();
  if (normalized === "processing" || normalized === "packed") {
    return dict.orders.statusProcessing;
  }
  if (normalized === "shipped" || normalized === "dispatched") {
    return dict.orders.statusShipped;
  }
  if (normalized === "delivered") {
    return dict.orders.statusDelivered;
  }
  if (normalized === "cancelled" || normalized === "canceled") {
    return dict.orders.statusCancelled;
  }
  return dict.orders.statusConfirmed;
}

export function getLocalizedPaymentStatusLabel(
  status: string | null | undefined,
  dict: TranslationDictionary
): string {
  const normalized = String(status || "paid").trim().toLowerCase();
  if (normalized === "paid" || normalized === "captured") {
    return dict.orders.paymentPaid;
  }
  if (normalized === "failed") {
    return dict.orders.paymentFailed;
  }
  return dict.orders.paymentPending;
}

