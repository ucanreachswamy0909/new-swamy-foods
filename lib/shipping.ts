export type PackagingSelection = "standard" | "gift";

export type PaymentType = "prepaid" | "cod";

export type ServiceabilityMode =
  | "all_indian_pincodes"
  | "zone_whitelist"
  | "whitelist_only"
  | "blacklist_excluded";

export type PackageDimensions = {
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
};

export type ShippingSettings = {
  id: string;
  pickup_pincode: string;
  packaging_weight_grams: number;
  additional_packaging_weight_grams: number;
  gift_packaging_extra_grams: number;
  gift_packaging_charge: number;
  free_shipping_enabled: boolean;
  free_shipping_threshold: number | null;
  free_shipping_applies_to_discounted: boolean;
  default_product_weight_grams: number;
  default_package_length_cm: number | null;
  default_package_breadth_cm: number | null;
  default_package_height_cm: number | null;
  volumetric_divisor: number;
  require_dimensions_for_checkout: boolean;
  serviceability_mode: ServiceabilityMode;
  serviceable_pincodes: string[];
  blocked_pincodes: string[];
  use_verified_courier_api: boolean;
  courier_provider: "rate_table" | "shiprocket";
  courier_fallback_to_rate_table: boolean;
  cod_enabled: boolean;
  cod_charge: number;
  updated_at?: string;
};

export type ShippingZone = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  pincode_prefixes: string[];
  exact_pincodes: string[];
  is_serviceable: boolean;
  estimated_days?: string | null;
  priority: number;
  is_default: boolean;
  is_active: boolean;
};

export type ShippingRateSlab = {
  id: string;
  zone_id: string;
  label: string;
  min_weight_grams: number;
  max_weight_grams: number | null;
  rate: number;
  additional_per_kg_rate: number;
  is_active: boolean;
};

export type ShippingConfig = {
  settings: ShippingSettings;
  zones: ShippingZone[];
  slabs: ShippingRateSlab[];
  source: "database" | "default_fallback";
};

export type WeightedProductInput = {
  id: string;
  name?: string | null;
  quantity: number;
  price?: number;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
  sf_length_cm?: number | null;
  sf_breadth_cm?: number | null;
  sf_height_cm?: number | null;
};

export type ItemWeightBreakdown = {
  id: string;
  name: string;
  quantity: number;
  unitWeightGrams: number;
  lineWeightGrams: number;
  packaging: string | null;
  weightSource: "database" | "name_parsed" | "default_fallback";
};

export type ShippingQuoteResult = {
  serviceable: boolean;
  error: string | null;
  rateSource: "admin_rate_table" | "verified_courier_api";
  rateSourceLabel: string;
  courierName: string | null;
  fallbackNotice: string | null;
  configSource: "database" | "default_fallback";
  pickupPincode: string;
  destinationPincode: string;
  paymentType: PaymentType;
  productWeightGrams: number;
  standardPackagingWeightGrams: number;
  additionalPackagingWeightGrams: number;
  giftPackagingExtraGrams: number;
  packagingWeightGrams: number;
  totalWeightGrams: number;
  dimensions: PackageDimensions | null;
  dimensionsSource: "product" | "settings_default" | "none";
  dimensionsConfigured: boolean;
  dimensionsWarning: string | null;
  volumetricDivisor: number;
  volumetricWeightGrams: number | null;
  chargeableWeightGrams: number;
  billableWeightGrams: number;
  packagingType: PackagingSelection;
  packagingCharge: number;
  codAvailable: boolean;
  codCharge: number;
  baseShippingCharge: number;
  shippingCharge: number;
  freeShippingEnabled: boolean;
  freeShippingApplied: boolean;
  freeShippingThreshold: number | null;
  amountForFreeShipping: number | null;
  merchantShippingSubsidy: number;
  estimatedDays: string | null;
  zone: {
    id: string;
    code: string;
    name: string;
  } | null;
  slab: {
    id: string;
    label: string;
    minWeightGrams: number;
    maxWeightGrams: number | null;
    rate: number;
    additionalPerKgRate: number;
  } | null;
  itemWeights: ItemWeightBreakdown[];
  subtotal: number;
  discount: number;
  payableTotal: number;
  quotedAt?: string;
  quoteExpiresAt?: string;
  quoteToken?: string | null;
  courierChargeWeightGrams?: number | null;
  shiprocketRequestParams?: Record<string, string> | null;
};

