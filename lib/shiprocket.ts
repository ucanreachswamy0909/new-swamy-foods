import {
  computeCourierBillableWeightGrams,
  computeParcelWeightMetrics,
  isValidIndianPincode,
  roundMoney,
  type PackageDimensions,
  type PackagingSelection,
  type PaymentType,
  type ShippingConfig,
  type ShippingQuoteResult,
  type WeightedProductInput,
} from "./shipping";
import { signShippingQuote } from "./shipping-quote-token";

export type ShiprocketRequestParams = {
  pickup_postcode: string;
  delivery_postcode: string;
  weight: string;
  cod: "0" | "1";
  length?: string;
  breadth?: string;
  height?: string;
  declared_value?: string;
};

export type ShiprocketQuoteOutcome =
  | {
      status: "ok";
      courierName: string;
      rate: number;
      totalCourierCharge: number;
      estimatedDays: string | null;
      codAvailable: boolean;
      codCharges: number;
      availableCount: number;
      courierChargeWeightGrams: number | null;
      requestParams: ShiprocketRequestParams;
    }
  | {
      status: "unconfigured";
      reason: string;
    }
  | {
      status: "unserviceable";
      reason: string;
    }
  | {
      status: "timeout" | "api_error";
      reason: string;
    };

let cachedShiprocketToken: { token: string; expiresAt: number } | null = null;

export function clearShiprocketTokenCache(): void {
  cachedShiprocketToken = null;
}

export function isShiprocketConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  const tokenEnv = env.SHIPROCKET_API_TOKEN?.trim();
  const emailEnv = env.SHIPROCKET_EMAIL?.trim();
  const passwordEnv = env.SHIPROCKET_PASSWORD?.trim();
  return Boolean(tokenEnv || (emailEnv && passwordEnv));
}

async function resolveShiprocketBearerToken(options: {
  timeoutMs: number;
  fetchImpl: typeof fetch;
  tokenOverride?: string;
  env: Record<string, string | undefined>;
}): Promise<
  | { ok: true; token: string; fromStaticToken: boolean }
  | {
      ok: false;
      status: "unconfigured" | "auth_error" | "timeout" | "api_error";
      httpStatus?: number;
      reason: string;
    }
> {
  const { timeoutMs, fetchImpl, tokenOverride, env } = options;

  const override = tokenOverride?.trim();
  if (override) {
    return { ok: true, token: override, fromStaticToken: true };
  }

  const tokenEnv = env.SHIPROCKET_API_TOKEN?.trim();
  if (tokenEnv) {
    return { ok: true, token: tokenEnv, fromStaticToken: true };
  }

  const emailEnv = env.SHIPROCKET_EMAIL?.trim();
  const passwordEnv = env.SHIPROCKET_PASSWORD?.trim();
  if (!emailEnv || !passwordEnv) {
    return {
      ok: false,
      status: "unconfigured",
      reason: "Live Shiprocket courier service is not configured on the server.",
    };
  }

  if (
    cachedShiprocketToken &&
    cachedShiprocketToken.expiresAt > Date.now() + 60_000
  ) {
    return {
      ok: true,
      token: cachedShiprocketToken.token,
      fromStaticToken: false,
    };
  }

  try {
    const authRes = await fetchImpl(
      "https://apiv2.shiprocket.in/v1/external/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailEnv, password: passwordEnv }),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!authRes.ok) {
      cachedShiprocketToken = null;
      const isAuthFailure =
        authRes.status === 401 || authRes.status === 403 || authRes.status === 400;
      console.error(
        `SHIPROCKET AUTH FAILED: HTTP ${authRes.status}. Verify server Shiprocket credentials.`
      );
      return {
        ok: false,
        status: isAuthFailure ? "auth_error" : "api_error",
        httpStatus: authRes.status,
        reason: isAuthFailure
          ? `Shiprocket authentication failed (HTTP ${authRes.status}). Verify the server Shiprocket API user credentials.`
          : `Shiprocket authentication service returned HTTP ${authRes.status}. Please retry in a moment.`,
      };
    }

    const authJson = (await authRes.json()) as { token?: string };
    const token = String(authJson?.token || "").trim();
    if (!token) {
      console.error("SHIPROCKET AUTH FAILED: Empty token returned.");
      return {
        ok: false,
        status: "auth_error",
        httpStatus: 401,
        reason:
          "Shiprocket authentication returned an empty token. Verify the server Shiprocket API user credentials.",
      };
    }

    // Shiprocket tokens remain valid for 10 days; cache for 8 days to refresh safely ahead of expiry.
    cachedShiprocketToken = {
      token,
      expiresAt: Date.now() + 8 * 24 * 60 * 60 * 1000,
    };

    return { ok: true, token, fromStaticToken: false };
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    console.error(
      "SHIPROCKET AUTH EXCEPTION:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return {
      ok: false,
      status: isTimeout ? "timeout" : "api_error",
      reason: isTimeout
        ? "Live courier authentication timed out."
        : "Unable to reach live courier authentication service.",
    };
  }
}

/**
 * Builds the verified Shiprocket `/v1/external/courier/serviceability/` query parameters.
 * Only sends officially supported fields (`pickup_postcode`, `delivery_postcode`, `weight`,
 * `cod`, and optionally `length`, `breadth`, `height`, `declared_value`).
 */
export function buildShiprocketServiceabilityQuery(params: {
  pickupPincode: string;
  destinationPincode: string;
  totalWeightGrams: number;
  dimensions?: PackageDimensions | null;
  cod?: boolean;
  declaredValue?: number;
}): { url: string; requestParams: ShiprocketRequestParams } {
  const weightKg = Math.max(
    0.1,
    Number((Math.max(1, params.totalWeightGrams) / 1000).toFixed(3))
  );

  const requestParams: ShiprocketRequestParams = {
    pickup_postcode: String(params.pickupPincode || "").trim(),
    delivery_postcode: String(params.destinationPincode || "").trim(),
    weight: String(weightKg),
    cod: params.cod ? "1" : "0",
  };

  const searchParams = new URLSearchParams();
  searchParams.set("pickup_postcode", requestParams.pickup_postcode);
  searchParams.set("delivery_postcode", requestParams.delivery_postcode);
  searchParams.set("weight", requestParams.weight);
  searchParams.set("cod", requestParams.cod);

  if (
    params.dimensions &&
    Number.isFinite(params.dimensions.lengthCm) &&
    Number.isFinite(params.dimensions.breadthCm) &&
    Number.isFinite(params.dimensions.heightCm) &&
    params.dimensions.lengthCm > 0 &&
    params.dimensions.breadthCm > 0 &&
    params.dimensions.heightCm > 0
  ) {
    requestParams.length = String(params.dimensions.lengthCm);
    requestParams.breadth = String(params.dimensions.breadthCm);
    requestParams.height = String(params.dimensions.heightCm);
    searchParams.set("length", requestParams.length);
    searchParams.set("breadth", requestParams.breadth);
    searchParams.set("height", requestParams.height);
  }

  if (
    params.declaredValue !== undefined &&
    Number.isFinite(params.declaredValue) &&
    params.declaredValue > 0
  ) {
    const safeDeclared = String(roundMoney(params.declaredValue));
    requestParams.declared_value = safeDeclared;
    searchParams.set("declared_value", safeDeclared);
  }

  return {
    url: `https://apiv2.shiprocket.in/v1/external/courier/serviceability/?${searchParams.toString()}`,
    requestParams,
  };
}

type RawShiprocketCourier = {
  courier_name?: string;
  rate?: number | string;
  freight_charge?: number | string;
  cod_charges?: number | string;
  cod?: number | string;
  etd?: string;
  estimated_delivery_days?: string | number;
  charge_weight?: number | string;
  charged_weight?: number | string;
};

function parseCourierPricing(
  courier: RawShiprocketCourier,
  isCod: boolean
): {
  freightRate: number;
  codCharges: number;
  totalCourierCharge: number;
  codAvailable: boolean;
  courierChargeWeightGrams: number | null;
} | null {
  const codAvailable = Number(courier.cod ?? 0) === 1;
  const rawRate = Number(courier.rate);
  const rawFreight = Number(courier.freight_charge);
  const rawCodCharges = Number(courier.cod_charges ?? 0);

  const validRate = Number.isFinite(rawRate) && rawRate > 0 ? roundMoney(rawRate) : null;
  const validFreight =
    Number.isFinite(rawFreight) && rawFreight > 0 ? roundMoney(rawFreight) : null;
  const parsedCodCharges =
    isCod && Number.isFinite(rawCodCharges) && rawCodCharges > 0
      ? roundMoney(rawCodCharges)
      : 0;

  let freightRate: number | null = null;
  let codCharges = parsedCodCharges;

  if (!isCod) {
    freightRate = validRate ?? validFreight;
    codCharges = 0;
  } else if (validRate !== null && validFreight !== null) {
    // Shiprocket's `rate` for COD typically includes `freight_charge + cod_charges`.
    // Keep freight and COD separate without double-charging or undercharging.
    if (validRate >= roundMoney(validFreight + codCharges) - 0.01) {
      const derivedFreight = roundMoney(validRate - codCharges);
      freightRate = derivedFreight > 0 ? derivedFreight : validFreight;
    } else {
      freightRate = validFreight;
    }
  } else if (validFreight !== null) {
    freightRate = validFreight;
  } else if (validRate !== null) {
    if (codCharges > 0 && validRate > codCharges) {
      freightRate = roundMoney(validRate - codCharges);
    } else {
      freightRate = validRate;
    }
  }

  // Strictly reject missing, negative, or ₹0 courier rates to prevent shipping losses.
  if (freightRate === null || !Number.isFinite(freightRate) || freightRate <= 0) {
    return null;
  }

  const totalCourierCharge = roundMoney(freightRate + codCharges);
  const rawChargeWeight = Number(courier.charge_weight ?? courier.charged_weight);
  const courierChargeWeightGrams =
    Number.isFinite(rawChargeWeight) && rawChargeWeight > 0
      ? Math.round(rawChargeWeight * 1000)
      : null;

  return {
    freightRate,
    codCharges,
    totalCourierCharge,
    codAvailable,
    courierChargeWeightGrams,
  };
}

/**
 * Genuine Shiprocket live courier serviceability & rate quote lookup.
 * Only executes if valid Shiprocket server credentials are configured.
 * Explicitly distinguishes unconfigured, unserviceable PIN, timeout, and API errors.
 * Never fabricates live courier quotes and never accepts missing or ₹0 rates.
 */
