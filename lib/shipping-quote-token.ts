import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  DEFAULT_QUOTE_TTL_MS,
  roundMoney,
  type ShippingQuoteResult,
  type WeightedProductInput,
} from "./shipping";

let ephemeralNonProdSecret: string | null = null;
let warnedQuoteSecretFallback = false;

type SignedQuoteClaims = {
  v: 1;
  fp: string;
  iat: number;
  exp: number;
  rateSource: ShippingQuoteResult["rateSource"];
  courierName: string | null;
  shippingCharge: number;
  baseShippingCharge: number;
  packagingCharge: number;
  codCharge: number;
  payableTotal: number;
  chargeableWeightGrams: number;
  pickupPincode: string;
  destinationPincode: string;
  paymentType: ShippingQuoteResult["paymentType"];
  packagingType: ShippingQuoteResult["packagingType"];
};

export function isQuoteSigningSecretConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  const candidates = [
    env.SHIPPING_QUOTE_SECRET,
    env.INVOICE_SECRET,
    env.RAZORPAY_LIVE_KEY_SECRET,
    env.RAZORPAY_TEST_KEY_SECRET,
    env.RAZORPAY_KEY_SECRET,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ];
  return candidates.some((candidate) => Boolean(String(candidate || "").trim()));
}

function resolveQuoteSigningSecret(
  overrideSecret?: string,
  env: Record<string, string | undefined> = process.env
): string {
  const primarySecret = String(overrideSecret || env.SHIPPING_QUOTE_SECRET || "").trim();
  if (primarySecret) return primarySecret;

  const fallbackCandidates = [
    env.INVOICE_SECRET,
    env.RAZORPAY_LIVE_KEY_SECRET,
    env.RAZORPAY_TEST_KEY_SECRET,
    env.RAZORPAY_KEY_SECRET,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ];

  for (const candidate of fallbackCandidates) {
    const trimmed = String(candidate || "").trim();
    if (trimmed) {
      if (!warnedQuoteSecretFallback) {
        warnedQuoteSecretFallback = true;
        console.warn(
          "[SECURITY] SHIPPING_QUOTE_SECRET is not set; using fallback signing secret. Configure a dedicated SHIPPING_QUOTE_SECRET for secret domain separation."
        );
      }
      return trimmed;
    }
  }

  const isProduction =
    env.NODE_ENV === "production" || env.VERCEL_ENV === "production";
  if (isProduction) {
    throw new Error(
      "Shipping quote signing secret is not configured on the server. Set SHIPPING_QUOTE_SECRET."
    );
  }

  if (!ephemeralNonProdSecret) {
    ephemeralNonProdSecret = randomBytes(32).toString("hex");
  }
  return ephemeralNonProdSecret;
}

/**
 * Deterministic SHA-256 fingerprint binding a shipping quote to:
 * exact cart items & quantities, unit weights, packaging selection,
 * pickup PIN, destination PIN, payment type, courier & rate, and totals.
 */