export const DEFAULT_VOLUMETRIC_DIVISOR = 5000;
export const MIN_VOLUMETRIC_DIVISOR = 1000;
export const MAX_VOLUMETRIC_DIVISOR = 10000;
export const MAX_DIMENSION_CM = 300;
export const MAX_STACKED_HEIGHT_CM = 3000;
export const DEFAULT_QUOTE_TTL_MS = 15 * 60 * 1000;

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundDimensionCm(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Standard Indian courier billing weight rounding (500 g increments).
 * Example: 350 g -> 500 g; 600 g -> 1,000 g; 1,100 g -> 1,500 g.
 */
export function computeCourierBillableWeightGrams(
  totalWeightGrams: number,
  incrementGrams = 500
): number {
  const safeWeight = Math.max(0, Math.round(Number(totalWeightGrams) || 0));
  if (safeWeight <= 0) return 0;
  const step = Math.max(100, Math.round(Number(incrementGrams) || 500));
  return Math.ceil(safeWeight / step) * step;
}

/**
 * Computes volumetric weight in grams using the verified domestic courier formula:
 * volumetric_kg = (length_cm * breadth_cm * height_cm) / volumetric_divisor (Shiprocket default: 5000).
 * Rounds UP (Math.ceil) so volumetric grams never round down across courier weight slabs.
 * Returns null if valid positive dimensions or a valid divisor are not provided.
 */
export function computeVolumetricWeightGrams(
  dimensions: PackageDimensions | null | undefined,
  volumetricDivisor = DEFAULT_VOLUMETRIC_DIVISOR
): number | null {
  if (!dimensions) return null;
  const length = Number(dimensions.lengthCm);
  const breadth = Number(dimensions.breadthCm);
  const height = Number(dimensions.heightCm);
  const divisor = Number(volumetricDivisor);

  if (
    !Number.isFinite(length) ||
    !Number.isFinite(breadth) ||
    !Number.isFinite(height) ||
    !Number.isFinite(divisor) ||
    length <= 0 ||
    breadth <= 0 ||
    height <= 0 ||
    length > MAX_DIMENSION_CM ||
    breadth > MAX_DIMENSION_CM ||
    height > MAX_STACKED_HEIGHT_CM ||
    divisor < MIN_VOLUMETRIC_DIVISOR ||
    divisor > MAX_VOLUMETRIC_DIVISOR
  ) {
    return null;
  }

  const volumetricKg = (length * breadth * height) / divisor;
  const volumetricGrams = Math.ceil(volumetricKg * 1000 - 1e-9);
  if (!Number.isFinite(volumetricGrams) || volumetricGrams > 10_000_000) {
    return null;
  }
  return Math.max(1, volumetricGrams);
}

export function computeChargeableWeightGrams(
  actualWeightGrams: number,
  volumetricWeightGrams: number | null
): number {
  const actual = Math.max(0, Math.round(Number(actualWeightGrams) || 0));
  const volumetric =
    volumetricWeightGrams !== null &&
    Number.isFinite(volumetricWeightGrams) &&
    volumetricWeightGrams > 0
      ? Math.ceil(volumetricWeightGrams)
      : 0;
  return Math.max(actual, volumetric);
}

function isDimensionProvided(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "";
}

function isValidSingleDimension(value: number, maxCm = MAX_DIMENSION_CM): boolean {
  return Number.isFinite(value) && value > 0 && value <= maxCm;
}

export function resolvePackageDimensions(
  items: WeightedProductInput[],
  settings: ShippingSettings
): {
  dimensions: PackageDimensions | null;
  source: "product" | "settings_default" | "none";
  dimensionsError: string | null;
} {
  if (Array.isArray(items) && items.length > 0) {
    let allProductsHaveDimensions = true;
    let maxLength = 0;
    let maxBreadth = 0;
    let totalHeight = 0;

    for (const item of items) {
      const hasL = isDimensionProvided(item.sf_length_cm);
      const hasB = isDimensionProvided(item.sf_breadth_cm);
      const hasH = isDimensionProvided(item.sf_height_cm);
      const anyProvided = hasL || hasB || hasH;

      if (!anyProvided) {
        allProductsHaveDimensions = false;
        continue;
      }

      const l = Number(item.sf_length_cm);
      const b = Number(item.sf_breadth_cm);
      const h = Number(item.sf_height_cm);
      const qty = Math.max(1, Math.round(Number(item.quantity) || 1));

      if (
        !hasL ||
        !hasB ||
        !hasH ||
        !isValidSingleDimension(l) ||
        !isValidSingleDimension(b) ||
        !isValidSingleDimension(h)
      ) {
        return {
          dimensions: null,
          source: "none",
          dimensionsError: `Product "${item.name || item.id}" has incomplete or invalid package dimensions (length, breadth, height in cm must each be between 0.01 and ${MAX_DIMENSION_CM} cm).`,
        };
      }

      maxLength = Math.max(maxLength, l);
      maxBreadth = Math.max(maxBreadth, b);
      totalHeight += h * qty;
    }

    if (
      allProductsHaveDimensions &&
      maxLength > 0 &&
      maxBreadth > 0 &&
      totalHeight > 0
    ) {
      if (totalHeight > MAX_STACKED_HEIGHT_CM) {
        return {
          dimensions: null,
          source: "none",
          dimensionsError: `Combined parcel height (${roundDimensionCm(totalHeight)} cm) exceeds the maximum supported shipping dimension.`,
        };
      }
      return {
        dimensions: {
          lengthCm: roundDimensionCm(maxLength),
          breadthCm: roundDimensionCm(maxBreadth),
          heightCm: roundDimensionCm(totalHeight),
        },
        source: "product",
        dimensionsError: null,
      };
    }
  }

  const hasDefL = isDimensionProvided(settings.default_package_length_cm);
  const hasDefB = isDimensionProvided(settings.default_package_breadth_cm);
  const hasDefH = isDimensionProvided(settings.default_package_height_cm);

  if (hasDefL || hasDefB || hasDefH) {
    const defL = Number(settings.default_package_length_cm);
    const defB = Number(settings.default_package_breadth_cm);
    const defH = Number(settings.default_package_height_cm);

    if (
      !hasDefL ||
      !hasDefB ||
      !hasDefH ||
      !isValidSingleDimension(defL) ||
      !isValidSingleDimension(defB) ||
      !isValidSingleDimension(defH)
    ) {
      return {
        dimensions: null,
        source: "none",
        dimensionsError: `Default package dimensions in shipping settings are incomplete or invalid (length, breadth, height in cm must each be between 0.01 and ${MAX_DIMENSION_CM} cm).`,
      };
    }

    return {
      dimensions: {
        lengthCm: roundDimensionCm(defL),
        breadthCm: roundDimensionCm(defB),
        heightCm: roundDimensionCm(defH),
      },
      source: "settings_default",
      dimensionsError: null,
    };
  }

  return {
    dimensions: null,
    source: "none",
    dimensionsError: null,
  };
}

export function isValidIndianPincode(pincode: string): boolean {
  return /^[1-9][0-9]{5}$/.test(String(pincode || "").trim());
}

export function normalizePincode(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "").slice(0, 6);
}