export async function fetchVerifiedShiprocketQuote(params: {
  pickupPincode: string;
  destinationPincode: string;
  totalWeightGrams: number;
  dimensions?: PackageDimensions | null;
  cod?: boolean;
  declaredValue?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  tokenOverride?: string;
  env?: Record<string, string | undefined>;
}): Promise<ShiprocketQuoteOutcome> {
  const timeoutMs = params.timeoutMs ?? 8000;
  const fetchImpl = params.fetchImpl ?? fetch;
  const env = params.env ?? process.env;

  const auth = await resolveShiprocketBearerToken({
    timeoutMs,
    fetchImpl,
    tokenOverride: params.tokenOverride,
    env,
  });

  if (!auth.ok) {
    return {
      status: auth.status === "auth_error" ? "api_error" : auth.status,
      reason: auth.reason,
    };
  }

  try {
    const { url, requestParams } = buildShiprocketServiceabilityQuery({
      pickupPincode: params.pickupPincode,
      destinationPincode: params.destinationPincode,
      totalWeightGrams: params.totalWeightGrams,
      dimensions: params.dimensions,
      cod: params.cod,
      declaredValue: params.declaredValue,
    });

    let res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    // If cached token expired early, clear cache and retry once with fresh login
    if (res.status === 401 && !auth.fromStaticToken) {
      cachedShiprocketToken = null;
      const retryAuth = await resolveShiprocketBearerToken({
        timeoutMs,
        fetchImpl,
        env,
      });
      if (!retryAuth.ok) {
        return {
          status:
            retryAuth.status === "auth_error" ? "api_error" : retryAuth.status,
          reason: retryAuth.reason,
        };
      }
      res = await fetchImpl(url, {
        headers: {
          Authorization: `Bearer ${retryAuth.token}`,
          "Content-Type": "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    if (res.status === 401 || res.status === 403) {
      console.error(`SHIPROCKET API AUTH ERROR: HTTP ${res.status}`);
      return {
        status: "api_error",
        reason:
          "Live courier authentication failed. Please retry in a moment or contact support.",
      };
    }

    if (!res.ok) {
      console.error(`SHIPROCKET SERVICEABILITY HTTP ${res.status}`);
      return {
        status: "api_error",
        reason: `Live courier rate service returned HTTP ${res.status}.`,
      };
    }

    let json: {
      status?: number;
      message?: string;
      data?: {
        available_courier_companies?: RawShiprocketCourier[];
      };
    };

    try {
      json = (await res.json()) as typeof json;
    } catch {
      return {
        status: "api_error",
        reason: "Live courier service returned an invalid JSON response.",
      };
    }

    if (!json || typeof json !== "object") {
      return {
        status: "api_error",
        reason: "Live courier service returned an invalid response.",
      };
    }

    const couriers = json.data?.available_courier_companies;
    if (!Array.isArray(couriers) || couriers.length === 0) {
      const apiStatus = Number(json.status);
      if (Number.isFinite(apiStatus) && apiStatus >= 500) {
        return {
          status: "api_error",
          reason:
            json.message ||
            "Live courier service encountered a temporary server error.",
        };
      }
      return {
        status: "unserviceable",
        reason:
          json.message ||
          `No live courier partners available via Shiprocket for PIN code ${params.destinationPincode}.`,
      };
    }

    const isCod = Boolean(params.cod);
    const eligibleCouriers = isCod
      ? couriers.filter((c) => Number(c.cod ?? 0) === 1)
      : couriers;

    if (isCod && eligibleCouriers.length === 0) {
      return {
        status: "unserviceable",
        reason: `Cash on Delivery (COD) is not available via Shiprocket for PIN code ${params.destinationPincode}. Please choose Prepaid payment.`,
      };
    }

    const pricedCouriers = eligibleCouriers
      .map((courier) => {
        const pricing = parseCourierPricing(courier, isCod);
        if (!pricing) return null;
        return { courier, pricing };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .sort((a, b) => a.pricing.totalCourierCharge - b.pricing.totalCourierCharge);

    const best = pricedCouriers[0];
    if (!best) {
      return {
        status: "api_error",
        reason:
          "Live courier response is missing a valid positive shipping rate. Please retry in a moment.",
      };
    }

    const estimatedDays = best.courier.etd
      ? String(best.courier.etd)
      : best.courier.estimated_delivery_days !== undefined &&
          best.courier.estimated_delivery_days !== null &&
          String(best.courier.estimated_delivery_days).trim() !== ""
        ? `${best.courier.estimated_delivery_days} days`
        : null;

    return {
      status: "ok",
      courierName: String(best.courier.courier_name || "Shiprocket Courier"),
      rate: best.pricing.freightRate,
      totalCourierCharge: best.pricing.totalCourierCharge,
      estimatedDays,
      codAvailable: best.pricing.codAvailable,
      codCharges: best.pricing.codCharges,
      availableCount: pricedCouriers.length,
      courierChargeWeightGrams: best.pricing.courierChargeWeightGrams,
      requestParams,
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    console.error(
      "VERIFIED COURIER API ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return {
      status: isTimeout ? "timeout" : "api_error",
      reason: isTimeout
        ? "Live courier rate lookup timed out."
        : "Unable to fetch live courier rates from Shiprocket.",
    };
  }
}

/**
 * Primary server-side shipping quote resolver.
 *
 * SWAMY FOODS Production Policy — Shiprocket LIVE API ONLY:
 * - Queries Shiprocket LIVE API directly for every checkout quote.
 * - Sends `chargeableWeightGrams` (max of actual packed weight and volumetric weight)
 *   and validated parcel dimensions so volumetric weight is never underbilled.
 * - Rejects missing, zero, or underpriced courier quotes (including any quote where
 *   Shiprocket's returned `charge_weight` is strictly lower than calculated chargeable weight).
 * - Never falls back to the Admin Shipping Rate Table on timeout, outage, or misconfiguration.
 * - Automatic free shipping is strictly disabled; shipping charges are always exact Shiprocket live rates.
 * - Signs every serviceable quote with an HMAC-SHA256 `quoteToken`.
 */
export async function resolveShippingQuoteWithLiveCourier(options: {
  params: {
    items: WeightedProductInput[];
    destinationPincode: string;
    packagingType?: PackagingSelection;
    paymentType?: PaymentType;
    subtotal: number;
    discount?: number;
  };
  config: ShippingConfig;
  fetchImpl?: typeof fetch;
  shiprocketTokenOverride?: string;
  env?: Record<string, string | undefined>;
  quoteSecret?: string;
  nowMs?: number;
}): Promise<ShippingQuoteResult> {
  const { params, config, fetchImpl, shiprocketTokenOverride, env, quoteSecret, nowMs } =
    options;
  const settings = config.settings;
  const destinationPincode = String(params.destinationPincode || "").trim();
  const paymentType: PaymentType =
    params.paymentType === "cod" ? "cod" : "prepaid";
  const subtotal = roundMoney(Math.max(0, Number(params.subtotal) || 0));
  const discount = roundMoney(
    Math.max(0, Math.min(subtotal, Number(params.discount) || 0))
  );

  const metrics = computeParcelWeightMetrics({
    items: params.items,
    packagingType: params.packagingType,
    settings,
  });

  const attachSignature = (quote: ShippingQuoteResult): ShippingQuoteResult => {
    if (!quote.serviceable) {
      return { ...quote, quoteToken: null };
    }
    const signed = signShippingQuote({
      quote,
      items: params.items,
      nowMs,
      secret: quoteSecret,
    });
    return {
      ...quote,
      quotedAt: signed.quotedAt,
      quoteExpiresAt: signed.quoteExpiresAt,
      quoteToken: signed.token,
    };
  };

  const makeLiveFailure = (error: string): ShippingQuoteResult => ({
    serviceable: false,
    error,
    rateSource: "verified_courier_api",
    rateSourceLabel: "Shiprocket Live",
    courierName: null,
    fallbackNotice: null,
    configSource: config.source,
    pickupPincode: settings.pickup_pincode,
    destinationPincode,
    paymentType,
    productWeightGrams: metrics.productWeightGrams,
    standardPackagingWeightGrams: metrics.standardPackagingWeightGrams,
    additionalPackagingWeightGrams: metrics.additionalPackagingWeightGrams,
    giftPackagingExtraGrams: metrics.giftPackagingExtraGrams,
    packagingWeightGrams: metrics.packagingWeightGrams,
    totalWeightGrams: metrics.totalWeightGrams,
    dimensions: metrics.dimensions,
    dimensionsSource: metrics.dimensionsSource,
    dimensionsConfigured: metrics.dimensionsConfigured,
    dimensionsWarning: metrics.dimensionsWarning,
    volumetricDivisor: metrics.volumetricDivisor,
    volumetricWeightGrams: metrics.volumetricWeightGrams,
    chargeableWeightGrams: metrics.chargeableWeightGrams,
    billableWeightGrams: metrics.billableWeightGrams,
    packagingType: metrics.packagingType,
    packagingCharge: metrics.packagingCharge,
    codAvailable: settings.cod_enabled === true,
    codCharge: 0,
    baseShippingCharge: 0,
    shippingCharge: 0,
    freeShippingEnabled: false,
    freeShippingApplied: false,
    freeShippingThreshold: null,
    amountForFreeShipping: null,
    merchantShippingSubsidy: 0,
    estimatedDays: null,
    zone: null,
    slab: null,
    itemWeights: metrics.itemWeights,
    subtotal,
    discount,
    payableTotal: roundMoney(
      Math.max(0, subtotal - discount + metrics.packagingCharge)
    ),
    quotedAt: new Date(nowMs ?? Date.now()).toISOString(),
    quoteToken: null,
    courierChargeWeightGrams: null,
    shiprocketRequestParams: null,
  });

  if (params.items.length === 0 || metrics.totalWeightGrams <= 0) {
    return makeLiveFailure("Your cart has no items to ship.");
  }

  if (metrics.configurationError) {
    return makeLiveFailure(metrics.configurationError);
  }

  if (!isValidIndianPincode(settings.pickup_pincode)) {
    return makeLiveFailure(
      "Store pickup PIN code is not configured properly. Please contact support."
    );
  }

  if (!isValidIndianPincode(destinationPincode)) {
    return makeLiveFailure("Please enter a valid 6-digit delivery PIN code.");
  }

  if (
    settings.require_dimensions_for_checkout &&
    !metrics.dimensionsConfigured
  ) {
    return makeLiveFailure(
      "Package dimensions (length, breadth, height in cm) must be configured before checkout to calculate volumetric weight."
    );
  }

  if (paymentType === "cod" && settings.cod_enabled !== true) {
    return makeLiveFailure(
      "Cash on Delivery (COD) is currently unavailable. Please choose Prepaid online payment."
    );
  }

  if (settings.blocked_pincodes?.includes(destinationPincode)) {
    return makeLiveFailure(
      `Delivery is currently unavailable for PIN code ${destinationPincode}.`
    );
  }

  const declaredValue = roundMoney(Math.max(1, subtotal - discount));
  const live = await fetchVerifiedShiprocketQuote({
    pickupPincode: settings.pickup_pincode,
    destinationPincode,
    totalWeightGrams: metrics.chargeableWeightGrams,
    dimensions: metrics.dimensions,
    cod: paymentType === "cod",
    declaredValue,
    fetchImpl,
    tokenOverride: shiprocketTokenOverride,
    env,
  });

  if (live.status === "ok") {
    // Never allow shipping loss: live rate must be strictly > 0 and courier name must be present.
    if (
      !Number.isFinite(live.rate) ||
      live.rate <= 0 ||
      !String(live.courierName || "").trim()
    ) {
      return makeLiveFailure(
        "Live Shiprocket courier returned an invalid shipping charge. Please retry in a moment."
      );
    }

    // Protect against underpriced courier responses where Shiprocket's billed weight
    // is strictly lower than our verified chargeable weight (beyond 5 g rounding tolerance).
    if (
      live.courierChargeWeightGrams !== null &&
      live.courierChargeWeightGrams + 5 < metrics.chargeableWeightGrams
    ) {
      return makeLiveFailure(
        `Live courier returned an under-weighted shipping quote (${live.courierChargeWeightGrams} g vs required ${metrics.chargeableWeightGrams} g). Please retry or contact support.`
      );
    }

    const chargeableWeightGrams = Math.max(
      metrics.chargeableWeightGrams,
      live.courierChargeWeightGrams ?? 0
    );
    const billableWeightGrams = computeCourierBillableWeightGrams(
      chargeableWeightGrams
    );

    // For COD, never charge less than Shiprocket's actual COD fee.
    const codCharge =
      paymentType === "cod"
        ? roundMoney(
            Math.max(
              live.codCharges,
              Math.max(0, Number(settings.cod_charge) || 0)
            )
          )
        : 0;

    // Automatic free shipping is disabled for production loss prevention.
    const shippingCharge = roundMoney(live.rate);

    const payableTotal = roundMoney(
      Math.max(
        0,
        subtotal -
          discount +
          shippingCharge +
          metrics.packagingCharge +
          codCharge
      )
    );

    return attachSignature({
      serviceable: true,
      error: null,
      rateSource: "verified_courier_api",
      rateSourceLabel: "Shiprocket Live",
      courierName: live.courierName,
      fallbackNotice: null,
      configSource: config.source,
      pickupPincode: settings.pickup_pincode,
      destinationPincode,
      paymentType,
      productWeightGrams: metrics.productWeightGrams,
      standardPackagingWeightGrams: metrics.standardPackagingWeightGrams,
      additionalPackagingWeightGrams: metrics.additionalPackagingWeightGrams,
      giftPackagingExtraGrams: metrics.giftPackagingExtraGrams,
      packagingWeightGrams: metrics.packagingWeightGrams,
      totalWeightGrams: metrics.totalWeightGrams,
      dimensions: metrics.dimensions,
      dimensionsSource: metrics.dimensionsSource,
      dimensionsConfigured: metrics.dimensionsConfigured,
      dimensionsWarning: metrics.dimensionsWarning,
      volumetricDivisor: metrics.volumetricDivisor,
      volumetricWeightGrams: metrics.volumetricWeightGrams,
      chargeableWeightGrams,
      billableWeightGrams,
      packagingType: metrics.packagingType,
      packagingCharge: metrics.packagingCharge,
      codAvailable: settings.cod_enabled === true && live.codAvailable,
      codCharge,
      baseShippingCharge: shippingCharge,
      shippingCharge,
      freeShippingEnabled: false,
      freeShippingApplied: false,
      freeShippingThreshold: null,
      amountForFreeShipping: null,
      merchantShippingSubsidy: 0,
      estimatedDays: live.estimatedDays,
      zone: null,
      slab: null,
      itemWeights: metrics.itemWeights,
      subtotal,
      discount,
      payableTotal,
      courierChargeWeightGrams: live.courierChargeWeightGrams,
      shiprocketRequestParams: { ...live.requestParams },
    });
  }

  // Unserviceable PIN from Shiprocket ALWAYS blocks checkout.
  if (live.status === "unserviceable") {
    return makeLiveFailure(live.reason);
  }

  // Timeout, auth failure, missing credentials, or invalid API response ALWAYS blocks checkout.
  // Admin rate-table fallback is disabled to prevent shipping losses.
  return makeLiveFailure(
    `${live.reason} Live Shiprocket shipping is required to place an order; please retry in a moment.`
  );
}

// ============================================================================
// SHIPROCKET LIVE FULFILLMENT & TRACKING APIs
// (Create Adhoc Order, Assign AWB, Schedule Pickup, Live AWB Tracking)
// ============================================================================

export type ShiprocketCreateOrderInput = {
  orderId: string;
  orderDateIso: string;
  pickupLocation?: string;
  billingCustomerName: string;
  billingAddress: string;
  billingCity: string;
  billingPincode: string;
  billingState: string;
  billingCountry?: string;
  billingEmail?: string;
  billingPhone: string;
  items: Array<{
    name: string;
    sku: string;
    units: number;
    selling_price: number;
  }>;
  paymentMethod?: "Prepaid" | "COD";
  subtotal: number;
  shippingCharges?: number;
  totalDiscount?: number;
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
};

export type ShiprocketPickupLocation = {
  id: number | null;
  pickupLocation: string;
  name: string;
  pinCode: string;
  city: string;
  state: string;
  isPrimary: boolean;
  status: number | null;
};

export type ShiprocketErrorCategory =
  | "validation"
  | "authentication"
  | "pickup_location"
  | "shiprocket_api"
  | "network_timeout";

export type ShiprocketFulfillmentError = {
  ok: false;
  status: "unconfigured" | "auth_error" | "timeout" | "api_error";
  error: string;
  errorCode?: string;
  category?: ShiprocketErrorCategory;
  field?: string | null;
  fieldErrors?: Record<string, string[]>;
  httpStatus?: number;
};

export type ShiprocketFulfillmentResult<T> =
  | { ok: true; data: T }
  | ShiprocketFulfillmentError;

const INDIAN_STATE_ALIASES: Record<string, string> = {
  ap: "Andhra Pradesh",
  "andhra pradesh": "Andhra Pradesh",
  ar: "Arunachal Pradesh",
  "arunachal pradesh": "Arunachal Pradesh",
  as: "Assam",
  assam: "Assam",
  br: "Bihar",
  bihar: "Bihar",
  cg: "Chhattisgarh",
  ct: "Chhattisgarh",
  chhattisgarh: "Chhattisgarh",
  ga: "Goa",
  goa: "Goa",
  gj: "Gujarat",
  gujarat: "Gujarat",
  hr: "Haryana",
  haryana: "Haryana",
  hp: "Himachal Pradesh",
  "himachal pradesh": "Himachal Pradesh",
  jh: "Jharkhand",
  jharkhand: "Jharkhand",
  ka: "Karnataka",
  karnataka: "Karnataka",
  kl: "Kerala",
  kerala: "Kerala",
  mp: "Madhya Pradesh",
  "madhya pradesh": "Madhya Pradesh",
  mh: "Maharashtra",
  maharashtra: "Maharashtra",
  mn: "Manipur",
  manipur: "Manipur",
  ml: "Meghalaya",
  meghalaya: "Meghalaya",
  mz: "Mizoram",
  mizoram: "Mizoram",
  nl: "Nagaland",
  nagaland: "Nagaland",
  od: "Odisha",
  or: "Odisha",
  orissa: "Odisha",
  odisha: "Odisha",
  pb: "Punjab",
  punjab: "Punjab",
  rj: "Rajasthan",
  rajasthan: "Rajasthan",
  sk: "Sikkim",
  sikkim: "Sikkim",
  tn: "Tamil Nadu",
  tamilnadu: "Tamil Nadu",
  "tamil nadu": "Tamil Nadu",
  ts: "Telangana",
  tg: "Telangana",
  telangana: "Telangana",
  tr: "Tripura",
  tripura: "Tripura",
  up: "Uttar Pradesh",
  "uttar pradesh": "Uttar Pradesh",
  uk: "Uttarakhand",
  ut: "Uttarakhand",
  uttarakhand: "Uttarakhand",
  wb: "West Bengal",
  "west bengal": "West Bengal",
  dl: "Delhi",
  delhi: "Delhi",
  "new delhi": "Delhi",
  "nct of delhi": "Delhi",
  jk: "Jammu and Kashmir",
  "jammu and kashmir": "Jammu and Kashmir",
  "jammu & kashmir": "Jammu and Kashmir",
  la: "Ladakh",
  ladakh: "Ladakh",
  ch: "Chandigarh",
  chandigarh: "Chandigarh",
  py: "Puducherry",
  pondicherry: "Puducherry",
  puducherry: "Puducherry",
  an: "Andaman and Nicobar Islands",
  "andaman and nicobar": "Andaman and Nicobar Islands",
  "andaman and nicobar islands": "Andaman and Nicobar Islands",
  dn: "Dadra and Nagar Haveli and Daman and Diu",
  dd: "Dadra and Nagar Haveli and Daman and Diu",
  ld: "Lakshadweep",
  lakshadweep: "Lakshadweep",
};

/**
 * Collapses control characters, newlines, and excess spaces into a single clean line
 * suitable for Shiprocket text fields.
 */
export function sanitizeShiprocketText(raw: unknown, maxLen: number): string {
  return String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Normalizes Indian state names and common 2-letter abbreviations (e.g., "AP" -> "Andhra Pradesh",
 * "TS" -> "Telangana", "Tamilnadu" -> "Tamil Nadu") so Shiprocket never rejects state values.
 */
export function normalizeShiprocketIndianState(raw: unknown): string {
  const cleaned = sanitizeShiprocketText(raw, 60);
  if (!cleaned) return "";
  const lookupKey = cleaned.toLowerCase().replace(/\./g, "").trim();
  return INDIAN_STATE_ALIASES[lookupKey] || cleaned;
}

/**
 * Validates whether a 10-digit normalized phone is a valid Indian mobile number (starts with 6-9).
 */
export function isValidShiprocketIndianPhone(raw: unknown): boolean {
  const normalized = normalizeShiprocketIndianPhone(raw);
  return /^[6-9][0-9]{9}$/.test(normalized);
}

/**
 * Normalizes an Indian mobile number to strictly 10 digits for Shiprocket's
 * `/orders/create/adhoc` endpoint (strips spaces, dashes, leading `+91`, `0091`, or `0`).
 * Does NOT blindly truncate arbitrary long digit strings so malformed numbers fail validation cleanly.
 */
export function normalizeShiprocketIndianPhone(raw: unknown): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 14 && digits.startsWith("0091")) return digits.slice(4);
  return digits;
}

export function isValidShiprocketEmail(raw: unknown): boolean {
  const email = String(raw ?? "").trim();
  if (!email || email.length > 120) return false;
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email);
}

export function splitShiprocketCustomerName(raw: unknown): {
  firstName: string;
  lastName: string;
} {
  const clean = sanitizeShiprocketText(raw, 100);
  if (!clean) {
    return { firstName: "Customer", lastName: "" };
  }
  const parts = clean.split(" ").filter(Boolean);
  if (parts.length === 1) {
    return { firstName: parts[0].slice(0, 50), lastName: "" };
  }
  return {
    firstName: parts[0].slice(0, 50),
    lastName: parts.slice(1).join(" ").slice(0, 50),
  };
}

export function splitShiprocketAddressLines(raw: unknown): {
  address1: string;
  address2: string;
} {
  const clean = sanitizeShiprocketText(raw, 380);
  if (clean.length <= 190) {
    return { address1: clean, address2: "" };
  }
  // Split cleanly on a word boundary within 190 chars
  let cut = clean.lastIndexOf(" ", 190);
  if (cut < 80) cut = 190;
  return {
    address1: clean.slice(0, cut).trim(),
    address2: clean.slice(cut).trim().slice(0, 190),
  };
}

function collectErrorStrings(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || value === undefined) return [];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value.slice(0, 8)) {
      out.push(...collectErrorStrings(item, depth + 1));
    }
    return out;
  }
  if (typeof value === "object") {
    const out: string[] = [];
    for (const val of Object.values(value as Record<string, unknown>).slice(0, 8)) {
      out.push(...collectErrorStrings(val, depth + 1));
    }
    return out;
  }
  return [];
}

function extractFieldErrorsMap(
  source: unknown
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return result;
  }
  for (const [field, val] of Object.entries(
    source as Record<string, unknown>
  ).slice(0, 12)) {
    const msgs = collectErrorStrings(val).slice(0, 3);
    if (msgs.length > 0) {
      result[field] = msgs;
    }
  }
  return result;
}

