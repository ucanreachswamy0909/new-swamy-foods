/**
 * SWAMY FOODS — HALWA CHARITHRA (హల్వా చరిత్ర)
 * Structured antique Telugu digital manuscript types, verified default chapters/pages,
 * strict sanitization, and client reading-progress helpers.
 *
 * CONTENT INTEGRITY POLICY:
 * - Zero invented historical dates, kings, dynasties, awards, or fabricated archives.
 * - Uses only verified project facts (Madugula, Andhra Pradesh; published ~1890 /
 *   Dangeti Dharma Rao reference already present in SWAMY FOODS heritage copy;
 *   traditional halwa characteristics; Founder Muchakarla Swamy; Sri Modha Kondamma Ammavaru).
 * - Sections awaiting founder-supplied archival notes/photos are explicitly flagged
 *   with `isEditablePlaceholder: true` for transparent Admin CMS editing.
 */

export type BookPageStatus = "published" | "draft" | "hidden";
export type BookMediaKind = "photograph" | "illustration";
export type BookReadingTheme = "antique" | "light";
export type BookFontScale = "sm" | "md" | "lg" | "xl";

export interface HalwaBookChapter {
  id: string;
  order: number;
  titleTe: string;
  titleEn: string;
  subtitleTe?: string;
}

export interface HalwaBookPage {
  id: string;
  chapterId: string;
  pageOrder: number;
  pageType: "cover" | "content" | "closing";
  chapterLabelTe: string;
  headingTe: string;
  headingEn: string;
  /** Paragraph-by-paragraph Telugu manuscript text (split on blank lines for line/paragraph reveal) */
  bodyTe: string;
  /** Optional English summary for bilingual visitors */
  bodyEn?: string;
  /** Subtle ornamental closing line or motto */
  ornamentQuoteTe?: string;
  imageUrl?: string | null;
  imageCaptionTe?: string | null;
  imageCaptionEn?: string | null;
  imageKind?: BookMediaKind;
  status: BookPageStatus;
  /** Clearly marks pages intended to be enriched with founder-verified archival text/photos in Admin CMS */
  isEditablePlaceholder?: boolean;
  placeholderNote?: string | null;
  updatedAt?: string;
}

export interface HalwaBookDocument {
  bookTitleTe: string;
  bookTitleEn: string;
  subtitleTe: string;
  subtitleEn: string;
  coverImageUrl: string;
  chapters: HalwaBookChapter[];
  pages: HalwaBookPage[];
  publishedAt?: string | null;
  updatedAt?: string | null;
  version: number;
}

export interface HalwaBookReadingState {
  lastPageId: string | null;
  lastPageIndex: number;
  bookmarkedPageIds: string[];
  theme: BookReadingTheme;
  fontScale: BookFontScale;
  showEnglishTranslation: boolean;
  updatedAt: string;
}

export const HALWA_BOOK_STORAGE_KEY = "sf_halwa_charithra_reading_state_v1";

export const HERITAGE_GALLERY_PRESETS: Array<{
  label: string;
  url: string;
  kind: BookMediaKind;
}> = [
  {
    label: "Authentic Madugula Halwa (Original)",
    url: "/madugula-halwa-original.png",
    kind: "photograph",
  },
  {
    label: "Madugula Heritage Golden Hour",
    url: "/madugula-temple-pond-golden-hour.png",
    kind: "photograph",
  },
  {
    label: "Madugula Temple & Pond Heritage",
    url: "/madugula-temple-pond-background.png",
    kind: "photograph",
  },
  {
    label: "Sri Modha Kondamma Ammavaru",
    url: "/modha-kondamma-ammavaru.png",
    kind: "photograph",
  },
  {
    label: "Muchakarla Swamy — Founder, SWAMY FOODS",
    url: "/swamy-founder.png",
    kind: "photograph",
  },
  {
    label: "SWAMY FOODS Madugula Halwa Presentation",
    url: "/swamy-madugula-halwa-premium.png",
    kind: "photograph",
  },
  {
    label: "Madugula Halwa Heritage Backdrop",
    url: "/halwa-heritage-hero.webp",
    kind: "photograph",
  },
  {
    label: "Festival Gift Boxes",
    url: "/halwa-gift-boxes.webp",
    kind: "photograph",
  },
];