export function normalizePincodeList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return Array.from(
      new Set(
        value
          .map((entry) => String(entry ?? "").trim())
          .filter((entry) => /^[0-9]{2,6}$/.test(entry))
      )
    );
  }
  if (typeof value === "string") {
    return Array.from(
      new Set(
        value
          .split(/[\s,;]+/)
          .map((entry) => entry.trim())
          .filter((entry) => /^[0-9]{2,6}$/.test(entry))
      )
    );
  }
  return [];
}

export function formatWeightGrams(grams: number): string {
  const safeGrams = Math.max(0, Math.round(Number(grams) || 0));
  if (safeGrams >= 1000) {
    const kg = safeGrams / 1000;
    const formatted = Number.isInteger(kg)
      ? String(kg)
      : kg.toFixed(2).replace(/\.?0+$/, "");
    return `${formatted} kg (${safeGrams.toLocaleString("en-IN")} g)`;
  }
  return `${safeGrams} g`;
}

export function parseWeightGramsFromName(name: string | null | undefined): number | null {
  const text = String(name || "");
  if (!text) return null;

  const kgMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilogram|kilograms)\b/i);
  if (kgMatch) {
    const kg = Number(kgMatch[1]);
    if (Number.isFinite(kg) && kg > 0 && kg <= 100) {
      return Math.round(kg * 1000);
    }
  }

  const gMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|gms|gram|grams)\b/i);
  if (gMatch) {
    const g = Number(gMatch[1]);
    if (Number.isFinite(g) && g > 0 && g <= 100000) {
      return Math.round(g);
    }
  }

  return null;
}

/**
 * Loss-preventing default shipping configuration:
 * - Free shipping is strictly DISABLED by default (`free_shipping_enabled: false`, `free_shipping_threshold: null`).
 * - Silent fallback from Shiprocket Live to rate table is DISABLED by default (`courier_fallback_to_rate_table: false`).
 * - COD is DISABLED by default (`cod_enabled: false`).
 */