export type ExtractedShiprocketErrorDetails = {
  message: string;
  baseMessage: string;
  fieldErrors: Record<string, string[]>;
  primaryField: string | null;
  category: ShiprocketErrorCategory;
  errorCode: string;
  availablePickupLocations: string[];
};

/**
 * Deeply parses Shiprocket API error JSON responses across all observed response shapes:
 * - `{ message: "Oops! Invalid Data.", status_code: 422, errors: { billing_city: ["..."] } }`
 * - `{ message: "Oops! Invalid Data.", errors: { billing_address: { "0": "..." } } }`
 * - `{ message: "Wrong Pickup location entered...", data: { data: [{ pickup_location: "..." }] } }`
 * - `{ data: { errors: { ... } } }`
 * - HTTP 401/403 authentication errors
 *
 * Always identifies the exact failing field(s) when present and never returns bare
 * `"Oops! Invalid Data."` without actionable diagnostic context.
 */
export function extractShiprocketErrorDetails(
  json: Record<string, unknown> | null,
  httpStatus?: number
): ExtractedShiprocketErrorDetails {
  if (!json || typeof json !== "object") {
    const isAuth = httpStatus === 401 || httpStatus === 403;
    return {
      message: isAuth
        ? `Shiprocket authentication failed (HTTP ${httpStatus}). Verify server Shiprocket credentials.`
        : httpStatus
          ? `Shiprocket API returned HTTP ${httpStatus}.`
          : "Shiprocket API request failed.",
      baseMessage: "",
      fieldErrors: {},
      primaryField: null,
      category: isAuth ? "authentication" : "shiprocket_api",
      errorCode: isAuth ? "SHIPROCKET_AUTH_FAILED" : "SHIPROCKET_API_ERROR",
      availablePickupLocations: [],
    };
  }

  const baseMessage =
    (typeof json.message === "string" && json.message.trim()) ||
    (typeof json.error === "string" && json.error.trim()) ||
    "";

  const payloadStatus = Number(json.status_code ?? httpStatus ?? 0);
  const dataObj =
    json.data && typeof json.data === "object" && !Array.isArray(json.data)
      ? (json.data as Record<string, unknown>)
      : null;

  // Extract field-level validation errors from `json.errors` or `json.data.errors`
  let fieldErrors: Record<string, string[]> = {};
  const generalErrorList: string[] = [];

  const inspectErrorsNode = (node: unknown) => {
    if (typeof node === "string" && node.trim()) {
      generalErrorList.push(node.trim());
    } else if (Array.isArray(node)) {
      generalErrorList.push(...collectErrorStrings(node).slice(0, 6));
    } else if (node && typeof node === "object") {
      fieldErrors = { ...fieldErrors, ...extractFieldErrorsMap(node) };
    }
  };

  inspectErrorsNode(json.errors);
  if (dataObj && dataObj.errors !== undefined) {
    inspectErrorsNode(dataObj.errors);
  }

  // Shiprocket sometimes returns available pickup locations right inside `data.data` on wrong pickup errors
  const availablePickupLocations: string[] = [];
  const rawPickupCandidates = Array.isArray(dataObj?.data)
    ? (dataObj.data as Array<Record<string, unknown>>)
    : Array.isArray(json.data)
      ? (json.data as Array<Record<string, unknown>>)
      : [];
  for (const item of rawPickupCandidates.slice(0, 8)) {
    if (item && typeof item === "object") {
      const nick = String(item.pickup_location || "").trim();
      if (nick && !availablePickupLocations.includes(nick)) {
        availablePickupLocations.push(nick);
      }
    }
  }

  const fieldEntries = Object.entries(fieldErrors);
  const primaryField = fieldEntries.length > 0 ? fieldEntries[0][0] : null;
  const fieldSummaryParts = fieldEntries.map(
    ([field, msgs]) => `${field}: ${msgs.join("; ")}`
  );
  if (generalErrorList.length > 0) {
    fieldSummaryParts.push(...generalErrorList);
  }

  const combinedLower = `${baseMessage} ${fieldSummaryParts.join(" ")}`.toLowerCase();
  const isAuth =
    httpStatus === 401 ||
    httpStatus === 403 ||
    payloadStatus === 401 ||
    payloadStatus === 403 ||
    combinedLower.includes("unauthorized") ||
    combinedLower.includes("token expired") ||
    combinedLower.includes("invalid token") ||
    combinedLower.includes("invalid credentials");

  const isPickupError =
    Boolean(fieldErrors.pickup_location) ||
    availablePickupLocations.length > 0 ||
    isPickupLocationValidationError(combinedLower);

  const isValidationError =
    !isAuth &&
    (httpStatus === 422 ||
      payloadStatus === 422 ||
      fieldEntries.length > 0 ||
      combinedLower.includes("invalid data"));

  let category: ShiprocketErrorCategory = "shiprocket_api";
  let errorCode = "SHIPROCKET_API_ERROR";

  if (isAuth) {
    category = "authentication";
    errorCode = "SHIPROCKET_AUTH_FAILED";
  } else if (isPickupError) {
    category = "pickup_location";
    errorCode = "SHIPROCKET_PICKUP_LOCATION_INVALID";
  } else if (isValidationError) {
    category = "validation";
    errorCode = "SHIPROCKET_VALIDATION_FAILED";
  }

  let message: string;
  if (fieldSummaryParts.length > 0) {
    const detail = fieldSummaryParts.join(" | ").slice(0, 420);
    if (baseMessage && !detail.toLowerCase().includes(baseMessage.toLowerCase())) {
      message = `Shiprocket rejected shipment data — ${detail}`;
    } else {
      message = detail;
    }
  } else if (availablePickupLocations.length > 0) {
    message = `Shiprocket rejected pickup_location. Valid pickup locations on your Shiprocket account: ${availablePickupLocations.join(", ")}.`;
  } else if (baseMessage) {
    if (baseMessage.toLowerCase().includes("oops! invalid data")) {
      message =
        "Shiprocket rejected the shipment request (HTTP 422: Invalid Data). Check pickup location nickname, delivery city/state/PIN code, phone number, and package weight/dimensions.";
    } else {
      message = baseMessage.slice(0, 420);
    }
  } else {
    message = httpStatus
      ? `Shiprocket API returned HTTP ${httpStatus}.`
      : "Shiprocket API request failed.";
  }

  return {
    message,
    baseMessage,
    fieldErrors,
    primaryField: isPickupError && !primaryField ? "pickup_location" : primaryField,
    category,
    errorCode,
    availablePickupLocations,
  };
}