export const DEFAULT_HALWA_BOOK_CHAPTERS: HalwaBookChapter[] = [
  { id: "ch-cover", order: 1, titleTe: "ముఖపత్రం", titleEn: "Cover Page" },
  { id: "ch-intro", order: 2, titleTe: "ప్రవేశిక", titleEn: "Introduction" },
  { id: "ch-madugula", order: 3, titleTe: "మాడుగుల వారసత్వం", titleEn: "Madugula Heritage" },
  { id: "ch-history", order: 4, titleTe: "మాడుగుల హల్వా చరిత్ర", titleEn: "History of Madugula Halwa" },
  { id: "ch-prep", order: 5, titleTe: "సంప్రదాయ తయారీ విధానం", titleEn: "Traditional Preparation" },
  { id: "ch-ingredients", order: 6, titleTe: "పదార్థాలు మరియు వాటి ప్రాముఖ్యత", titleEn: "Ingredients & Their Importance" },
  { id: "ch-cooking", order: 7, titleTe: "పాక విధానం", titleEn: "Traditional Cooking Process" },
  { id: "ch-culture", order: 8, titleTe: "సాంస్కృతిక వారసత్వం", titleEn: "Cultural Heritage" },
  { id: "ch-knowledge", order: 9, titleTe: "తరతరాల అనుభవం", titleEn: "Generational Knowledge" },
  { id: "ch-today", order: 10, titleTe: "నేటి మాడుగుల హల్వా", titleEn: "Madugula Halwa Today" },
  { id: "ch-swamy", order: 11, titleTe: "స్వామీ ఫుడ్స్", titleEn: "SWAMY FOODS" },
  { id: "ch-closing", order: 12, titleTe: "ముగింపు", titleEn: "Closing Page" },
];