export function getDefaultShippingConfig(): ShippingConfig {
  const settings: ShippingSettings = {
    id: "default",
    pickup_pincode: "531027",
    packaging_weight_grams: 100,
    additional_packaging_weight_grams: 0,
    gift_packaging_extra_grams: 150,
    gift_packaging_charge: 0,
    free_shipping_enabled: false,
    free_shipping_threshold: null,
    free_shipping_applies_to_discounted: true,
    default_product_weight_grams: 500,
    default_package_length_cm: null,
    default_package_breadth_cm: null,
    default_package_height_cm: null,
    volumetric_divisor: DEFAULT_VOLUMETRIC_DIVISOR,
    require_dimensions_for_checkout: false,
    serviceability_mode: "all_indian_pincodes",
    serviceable_pincodes: [],
    blocked_pincodes: [],
    use_verified_courier_api: true,
    courier_provider: "shiprocket",
    courier_fallback_to_rate_table: false,
    cod_enabled: false,
    cod_charge: 0,
  };

  const zones: ShippingZone[] = [
    {
      id: "zone-local",
      code: "local",
      name: "Local (Madugula & Visakhapatnam)",
      description: "Pickup origin Madugula (531027) and Visakhapatnam region",
      pincode_prefixes: ["531", "530"],
      exact_pincodes: ["531027"],
      is_serviceable: true,
      estimated_days: "1-2 business days",
      priority: 10,
      is_default: false,
      is_active: true,
    },
    {
      id: "zone-ap-ts",
      code: "ap_ts",
      name: "Andhra Pradesh & Telangana",
      description: "Regional delivery across AP and Telangana PIN codes",
      pincode_prefixes: ["50", "51", "52", "53"],
      exact_pincodes: [],
      is_serviceable: true,
      estimated_days: "2-4 business days",
      priority: 20,
      is_default: false,
      is_active: true,
    },
    {
      id: "zone-metro",
      code: "metro",
      name: "South & Metro Hubs",
      description: "Bengaluru, Chennai, Mumbai, Delhi, Kolkata, Pune & major hubs",
      pincode_prefixes: ["11", "40", "41", "56", "60", "70"],
      exact_pincodes: [],
      is_serviceable: true,
      estimated_days: "3-5 business days",
      priority: 30,
      is_default: false,
      is_active: true,
    },
    {
      id: "zone-remote",
      code: "remote",
      name: "Remote, Hills & Islands",
      description: "North-East states, Jammu & Kashmir, Ladakh, and Island territories",
      pincode_prefixes: ["19", "744", "79"],
      exact_pincodes: [],
      is_serviceable: true,
      estimated_days: "5-8 business days",
      priority: 40,
      is_default: false,
      is_active: true,
    },
    {
      id: "zone-national",
      code: "national",
      name: "Rest of India",
      description: "Standard pan-India delivery zone",
      pincode_prefixes: [],
      exact_pincodes: [],
      is_serviceable: true,
      estimated_days: "4-6 business days",
      priority: 100,
      is_default: true,
      is_active: true,
    },
  ];

  const zonePricing: Record<string, [number, number, number, number, number]> = {
    "zone-local": [40, 60, 90, 150, 30],
    "zone-ap-ts": [60, 90, 140, 220, 45],
    "zone-metro": [80, 120, 180, 290, 60],
    "zone-remote": [130, 190, 280, 450, 95],
    "zone-national": [90, 135, 210, 340, 70],
  };

  const slabs: ShippingRateSlab[] = [];
  for (const zone of zones) {
    const [r500, r1000, r2000, r5000, extra] = zonePricing[zone.id];
    slabs.push(
      {
        id: `${zone.id}-500`,
        zone_id: zone.id,
        label: "Up to 500 g",
        min_weight_grams: 1,
        max_weight_grams: 500,
        rate: r500,
        additional_per_kg_rate: 0,
        is_active: true,
      },
      {
        id: `${zone.id}-1000`,
        zone_id: zone.id,
        label: "501 g – 1 kg",
        min_weight_grams: 501,
        max_weight_grams: 1000,
        rate: r1000,
        additional_per_kg_rate: 0,
        is_active: true,
      },
      {
        id: `${zone.id}-2000`,
        zone_id: zone.id,
        label: "1.01 kg – 2 kg",
        min_weight_grams: 1001,
        max_weight_grams: 2000,
        rate: r2000,
        additional_per_kg_rate: 0,
        is_active: true,
      },
      {
        id: `${zone.id}-5000`,
        zone_id: zone.id,
        label: "2.01 kg – 5 kg",
        min_weight_grams: 2001,
        max_weight_grams: 5000,
        rate: r5000,
        additional_per_kg_rate: 0,
        is_active: true,
      },
      {
        id: `${zone.id}-5001plus`,
        zone_id: zone.id,
        label: "Above 5 kg",
        min_weight_grams: 5001,
        max_weight_grams: null,
        rate: r5000,
        additional_per_kg_rate: extra,
        is_active: true,
      }
    );
  }

  return {
    settings,
    zones,
    slabs,
    source: "default_fallback",
  };
}