/**
 * Safely extracts actionable error messages from Shiprocket API JSON responses,
 * including nested `errors` field maps (e.g., `{ message: "Oops! Invalid Data.", errors: { pickup_location: [...] } }`).
 * Never includes credentials or raw tokens.
 */
export function extractShiprocketErrorMessage(
  json: Record<string, unknown> | null,
  httpStatus?: number
): string {
  return extractShiprocketErrorDetails(json, httpStatus).message;
}

async function callShiprocketAuthorizedJson(params: {
  url: string;
  method: "GET" | "POST";
  body?: Record<string, unknown>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  tokenOverride?: string;
  env?: Record<string, string | undefined>;
}): Promise<ShiprocketFulfillmentResult<Record<string, unknown>>> {
  const timeoutMs = params.timeoutMs ?? 12000;
  const fetchImpl = params.fetchImpl ?? fetch;
  const env = params.env ?? process.env;

  const auth = await resolveShiprocketBearerToken({
    timeoutMs,
    fetchImpl,
    tokenOverride: params.tokenOverride,
    env,
  });

  if (!auth.ok) {
    return {
      ok: false,
      status: auth.status,
      error: auth.reason,
      httpStatus: auth.httpStatus,
      category:
        auth.status === "auth_error"
          ? "authentication"
          : auth.status === "timeout"
            ? "network_timeout"
            : "shiprocket_api",
      errorCode:
        auth.status === "unconfigured"
          ? "SHIPROCKET_UNCONFIGURED"
          : auth.status === "auth_error"
            ? "SHIPROCKET_AUTH_FAILED"
            : auth.status === "timeout"
              ? "SHIPROCKET_NETWORK_TIMEOUT"
              : "SHIPROCKET_API_ERROR",
    };
  }

  const doFetch = (bearer: string) =>
    fetchImpl(params.url, {
      method: params.method,
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json",
      },
      body: params.body ? JSON.stringify(params.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

  try {
    let res = await doFetch(auth.token);

    if (res.status === 401 && !auth.fromStaticToken) {
      cachedShiprocketToken = null;
      const retryAuth = await resolveShiprocketBearerToken({
        timeoutMs,
        fetchImpl,
        env,
      });
      if (!retryAuth.ok) {
        return {
          ok: false,
          status: retryAuth.status,
          error: retryAuth.reason,
          httpStatus: retryAuth.httpStatus,
          category:
            retryAuth.status === "auth_error"
              ? "authentication"
              : retryAuth.status === "timeout"
                ? "network_timeout"
                : "shiprocket_api",
          errorCode:
            retryAuth.status === "auth_error"
              ? "SHIPROCKET_AUTH_FAILED"
              : retryAuth.status === "timeout"
                ? "SHIPROCKET_NETWORK_TIMEOUT"
                : "SHIPROCKET_API_ERROR",
        };
      }
      res = await doFetch(retryAuth.token);
    }

    const rawText = await res.text().catch(() => "");
    let json: Record<string, unknown> | null = null;
    if (rawText.trim().length > 0) {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === "object") {
          json = parsed as Record<string, unknown>;
        }
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      const details = extractShiprocketErrorDetails(json, res.status);
      return {
        ok: false,
        status: details.category === "authentication" ? "auth_error" : "api_error",
        error: details.message,
        errorCode: details.errorCode,
        category: details.category,
        field: details.primaryField,
        fieldErrors:
          Object.keys(details.fieldErrors).length > 0
            ? details.fieldErrors
            : undefined,
        httpStatus: res.status,
      };
    }

    if (res.status === 204 || rawText.trim().length === 0) {
      return { ok: true, data: {} };
    }

    if (!json || typeof json !== "object") {
      return {
        ok: false,
        status: "api_error",
        error: "Shiprocket returned an invalid JSON payload.",
        errorCode: "SHIPROCKET_API_ERROR",
        category: "shiprocket_api",
        httpStatus: res.status,
      };
    }

    return { ok: true, data: json };
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      status: isTimeout ? "timeout" : "api_error",
      error: isTimeout
        ? "Shiprocket API request timed out. Please retry in a moment."
        : err instanceof Error
          ? err.message
          : "Shiprocket API request failed.",
      errorCode: isTimeout
        ? "SHIPROCKET_NETWORK_TIMEOUT"
        : "SHIPROCKET_API_ERROR",
      category: isTimeout ? "network_timeout" : "shiprocket_api",
    };
  }
}

/**
 * Fetches registered pickup locations from the merchant's Shiprocket account
 * via `GET /v1/external/settings/company/pickup`.
 */
export async function fetchShiprocketPickupLocations(options?: {
  fetchImpl?: typeof fetch;
  tokenOverride?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}): Promise<ShiprocketFulfillmentResult<ShiprocketPickupLocation[]>> {
  const res = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/settings/company/pickup",
    method: "GET",
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
    timeoutMs: options?.timeoutMs,
  });

  if (!res.ok) return res;

  const dataObj =
    res.data.data && typeof res.data.data === "object"
      ? (res.data.data as Record<string, unknown>)
      : res.data;
  const rawList = Array.isArray(dataObj.shipping_address)
    ? dataObj.shipping_address
    : [];

  const locations: ShiprocketPickupLocation[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const pickupLocation = String(rec.pickup_location || "").trim();
    if (!pickupLocation) continue;
    locations.push({
      id: rec.id !== undefined && rec.id !== null ? Number(rec.id) || null : null,
      pickupLocation,
      name: String(rec.name || pickupLocation).trim(),
      pinCode: String(rec.pin_code || "").trim(),
      city: String(rec.city || "").trim(),
      state: String(rec.state || "").trim(),
      isPrimary:
        rec.is_primary_location === 1 ||
        rec.is_primary_location === true ||
        String(rec.is_primary_location || "") === "1",
      status:
        rec.status !== undefined && rec.status !== null
          ? Number(rec.status)
          : null,
    });
  }

  return { ok: true, data: locations };
}