export const DEFAULT_HALWA_BOOK_PAGES: HalwaBookPage[] = [
  {
    id: "pg-01-cover",
    chapterId: "ch-cover",
    pageOrder: 1,
    pageType: "cover",
    chapterLabelTe: "॥ శ్రీ మోదకొండమ్మ తల్లి ఆశీస్సులతో ॥",
    headingTe: "హల్వా చరిత్ర",
    headingEn: "HALWA CHARITHRA — Madugula Heritage Manuscript",
    bodyTe:
      "ఆంధ్రప్రదేశ్‌లోని మాడుగుల ప్రాంతపు మధురమైన సంప్రదాయానికి, ఆత్మీయ ఆతిథ్యానికి మరియు స్వామీ ఫుడ్స్ సేవా నిబద్ధతకు అంకితమైన డిజిటల్ తెలుగు గ్రంథం.\n\nప్రతి పుటను ప్రశాంతంగా తిప్పుతూ మాడుగుల హల్వా ప్రత్యేకతను మరియు సంప్రదాయ రుచిని ఆస్వాదించండి.",
    bodyEn:
      "A digital Telugu heritage manuscript dedicated to the culinary tradition associated with Madugula, Andhra Pradesh, presented with care by SWAMY FOODS.",
    ornamentQuoteTe: "సంప్రదాయం · స్వచ్ఛత · మధుర స్మృతి",
    imageUrl: "/madugula-halwa-original.png",
    imageCaptionTe: "మాడుగుల హల్వా — సంప్రదాయ మధుర స్వరూపం",
    imageCaptionEn: "Authentic Madugula Halwa",
    imageKind: "photograph",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-02-intro",
    chapterId: "ch-intro",
    pageOrder: 2,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 01 · ప్రవేశిక",
    headingTe: "మాడుగుల హల్వా వైభవము",
    headingEn: "Introduction to Madugula Halwa",
    bodyTe:
      "ఆంధ్రప్రదేశ్‌లోని విశాఖపట్నం–అనకాపల్లి ప్రాంతంతో అనుబంధం కలిగిన మాడుగుల హల్వా, తన ప్రత్యేకమైన గాఢమైన గోధుమరంగు, చిక్కదనం మరియు మధురమైన రుచితో ప్రసిద్ధి చెందింది.\n\nతరతరాలుగా తీపి వంటకాల అభిమానులను ఆకర్షించిన ఈ ప్రత్యేకమైన మిఠాయి, మన ప్రాంతపు ఆహార సంస్కృతిలో ఒక గౌరవనీయమైన స్థానాన్ని సంపాదించుకుంది.",
    bodyEn:
      "Associated with the Madugula region of Andhra Pradesh, Madugula Halwa is admired for its deep amber-brown colour, glossy finish, dense texture, and memorable sweetness.",
    ornamentQuoteTe: "రుచిలో సంప్రదాయం, ప్రతి ముక్కలో ఆత్మీయత",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-03-madugula-heritage",
    chapterId: "ch-madugula",
    pageOrder: 3,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 02 · మాడుగుల వారసత్వం",
    headingTe: "మాడుగుల పేరుతో ముడిపడిన వారసత్వము",
    headingEn: "The Heritage of Madugula",
    bodyTe:
      "భారతదేశంలో ఎన్నో ప్రాంతాలు వాటి ప్రత్యేకమైన సంప్రదాయ వంటకాల ద్వారా దేశవ్యాప్తంగా గుర్తింపు పొందాయి. మాడుగుల హల్వా కూడా అటువంటి ప్రత్యేకత కలిగిన ప్రాంతీయ మిఠాయి.\n\nశ్రీ మోదకొండమ్మ తల్లి ఆశీస్సులు, స్థానిక సంస్కృతి, వ్యాపార సంప్రదాయాలు మరియు కుటుంబ జ్ఞాపకాలు కలిసి మాడుగుల పేరుకు ఒక మధురమైన గుర్తింపును అందించాయి.",
    bodyEn:
      "Across India, regions are remembered through their signature culinary traditions. Local culture, devotion to Sri Modha Kondamma Ammavaru, and family memories have shaped Madugula's enduring identity.",
    ornamentQuoteTe: "మాడుగుల, అనకాపల్లి జిల్లా, ఆంధ్రప్రదేశ్",
    imageUrl: "/madugula-temple-pond-golden-hour.png",
    imageCaptionTe: "మాడుగుల ప్రాంతపు సంప్రదాయ వాతావరణం",
    imageCaptionEn: "Heritage view of Madugula, Andhra Pradesh",
    imageKind: "photograph",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-04-history",
    chapterId: "ch-history",
    pageOrder: 4,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 03 · చరిత్ర",
    headingTe: "పూర్వకాలపు మధుర కథనము",
    headingEn: "History of Madugula Halwa",
    bodyTe:
      "ప్రచురిత వార్తా కథనాల ప్రకారం, మాడుగుల హల్వా ఆవిర్భావం సుమారు 1890 సంవత్సరానికి ఆపాదించబడింది మరియు దీని ఆరంభ కథనాలలో దంగేటి ధర్మారావు గారి పేరు ప్రస్తావించబడుతుంది.\n\nస్థానికంగా ప్రారంభమైన ఈ తీపి వంటకం కాలక్రమేణా ఆంధ్రప్రదేశ్ అంతటా, ఆపై దేశవిదేశాలలో ఉన్న తెలుగు కుటుంబాల హృదయాలలో ప్రత్యేక స్థానాన్ని పొందింది.\n\n[సంపాదకీయ గమనిక: మరింత ప్రామాణిక చారిత్రక ఆధారాలు లేదా పాత చిత్రాలు అందుబాటులోకి వచ్చినప్పుడు Admin CMS ద్వారా ఈ పుటను అప్‌డేట్ చేయవచ్చు.]",
    bodyEn:
      "Published accounts trace the early history of Madugula Halwa to around 1890 and mention Dangeti Dharma Rao. Over time, this local delicacy grew into a cherished regional speciality. Additional verified archival notes can be added via the Admin CMS.",
    ornamentQuoteTe: "ప్రామాణిక కథనాల గౌరవప్రదమైన నమోదు",
    status: "published",
    isEditablePlaceholder: true,
    placeholderNote:
      "Verified summary based on existing SWAMY FOODS copy. Replace or expand with additional verified historical source references in Admin CMS.",
  },
  {
    id: "pg-05-preparation",
    chapterId: "ch-prep",
    pageOrder: 5,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 04 · తయారీ సంప్రదాయం",
    headingTe: "ఓపికతో రూపుదిద్దుకునే కళ",
    headingEn: "Traditional Preparation",
    bodyTe:
      "సంప్రదాయ హల్వా తయారీ అనేది తొందరపాటుతో జరిగే ప్రక్రియ కాదు. పదార్థాల జాగ్రత్తైన ఎంపిక, సమతుల్య మిశ్రమాన్ని సిద్ధం చేయడం మరియు ప్రతి దశలో నిబద్ధతతో పనిచేయడం దీని ప్రధాన లక్షణాలు.\n\nప్రతి తయారీదారుడి అనుభవం, పదార్థాల నిష్పత్తులు మరియు తయారీ పద్ధతులపై ఆధారపడి హల్వా రంగు, చిక్కదనం మరియు మెరుపు రూపుదిద్దుకుంటాయి.",
    bodyEn:
      "Traditional halwa-making values careful ingredient selection, balanced preparation, and attentive craftsmanship at every step. Each maker's experience shapes the colour, consistency, and finish.",
    ornamentQuoteTe: "సహనం మరియు శ్రద్ధే అసలైన పాక కళ",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-06-ingredients",
    chapterId: "ch-ingredients",
    pageOrder: 6,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 05 · పదార్థాలు",
    headingTe: "పదార్థాలు మరియు వాటి ప్రాముఖ్యత",
    headingEn: "Ingredients and Their Importance",
    bodyTe:
      "మాడుగుల హల్వా ప్రత్యేకత దాని సహజమైన గాఢ రంగు, మెరుస్తున్న ఉపరితలం మరియు మృదువైన చిక్కని ఆకృతిలో కనిపిస్తుంది.\n\nసంప్రదాయ రకాలతో పాటు జీడిపప్పు, బాదం, మిక్స్‌డ్ డ్రై ఫ్రూట్స్ మరియు బెల్లం వంటి ఎంపిక చేసిన పదార్థాలతో విభిన్న రుచులను అందిస్తారు. నాణ్యమైన పదార్థాల ఎంపికే అసలైన రుచికి పునాది.",
    bodyEn:
      "Quality ingredients form the foundation of Madugula Halwa's rich amber finish and texture. Alongside classic halwa, makers prepare varieties featuring cashews, almonds, mixed dry fruits, and jaggery.",
    ornamentQuoteTe: "స్వచ్ఛమైన పదార్థాలు · నమ్మకమైన రుచి",
    imageUrl: "/swamy-madugula-halwa-premium.png",
    imageCaptionTe: "డ్రై ఫ్రూట్స్ మరియు సంప్రదాయ హల్వా సమ్మేళనం",
    imageCaptionEn: "Traditional Madugula Halwa with dry fruits",
    imageKind: "photograph",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-07-cooking-process",
    chapterId: "ch-cooking",
    pageOrder: 7,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 06 · పాక విధానం",
    headingTe: "వేడి నియంత్రణ మరియు నిరంతర శ్రద్ధ",
    headingEn: "Traditional Cooking Process",
    bodyTe:
      "హల్వా పాకం తయారీలో వేడిని సరిగ్గా నియంత్రించడం మరియు మిశ్రమాన్ని నిరంతరం కలుపుతూ ఉండటం అత్యంత కీలకం.\n\nసరైన సమయంలో, సరైన చిక్కదనం వచ్చే వరకు ఓపికగా ఉడికించడం వల్లే హల్వాకు తన సహజమైన మెరుపు, మృదుత్వం మరియు దీర్ఘకాలం నిలిచే రుచి లభిస్తాయి.",
    bodyEn:
      "Careful heat regulation and continuous stirring are central to achieving the smooth consistency, glossy sheen, and balanced flavour that distinguish traditional halwa.",
    ornamentQuoteTe: "నిరంతర శ్రద్ధతో సిద్ధమయ్యే మధుర పాకం",
    status: "published",
    isEditablePlaceholder: true,
    placeholderNote:
      "Founder may add verified kitchen preparation photographs or step notes from SWAMY FOODS Madugula kitchen via Admin CMS.",
  },
  {
    id: "pg-08-cultural-heritage",
    chapterId: "ch-culture",
    pageOrder: 8,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 07 · సాంస్కృతిక వారసత్వం",
    headingTe: "పండుగలు మరియు శుభకార్యాలలో తీపి కానుక",
    headingEn: "Cultural Heritage & Celebrations",
    bodyTe:
      "తెలుగు ఇళ్లలో పండుగలు, కుటుంబ వేడుకలు, శుభకార్యాలు మరియు ఆత్మీయుల కలయికలలో తీపి పదార్థాలకు విశేషమైన స్థానం ఉంది.\n\nఅందంగా ప్యాక్ చేసిన మాడుగుల హల్వా బాక్స్ కుటుంబ సభ్యులకు, స్నేహితులకు మరియు అతిథులకు అందించే ఆప్యాయతపూర్వక కానుకగా ఎన్నో మధుర జ్ఞాపకాలను పంచుతుంది.",
    bodyEn:
      "In Telugu households, sweets hold a cherished place in festivals, celebrations, and family reunions. A thoughtfully packed box of Madugula Halwa serves as a warm, traditional gift for loved ones.",
    ornamentQuoteTe: "పంచుకున్న తీపి · పెరిగే ఆప్యాయత",
    imageUrl: "/halwa-gift-boxes.webp",
    imageCaptionTe: "పండుగలు మరియు శుభకార్యాల కోసం హల్వా కానుకలు",
    imageCaptionEn: "Madugula Halwa festive gifting",
    imageKind: "photograph",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-09-generational-knowledge",
    chapterId: "ch-knowledge",
    pageOrder: 9,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 08 · తరతరాల అనుభవం",
    headingTe: "అనుభవంతో నిలిచిన సంప్రదాయం",
    headingEn: "Generational Knowledge",
    bodyTe:
      "ప్రాంతీయ వంటకాల గొప్పతనం కేవలం వ్రాతపూర్వక పద్ధతులలోనే కాదు, ప్రత్యక్ష అనుభవం, శ్రద్ధ మరియు తయారీదారుల అంకితభావంలో నిలిచి ఉంటుంది.\n\nసంప్రదాయ విలువలను కాపాడుతూ, నాణ్యతలో రాజీపడకుండా ప్రతి బ్యాచ్‌ను సిద్ధం చేయడమే ఈ వారసత్వాన్ని తరువాతి తరాలకు అందించే మార్గం.\n\n[సంపాదకీయ గమనిక: ఈ విభాగంలో కుటుంబ లేదా స్థానిక తయారీదారుల ధృవీకరించిన అనుభవాలను Admin CMS లో చేర్చవచ్చు.]",
    bodyEn:
      "Regional culinary traditions endure through hands-on experience, dedication, and respect for craft. Verified family or maker stories can be added to this page directly from the Admin CMS.",
    ornamentQuoteTe: "వారసత్వం ఒక బాధ్యత",
    status: "published",
    isEditablePlaceholder: true,
    placeholderNote:
      "Editable placeholder for verified generational stories or archival quotes supplied by the founder.",
  },
  {
    id: "pg-10-today",
    chapterId: "ch-today",
    pageOrder: 10,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 09 · నేటి మాడుగుల హల్వా",
    headingTe: "విభిన్న రుచుల సమాహారము",
    headingEn: "Madugula Halwa Today",
    bodyTe:
      "నేడు సంప్రదాయ మాడుగుల హల్వాతో పాటు జీడిపప్పు హల్వా, బాదం హల్వా, మిక్స్‌డ్ డ్రై ఫ్రూట్స్ హల్వా మరియు ఆర్గానిక్ బెల్లం హల్వా వంటి రకాలు భోజనప్రియులను ఆకట్టుకుంటున్నాయి.\n\nసురక్షితమైన ప్యాకేజింగ్ మరియు నమ్మకమైన డెలివరీ ద్వారా మాడుగుల రుచి నేడు దేశంలోని వివిధ ప్రాంతాల కుటుంబాలకు చేరువవుతోంది.",
    bodyEn:
      "Today, alongside classic Madugula Halwa, enthusiasts enjoy cashew, almond, mixed dry-fruit, and organic jaggery varieties—reaching homes across India with careful packaging.",
    ornamentQuoteTe: "సంప్రదాయ రుచి · ఆధునిక శ్రద్ధతో మీ ఇంటికి",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-11-swamy-foods",
    chapterId: "ch-swamy",
    pageOrder: 11,
    pageType: "content",
    chapterLabelTe: "అధ్యాయం 10 · స్వామీ ఫుడ్స్",
    headingTe: "స్వామీ ఫుడ్స్ — మాడుగుల నుండి మీ ఇంటికి",
    headingEn: "SWAMY FOODS — Rooted in Madugula",
    bodyTe:
      "శ్రీ మోదకొండమ్మ తల్లి ఆశీస్సులతో, వ్యవస్థాపకులు ముచ్చర్ల స్వామి గారి వ్యక్తిగత శ్రద్ధతో స్వామీ ఫుడ్స్ మాడుగుల (అనకాపల్లి జిల్లా, ఆంధ్రప్రదేశ్ — 531027) నుండి తాజా మాడుగుల హల్వాను అందిస్తోంది.\n\nనిజాయితీ గల పదార్థాలు, శుభ్రమైన తయారీ మరియు తెలుగు ఆతిథ్య భావనతో ప్రతి కుటుంబానికి నమ్మకమైన రుచిని చేర్చడమే స్వామీ ఫుడ్స్ లక్ష్యం.",
    bodyEn:
      "With devotion to Sri Modha Kondamma Ammavaru and the personal dedication of Founder Muchakarla Swamy, SWAMY FOODS brings freshly prepared Madugula Halwa from Madugula (Anakapalli District, Andhra Pradesh — 531027) to families across India.",
    ornamentQuoteTe: "ముచ్చర్ల స్వామి · వ్యవస్థాపకులు, స్వామీ ఫుడ్స్",
    imageUrl: "/swamy-founder.png",
    imageCaptionTe: "ముచ్చర్ల స్వామి — వ్యవస్థాపకులు, స్వామీ ఫుడ్స్, మాడుగుల",
    imageCaptionEn: "Muchakarla Swamy — Founder, SWAMY FOODS",
    imageKind: "photograph",
    status: "published",
    isEditablePlaceholder: false,
  },
  {
    id: "pg-12-closing",
    chapterId: "ch-closing",
    pageOrder: 12,
    pageType: "closing",
    chapterLabelTe: "॥ శుభం భవతు ॥",
    headingTe: "సంప్రదాయ రుచిని ఆత్మీయులతో పంచుకోండి",
    headingEn: "Closing — Sharing the Sweetness of Tradition",
    bodyTe:
      "హల్వా చరిత్ర డిజిటల్ గ్రంథాన్ని చదివిన మీకు హృదయపూర్వక ధన్యవాదాలు.\n\nమాడుగుల హల్వా ప్రత్యేకతను మీ కుటుంబం మరియు స్నేహితులతో పంచుకుంటూ, మన సంప్రదాయ తీపి వారసత్వాన్ని కలకాలం ముందుకు తీసుకెళ్లండి.",
    bodyEn:
      "Thank you for reading Halwa Charithra. Explore the varieties, pack sizes, and festive gift options available at SWAMY FOODS and share the warmth of Andhra's culinary tradition with your loved ones.",
    ornamentQuoteTe: "॥ శ్రీ మోదకొండమ్మ తల్లి ఆశీస్సులతో · SWAMY FOODS ॥",
    imageUrl: "/modha-kondamma-ammavaru.png",
    imageCaptionTe: "శ్రీ మోదకొండమ్మ అమ్మవారు — మాడుగుల",
    imageCaptionEn: "Sri Modha Kondamma Ammavaru — Madugula",
    imageKind: "photograph",
    status: "published",
    isEditablePlaceholder: false,
  },
];