export function resolveItemWeights(
  items: WeightedProductInput[],
  defaultProductWeightGrams: number
): { productWeightGrams: number; itemWeights: ItemWeightBreakdown[] } {
  const safeDefault =
    Number.isFinite(defaultProductWeightGrams) && defaultProductWeightGrams > 0
      ? Math.round(defaultProductWeightGrams)
      : 500;

  let productWeightGrams = 0;
  const itemWeights: ItemWeightBreakdown[] = [];

  for (const item of items) {
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new Error("Cart contains an invalid product or quantity.");
    }
    const dbWeight = Number(item.sf_weight_grams);
    let unitWeightGrams: number;
    let weightSource: ItemWeightBreakdown["weightSource"];

    if (Number.isFinite(dbWeight) && dbWeight > 0) {
      unitWeightGrams = Math.round(dbWeight);
      weightSource = "database";
    } else {
      const parsedWeight = parseWeightGramsFromName(item.name);
      if (parsedWeight !== null) {
        unitWeightGrams = parsedWeight;
        weightSource = "name_parsed";
      } else {
        unitWeightGrams = safeDefault;
        weightSource = "default_fallback";
      }
    }

    const lineWeightGrams = unitWeightGrams * quantity;
    productWeightGrams += lineWeightGrams;

    itemWeights.push({
      id: String(item.id),
      name: String(item.name || "Product"),
      quantity,
      unitWeightGrams,
      lineWeightGrams,
      packaging: item.sf_packaging ? String(item.sf_packaging) : null,
      weightSource,
    });
  }

  return { productWeightGrams, itemWeights };
}

export function matchShippingZone(
  destinationPincode: string,
  config: ShippingConfig
): { zone: ShippingZone | null; matchedVia: "exact" | "pickup" | "prefix" | "default" | "none" } {
  const activeZones = config.zones
    .filter((z) => z.is_active !== false)
    .slice()
    .sort((a, b) => Number(a.priority ?? 100) - Number(b.priority ?? 100));

  // 1. Exact PIN match
  for (const zone of activeZones) {
    if (zone.exact_pincodes?.includes(destinationPincode)) {
      return { zone, matchedVia: "exact" };
    }
  }

  // 2. Pickup PIN matches local zone if defined
  if (destinationPincode === config.settings.pickup_pincode) {
    const localZone = activeZones.find((z) => z.code === "local");
    if (localZone) {
      return { zone: localZone, matchedVia: "pickup" };
    }
  }

  // 3. Prefix match (longest matching prefix wins, then lowest priority)
  let bestPrefixMatch: { zone: ShippingZone; prefixLength: number } | null = null;
  for (const zone of activeZones) {
    for (const prefix of zone.pincode_prefixes || []) {
      const cleanPrefix = prefix.trim();
      if (!cleanPrefix) continue;
      if (destinationPincode.startsWith(cleanPrefix)) {
        if (
          !bestPrefixMatch ||
          cleanPrefix.length > bestPrefixMatch.prefixLength ||
          (cleanPrefix.length === bestPrefixMatch.prefixLength &&
            Number(zone.priority ?? 100) < Number(bestPrefixMatch.zone.priority ?? 100))
        ) {
          bestPrefixMatch = { zone, prefixLength: cleanPrefix.length };
        }
      }
    }
  }

  if (bestPrefixMatch) {
    return { zone: bestPrefixMatch.zone, matchedVia: "prefix" };
  }

  // 4. Default catch-all zone
  const defaultZone = activeZones.find((z) => z.is_default === true) || null;
  if (defaultZone) {
    return { zone: defaultZone, matchedVia: "default" };
  }

  return { zone: null, matchedVia: "none" };
}