function isPickupLocationValidationError(errorMessage: string): boolean {
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes("pickup_location") ||
    lower.includes("pickup location") ||
    lower.includes("wrong pickup") ||
    lower.includes("pickup address") ||
    lower.includes("warehouse")
  );
}

/**
 * Formats a clean Shiprocket `order_date` (`YYYY-MM-DD HH:mm`) in UTC/ISO without `T` or `Z`.
 */
export function formatShiprocketOrderDate(isoInput: string): string {
  const parsed = new Date(isoInput);
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export async function createShiprocketOrder(
  input: ShiprocketCreateOrderInput,
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
  }
): Promise<
  ShiprocketFulfillmentResult<{
    shiprocketOrderId: string;
    shipmentId: string;
    status: string;
    awbCode: string | null;
    courierName: string | null;
    pickupLocationUsed: string;
    raw: Record<string, unknown>;
  }>
> {
  const env = options?.env ?? process.env;
  const explicitPickup = sanitizeShiprocketText(input.pickupLocation, 60);
  const envPickup = sanitizeShiprocketText(env.SHIPROCKET_PICKUP_LOCATION, 60);
  let pickupLocation = explicitPickup || envPickup || "Primary";

  const { address1, address2 } = splitShiprocketAddressLines(input.billingAddress);
  const billingCity = sanitizeShiprocketText(input.billingCity, 30);
  const billingState = normalizeShiprocketIndianState(input.billingState);
  const billingPincode = String(input.billingPincode || "")
    .replace(/\D/g, "")
    .slice(0, 6);
  const billingPhone = normalizeShiprocketIndianPhone(input.billingPhone);
  const billingEmail = isValidShiprocketEmail(input.billingEmail)
    ? String(input.billingEmail).trim()
    : "orders@swamyfoods.co.in";
  const { firstName, lastName } = splitShiprocketCustomerName(
    input.billingCustomerName
  );

  // Clean channel order_id: remove stray chars and trailing hyphens/underscores (max 50 chars)
  const cleanOrderId = String(input.orderId || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 50)
    .replace(/[-_]+$/g, "");

  if (!cleanOrderId) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_ORDER_ID",
      category: "validation",
      field: "order_id",
      error: "Shipment cannot be created: order_id is missing or invalid.",
    };
  }
  if (!address1 || address1.length < 3) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_ADDRESS",
      category: "validation",
      field: "address",
      error:
        "Shipment cannot be created: customer delivery address is missing or too short (minimum 3 characters).",
    };
  }
  if (!billingCity) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_CITY",
      category: "validation",
      field: "city",
      error: "Shipment cannot be created: customer delivery city is missing.",
    };
  }
  if (!billingState) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_STATE",
      category: "validation",
      field: "state",
      error: "Shipment cannot be created: customer delivery state is missing.",
    };
  }
  if (!/^[1-9][0-9]{5}$/.test(billingPincode)) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_PINCODE",
      category: "validation",
      field: "pincode",
      error:
        "Shipment cannot be created: delivery PIN code is missing or invalid (must be a 6-digit Indian PIN code).",
    };
  }
  if (!/^[6-9][0-9]{9}$/.test(billingPhone)) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_PHONE",
      category: "validation",
      field: "phone",
      error:
        "Shipment cannot be created: customer mobile number is missing or invalid (must be a 10-digit Indian mobile number starting with 6-9).",
    };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_EMPTY_ITEMS",
      category: "validation",
      field: "items",
      error: "Shipment cannot be created: order has no items.",
    };
  }

  // Deduplicate SKUs and sanitize item names so Shiprocket never rejects duplicate SKUs or control chars
  const usedSkus = new Set<string>();
  const normalizedItems = input.items.map((item, idx) => {
    const cleanName = sanitizeShiprocketText(item.name, 120) || `Item ${idx + 1}`;
    const baseSku =
      String(item.sku || `SKU-${idx + 1}`)
        .trim()
        .replace(/[^A-Za-z0-9_-]/g, "")
        .slice(0, 48) || `SKU-${idx + 1}`;
    let uniqueSku = baseSku;
    let suffix = 2;
    while (usedSkus.has(uniqueSku.toLowerCase())) {
      uniqueSku = `${baseSku.slice(0, 42)}-${suffix}`;
      suffix += 1;
    }
    usedSkus.add(uniqueSku.toLowerCase());

    const units = Math.max(1, Math.floor(Number(item.units) || 1));
    const sellingPrice = Math.max(1, roundMoney(Number(item.selling_price) || 1));

    return {
      name: cleanName,
      sku: uniqueSku,
      units,
      selling_price: sellingPrice,
      discount: 0,
      tax: 0,
    };
  });

  const computedItemsSubtotal = roundMoney(
    normalizedItems.reduce((sum, it) => sum + it.selling_price * it.units, 0)
  );
  const subTotal = Math.max(1, computedItemsSubtotal || roundMoney(input.subtotal));

  const safeWeightKg = Number(Number(input.weightKg).toFixed(3));
  const safeLengthCm = Number(Number(input.lengthCm).toFixed(2));
  const safeBreadthCm = Number(Number(input.breadthCm).toFixed(2));
  const safeHeightCm = Number(Number(input.heightCm).toFixed(2));

  if (!Number.isFinite(safeWeightKg) || safeWeightKg < 0.05 || safeWeightKg > 100) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_WEIGHT",
      category: "validation",
      field: "weight",
      error:
        "Shipment cannot be created: package weight must be between 0.05 kg (50g) and 100 kg.",
    };
  }
  if (
    !Number.isFinite(safeLengthCm) ||
    safeLengthCm < 0.5 ||
    !Number.isFinite(safeBreadthCm) ||
    safeBreadthCm < 0.5 ||
    !Number.isFinite(safeHeightCm) ||
    safeHeightCm < 0.5
  ) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_DIMENSIONS",
      category: "validation",
      field: "dimensions",
      error:
        "Shipment cannot be created: package length, breadth, and height must each be at least 0.5 cm.",
    };
  }

  const formattedDate = formatShiprocketOrderDate(input.orderDateIso);

  const buildPayload = (pickup: string): Record<string, unknown> => {
    const base: Record<string, unknown> = {
      order_id: cleanOrderId,
      order_date: formattedDate,
      pickup_location: pickup,
      billing_customer_name: firstName,
      billing_last_name: lastName,
      billing_address: address1,
      ...(address2 ? { billing_address_2: address2 } : {}),
      billing_city: billingCity,
      billing_pincode: billingPincode,
      billing_state: billingState,
      billing_country: sanitizeShiprocketText(input.billingCountry || "India", 40) || "India",
      billing_email: billingEmail,
      billing_phone: billingPhone,
      shipping_is_billing: true,
      order_items: normalizedItems,
      payment_method: input.paymentMethod === "COD" ? "COD" : "Prepaid",
      sub_total: subTotal,
      length: Math.max(1, safeLengthCm),
      breadth: Math.max(1, safeBreadthCm),
      height: Math.max(1, safeHeightCm),
      weight: Math.max(0.05, safeWeightKg),
    };

    if (
      input.shippingCharges !== undefined &&
      Number.isFinite(input.shippingCharges) &&
      input.shippingCharges > 0
    ) {
      base.shipping_charges = roundMoney(input.shippingCharges);
    }
    if (
      input.totalDiscount !== undefined &&
      Number.isFinite(input.totalDiscount) &&
      input.totalDiscount > 0
    ) {
      // Shiprocket rejects orders where total_discount >= sub_total with HTTP 422 "Oops! Invalid Data."
      const clampedDiscount = roundMoney(
        Math.min(input.totalDiscount, Math.max(0, subTotal - 1))
      );
      if (clampedDiscount > 0) {
        base.total_discount = clampedDiscount;
      }
    }

    return base;
  };

  const evaluateResponse = (
    res: ShiprocketFulfillmentResult<Record<string, unknown>>
  ):
    | { ok: true; data: Record<string, unknown> }
    | ShiprocketFulfillmentError => {
    if (!res.ok) return res;

    // Handle Shiprocket HTTP 200 logical error payloads (status_code >= 400 or missing IDs)
    const payloadStatusCode = Number(res.data.status_code ?? 200);
    if (Number.isFinite(payloadStatusCode) && payloadStatusCode >= 400) {
      const details = extractShiprocketErrorDetails(res.data, payloadStatusCode);
      return {
        ok: false,
        status: details.category === "authentication" ? "auth_error" : "api_error",
        error: details.message,
        errorCode: details.errorCode,
        category: details.category,
        field: details.primaryField,
        fieldErrors:
          Object.keys(details.fieldErrors).length > 0
            ? details.fieldErrors
            : undefined,
        httpStatus: payloadStatusCode,
      };
    }

    const shiprocketOrderId = String(res.data.order_id ?? "").trim();
    const shipmentId = String(res.data.shipment_id ?? "").trim();
    if (!shiprocketOrderId || !shipmentId) {
      const details = extractShiprocketErrorDetails(res.data);
      return {
        ok: false,
        status: details.category === "authentication" ? "auth_error" : "api_error",
        error: details.message,
        errorCode: details.errorCode,
        category: details.category,
        field: details.primaryField,
        fieldErrors:
          Object.keys(details.fieldErrors).length > 0
            ? details.fieldErrors
            : undefined,
      };
    }

    return { ok: true, data: res.data };
  };

  const firstRawRes = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/orders/create/adhoc",
    method: "POST",
    body: buildPayload(pickupLocation),
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env,
  });

  let evaluated = evaluateResponse(firstRawRes);

  // If Shiprocket rejects pickup_location (on either HTTP 422 or HTTP 200 logical 422),
  // query active pickup locations once and ONLY match:
  //   1. Exact case-insensitive active nickname match, OR
  //   2. Explicit primary active pickup location ONLY when no custom pickup was specified ("Primary" default).
  // NEVER silently select an unrelated pickup location when a specific nickname was configured.
  if (
    !evaluated.ok &&
    evaluated.status === "api_error" &&
    (evaluated.category === "pickup_location" ||
      isPickupLocationValidationError(evaluated.error))
  ) {
    const pickupListRes = await fetchShiprocketPickupLocations({
      fetchImpl: options?.fetchImpl,
      tokenOverride: options?.tokenOverride,
      env,
    });
    if (pickupListRes.ok && pickupListRes.data.length > 0) {
      const activeLocations = pickupListRes.data.filter(
        (loc) => loc.status === null || loc.status === 2 || loc.status === 1
      );
      const candidates =
        activeLocations.length > 0 ? activeLocations : pickupListRes.data;
      const isDefaultPrimaryPlaceholder =
        !explicitPickup &&
        (!envPickup || envPickup.toLowerCase() === "primary");
      const exactCaseInsensitive = candidates.find(
        (loc) =>
          loc.pickupLocation.toLowerCase() === pickupLocation.toLowerCase()
      );
      const primaryMatch = isDefaultPrimaryPlaceholder
        ? candidates.find((loc) => loc.isPrimary)
        : undefined;
      const preferred = exactCaseInsensitive || primaryMatch;

      if (preferred && preferred.pickupLocation !== pickupLocation) {
        pickupLocation = preferred.pickupLocation;
        const retryRawRes = await callShiprocketAuthorizedJson({
          url: "https://apiv2.shiprocket.in/v1/external/orders/create/adhoc",
          method: "POST",
          body: buildPayload(pickupLocation),
          fetchImpl: options?.fetchImpl,
          tokenOverride: options?.tokenOverride,
          env,
        });
        evaluated = evaluateResponse(retryRawRes);
      } else {
        const availableNames = candidates
          .map((loc) => loc.pickupLocation)
          .slice(0, 8)
          .join(", ");
        return {
          ok: false,
          status: "api_error",
          errorCode: "SHIPROCKET_PICKUP_LOCATION_MISMATCH",
          category: "pickup_location",
          field: "pickup_location",
          fieldErrors: evaluated.fieldErrors,
          httpStatus: evaluated.httpStatus ?? 422,
          error: `Configured pickup location "${pickupLocation}" did not match an active Shiprocket pickup location. Active Shiprocket pickup locations: ${availableNames}. Set SHIPROCKET_PICKUP_LOCATION to an exact active nickname.`,
        };
      }
    }
  }

  if (!evaluated.ok) return evaluated;

  const shiprocketOrderId = String(evaluated.data.order_id ?? "").trim();
  const shipmentId = String(evaluated.data.shipment_id ?? "").trim();
  const awbCode =
    typeof evaluated.data.awb_code === "string" && evaluated.data.awb_code.trim()
      ? evaluated.data.awb_code.trim()
      : null;
  const courierName =
    typeof evaluated.data.courier_name === "string" &&
    evaluated.data.courier_name.trim()
      ? evaluated.data.courier_name.trim()
      : null;

  return {
    ok: true,
    data: {
      shiprocketOrderId,
      shipmentId,
      status: String(evaluated.data.status || "NEW"),
      awbCode,
      courierName,
      pickupLocationUsed: pickupLocation,
      raw: evaluated.data,
    },
  };
}