export function buildShippingQuoteFingerprint(params: {
  quote: ShippingQuoteResult;
  items: WeightedProductInput[];
}): string {
  const { quote, items } = params;

  const normalizedItems = (items || [])
    .map((item) => {
      const resolved = quote.itemWeights.find(
        (entry) => String(entry.id) === String(item.id)
      );
      return {
        id: String(item.id).trim().toLowerCase(),
        quantity: Number(item.quantity || 0),
        unitWeightGrams:
          resolved?.unitWeightGrams ?? Number(item.sf_weight_grams || 0),
        price: roundMoney(Number(item.price || 0)),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  const canonical = {
    items: normalizedItems,
    pickupPincode: String(quote.pickupPincode || "").trim(),
    destinationPincode: String(quote.destinationPincode || "").trim(),
    packagingType: quote.packagingType,
    paymentType: quote.paymentType,
    productWeightGrams: Math.round(quote.productWeightGrams),
    packagingWeightGrams: Math.round(quote.packagingWeightGrams),
    totalWeightGrams: Math.round(quote.totalWeightGrams),
    volumetricWeightGrams: quote.volumetricWeightGrams,
    chargeableWeightGrams: Math.round(quote.chargeableWeightGrams),
    dimensions: quote.dimensions
      ? {
          l: quote.dimensions.lengthCm,
          b: quote.dimensions.breadthCm,
          h: quote.dimensions.heightCm,
        }
      : null,
    rateSource: quote.rateSource,
    courierName: quote.courierName || null,
    baseShippingPaise: Math.round(quote.baseShippingCharge * 100),
    shippingPaise: Math.round(quote.shippingCharge * 100),
    packagingPaise: Math.round(quote.packagingCharge * 100),
    codPaise: Math.round(quote.codCharge * 100),
    subtotalPaise: Math.round(quote.subtotal * 100),
    discountPaise: Math.round(quote.discount * 100),
    payablePaise: Math.round(quote.payableTotal * 100),
  };

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function signShippingQuote(params: {
  quote: ShippingQuoteResult;
  items: WeightedProductInput[];
  ttlMs?: number;
  nowMs?: number;
  secret?: string;
}): {
  token: string;
  quotedAt: string;
  quoteExpiresAt: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = Math.max(60_000, params.ttlMs ?? DEFAULT_QUOTE_TTL_MS);
  const expMs = nowMs + ttlMs;

  const claims: SignedQuoteClaims = {
    v: 1,
    fp: buildShippingQuoteFingerprint({
      quote: params.quote,
      items: params.items,
    }),
    iat: nowMs,
    exp: expMs,
    rateSource: params.quote.rateSource,
    courierName: params.quote.courierName || null,
    shippingCharge: roundMoney(params.quote.shippingCharge),
    baseShippingCharge: roundMoney(params.quote.baseShippingCharge),
    packagingCharge: roundMoney(params.quote.packagingCharge),
    codCharge: roundMoney(params.quote.codCharge),
    payableTotal: roundMoney(params.quote.payableTotal),
    chargeableWeightGrams: Math.round(params.quote.chargeableWeightGrams),
    pickupPincode: params.quote.pickupPincode,
    destinationPincode: params.quote.destinationPincode,
    paymentType: params.quote.paymentType,
    packagingType: params.quote.packagingType,
  };

  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString(
    "base64url"
  );
  const signingSecret = resolveQuoteSigningSecret(params.secret);
  const sigHex = createHmac("sha256", signingSecret)
    .update(payloadB64)
    .digest("hex");

  return {
    token: `${payloadB64}.${sigHex}`,
    quotedAt: new Date(nowMs).toISOString(),
    quoteExpiresAt: new Date(expMs).toISOString(),
  };
}

export function verifyShippingQuoteToken(params: {
  token: string;
  currentQuote: ShippingQuoteResult;
  currentItems: WeightedProductInput[];
  nowMs?: number;
  secret?: string;
}):
  | { ok: true; claims: SignedQuoteClaims }
  | { ok: false; expired?: boolean; reason: string } {
  const rawToken = String(params.token || "").trim();
  const dotIndex = rawToken.lastIndexOf(".");
  if (!rawToken || dotIndex <= 0) {
    return { ok: false, reason: "Invalid shipping quote token." };
  }

  const payloadB64 = rawToken.slice(0, dotIndex);
  const suppliedSig = rawToken.slice(dotIndex + 1);
  if (!payloadB64 || !suppliedSig) {
    return { ok: false, reason: "Invalid shipping quote signature." };
  }

  const signingSecret = resolveQuoteSigningSecret(params.secret);
  const expectedSig = createHmac("sha256", signingSecret)
    .update(payloadB64)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedSig, "utf8");
  const suppliedBuf = Buffer.from(suppliedSig, "utf8");

  if (
    expectedBuf.length !== suppliedBuf.length ||
    !timingSafeEqual(expectedBuf, suppliedBuf)
  ) {
    return { ok: false, reason: "Shipping quote signature verification failed." };
  }

  let claims: SignedQuoteClaims;
  try {
    claims = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as SignedQuoteClaims;
  } catch {
    return { ok: false, reason: "Malformed shipping quote token." };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (!claims || claims.v !== 1 || !Number.isFinite(claims.exp)) {
    return { ok: false, reason: "Unsupported shipping quote token." };
  }

  if (nowMs > claims.exp) {
    return {
      ok: false,
      expired: true,
      reason:
        "Your shipping quote has expired. Please review the refreshed shipping charge before paying.",
    };
  }

  const currentFp = buildShippingQuoteFingerprint({
    quote: params.currentQuote,
    items: params.currentItems,
  });

  if (claims.fp !== currentFp) {
    return {
      ok: false,
      reason:
        "Cart items, weights, packaging, PIN code, or live courier rates changed since this quote was generated. Please review the updated shipping charge and try again.",
    };
  }

  return { ok: true, claims };
}