export function evaluateFreeShippingPolicy(params: {
  settings: ShippingSettings;
  subtotal: number;
  discount: number;
  baseShippingCharge: number;
}): {
  freeShippingEnabled: boolean;
  freeShippingThreshold: number | null;
  freeShippingApplied: boolean;
  amountForFreeShipping: number | null;
  shippingCharge: number;
  merchantShippingSubsidy: number;
} {
  const { settings, subtotal, discount, baseShippingCharge } = params;
  const freeShippingEnabled = settings.free_shipping_enabled === true;

  const freeShippingThreshold =
    freeShippingEnabled &&
    settings.free_shipping_threshold !== null &&
    settings.free_shipping_threshold !== undefined &&
    Number(settings.free_shipping_threshold) > 0
      ? roundMoney(Number(settings.free_shipping_threshold))
      : null;

  // Coupons can NEVER make shipping free: discounted subtotal is always <= subtotal.
  const eligibleAmount =
    settings.free_shipping_applies_to_discounted !== false
      ? roundMoney(Math.max(0, subtotal - discount))
      : roundMoney(Math.max(0, subtotal));

  const freeShippingApplied =
    freeShippingEnabled &&
    freeShippingThreshold !== null &&
    eligibleAmount >= freeShippingThreshold;

  const safeBase = roundMoney(Math.max(0, Number(baseShippingCharge) || 0));
  const shippingCharge = freeShippingApplied ? 0 : safeBase;
  const merchantShippingSubsidy = freeShippingApplied ? safeBase : 0;
  const amountForFreeShipping =
    freeShippingEnabled && freeShippingThreshold !== null && !freeShippingApplied
      ? roundMoney(Math.max(0, freeShippingThreshold - eligibleAmount))
      : null;

  return {
    freeShippingEnabled,
    freeShippingThreshold,
    freeShippingApplied,
    amountForFreeShipping,
    shippingCharge,
    merchantShippingSubsidy,
  };
}

export function computeParcelWeightMetrics(params: {
  items: WeightedProductInput[];
  packagingType?: PackagingSelection;
  settings: ShippingSettings;
}) {
  const { items, settings } = params;
  const packagingType: PackagingSelection =
    params.packagingType === "gift" ? "gift" : "standard";

  const { productWeightGrams, itemWeights } = resolveItemWeights(
    items,
    settings.default_product_weight_grams
  );

  const basePackGrams =
    items.length > 0
      ? Math.max(0, Math.round(Number(settings.packaging_weight_grams) || 0))
      : 0;
  const additionalPackGrams =
    items.length > 0
      ? Math.max(
          0,
          Math.round(Number(settings.additional_packaging_weight_grams) || 0)
        )
      : 0;
  const extraGiftGrams =
    items.length > 0 && packagingType === "gift"
      ? Math.max(0, Math.round(Number(settings.gift_packaging_extra_grams) || 0))
      : 0;

  const packagingWeightGrams =
    basePackGrams + additionalPackGrams + extraGiftGrams;
  const totalWeightGrams = productWeightGrams + packagingWeightGrams;

  const rawDivisor = Number(settings.volumetric_divisor);
  const volumetricDivisorValid =
    Number.isInteger(rawDivisor) &&
    rawDivisor >= MIN_VOLUMETRIC_DIVISOR &&
    rawDivisor <= MAX_VOLUMETRIC_DIVISOR;
  const volumetricDivisor = volumetricDivisorValid ? rawDivisor : 0;

  const resolvedDims = resolvePackageDimensions(items, settings);
  const dimensions = resolvedDims.dimensions;
  const dimensionsConfigured = dimensions !== null;
  const dimensionsError = resolvedDims.dimensionsError;

  const configurationError = !volumetricDivisorValid
    ? `Shipping configuration has an invalid volumetric divisor. It must be an integer between ${MIN_VOLUMETRIC_DIVISOR} and ${MAX_VOLUMETRIC_DIVISOR}.`
    : dimensionsError;

  const volumetricWeightGrams =
    volumetricDivisorValid && !dimensionsError
      ? computeVolumetricWeightGrams(dimensions, volumetricDivisor)
      : null;
  const chargeableWeightGrams = computeChargeableWeightGrams(
    totalWeightGrams,
    volumetricWeightGrams
  );
  const billableWeightGrams = computeCourierBillableWeightGrams(
    chargeableWeightGrams
  );

  const dimensionsWarning = dimensionsError
    ? dimensionsError
    : dimensionsConfigured
      ? null
      : "Package dimensions are not configured; volumetric weight is not included in this quote.";

  const packagingCharge =
    items.length > 0 && packagingType === "gift"
      ? roundMoney(Math.max(0, Number(settings.gift_packaging_charge) || 0))
      : 0;

  return {
    packagingType,
    productWeightGrams,
    standardPackagingWeightGrams: basePackGrams,
    additionalPackagingWeightGrams: additionalPackGrams,
    giftPackagingExtraGrams: extraGiftGrams,
    packagingWeightGrams,
    totalWeightGrams,
    dimensions,
    dimensionsSource: resolvedDims.source,
    dimensionsConfigured,
    dimensionsError,
    dimensionsWarning,
    volumetricDivisor,
    volumetricDivisorValid,
    configurationError,
    volumetricWeightGrams,
    chargeableWeightGrams,
    billableWeightGrams,
    packagingCharge,
    itemWeights,
  };
}

