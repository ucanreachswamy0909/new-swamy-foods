import { GoogleGenAI } from "@google/genai";

export const ASSISTANT_SUPPORTED_LANGUAGES = [
  { code: "en", label: "English", nativeLabel: "English" },
  { code: "te", label: "Telugu", nativeLabel: "తెలుగు" },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी" },
  { code: "ta", label: "Tamil", nativeLabel: "தமிழ்" },
  { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ" },
  { code: "ml", label: "Malayalam", nativeLabel: "മലയാളം" },
] as const;

export type AssistantLanguageCode =
  (typeof ASSISTANT_SUPPORTED_LANGUAGES)[number]["code"];

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 18;
export const MAX_ASSISTANT_RATE_LIMIT_KEYS = 10_000;

/**
 * In-memory per-instance rate-limit store for the AI assistant (SF-SEC-005).
 * LIMITATION: Across Vercel serverless instances, this Map is strictly per-instance
 * and ephemeral (resets on cold starts). It is NOT a global 18 req/min limit and
 * does NOT provide complete Gemini API quota protection. Global distributed rate
 * limiting belongs to Phase 3 (Upstash Redis) + Google Cloud API quota caps.
 */
const rateLimitStore = new Map<string, number[]>();
let lastAssistantPruneAt = 0;

function pruneAssistantRateLimitStore(nowMs: number): void {
  if (
    lastAssistantPruneAt > 0 &&
    nowMs >= lastAssistantPruneAt &&
    nowMs - lastAssistantPruneAt < RATE_LIMIT_WINDOW_MS &&
    rateLimitStore.size < MAX_ASSISTANT_RATE_LIMIT_KEYS
  ) {
    return;
  }
  lastAssistantPruneAt = nowMs;

  for (const [key, timestamps] of rateLimitStore.entries()) {
    const active = timestamps.filter((ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS);
    if (active.length === 0) {
      rateLimitStore.delete(key);
    } else {
      rateLimitStore.set(key, active);
    }
  }

  if (rateLimitStore.size >= MAX_ASSISTANT_RATE_LIMIT_KEYS) {
    const excess = rateLimitStore.size - MAX_ASSISTANT_RATE_LIMIT_KEYS + 1;
    let removed = 0;
    for (const oldestKey of rateLimitStore.keys()) {
      rateLimitStore.delete(oldestKey);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function checkAssistantRateLimit(
  subjectKey: string,
  nowMs = Date.now(),
  maxRequests = RATE_LIMIT_MAX_REQUESTS
): { allowed: boolean; retryAfterSeconds: number } {
  pruneAssistantRateLimitStore(nowMs);

  const effectiveLimit = Math.max(1, Math.floor(maxRequests));
  const existing = rateLimitStore.get(subjectKey) || [];
  const recent = existing.filter((ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS);

  if (recent.length >= effectiveLimit) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((RATE_LIMIT_WINDOW_MS - (nowMs - oldest)) / 1000)
    );
    rateLimitStore.set(subjectKey, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(nowMs);
  rateLimitStore.set(subjectKey, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function getAssistantRateLimitKeyCount(): number {
  return rateLimitStore.size;
}

export function resetAssistantRateLimitStore(): void {
  rateLimitStore.clear();
  lastAssistantPruneAt = 0;
}

export function detectAssistantLanguage(
  message: string,
  explicitLanguage?: string | null
): AssistantLanguageCode {
  if (
    explicitLanguage &&
    explicitLanguage !== "auto" &&
    ASSISTANT_SUPPORTED_LANGUAGES.some((l) => l.code === explicitLanguage)
  ) {
    return explicitLanguage as AssistantLanguageCode;
  }

  const text = String(message || "");
  // Native script Unicode range checks
  if (/[\u0C00-\u0C7F]/.test(text)) return "te"; // Telugu
  if (/[\u0900-\u097F]/.test(text)) return "hi"; // Devanagari / Hindi
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta"; // Tamil
  if (/[\u0C80-\u0CFF]/.test(text)) return "kn"; // Kannada
  if (/[\u0D00-\u0D7F]/.test(text)) return "ml"; // Malayalam

  // Romanized Indian language hints (conservative so English stays English)
  const lower = text.toLowerCase();
  if (/\b(naa order|ekkada|ela|madugula halwa entha|dhara|eppudu vastundi)\b/.test(lower)) {
    return "te";
  }
  if (/\b(mera order|kahan hai|kab aayega|kitne ka|namaste|dhanyawad)\b/.test(lower)) {
    return "hi";
  }
  if (/\b(ennoda order|enga irukku|eppo varum|vanakkam|nandri)\b/.test(lower)) {
    return "ta";
  }
  if (/\b(nanna order|elli ide|yavaga barutte|namaskara|dhanyavadagalu)\b/.test(lower)) {
    return "kn";
  }
  if (/\b(ente order|evide aanu|eppol varum|namaskaram|nanni)\b/.test(lower)) {
    return "ml";
  }

  return "en";
}

export type GroundedAssistantContext = {
  authenticated: boolean;
  customerName: string | null;
  customerOrders: Array<{
    id: string;
    order_status: string | null;
    payment_status: string | null;
    total_amount: number | string | null;
    created_at: string | null;
    items: Array<{ name: string; quantity: number; price: number }>;
    awb_code?: string | null;
    courier_name?: string | null;
    tracking_url?: string | null;
  }>;
  customerRefunds: Array<{
    order_id: string;
    amount_rupees: number;
    status: string;
    created_at: string | null;
  }>;
  customerWallet: {
    availableRupees: number;
    pendingRupees: number;
    totalRedeemedRupees: number;
    referralCode: string | null;
  } | null;
  customerTickets: Array<{
    ticket_number: string;
    category: string;
    subject: string;
    status: string;
    admin_response: string | null;
  }>;
  savedAddressCount: number;
  liveProducts: Array<{
    id: string;
    name: string;
    price: number;
    stock: number | null;
    weight_grams: number | null;
    packaging: string | null;
    halwa_type: string | null;
    category: string | null;
  }>;
  activeCoupons: Array<{
    code: string;
    discount_type: string | null;
    discount_value: number | null;
    min_order_amount: number | null;
  }>;
};

export function buildGroundedAssistantSystemPrompt(
  language: AssistantLanguageCode,
  context: GroundedAssistantContext
): string {
  const langName =
    ASSISTANT_SUPPORTED_LANGUAGES.find((l) => l.code === language)?.label ||
    "English";

  const contextSnapshot = JSON.stringify(
    {
      brand: "SWAMY FOODS — Authentic Madugula Halwa Marketplace (www.swamyfoods.co.in)",
      authenticated_customer: context.authenticated,
      customer_name: context.customerName,
      customer_orders: context.customerOrders.slice(0, 10),
      customer_refunds: context.customerRefunds.slice(0, 10),
      customer_rewards_wallet: context.customerWallet,
      customer_support_tickets: context.customerTickets.slice(0, 8),
      saved_address_count: context.savedAddressCount,
      live_in_stock_products: context.liveProducts.slice(0, 30),
      active_coupons: context.activeCoupons.slice(0, 10),
      store_policies: {
        rewards_usage:
          "Available referral rewards can only be redeemed as store credit on SWAMY FOODS checkout and cannot be withdrawn to a bank account. Pending rewards become available only after successful delivery and completion of the return/refund eligibility window.",
        delivery_partners: "Live courier shipping via Shiprocket across serviceable Indian PIN codes.",
        support_escalation:
          "Customers can escalate any unresolved order, payment, refund, or delivery question to a human Support Ticket directly inside this chat.",
      },
    },
    null,
    2
  );

  return [
    `You are the official SWAMY FOODS Smart Assistant for https://www.swamyfoods.co.in.`,
    `Always respond in ${langName} (language code: ${language}) using clear, warm, concise, accurate wording.`,
    `STRICT GROUNDING & SECURITY RULES:`,
    `1. Use ONLY the verified data in the JSON block below. NEVER invent product prices, stock levels, order statuses, AWB numbers, delivery dates, refund approvals, or coupon codes.`,
    `2. NEVER claim a refund is processed or approved unless a matching record with that status is explicitly present in customer_refunds.`,
    `3. If the customer asks about another customer's order, admin settings, partner settlements, internal payouts, or database secrets, politely refuse and explain you can only access the signed-in customer's own account and public store catalogue.`,
    `4. If authenticated_customer is false and the user asks about personal orders, refunds, addresses, or rewards, ask them to sign in to their SWAMY FOODS account.`,
    `5. If information is missing or the issue needs human action (refund dispute, damaged parcel, address correction after dispatch), honestly state what you cannot verify and advise using the "Escalate to Human Support" button.`,
    `6. Keep replies structured, scannable, and helpful (under 220 words unless comparing several products).`,
    ``,
    `VERIFIED_CONTEXT_JSON:`,
    contextSnapshot,
  ].join("\n");
}

export function buildUnconfiguredFallbackReply(
  language: AssistantLanguageCode
): string {
  const notices: Record<AssistantLanguageCode, string> = {
    en: "The live AI assistant service is not currently activated on this server. You can view your live orders, tracking, rewards, and products directly in your Personal Hub, or tap \"Escalate to Human Support\" below to raise a support ticket with our SWAMY FOODS team.",
    te: "ప్రస్తుతం ఈ సర్వర్‌లో లైవ్ AI అసిస్టెంట్ సేవ యాక్టివేట్ కాలేదు. మీరు మీ పర్సనల్ హబ్‌లో ఆర్డర్లు, ట్రాకింగ్ మరియు రివార్డులను నేరుగా చూడవచ్చు లేదా మా SWAMY FOODS బృందానికి సపోర్ట్ టికెట్ పంపడానికి \"Escalate to Human Support\" బటన్‌ను ఉపయోగించండి.",
    hi: "इस सर्वर पर लाइव AI असिस्टेंट सेवा अभी सक्रिय नहीं है। आप अपने पर्सनल हब में अपने ऑर्डर, ट्रैकिंग और रिवॉर्ड्स सीधे देख सकते हैं, या हमारी SWAMY FOODS टीम से सहायता के लिए नीचे \"Escalate to Human Support\" पर क्लिक करें।",
    ta: "இந்த சேவையகத்தில் நேரடி AI உதவியாளர் சேவை தற்போது செயல்படுத்தப்படவில்லை. உங்கள் ஆர்டர்கள், டிராக்கிங் மற்றும் ரிவார்டுகளை Personal Hub-இல் பார்க்கலாம், அல்லது கீழே உள்ள \"Escalate to Human Support\" மூலம் ஆதரவு டிக்கெட் உருவாக்கலாம்.",
    kn: "ಈ ಸರ್ವರ್‌ನಲ್ಲಿ ಲೈವ್ AI ಸಹಾಯಕ ಸೇವೆ ಪ್ರಸ್ತುತ ಸಕ್ರಿಯಗೊಂಡಿಲ್ಲ. ನಿಮ್ಮ ಆರ್ಡರ್‌ಗಳು, ಟ್ರ್ಯಾಕಿಂಗ್ ಮತ್ತು ರಿವಾರ್ಡ್‌ಗಳನ್ನು Personal Hub ನಲ್ಲಿ ನೇರವಾಗಿ ನೋಡಿ ಅಥವಾ \"Escalate to Human Support\" ಮೂಲಕ ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ರಚಿಸಿ.",
    ml: "ഈ സെർവറിൽ ലൈവ് AI അസിസ്റ്റന്റ് സേവനം നിലവിൽ സജീവമല്ല. നിങ്ങളുടെ ഓർഡറുകൾ, ട്രാക്കിംഗ്, റിവാർഡുകൾ എന്നിവ Personal Hub-ൽ നേരിട്ട് കാണാം, അല്ലെങ്കിൽ \"Escalate to Human Support\" വഴി സപ്പോർട്ട് ടിക്കറ്റ് സൃഷ്ടിക്കാം.",
  };
  return notices[language] || notices.en;
}

export type AssistantChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export async function generateGroundedAssistantReply(params: {
  message: string;
  history?: AssistantChatMessage[];
  explicitLanguage?: string | null;
  context: GroundedAssistantContext;
}): Promise<{
  configured: boolean;
  detectedLanguage: AssistantLanguageCode;
  reply: string;
  canEscalate: boolean;
  error?: string;
}> {
  const detectedLanguage = detectAssistantLanguage(
    params.message,
    params.explicitLanguage
  );

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      detectedLanguage,
      reply: buildUnconfiguredFallbackReply(detectedLanguage),
      canEscalate: true,
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const systemInstruction = buildGroundedAssistantSystemPrompt(
      detectedLanguage,
      params.context
    );

    const safeHistory = (params.history || [])
      .slice(-6)
      .filter((m) => m && typeof m.content === "string" && m.content.trim())
      .map((m) => ({
        role: m.role === "assistant" ? ("model" as const) : ("user" as const),
        parts: [{ text: m.content.trim().slice(0, 1200) }],
      }));

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: [
        ...safeHistory,
        {
          role: "user",
          parts: [{ text: params.message.trim().slice(0, 1500) }],
        },
      ],
      config: {
        systemInstruction,
        maxOutputTokens: 700,
      },
    });

    const text = (response.text || "").trim();
    if (!text) {
      return {
        configured: true,
        detectedLanguage,
        reply: buildUnconfiguredFallbackReply(detectedLanguage),
        canEscalate: true,
        error: "Empty model response",
      };
    }

    return {
      configured: true,
      detectedLanguage,
      reply: text,
      canEscalate: true,
    };
  } catch (err) {
    console.error("[SWAMY ASSISTANT] Gemini API error:", err);
    return {
      configured: true,
      detectedLanguage,
      reply:
        "I could not reach the assistant service right now. Please try again in a moment, or use Escalate to Human Support below so our team can assist you directly.",
      canEscalate: true,
      error: "Assistant service temporarily unavailable.",
    };
  }
}