export async function assignShiprocketAwb(
  params: {
    shipmentId: string;
    courierId?: number;
  },
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
  }
): Promise<
  ShiprocketFulfillmentResult<{
    awbCode: string;
    courierName: string | null;
    courierCompanyId: number | null;
    raw: Record<string, unknown>;
  }>
> {
  const body: Record<string, unknown> = {
    shipment_id: Number(params.shipmentId) || params.shipmentId,
  };
  if (params.courierId) {
    body.courier_id = params.courierId;
  }

  const res = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/courier/assign/awb",
    method: "POST",
    body,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const responseObj =
    res.data.response && typeof res.data.response === "object"
      ? (res.data.response as Record<string, unknown>)
      : res.data;
  const dataObj =
    responseObj.data && typeof responseObj.data === "object"
      ? (responseObj.data as Record<string, unknown>)
      : responseObj;

  const awbCode = String(dataObj.awb_code || res.data.awb_code || "").trim();
  if (!awbCode) {
    return {
      ok: false,
      status: "api_error",
      error:
        typeof res.data.message === "string"
          ? res.data.message
          : "Shiprocket did not assign an AWB number.",
    };
  }

  return {
    ok: true,
    data: {
      awbCode,
      courierName: dataObj.courier_name ? String(dataObj.courier_name) : null,
      courierCompanyId:
        dataObj.courier_company_id !== undefined
          ? Number(dataObj.courier_company_id) || null
          : null,
      raw: res.data,
    },
  };
}

export async function scheduleShiprocketPickup(
  params: { shipmentId: string },
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
  }
): Promise<
  ShiprocketFulfillmentResult<{
    pickupStatus: string;
    pickupScheduledDate: string | null;
    pickupTokenNumber: string | null;
    raw: Record<string, unknown>;
  }>
> {
  const res = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/courier/generate/pickup",
    method: "POST",
    body: {
      shipment_id: [Number(params.shipmentId) || params.shipmentId],
    },
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const responseObj =
    res.data.response && typeof res.data.response === "object"
      ? (res.data.response as Record<string, unknown>)
      : res.data;

  return {
    ok: true,
    data: {
      pickupStatus: String(
        responseObj.data || res.data.pickup_status || "scheduled"
      ),
      pickupScheduledDate: responseObj.pickup_scheduled_date
        ? String(responseObj.pickup_scheduled_date)
        : null,
      pickupTokenNumber: responseObj.pickup_token_number
        ? String(responseObj.pickup_token_number)
        : null,
      raw: res.data,
    },
  };
}

export type ShiprocketTrackingScan = {
  date: string;
  status: string;
  activity: string;
  location: string;
};

export type ShiprocketLiveTrackingData = {
  awbCode: string;
  courierName: string | null;
  currentStatus: string;
  mappedOrderStatus:
    | "shipped"
    | "out_for_delivery"
    | "delivered"
    | "returned"
    | null;
  etd: string | null;
  trackUrl: string | null;
  scans: ShiprocketTrackingScan[];
  raw: Record<string, unknown>;
};

export function mapShiprocketTrackingStatusToOrderStatus(
  rawStatus: string
): "shipped" | "out_for_delivery" | "delivered" | "returned" | null {
  const s = String(rawStatus || "")
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (s.includes("rto delivered") || s.includes("returned")) return "returned";
  if (s.includes("delivered") && !s.includes("undelivered") && !s.includes("out for")) {
    return "delivered";
  }
  if (s.includes("out for delivery")) return "out_for_delivery";
  if (
    s.includes("in transit") ||
    s.includes("picked up") ||
    s.includes("shipped") ||
    s.includes("dispatched") ||
    s.includes("reached")
  ) {
    return "shipped";
  }
  return null;
}

export async function trackShiprocketAwb(
  awbCode: string,
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
  }
): Promise<ShiprocketFulfillmentResult<ShiprocketLiveTrackingData>> {
  const cleanAwb = String(awbCode || "").trim();
  if (!cleanAwb) {
    return { ok: false, status: "api_error", error: "AWB code is required." };
  }

  const res = await callShiprocketAuthorizedJson({
    url: `https://apiv2.shiprocket.in/v1/external/courier/track/awb/${encodeURIComponent(
      cleanAwb
    )}`,
    method: "GET",
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const trackingData =
    res.data.tracking_data && typeof res.data.tracking_data === "object"
      ? (res.data.tracking_data as Record<string, unknown>)
      : res.data;

  const shipmentTrackArr = Array.isArray(trackingData.shipment_track)
    ? (trackingData.shipment_track as Record<string, unknown>[])
    : [];
  const primaryTrack = shipmentTrackArr[0] || {};

  const activities = Array.isArray(trackingData.shipment_track_activities)
    ? (trackingData.shipment_track_activities as Record<string, unknown>[])
    : [];

  const currentStatus = String(
    primaryTrack.current_status ||
      trackingData.shipment_status ||
      "Status unavailable"
  ).trim();

  const scans: ShiprocketTrackingScan[] = activities.map((act) => ({
    date: String(act.date || ""),
    status: String(act.status || act["sr-status-label"] || ""),
    activity: String(act.activity || ""),
    location: String(act.location || ""),
  }));

  return {
    ok: true,
    data: {
      awbCode: cleanAwb,
      courierName: primaryTrack.courier_name
        ? String(primaryTrack.courier_name)
        : null,
      currentStatus,
      mappedOrderStatus: mapShiprocketTrackingStatusToOrderStatus(currentStatus),
      etd: primaryTrack.edd
        ? String(primaryTrack.edd)
        : trackingData.etd
          ? String(trackingData.etd)
          : null,
      trackUrl: trackingData.track_url
        ? String(trackingData.track_url)
        : null,
      scans,
      raw: res.data,
    },
  };
}

const PRIVATE_OR_LOCAL_HOST_PATTERN =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|::1|172\.(1[6-9]|2\d|3[01])\.|\[?fe80:|\[?fc|\[?fd)/i;

const SHIPROCKET_TRUSTED_LABEL_HOST_EXACT = new Set([
  "shiprocket.in",
  "shiprocket.co",
  "kartrocket.com",
]);

const SHIPROCKET_TRUSTED_LABEL_HOST_SUFFIXES = [
  ".shiprocket.in",
  ".shiprocket.co",
  ".kartrocket.com",
  ".amazonaws.com",
  ".cloudfront.net",
];

function isTrustedShiprocketLabelHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.endsWith(".local")) return false;
  if (PRIVATE_OR_LOCAL_HOST_PATTERN.test(host)) return false;
  if (SHIPROCKET_TRUSTED_LABEL_HOST_EXACT.has(host)) return true;
  return SHIPROCKET_TRUSTED_LABEL_HOST_SUFFIXES.some((suffix) =>
    host.endsWith(suffix)
  );
}

export function isSafePublicHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.endsWith(".local") || !host.includes(".")) return false;
  if (PRIVATE_OR_LOCAL_HOST_PATTERN.test(host)) return false;
  return true;
}

export function sanitizeShiprocketLabelUrl(raw: unknown): string | null {
  const candidate = String(raw ?? "").trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    if (!isTrustedShiprocketLabelHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export const SHIPROCKET_NON_CANCELLABLE_STATUSES = new Set([
  "shipped",
  "in_transit",
  "picked_up",
  "out_for_delivery",
  "delivered",
  "returned",
  "rto_initiated",
  "rto_delivered",
]);

export function canCancelShiprocketShipmentStatus(
  shipmentStatus: unknown,
  orderStatus?: unknown
): { allowed: boolean; alreadyCancelled: boolean; reason?: string } {
  const normalizedShip = String(shipmentStatus ?? "")
    .trim()
    .toLowerCase();
  const normalizedOrder = String(orderStatus ?? "")
    .trim()
    .toLowerCase();

  if (normalizedShip === "cancelled") {
    return { allowed: true, alreadyCancelled: true };
  }

  if (SHIPROCKET_NON_CANCELLABLE_STATUSES.has(normalizedShip)) {
    return {
      allowed: false,
      alreadyCancelled: false,
      reason: `Shipment cannot be cancelled because its current status is "${normalizedShip}".`,
    };
  }

  if (
    normalizedOrder === "delivered" ||
    normalizedOrder === "out_for_delivery" ||
    normalizedOrder === "returned"
  ) {
    return {
      allowed: false,
      alreadyCancelled: false,
      reason: `Shipment cannot be cancelled because the order is already "${normalizedOrder}".`,
    };
  }

  return { allowed: true, alreadyCancelled: false };
}

export function verifyShipmentOrderRelationship(params: {
  expectedShipmentId?: string | null;
  expectedShiprocketOrderId?: string | null;
  expectedAwbCode?: string | null;
  requestedShipmentId?: string | null;
  requestedShiprocketOrderId?: string | null;
  requestedAwbCode?: string | null;
}): { ok: true } | { ok: false; error: string } {
  const expShip = String(params.expectedShipmentId ?? "").trim();
  const reqShip = String(params.requestedShipmentId ?? "").trim();
  if (reqShip && expShip && reqShip !== expShip) {
    return {
      ok: false,
      error: "Requested shipment_id does not belong to the specified order.",
    };
  }

  const expOrder = String(params.expectedShiprocketOrderId ?? "").trim();
  const reqOrder = String(params.requestedShiprocketOrderId ?? "").trim();
  if (reqOrder && expOrder && reqOrder !== expOrder) {
    return {
      ok: false,
      error: "Requested shiprocket_order_id does not belong to the specified order.",
    };
  }

  const expAwb = String(params.expectedAwbCode ?? "").trim();
  const reqAwb = String(params.requestedAwbCode ?? "").trim();
  if (reqAwb && expAwb && reqAwb !== expAwb) {
    return {
      ok: false,
      error: "Requested awb_code does not belong to the specified order.",
    };
  }

  return { ok: true };
}

export async function generateShiprocketLabel(
  params: { shipmentId: string },
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  }
): Promise<
  ShiprocketFulfillmentResult<{
    labelUrl: string;
    labelCreated: boolean;
    message: string;
    raw: Record<string, unknown>;
  }>
> {
  const cleanShipmentId = String(params.shipmentId ?? "").trim();
  if (!cleanShipmentId) {
    return {
      ok: false,
      status: "api_error",
      error: "Shiprocket shipment_id is required to generate a shipping label.",
    };
  }

  const numericId = Number(cleanShipmentId);
  const idValue =
    Number.isFinite(numericId) && numericId > 0 ? numericId : cleanShipmentId;

  const res = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/courier/generate/label",
    method: "POST",
    body: {
      shipment_id: [idValue],
    },
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const responseObj =
    res.data.response && typeof res.data.response === "object"
      ? (res.data.response as Record<string, unknown>)
      : res.data;

  const rawLabelUrl =
    res.data.label_url ??
    responseObj.label_url ??
    (Array.isArray(res.data.not_created) && res.data.not_created.length > 0
      ? null
      : null);

  const labelCreatedFlag =
    res.data.label_created === 0 || res.data.label_created === false ? false : true;

  const safeLabelUrl = sanitizeShiprocketLabelUrl(rawLabelUrl);

  if (!labelCreatedFlag || !safeLabelUrl) {
    const apiMessage =
      (typeof res.data.response === "string" && res.data.response) ||
      (typeof res.data.message === "string" && res.data.message) ||
      (rawLabelUrl
        ? "Shiprocket returned an untrusted or non-HTTPS shipping label URL."
        : "Shiprocket could not generate a shipping label PDF. Verify AWB assignment first.");
    return {
      ok: false,
      status: "api_error",
      error: apiMessage,
    };
  }

  return {
    ok: true,
    data: {
      labelUrl: safeLabelUrl,
      labelCreated: true,
      message:
        (typeof res.data.response === "string" && res.data.response) ||
        (typeof res.data.message === "string" && res.data.message) ||
        "Shipping label PDF generated successfully.",
      raw: res.data,
    },
  };
}

export async function generateShiprocketManifest(
  params: { shipmentId: string },
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  }
): Promise<
  ShiprocketFulfillmentResult<{
    manifestUrl: string;
    message: string;
    raw: Record<string, unknown>;
  }>