export function getDefaultHalwaBook(): HalwaBookDocument {
  return {
    bookTitleTe: "హల్వా చరిత్ర",
    bookTitleEn: "HALWA CHARITHRA",
    subtitleTe: "మాడుగుల హల్వా సంప్రదాయ డిజిటల్ గ్రంథం",
    subtitleEn: "Antique Telugu Heritage Digital Manuscript — SWAMY FOODS",
    coverImageUrl: "/madugula-halwa-original.png",
    chapters: DEFAULT_HALWA_BOOK_CHAPTERS.map((c) => ({ ...c })),
    pages: DEFAULT_HALWA_BOOK_PAGES.map((p) => ({ ...p })),
    publishedAt: null,
    updatedAt: null,
    version: 1,
  };
}

export function sanitizeBookImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1000) return null;

  // Allow safe relative local paths like /madugula-halwa-original.png
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function splitTeluguParagraphs(bodyText: string): string[] {
  return String(bodyText || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function normalizeBookDocument(input: unknown): HalwaBookDocument {
  const fallback = getDefaultHalwaBook();
  if (!input || typeof input !== "object") return fallback;

  const raw = input as Record<string, unknown>;

  const chaptersRaw = Array.isArray(raw.chapters) ? raw.chapters : [];
  const chapters: HalwaBookChapter[] = [];
  const seenChapterIds = new Set<string>();

  for (let i = 0; i < chaptersRaw.length; i++) {
    const item = chaptersRaw[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || `ch-${i + 1}`)
      .trim()
      .slice(0, 64);
    if (!id || seenChapterIds.has(id)) continue;
    seenChapterIds.add(id);

    const titleTe = String(item.titleTe || "").trim().slice(0, 140);
    const titleEn = String(item.titleEn || "").trim().slice(0, 140);
    if (!titleTe && !titleEn) continue;

    chapters.push({
      id,
      order:
        Number.isFinite(Number(item.order)) && Number(item.order) >= 1
          ? Math.floor(Number(item.order))
          : chapters.length + 1,
      titleTe: titleTe || titleEn,
      titleEn: titleEn || titleTe,
      subtitleTe:
        typeof item.subtitleTe === "string" && item.subtitleTe.trim()
          ? item.subtitleTe.trim().slice(0, 200)
          : undefined,
    });
  }

  const finalChapters =
    chapters.length > 0
      ? chapters.sort((a, b) => a.order - b.order).map((c, idx) => ({ ...c, order: idx + 1 }))
      : fallback.chapters;

  const validChapterIds = new Set(finalChapters.map((c) => c.id));
  const defaultChapterId = finalChapters[0].id;

  const pagesRaw = Array.isArray(raw.pages) ? raw.pages : [];
  const pages: HalwaBookPage[] = [];
  const seenPageIds = new Set<string>();

  for (let i = 0; i < pagesRaw.length; i++) {
    const item = pagesRaw[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") continue;

    const id = String(item.id || `pg-${i + 1}`)
      .trim()
      .slice(0, 64);
    if (!id || seenPageIds.has(id)) continue;
    seenPageIds.add(id);

    const headingTe = String(item.headingTe || "").trim().slice(0, 200);
    const headingEn = String(item.headingEn || "").trim().slice(0, 200);
    const bodyTe = String(item.bodyTe || "").trim().slice(0, 8000);
    if (!headingTe && !bodyTe) continue;

    const rawStatus = String(item.status || "published").toLowerCase();
    const status: BookPageStatus =
      rawStatus === "draft" || rawStatus === "hidden" ? rawStatus : "published";

    const rawType = String(item.pageType || "content").toLowerCase();
    const pageType: HalwaBookPage["pageType"] =
      rawType === "cover" || rawType === "closing" ? rawType : "content";

    const rawKind = String(item.imageKind || "photograph").toLowerCase();
    const imageKind: BookMediaKind =
      rawKind === "illustration" ? "illustration" : "photograph";

    const chapterId = validChapterIds.has(String(item.chapterId || ""))
      ? String(item.chapterId)
      : defaultChapterId;

    pages.push({
      id,
      chapterId,
      pageOrder:
        Number.isFinite(Number(item.pageOrder)) && Number(item.pageOrder) >= 1
          ? Math.floor(Number(item.pageOrder))
          : pages.length + 1,
      pageType,
      chapterLabelTe: String(item.chapterLabelTe || "").trim().slice(0, 140),
      headingTe: headingTe || headingEn,
      headingEn: headingEn || "",
      bodyTe,
      bodyEn:
        typeof item.bodyEn === "string" && item.bodyEn.trim()
          ? item.bodyEn.trim().slice(0, 4000)
          : undefined,
      ornamentQuoteTe:
        typeof item.ornamentQuoteTe === "string" && item.ornamentQuoteTe.trim()
          ? item.ornamentQuoteTe.trim().slice(0, 200)
          : undefined,
      imageUrl: sanitizeBookImageUrl(item.imageUrl),
      imageCaptionTe:
        typeof item.imageCaptionTe === "string" && item.imageCaptionTe.trim()
          ? item.imageCaptionTe.trim().slice(0, 220)
          : null,
      imageCaptionEn:
        typeof item.imageCaptionEn === "string" && item.imageCaptionEn.trim()
          ? item.imageCaptionEn.trim().slice(0, 220)
          : null,
      imageKind,
      status,
      isEditablePlaceholder: item.isEditablePlaceholder === true,
      placeholderNote:
        typeof item.placeholderNote === "string" && item.placeholderNote.trim()
          ? item.placeholderNote.trim().slice(0, 300)
          : null,
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : undefined,
    });
  }

  const finalPages =
    pages.length > 0
      ? pages.sort((a, b) => a.pageOrder - b.pageOrder).map((p, idx) => ({ ...p, pageOrder: idx + 1 }))
      : fallback.pages;

  return {
    bookTitleTe:
      typeof raw.bookTitleTe === "string" && raw.bookTitleTe.trim()
        ? raw.bookTitleTe.trim().slice(0, 120)
        : fallback.bookTitleTe,
    bookTitleEn:
      typeof raw.bookTitleEn === "string" && raw.bookTitleEn.trim()
        ? raw.bookTitleEn.trim().slice(0, 120)
        : fallback.bookTitleEn,
    subtitleTe:
      typeof raw.subtitleTe === "string" && raw.subtitleTe.trim()
        ? raw.subtitleTe.trim().slice(0, 220)
        : fallback.subtitleTe,
    subtitleEn:
      typeof raw.subtitleEn === "string" && raw.subtitleEn.trim()
        ? raw.subtitleEn.trim().slice(0, 220)
        : fallback.subtitleEn,
    coverImageUrl: sanitizeBookImageUrl(raw.coverImageUrl) || fallback.coverImageUrl,
    chapters: finalChapters,
    pages: finalPages,
    publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    version:
      Number.isFinite(Number(raw.version)) && Number(raw.version) >= 1
        ? Math.floor(Number(raw.version))
        : 1,
  };
}

/**
 * Filters a book document down to strictly PUBLISHED pages for public visitors.
 * Unpublished drafts and hidden pages are NEVER exposed to public readers.
 */
export function filterPublishedHalwaBook(doc: HalwaBookDocument): HalwaBookDocument {
  const publishedPages = doc.pages
    .filter((p) => p.status === "published")
    .sort((a, b) => a.pageOrder - b.pageOrder)
    .map((p, idx) => ({ ...p, pageOrder: idx + 1 }));

  const activeChapterIds = new Set(publishedPages.map((p) => p.chapterId));
  const publishedChapters = doc.chapters
    .filter((c) => activeChapterIds.has(c.id))
    .sort((a, b) => a.order - b.order)
    .map((c, idx) => ({ ...c, order: idx + 1 }));

  return {
    ...doc,
    chapters: publishedChapters,
    pages: publishedPages,
  };
}

export function reorderBookPages(
  pages: HalwaBookPage[],
  fromIndex: number,
  toIndex: number
): HalwaBookPage[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= pages.length ||
    toIndex >= pages.length ||
    fromIndex === toIndex
  ) {
    return pages;
  }
  const copy = [...pages];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy.map((p, idx) => ({ ...p, pageOrder: idx + 1 }));
}

export function formatTeluguPageNumber(pageNum: number): string {
  return String(Math.max(1, Math.floor(pageNum))).padStart(2, "0");
}

export function getDefaultReadingState(): HalwaBookReadingState {
  return {
    lastPageId: null,
    lastPageIndex: 0,
    bookmarkedPageIds: [],
    theme: "antique",
    fontScale: "md",
    showEnglishTranslation: false,
    updatedAt: new Date(0).toISOString(),
  };
}

export function parseReadingState(raw: string | null): HalwaBookReadingState {
  const def = getDefaultReadingState();
  if (!raw) return def;
  try {
    const parsed = JSON.parse(raw) as Partial<HalwaBookReadingState>;
    const theme: BookReadingTheme = parsed.theme === "light" ? "light" : "antique";
    const fontScale: BookFontScale =
      parsed.fontScale === "sm" ||
      parsed.fontScale === "md" ||
      parsed.fontScale === "lg" ||
      parsed.fontScale === "xl"
        ? parsed.fontScale
        : "md";

    const bookmarkedPageIds = Array.isArray(parsed.bookmarkedPageIds)
      ? Array.from(
          new Set(
            parsed.bookmarkedPageIds
              .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
              .slice(0, 100)
          )
        )
      : [];

    return {
      lastPageId: typeof parsed.lastPageId === "string" ? parsed.lastPageId : null,
      lastPageIndex:
        Number.isFinite(Number(parsed.lastPageIndex)) && Number(parsed.lastPageIndex) >= 0
          ? Math.floor(Number(parsed.lastPageIndex))
          : 0,
      bookmarkedPageIds,
      theme,
      fontScale,
      showEnglishTranslation: parsed.showEnglishTranslation === true,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : def.updatedAt,
    };
  } catch {
    return def;
  }
}

export function togglePageBookmark(
  bookmarkedPageIds: string[],
  pageId: string
): string[] {
  if (!pageId) return bookmarkedPageIds;
  if (bookmarkedPageIds.includes(pageId)) {
    return bookmarkedPageIds.filter((id) => id !== pageId);
  }
  return [...bookmarkedPageIds, pageId];
}

export function resolveInitialPageIndex(
  pages: HalwaBookPage[],
  state: HalwaBookReadingState
): number {
  if (pages.length === 0) return 0;
  if (state.lastPageId) {
    const matched = pages.findIndex((p) => p.id === state.lastPageId);
    if (matched >= 0) return matched;
  }
  return Math.min(Math.max(0, state.lastPageIndex), pages.length - 1);
}