export function calculateShippingQuote(
  params: {
    items: WeightedProductInput[];
    destinationPincode: string;
    packagingType?: PackagingSelection;
    paymentType?: PaymentType;
    subtotal: number;
    discount?: number;
  },
  config: ShippingConfig
): ShippingQuoteResult {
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

  const freePolicyPreview = evaluateFreeShippingPolicy({
    settings,
    subtotal,
    discount,
    baseShippingCharge: 0,
  });

  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + DEFAULT_QUOTE_TTL_MS).toISOString();

  const makeFailure = (
    error: string,
    zone: ShippingZone | null = null
  ): ShippingQuoteResult => ({
    serviceable: false,
    error,
    rateSource: "admin_rate_table",
    rateSourceLabel: "Admin Estimated Fallback",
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
    freeShippingEnabled: freePolicyPreview.freeShippingEnabled,
    freeShippingApplied: false,
    freeShippingThreshold: freePolicyPreview.freeShippingThreshold,
    amountForFreeShipping: null,
    merchantShippingSubsidy: 0,
    estimatedDays: zone?.estimated_days || null,
    zone: zone ? { id: zone.id, code: zone.code, name: zone.name } : null,
    slab: null,
    itemWeights: metrics.itemWeights,
    subtotal,
    discount,
    payableTotal: roundMoney(
      Math.max(0, subtotal - discount + metrics.packagingCharge)
    ),
    quotedAt: nowIso,
    quoteExpiresAt: expiresIso,
    quoteToken: null,
  });

  if (params.items.length === 0 || metrics.totalWeightGrams <= 0) {
    return makeFailure("Your cart has no items to ship.");
  }

  if (metrics.configurationError) {
    return makeFailure(metrics.configurationError);
  }

  if (!isValidIndianPincode(destinationPincode)) {
    return makeFailure("Please enter a valid 6-digit delivery PIN code.");
  }

  if (settings.require_dimensions_for_checkout && !metrics.dimensionsConfigured) {
    return makeFailure(
      "Package dimensions (length, breadth, height in cm) must be configured before checkout to calculate volumetric weight."
    );
  }

  if (paymentType === "cod" && settings.cod_enabled !== true) {
    return makeFailure(
      "Cash on Delivery (COD) is currently unavailable. Please choose Prepaid online payment."
    );
  }

  // Serviceability whitelist / blacklist rules
  if (settings.blocked_pincodes?.includes(destinationPincode)) {
    return makeFailure(
      `Delivery is currently unavailable for PIN code ${destinationPincode}.`
    );
  }

  const matched = matchShippingZone(destinationPincode, config);

  if (settings.serviceability_mode === "whitelist_only") {
    const inAllowList =
      settings.serviceable_pincodes?.includes(destinationPincode) ||
      matched.matchedVia === "exact" ||
      matched.matchedVia === "pickup";

    if (!inAllowList) {
      return makeFailure(
        `PIN code ${destinationPincode} is not in the currently serviceable PIN code list.`
      );
    }
  }

  if (
    settings.serviceability_mode === "zone_whitelist" &&
    matched.matchedVia === "default"
  ) {
    return makeFailure(
      `Delivery zone is restricted. PIN code ${destinationPincode} is not serviceable.`
    );
  }

  const zone = matched.zone;
  if (!zone) {
    return makeFailure(
      `No delivery zone configured for PIN code ${destinationPincode}.`
    );
  }

  if (zone.is_serviceable === false) {
    return makeFailure(
      `Delivery is currently paused for ${zone.name} (${destinationPincode}).`,
      zone
    );
  }

  const zoneSlabs = config.slabs
    .filter((s) => s.zone_id === zone.id && s.is_active !== false)
    .slice()
    .sort((a, b) => Number(a.min_weight_grams) - Number(b.min_weight_grams));

  if (zoneSlabs.length === 0) {
    return makeFailure(
      `No shipping weight slabs configured for ${zone.name}.`,
      zone
    );
  }

  // Always bill by chargeable weight (max of actual packed weight & volumetric weight)
  const billingWeightGrams = metrics.chargeableWeightGrams;

  const matchedSlab = zoneSlabs.find(
    (slab) =>
      billingWeightGrams >= Number(slab.min_weight_grams) &&
      (slab.max_weight_grams === null ||
        billingWeightGrams <= Number(slab.max_weight_grams))
  );

  let selectedSlab = matchedSlab || null;
  let baseShippingCharge = 0;

  if (selectedSlab) {
    baseShippingCharge = roundMoney(Number(selectedSlab.rate) || 0);
    if (
      selectedSlab.max_weight_grams === null &&
      Number(selectedSlab.additional_per_kg_rate) > 0
    ) {
      const baseFloorGrams = Math.max(
        0,
        Number(selectedSlab.min_weight_grams) - 1
      );
      const extraGrams = Math.max(0, billingWeightGrams - baseFloorGrams);
      const extraKgs = extraGrams > 0 ? Math.ceil(extraGrams / 1000) : 0;
      baseShippingCharge = roundMoney(
        baseShippingCharge +
          extraKgs * Number(selectedSlab.additional_per_kg_rate)
      );
    }
  } else {
    const highestSlab = zoneSlabs[zoneSlabs.length - 1];
    if (
      highestSlab &&
      highestSlab.max_weight_grams !== null &&
      billingWeightGrams > highestSlab.max_weight_grams &&
      Number(highestSlab.additional_per_kg_rate) > 0
    ) {
      selectedSlab = highestSlab;
      const extraGrams = billingWeightGrams - highestSlab.max_weight_grams;
      const extraKgs = Math.ceil(extraGrams / 1000);
      baseShippingCharge = roundMoney(
        Number(highestSlab.rate) +
          extraKgs * Number(highestSlab.additional_per_kg_rate)
      );
    } else {
      return makeFailure(
        `Order chargeable weight (${formatWeightGrams(billingWeightGrams)}) exceeds configured delivery limits for ${zone.name}.`,
        zone
      );
    }
  }

  if (!Number.isFinite(baseShippingCharge) || baseShippingCharge < 0) {
    return makeFailure("Invalid shipping rate configuration.", zone);
  }

  const freePolicy = evaluateFreeShippingPolicy({
    settings,
    subtotal,
    discount,
    baseShippingCharge,
  });

  const codCharge =
    paymentType === "cod"
      ? roundMoney(Math.max(0, Number(settings.cod_charge) || 0))
      : 0;

  const payableTotal = roundMoney(
    Math.max(
      0,
      subtotal -
        discount +
        freePolicy.shippingCharge +
        metrics.packagingCharge +
        codCharge
    )
  );

  return {
    serviceable: true,
    error: null,
    rateSource: "admin_rate_table",
    rateSourceLabel: "Admin Estimated Fallback",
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
    codCharge,
    baseShippingCharge,
    shippingCharge: freePolicy.shippingCharge,
    freeShippingEnabled: freePolicy.freeShippingEnabled,
    freeShippingApplied: freePolicy.freeShippingApplied,
    freeShippingThreshold: freePolicy.freeShippingThreshold,
    amountForFreeShipping: freePolicy.amountForFreeShipping,
    merchantShippingSubsidy: freePolicy.merchantShippingSubsidy,
    estimatedDays: zone.estimated_days || null,
    zone: {
      id: zone.id,
      code: zone.code,
      name: zone.name,
    },
    slab: {
      id: selectedSlab.id,
      label: selectedSlab.label,
      minWeightGrams: Number(selectedSlab.min_weight_grams),
      maxWeightGrams:
        selectedSlab.max_weight_grams === null
          ? null
          : Number(selectedSlab.max_weight_grams),
      rate: Number(selectedSlab.rate),
      additionalPerKgRate: Number(selectedSlab.additional_per_kg_rate || 0),
    },
    itemWeights: metrics.itemWeights,
    subtotal,
    discount,
    payableTotal,
    quotedAt: nowIso,
    quoteExpiresAt: expiresIso,
    quoteToken: null,
  };
}