> {
  const cleanShipmentId = String(params.shipmentId ?? "").trim();
  if (!cleanShipmentId) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_SHIPMENT_ID",
      category: "validation",
      field: "shipment_id",
      error: "Shiprocket shipment_id is required to generate a courier manifest.",
    };
  }

  const numericId = Number(cleanShipmentId);
  const idValue =
    Number.isFinite(numericId) && numericId > 0 ? numericId : cleanShipmentId;

  const res = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/manifests/generate",
    method: "POST",
    body: {
      shipment_id: [idValue],
    },
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const responseObj =
    res.data.response && typeof res.data.response === "object"
      ? (res.data.response as Record<string, unknown>)
      : res.data;

  const rawManifestUrl =
    res.data.manifest_url ?? responseObj.manifest_url ?? null;

  const safeManifestUrl = sanitizeShiprocketLabelUrl(rawManifestUrl);

  if (!safeManifestUrl) {
    const apiMessage =
      (typeof res.data.message === "string" && res.data.message) ||
      (typeof res.data.response === "string" && res.data.response) ||
      (rawManifestUrl
        ? "Shiprocket returned an untrusted or non-HTTPS manifest URL."
        : "Shiprocket could not generate a courier manifest PDF. Confirm AWB assignment and pickup status first.");
    return {
      ok: false,
      status: "api_error",
      errorCode: "SHIPROCKET_MANIFEST_FAILED",
      category: "shiprocket_api",
      error: apiMessage,
    };
  }

  return {
    ok: true,
    data: {
      manifestUrl: safeManifestUrl,
      message:
        (typeof res.data.message === "string" && res.data.message) ||
        "Courier manifest PDF generated successfully.",
      raw: res.data,
    },
  };
}

function checkShiprocketCancelError(
  data: Record<string, unknown>
): string | null {
  const statusCode = Number(data.status_code ?? data.status ?? 200);
  const rawMessage =
    typeof data.message === "string" ? data.message.trim() : "";

  if (data.status === 0 || (Number.isFinite(statusCode) && statusCode >= 400)) {
    return (
      rawMessage ||
      `Shiprocket rejected the cancellation request (status ${statusCode}).`
    );
  }
  return null;
}

export async function cancelShiprocketShipment(
  params: {
    shiprocketOrderId?: string | null;
    awbCode?: string | null;
    cancelOrder?: boolean;
  },
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  }
): Promise<
  ShiprocketFulfillmentResult<{
    cancelledBy: "awb" | "order_id" | "awb_and_order";
    referenceId: string;
    message: string;
    raw: Record<string, unknown>;
  }>
> {
  const cleanOrderId = String(params.shiprocketOrderId ?? "").trim();
  const cleanAwb = String(params.awbCode ?? "").trim();

  if (!cleanOrderId && !cleanAwb) {
    return {
      ok: false,
      status: "api_error",
      error:
        "A Shiprocket order ID or assigned AWB number is required to cancel a shipment.",
    };
  }

  const numericOrderId = Number(cleanOrderId);
  const orderIdValue =
    Number.isFinite(numericOrderId) && numericOrderId > 0
      ? numericOrderId
      : cleanOrderId;

  // Per official Shiprocket API docs:
  // - Once an AWB is assigned, cancel via POST /v1/external/orders/cancel/shipment/awbs first.
  // - If cancelOrder is also requested (or no AWB was assigned yet), call POST /v1/external/orders/cancel.
  if (cleanAwb) {
    const awbRes = await callShiprocketAuthorizedJson({
      url: "https://apiv2.shiprocket.in/v1/external/orders/cancel/shipment/awbs",
      method: "POST",
      body: { awbs: [cleanAwb] },
      timeoutMs: options?.timeoutMs,
      fetchImpl: options?.fetchImpl,
      tokenOverride: options?.tokenOverride,
      env: options?.env,
    });

    if (!awbRes.ok) return awbRes;

    const awbErr = checkShiprocketCancelError(awbRes.data);
    if (awbErr) {
      return { ok: false, status: "api_error", error: awbErr };
    }

    if (params.cancelOrder === true && cleanOrderId) {
      const orderRes = await callShiprocketAuthorizedJson({
        url: "https://apiv2.shiprocket.in/v1/external/orders/cancel",
        method: "POST",
        body: { ids: [orderIdValue] },
        timeoutMs: options?.timeoutMs,
        fetchImpl: options?.fetchImpl,
        tokenOverride: options?.tokenOverride,
        env: options?.env,
      });

      if (!orderRes.ok) return orderRes;

      const orderErr = checkShiprocketCancelError(orderRes.data);
      if (orderErr) {
        return { ok: false, status: "api_error", error: orderErr };
      }

      return {
        ok: true,
        data: {
          cancelledBy: "awb_and_order",
          referenceId: `${cleanAwb} / ${cleanOrderId}`,
          message:
            (typeof orderRes.data.message === "string" &&
              orderRes.data.message.trim()) ||
            `Shiprocket AWB ${cleanAwb} and order #${cleanOrderId} cancelled successfully.`,
          raw: { awbCancel: awbRes.data, orderCancel: orderRes.data },
        },
      };
    }

    return {
      ok: true,
      data: {
        cancelledBy: "awb",
        referenceId: cleanAwb,
        message:
          (typeof awbRes.data.message === "string" &&
            awbRes.data.message.trim()) ||
          `Shiprocket shipment AWB ${cleanAwb} cancelled successfully.`,
        raw: awbRes.data,
      },
    };
  }

  const res = await callShiprocketAuthorizedJson({
    url: "https://apiv2.shiprocket.in/v1/external/orders/cancel",
    method: "POST",
    body: { ids: [orderIdValue] },
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const orderErr = checkShiprocketCancelError(res.data);
  if (orderErr) {
    return { ok: false, status: "api_error", error: orderErr };
  }

  return {
    ok: true,
    data: {
      cancelledBy: "order_id",
      referenceId: cleanOrderId,
      message:
        (typeof res.data.message === "string" && res.data.message.trim()) ||
        `Shiprocket order #${cleanOrderId} cancelled successfully.`,
      raw: res.data,
    },
  };
}

// ============================================================================
// SAFE READ-ONLY SHIPROCKET RECONCILIATION LOOKUP HELPERS
// Strictly GET requests ONLY — NEVER creates or retries shipment creation.
// Used to safely retrieve and verify an existing Shiprocket shipment (e.g.
// after a DB write failure) before linking it to the matching Swamy Foods order.
// ============================================================================

export type ShiprocketReconciledSnapshot = {
  shiprocketOrderId: string | null;
  shiprocketShipmentId: string | null;
  channelOrderId: string | null;
  awbCode: string | null;
  courierName: string | null;
  courierCompanyId: number | null;
  rawStatus: string | null;
  normalizedStatus: string;
  pickupLocation: string | null;
  customerPincode: string | null;
  customerName: string | null;
  orderTotal: number | null;
  weightGrams: number | null;
  lengthCm: number | null;
  breadthCm: number | null;
  heightCm: number | null;
  trackingUrl: string | null;
  labelUrl: string | null;
  pickupScheduledAt: string | null;
  raw: Record<string, unknown>;
};

export function normalizeShiprocketReconciledStatus(
  rawStatus: unknown,
  awbCode?: string | null
): string {
  const s = String(rawStatus ?? "")
    .trim()
    .toLowerCase();
  if (!s) {
    return awbCode ? "awb_assigned" : "created";
  }
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("rto delivered")) return "returned";
  if (s.includes("rto")) return "rto_initiated";
  if (s.includes("delivered") && !s.includes("undelivered") && !s.includes("out for")) {
    return "delivered";
  }
  if (s.includes("out for delivery")) return "out_for_delivery";
  if (
    s.includes("in transit") ||
    s.includes("picked up") ||
    s.includes("shipped") ||
    s.includes("dispatched")
  ) {
    return "shipped";
  }
  if (s.includes("pickup scheduled") || s.includes("pickup generated") || s.includes("manifest")) {
    return "pickup_scheduled";
  }
  if (awbCode || s.includes("awb") || s.includes("ready to ship")) {
    return awbCode ? "awb_assigned" : "created";
  }
  return "created";
}

function parsePositiveNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractSnapshotFromShiprocketOrderRecord(
  orderObj: Record<string, unknown>,
  preferredShipmentId?: string | null
): ShiprocketReconciledSnapshot {
  const shipmentsRaw = Array.isArray(orderObj.shipments)
    ? (orderObj.shipments as Array<Record<string, unknown>>)
    : orderObj.shipments && typeof orderObj.shipments === "object"
      ? [orderObj.shipments as Record<string, unknown>]
      : [];

  const cleanPrefShipId = String(preferredShipmentId ?? "").trim();
  const matchedShipment =
    (cleanPrefShipId
      ? shipmentsRaw.find(
          (s) =>
            String(s.id ?? s.shipment_id ?? "").trim() === cleanPrefShipId
        )
      : null) ||
    shipmentsRaw[0] ||
    null;

  const shiprocketOrderId =
    String(
      orderObj.id ??
        orderObj.order_id ??
        matchedShipment?.order_id ??
        ""
    ).trim() || null;

  const shiprocketShipmentId =
    String(
      matchedShipment?.id ??
        matchedShipment?.shipment_id ??
        orderObj.shipment_id ??
        cleanPrefShipId ??
        ""
    ).trim() || null;

  const channelOrderId =
    String(orderObj.channel_order_id ?? matchedShipment?.channel_order_id ?? "").trim() ||
    null;

  const awbRaw = String(
    matchedShipment?.awb ??
      matchedShipment?.awb_code ??
      orderObj.awb_code ??
      ""
  ).trim();
  const awbCode = awbRaw || null;

  const courierName =
    String(
      matchedShipment?.courier ??
        matchedShipment?.courier_name ??
        orderObj.courier_name ??
        ""
    ).trim() || null;

  const courierCompanyId = parsePositiveNumber(
    matchedShipment?.courier_company_id ??
      matchedShipment?.courier_id ??
      orderObj.courier_company_id
  );

  const rawStatus =
    String(
      matchedShipment?.status ??
        orderObj.status ??
        ""
    ).trim() || null;

  const weightKg = parsePositiveNumber(
    matchedShipment?.weight ?? orderObj.weight
  );
  const weightGrams = weightKg !== null ? Math.round(weightKg * 1000) : null;

  const rawDimStr = String(matchedShipment?.dimensions ?? "").trim();
  let lengthCm = parsePositiveNumber(matchedShipment?.length ?? orderObj.length);
  let breadthCm = parsePositiveNumber(matchedShipment?.breadth ?? orderObj.breadth);
  let heightCm = parsePositiveNumber(matchedShipment?.height ?? orderObj.height);
  if ((!lengthCm || !breadthCm || !heightCm) && rawDimStr) {
    const dimParts = rawDimStr
      .split(/[xX×*]/)
      .map((p) => Number(p.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (dimParts.length === 3) {
      lengthCm = lengthCm ?? dimParts[0];
      breadthCm = breadthCm ?? dimParts[1];
      heightCm = heightCm ?? dimParts[2];
    }
  }

  const rawLabelUrl = sanitizeShiprocketLabelUrl(
    matchedShipment?.label_url ?? orderObj.label_url
  );
  const rawTrackCandidate = String(
    matchedShipment?.track_url ?? orderObj.track_url ?? ""
  ).trim();
  let trackingUrl: string | null = null;
  if (rawTrackCandidate) {
    try {
      const parsed = new URL(rawTrackCandidate);
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !parsed.username &&
        !parsed.password &&
        isSafePublicHost(parsed.hostname)
      ) {
        trackingUrl = parsed.toString();
      }
    } catch {
      trackingUrl = null;
    }
  }

  const customerPincode =
    String(
      orderObj.customer_pincode ??
        orderObj.billing_pincode ??
        matchedShipment?.customer_pincode ??
        ""
    )
      .replace(/\D/g, "")
      .slice(0, 6) || null;

  const customerName =
    String(
      orderObj.customer_name ??
        orderObj.billing_customer_name ??
        ""
    ).trim() || null;

  const orderTotal = parsePositiveNumber(
    orderObj.total ?? orderObj.sub_total ?? matchedShipment?.total
  );

  const pickupLocation =
    String(
      orderObj.pickup_location ??
        matchedShipment?.pickup_location ??
        ""
    ).trim() || null;

  const pickupScheduledAt =
    String(
      matchedShipment?.pickup_scheduled_date ??
        orderObj.pickup_scheduled_date ??
        ""
    ).trim() || null;

  return {
    shiprocketOrderId,
    shiprocketShipmentId,
    channelOrderId,
    awbCode,
    courierName,
    courierCompanyId,
    rawStatus,
    normalizedStatus: normalizeShiprocketReconciledStatus(rawStatus, awbCode),
    pickupLocation,
    customerPincode,
    customerName,
    orderTotal,
    weightGrams,
    lengthCm,
    breadthCm,
    heightCm,
    trackingUrl,
    labelUrl: rawLabelUrl,
    pickupScheduledAt,
    raw: orderObj,
  };
}

/**
 * Strictly READ-ONLY lookup of an existing Shiprocket shipment by `shipment_id`
 * via `GET /v1/external/shipments/{shipment_id}`. Never creates a shipment.
 */
export async function fetchShiprocketShipmentById(
  shipmentId: string,
  options?: {
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  }
): Promise<ShiprocketFulfillmentResult<ShiprocketReconciledSnapshot>> {
  const cleanId = String(shipmentId ?? "").trim();
  if (!/^[0-9A-Za-z_-]{1,40}$/.test(cleanId)) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_SHIPMENT_ID",
      category: "validation",
      field: "shipment_id",
      error: "A valid Shiprocket shipment_id is required.",
    };
  }

  const res = await callShiprocketAuthorizedJson({
    url: `https://apiv2.shiprocket.in/v1/external/shipments/${encodeURIComponent(
      cleanId
    )}`,
    method: "GET",
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const dataNode =
    res.data.data && typeof res.data.data === "object" && !Array.isArray(res.data.data)
      ? (res.data.data as Record<string, unknown>)
      : res.data;

  const snapshot = extractSnapshotFromShiprocketOrderRecord(
    {
      ...dataNode,
      shipments: Array.isArray(dataNode.shipments) ? dataNode.shipments : [dataNode],
      id: dataNode.order_id ?? dataNode.shiprocket_order_id ?? null,
    },
    cleanId
  );

  if (!snapshot.shiprocketShipmentId) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "SHIPROCKET_SHIPMENT_NOT_FOUND",
      category: "shiprocket_api",
      error: `Shiprocket did not return shipment details for shipment #${cleanId}.`,
    };
  }

  return { ok: true, data: snapshot };
}

/**
 * Strictly READ-ONLY lookup of an existing Shiprocket order by numeric `order_id`
 * via `GET /v1/external/orders/show/{shiprocket_order_id}`. Never creates an order.
 */
export async function fetchShiprocketOrderById(
  shiprocketOrderId: string,
  options?: {
    preferredShipmentId?: string | null;
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  }
): Promise<ShiprocketFulfillmentResult<ShiprocketReconciledSnapshot>> {
  const cleanId = String(shiprocketOrderId ?? "").trim();
  if (!/^[0-9A-Za-z_-]{1,40}$/.test(cleanId)) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_INVALID_SHIPROCKET_ORDER_ID",
      category: "validation",
      field: "shiprocket_order_id",
      error: "A valid Shiprocket order ID is required.",
    };
  }

  const res = await callShiprocketAuthorizedJson({
    url: `https://apiv2.shiprocket.in/v1/external/orders/show/${encodeURIComponent(
      cleanId
    )}`,
    method: "GET",
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const dataNode =
    res.data.data && typeof res.data.data === "object" && !Array.isArray(res.data.data)
      ? (res.data.data as Record<string, unknown>)
      : res.data;

  const snapshot = extractSnapshotFromShiprocketOrderRecord(
    dataNode,
    options?.preferredShipmentId
  );

  if (!snapshot.shiprocketOrderId && !snapshot.shiprocketShipmentId) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "SHIPROCKET_ORDER_NOT_FOUND",
      category: "shiprocket_api",
      error: `Shiprocket order #${cleanId} was not found.`,
    };
  }

  return { ok: true, data: snapshot };
}

/**
 * Strictly READ-ONLY search of existing Shiprocket orders by Swamy Foods `channel_order_id`
 * via `GET /v1/external/orders?search=...`. Never creates an order.
 */
export async function findShiprocketOrderByChannelOrderId(
  swamyOrderId: string,
  options?: {
    channelOrderIdOverride?: string | null;
    preferredShipmentId?: string | null;
    fetchImpl?: typeof fetch;
    tokenOverride?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  }
): Promise<ShiprocketFulfillmentResult<ShiprocketReconciledSnapshot>> {
  const cleanOrderId = String(swamyOrderId ?? "").trim();
  const explicitChannelOrderId = String(
    options?.channelOrderIdOverride ?? ""
  ).trim();
  if (!cleanOrderId && !explicitChannelOrderId) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "VALIDATION_MISSING_ORDER_ID",
      category: "validation",
      field: "order_id",
      error: "Order ID is required to search existing Shiprocket orders.",
    };
  }

  const searchTerm = explicitChannelOrderId || `SF-${cleanOrderId}`;
  const res = await callShiprocketAuthorizedJson({
    url: `https://apiv2.shiprocket.in/v1/external/orders?search=${encodeURIComponent(
      searchTerm
    )}`,
    method: "GET",
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
    tokenOverride: options?.tokenOverride,
    env: options?.env,
  });

  if (!res.ok) return res;

  const list = Array.isArray(res.data.data)
    ? (res.data.data as Array<Record<string, unknown>>)
    : [];

  const targetLower = cleanOrderId.toLowerCase();
  const explicitLower = explicitChannelOrderId.toLowerCase();
  const exactMatches = list.filter((entry) => {
    const ch = String(entry.channel_order_id ?? "")
      .trim()
      .toLowerCase();
    if (explicitLower) {
      return ch === explicitLower;
    }
    return (
      ch === targetLower ||
      ch === `sf-${targetLower}` ||
      ch.startsWith(`sf-${targetLower}-`) ||
      ch.startsWith(`${targetLower}-`)
    );
  });

  if (exactMatches.length === 0) {
    return {
      ok: false,
      status: "api_error",
      errorCode: "SHIPROCKET_ORDER_NOT_FOUND",
      category: "shiprocket_api",
      error: `No existing Shiprocket order matching "${searchTerm}" was found.`,
    };
  }

  // Prefer non-cancelled match or the requested shipment ID if present
  const preferred =
    (options?.preferredShipmentId
      ? exactMatches.find((entry) => {
          const snap = extractSnapshotFromShiprocketOrderRecord(
            entry,
            options.preferredShipmentId
          );
          return (
            snap.shiprocketShipmentId === String(options.preferredShipmentId).trim()
          );
        })
      : null) ||
    exactMatches.find(
      (entry) =>
        !String(entry.status ?? "")
          .trim()
          .toLowerCase()
          .includes("cancel")
    ) ||
    exactMatches[0];

  return {
    ok: true,
    data: extractSnapshotFromShiprocketOrderRecord(
      preferred,
      options?.preferredShipmentId
    ),
  };
}

/**
 * Deterministically verifies that a retrieved Shiprocket shipment/order snapshot
 * genuinely belongs to the target Swamy Foods order before linking it in Supabase.
 */
export function verifyShiprocketReconciliationMatch(params: {
  orderId: string;
  orderPincode?: string | null;
  snapshot: ShiprocketReconciledSnapshot;
}): { ok: true; matchedBy: string } | { ok: false; error: string } {
  const targetOrderId = String(params.orderId ?? "").trim();
  const targetLower = targetOrderId.toLowerCase();
  const channelOrderId = String(params.snapshot.channelOrderId ?? "").trim();
  const channelLower = channelOrderId.toLowerCase();

  if (!channelOrderId) {
    return {
      ok: false,
      error:
        "Shiprocket record is missing channel_order_id, so ownership against this Swamy Foods order could not be verified safely.",
    };
  }

  const channelMatches =
    channelLower === targetLower ||
    channelLower === `sf-${targetLower}` ||
    channelLower.startsWith(`sf-${targetLower}-`) ||
    channelLower.startsWith(`${targetLower}-`);

  if (!channelMatches) {
    return {
      ok: false,
      error: `Shiprocket shipment belongs to channel order "${channelOrderId}", which does not match Swamy Foods order "${targetOrderId}".`,
    };
  }

  const expectedPin = String(params.orderPincode ?? "")
    .replace(/\D/g, "")
    .slice(0, 6);
  const actualPin = String(params.snapshot.customerPincode ?? "")
    .replace(/\D/g, "")
    .slice(0, 6);

  if (expectedPin && actualPin && expectedPin !== actualPin) {
    return {
      ok: false,
      error: `Shiprocket delivery PIN code (${actualPin}) does not match the order's delivery PIN code (${expectedPin}).`,
    };
  }

  return {
    ok: true,
    matchedBy:
      expectedPin && actualPin
        ? "channel_order_id_and_pincode"
        : "channel_order_id",
  };
}



