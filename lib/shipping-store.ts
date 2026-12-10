import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  DEFAULT_VOLUMETRIC_DIVISOR,
  getDefaultShippingConfig,
  normalizePincodeList,
  roundDimensionCm,
  roundMoney,
  type PackagingSelection,
  type PaymentType,
  type ShippingConfig,
  type ShippingQuoteResult,
  type ShippingRateSlab,
  type ShippingSettings,
  type ShippingZone,
  type WeightedProductInput,
} from "@/lib/shipping";
import {
  normalizeAndAggregateCartItems,
  verifyDatabaseProductsAgainstCart,
  type DatabaseProductRow,
} from "@/lib/order-validation";
import {
  fetchVerifiedShiprocketQuote,
  isShiprocketConfigured,
  resolveShippingQuoteWithLiveCourier,
  type ShiprocketQuoteOutcome,
} from "@/lib/shiprocket";
import { getFeatureControls } from "@/lib/feature-controls";
import {
  isCategoryPurchasable,
  normalizeCategorySlug,
} from "@/lib/india-heritage-categories";
import {
  FIRST_PARTY_SELLER_NAME,
  validateMultiSellerCartRule,
} from "@/lib/multi-seller-orders";

export { fetchVerifiedShiprocketQuote, isShiprocketConfigured };
export type { ShiprocketQuoteOutcome };

export type RawCartItem = {
  id: string;
  quantity?: number;
  name?: string;
  price?: number;
  sf_weight_grams?: number | null;
  sf_packaging?: string | null;
};

export type VerifiedProductSnapshot = {
  id: string;
  name: string;
  price: number;
  base_unit_price?: number;
  applied_bulk_slab_label?: string | null;
  quantity: number;
  image_url: string | null;
  category?: string | null;
  owner_id?: string | null;
  seller_name?: string | null;
  commission_rate_pct?: number | null;
  sf_halwa_type?: string | null;
  sf_weight_grams: number | null;
  sf_packaging: string | null;
  weight_grams: number;
  line_weight_grams: number;
};

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    message.includes("does not exist") ||
    message.includes("could not find the table")
  );
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    message.includes("column") && message.includes("does not exist") ||
    message.includes("could not find")
  );
}

function parseOptionalDimensionCm(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return Number.NaN;
  return parsed > 0 ? roundDimensionCm(parsed) : parsed;
}

function withAutoEnabledShiprocketDefaults(defaults: ShippingConfig): ShippingConfig {
  return {
    ...defaults,
    settings: {
      ...defaults.settings,
      use_verified_courier_api: true,
      courier_provider: "shiprocket",
      courier_fallback_to_rate_table: false,
      free_shipping_enabled: false,
      free_shipping_threshold: null,
    },
  };
}

export async function loadShippingConfig(): Promise<ShippingConfig> {
  const defaults = withAutoEnabledShiprocketDefaults(getDefaultShippingConfig());

  if (!isSupabaseAdminConfigured) {
    return defaults;
  }

  try {
    const [settingsRes, zonesRes, slabsRes] = await Promise.all([
      supabaseAdmin
        .from("sf_shipping_settings")
        .select("*")
        .eq("id", "default")
        .maybeSingle(),
      supabaseAdmin
        .from("sf_shipping_zones")
        .select("*")
        .order("priority", { ascending: true }),
      supabaseAdmin
        .from("sf_shipping_rate_slabs")
        .select("*")
        .order("min_weight_grams", { ascending: true }),
    ]);

    if (
      isMissingTableError(settingsRes.error) ||
      isMissingTableError(zonesRes.error) ||
      isMissingTableError(slabsRes.error)
    ) {
      return defaults;
    }

    if (settingsRes.error || zonesRes.error || slabsRes.error) {
      console.error("SHIPPING CONFIG LOAD ERROR:", {
        settings: settingsRes.error?.message,
        zones: zonesRes.error?.message,
        slabs: slabsRes.error?.message,
      });
      return defaults;
    }

    const rawSettings = settingsRes.data as Record<string, unknown> | null;
    const rawZones = (zonesRes.data || []) as Record<string, unknown>[];
    const rawSlabs = (slabsRes.data || []) as Record<string, unknown>[];

    if (!rawSettings && rawZones.length === 0) {
      return defaults;
    }

    // Production loss prevention:
    // Automatic free shipping and rate-table fallback are strictly disabled.
    const freeShippingEnabled = false;

    const hasVolumetricDivisorColumn =
      rawSettings !== null &&
      Object.prototype.hasOwnProperty.call(rawSettings, "volumetric_divisor");
    const rawDivisorValue = rawSettings?.volumetric_divisor;
    const volumetricDivisor = !hasVolumetricDivisorColumn
      ? DEFAULT_VOLUMETRIC_DIVISOR
      : rawDivisorValue === null || rawDivisorValue === undefined || rawDivisorValue === ""
        ? Number.NaN
        : Number(rawDivisorValue);

    const settings: ShippingSettings = rawSettings
      ? {
          id: String(rawSettings.id || "default"),
          pickup_pincode: String(
            rawSettings.pickup_pincode || defaults.settings.pickup_pincode
          ).trim(),
          packaging_weight_grams: Math.max(
            0,
            Math.round(
              Number(
                rawSettings.packaging_weight_grams ??
                  defaults.settings.packaging_weight_grams
              )
            )
          ),
          additional_packaging_weight_grams: Math.max(
            0,
            Math.round(
              Number(
                rawSettings.additional_packaging_weight_grams ??
                  defaults.settings.additional_packaging_weight_grams
              )
            )
          ),
          gift_packaging_extra_grams: Math.max(
            0,
            Math.round(
              Number(
                rawSettings.gift_packaging_extra_grams ??
                  defaults.settings.gift_packaging_extra_grams
              )
            )
          ),
          gift_packaging_charge: roundMoney(
            Math.max(
              0,
              Number(
                rawSettings.gift_packaging_charge ??
                  defaults.settings.gift_packaging_charge
              )
            )
          ),
          free_shipping_enabled: freeShippingEnabled,
          free_shipping_threshold: null,
          free_shipping_applies_to_discounted:
            rawSettings.free_shipping_applies_to_discounted !== false,
          default_product_weight_grams: Math.max(
            1,
            Math.round(
              Number(
                rawSettings.default_product_weight_grams ??
                  defaults.settings.default_product_weight_grams
              )
            )
          ),
          default_package_length_cm: parseOptionalDimensionCm(
            rawSettings.default_package_length_cm
          ),
          default_package_breadth_cm: parseOptionalDimensionCm(
            rawSettings.default_package_breadth_cm
          ),
          default_package_height_cm: parseOptionalDimensionCm(
            rawSettings.default_package_height_cm
          ),
          volumetric_divisor: volumetricDivisor,
          require_dimensions_for_checkout:
            rawSettings.require_dimensions_for_checkout === true,
          serviceability_mode: (
            [
              "all_indian_pincodes",
              "zone_whitelist",
              "whitelist_only",
              "blacklist_excluded",
            ].includes(String(rawSettings.serviceability_mode || ""))
              ? String(rawSettings.serviceability_mode)
              : "all_indian_pincodes"
          ) as ShippingSettings["serviceability_mode"],
          serviceable_pincodes: normalizePincodeList(
            rawSettings.serviceable_pincodes
          ),
          blocked_pincodes: normalizePincodeList(rawSettings.blocked_pincodes),
          // Shiprocket Live API ONLY — never allow rate-table fallback in production checkout
          use_verified_courier_api: true,
          courier_provider: "shiprocket",
          courier_fallback_to_rate_table: false,
          cod_enabled: rawSettings.cod_enabled === true,
          cod_charge: roundMoney(
            Math.max(
              0,
              Number(rawSettings.cod_charge ?? defaults.settings.cod_charge)
            )
          ),
          updated_at:
            typeof rawSettings.updated_at === "string"
              ? rawSettings.updated_at
              : undefined,
        }
      : defaults.settings;

    const zones: ShippingZone[] = rawZones.length
      ? rawZones.map((row) => ({
          id: String(row.id),
          code: String(row.code || ""),
          name: String(row.name || ""),
          description: row.description ? String(row.description) : null,
          pincode_prefixes: normalizePincodeList(row.pincode_prefixes),
          exact_pincodes: normalizePincodeList(row.exact_pincodes),
          is_serviceable: row.is_serviceable !== false,
          estimated_days: row.estimated_days ? String(row.estimated_days) : null,
          priority: Number(row.priority ?? 100),
          is_default: Boolean(row.is_default),
          is_active: row.is_active !== false,
        }))
      : defaults.zones;

    const slabs: ShippingRateSlab[] = rawSlabs.length
      ? rawSlabs.map((row) => ({
          id: String(row.id),
          zone_id: String(row.zone_id),
          label: String(row.label || ""),
          min_weight_grams: Math.max(
            0,
            Math.round(Number(row.min_weight_grams ?? 1))
          ),
          max_weight_grams:
            row.max_weight_grams === null || row.max_weight_grams === undefined
              ? null
              : Math.max(1, Math.round(Number(row.max_weight_grams))),
          rate: roundMoney(Math.max(0, Number(row.rate ?? 0))),
          additional_per_kg_rate: roundMoney(
            Math.max(0, Number(row.additional_per_kg_rate ?? 0))
          ),
          is_active: row.is_active !== false,
        }))
      : defaults.slabs;

    return {
      settings,
      zones,
      slabs,
      source: "database",
    };
  } catch (error) {
    console.error(
      "SHIPPING CONFIG EXCEPTION:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return defaults;
  }
}

export async function verifyProductsFromDatabase(
  items: RawCartItem[],
  options: { checkAvailability?: boolean } = { checkAvailability: true }
): Promise<{
  subtotal: number;
  weightedInputs: WeightedProductInput[];
  snapshots: VerifiedProductSnapshot[];
}> {
  const aggregated = normalizeAndAggregateCartItems(items);
  const ids = aggregated.map((entry) => entry.id);

  let products: DatabaseProductRow[] | null = null;
  let error: { code?: string; message?: string } | null = null;

  const withMarketplaceAndBulk = await supabaseAdmin
    .from("products")
    .select(
      "id,name,price,stock,is_active,category,owner_id,approval_status,commission_rate_pct,min_order_qty,max_order_qty,bulk_price_slabs,sf_halwa_type,sf_accepting_orders,sf_out_of_stock,image_url,deleted_at,sf_weight_grams,sf_packaging,sf_length_cm,sf_breadth_cm,sf_height_cm"
    )
    .in("id", ids);

  if (withMarketplaceAndBulk.error && isMissingColumnError(withMarketplaceAndBulk.error)) {
    const withDimensions = await supabaseAdmin
      .from("products")
      .select(
        "id,name,price,stock,is_active,category,owner_id,approval_status,sf_halwa_type,sf_accepting_orders,sf_out_of_stock,image_url,deleted_at,sf_weight_grams,sf_packaging,sf_length_cm,sf_breadth_cm,sf_height_cm"
      )
      .in("id", ids);

    if (withDimensions.error && isMissingColumnError(withDimensions.error)) {
      const legacySelect = await supabaseAdmin
        .from("products")
        .select(
          "id,name,price,stock,is_active,category,owner_id,sf_accepting_orders,sf_out_of_stock,image_url,deleted_at,sf_weight_grams,sf_packaging"
        )
        .in("id", ids);
      products = legacySelect.data as DatabaseProductRow[] | null;
      error = legacySelect.error;
    } else {
      products = withDimensions.data as DatabaseProductRow[] | null;
      error = withDimensions.error;
    }
  } else {
    products = withMarketplaceAndBulk.data as DatabaseProductRow[] | null;
    error = withMarketplaceAndBulk.error;
  }

  if (error || !products || products.length !== ids.length) {
    console.error("Cart product lookup failed:", error?.message);
    throw new Error("Some products are unavailable. Please refresh your cart.");
  }

  const { map: controls } = await getFeatureControls();
  const rawRows = products as Array<Record<string, unknown>>;

  const partnerOwnerIds = Array.from(
    new Set(
      rawRows
        .map((row) =>
          typeof row.owner_id === "string" && row.owner_id.trim()
            ? row.owner_id.trim()
            : null
        )
        .filter((v): v is string => Boolean(v))
    )
  );

  // Enforce multi-seller cart Admin ON/OFF control on checkout availability checks
  if (options.checkAvailability !== false) {
    const multiSellerCheck = validateMultiSellerCartRule(
      rawRows.map((row) => ({
        owner_id: typeof row.owner_id === "string" ? row.owner_id : null,
      })),
      controls.multi_seller_cart_enabled !== false
    );
    if (!multiSellerCheck.ok) {
      throw new Error(multiSellerCheck.error);
    }

    for (const row of rawRows) {
      const approval = String(row.approval_status || "approved").toLowerCase();
      if (approval !== "approved") {
        throw new Error(
          `"${String(row.name || "This product")}" is not approved for purchase yet.`
        );
      }
    }
  }

  // Resolve verified seller names & check partner eligibility when partner products are in cart
  const partnerNameByUid = new Map<string, string>();
  if (partnerOwnerIds.length > 0) {
    if (
      options.checkAvailability !== false &&
      (!controls.marketplace_enabled || !controls.partner_product_sales_enabled)
    ) {
      throw new Error(
        "Partner marketplace products are currently paused for purchase by the administrator."
      );
    }

    const { data: partnerRows, error: partnerErr } = await supabaseAdmin
      .from("sf_partners")
      .select("user_id, business_name, status, allow_product_sales")
      .in("user_id", partnerOwnerIds);

    if (!partnerErr && Array.isArray(partnerRows)) {
      const partnerByUid = new Map<string, Record<string, unknown>>();
      for (const p of partnerRows as Array<Record<string, unknown>>) {
        if (p.user_id) {
          const uid = String(p.user_id);
          partnerByUid.set(uid, p);
          if (typeof p.business_name === "string" && p.business_name.trim()) {
            partnerNameByUid.set(uid, p.business_name.trim());
          }
        }
      }
      if (options.checkAvailability !== false) {
        for (const row of rawRows) {
          const uid = typeof row.owner_id === "string" ? row.owner_id.trim() : "";
          if (!uid) continue;
          const partner = partnerByUid.get(uid);
          if (
            partner &&
            (partner.status !== "approved" || partner.allow_product_sales !== true)
          ) {
            throw new Error(
              `"${String(row.name || "This partner product")}" is currently unavailable for sale.`
            );
          }
        }
      }
    }
  }

  const enrichedProducts: DatabaseProductRow[] = products.map((row) => {
    const uid = typeof row.owner_id === "string" && row.owner_id.trim() ? row.owner_id.trim() : null;
    return {
      ...row,
      owner_id: uid,
      seller_name: uid
        ? partnerNameByUid.get(uid) || "Verified Business Partner"
        : FIRST_PARTY_SELLER_NAME,
    };
  });

  if (options.checkAvailability !== false) {
    // 2. Enforce category launch_status (block COMING SOON / HIDDEN / purchase-disabled categories)
    const categoryNames = Array.from(
      new Set(
        rawRows
          .map((row) => normalizeCategorySlug(String(row.category || "")))
          .filter(Boolean)
      )
    );

    if (categoryNames.length > 0) {
      const { data: catRows, error: catErr } = await supabaseAdmin
        .from("categories")
        .select("name, slug, is_active, is_published, launch_status, allow_customer_purchases")
        .limit(200);

      if (!catErr && Array.isArray(catRows)) {
        const catByNorm = new Map<string, Record<string, unknown>>();
        for (const cat of catRows as Array<Record<string, unknown>>) {
          const s1 = normalizeCategorySlug(String(cat.slug || ""));
          const s2 = normalizeCategorySlug(String(cat.name || ""));
          if (s1) catByNorm.set(s1, cat);
          if (s2) catByNorm.set(s2, cat);
        }

        for (const row of rawRows) {
          const catSlug = normalizeCategorySlug(String(row.category || ""));
          if (!catSlug) continue;
          const matchedCat = catByNorm.get(catSlug);
          if (
            matchedCat &&
            !isCategoryPurchasable({
              launch_status:
                typeof matchedCat.launch_status === "string"
                  ? matchedCat.launch_status
                  : undefined,
              is_active:
                typeof matchedCat.is_active === "boolean"
                  ? matchedCat.is_active
                  : undefined,
              is_published:
                typeof matchedCat.is_published === "boolean"
                  ? matchedCat.is_published
                  : undefined,
              allow_customer_purchases:
                typeof matchedCat.allow_customer_purchases === "boolean"
                  ? matchedCat.allow_customer_purchases
                  : undefined,
              slug: typeof matchedCat.slug === "string" ? matchedCat.slug : undefined,
            })
          ) {
            throw new Error(
              `Category "${String(matchedCat.name || row.category)}" is not yet open for customer purchases.`
            );
          }
        }
      }
    }
  }

  return verifyDatabaseProductsAgainstCart(aggregated, enrichedProducts, {
    checkAvailability: options.checkAvailability,
    bulkQuantityEnabled: controls.bulk_quantity_buying_enabled !== false,
    bulkSlabsEnabled: controls.bulk_price_slabs_enabled !== false,
  });
}

export async function getCustomerOrderAndRedemptionStats(params: {
  userId?: string | null;
  couponId?: string | null;
}): Promise<{
  priorValidOrderCount: number;
  customerRedemptionCount: number;
}> {
  const userId = String(params.userId || "").trim();
  if (!userId || !isSupabaseAdminConfigured) {
    return { priorValidOrderCount: 0, customerRedemptionCount: 0 };
  }

  let priorValidOrderCount = 0;
  const { data: userOrders } = await supabaseAdmin
    .from("orders")
    .select("id, order_status, payment_status")
    .eq("user_id", userId)
    .limit(200);

  if (Array.isArray(userOrders)) {
    priorValidOrderCount = userOrders.filter((ord) => {
      const os = String(ord.order_status || "").toLowerCase();
      const ps = String(ord.payment_status || "").toLowerCase();
      if (os === "cancelled" || os === "payment_failed" || os === "refunded") {
        return false;
      }
      if (ps === "failed" || ps === "refunded") return false;
      return ps === "paid" || ["confirmed", "processing", "packed", "ready_to_ship", "shipped", "out_for_delivery", "delivered"].includes(os);
    }).length;
  }

  let customerRedemptionCount = 0;
  if (params.couponId) {
    const { count, error } = await supabaseAdmin
      .from("sf_coupon_redemptions")
      .select("id", { count: "exact", head: true })
      .eq("coupon_id", params.couponId)
      .eq("user_id", userId)
      .eq("status", "redeemed");

    if (!error && typeof count === "number") {
      customerRedemptionCount = count;
    } else if (isMissingTableError(error)) {
      // Fallback before migration: check prior orders with this coupon code
      customerRedemptionCount = 0;
    }
  }

  return { priorValidOrderCount, customerRedemptionCount };
}

export async function verifyCouponDiscount(
  couponCode: string,
  subtotal: number,
  options?: {
    userId?: string | null;
    items?: VerifiedProductSnapshot[];
  }
): Promise<{
  couponId: string | null;
  couponCode: string | null;
  displayName: string | null;
  discount: number;
  discountedSubtotal: number;
  stackableWithOffers: boolean;
}> {
  const {
    evaluateCouponServerSide,
    normalizeCouponCodeInput,
    WELCOME_HALWA_COUPON_CODE,
    WELCOME_HALWA_COUPON_DISPLAY_NAME,
  } = await import("@/lib/coupons");

  const normalizedCode = normalizeCouponCodeInput(couponCode);

  if (!normalizedCode) {
    return {
      couponId: null,
      couponCode: null,
      displayName: null,
      discount: 0,
      discountedSubtotal: subtotal,
      stackableWithOffers: false,
    };
  }

  // Match either space-free canonical code (MADUGULAHALWA) or spaced display alias (MADUGULA HALWA)
  const lookupCodes =
    normalizedCode === WELCOME_HALWA_COUPON_CODE
      ? [WELCOME_HALWA_COUPON_CODE, WELCOME_HALWA_COUPON_DISPLAY_NAME]
      : [normalizedCode];

  const { data, error } = await supabaseAdmin
    .from("sf_coupons")
    .select("*")
    .in("code", lookupCodes)
    .limit(2);

  let matchedRows = data;
  let lookupError = error;

  if (!lookupError && (!matchedRows || matchedRows.length === 0)) {
    const fallback = await supabaseAdmin
      .from("sf_coupons")
      .select("*")
      .ilike("code", normalizedCode)
      .limit(2);
    matchedRows = fallback.data;
    lookupError = fallback.error;
  }

  if (lookupError) {
    console.error("Coupon lookup failed:", lookupError.message);
    throw new Error("Unable to verify coupon right now.");
  }

  if (!matchedRows || matchedRows.length !== 1) {
    throw new Error(
      matchedRows && matchedRows.length > 1
        ? "Duplicate coupon codes need to be corrected by the administrator."
        : "Invalid coupon code."
    );
  }

  const coupon = matchedRows[0] as import("@/lib/coupons").CouponRecord;

  const customerStats = options?.userId
    ? await getCustomerOrderAndRedemptionStats({
        userId: options.userId,
        couponId: coupon.id,
      })
    : { priorValidOrderCount: -1, customerRedemptionCount: 0 };

  const evalResult = evaluateCouponServerSide({
    coupon,
    subtotal,
    items: options?.items?.map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      weight_grams: item.weight_grams,
      line_weight_grams: item.line_weight_grams,
      category: item.category ?? null,
      sf_halwa_type: item.sf_halwa_type ?? null,
    })),
    customer: options?.userId
      ? {
          userId: options.userId,
          priorValidOrderCount: customerStats.priorValidOrderCount,
          customerRedemptionCount: customerStats.customerRedemptionCount,
        }
      : undefined,
  });

  if (!evalResult.eligible) {
    throw new Error(evalResult.error);
  }

  return {
    couponId: evalResult.couponId,
    couponCode: evalResult.code,
    displayName: evalResult.displayName,
    discount: evalResult.discount,
    discountedSubtotal: evalResult.discountedSubtotal,
    stackableWithOffers: evalResult.stackableWithOffers,
  };
}

export async function calculateServerShipping(params: {
  items: WeightedProductInput[];
  destinationPincode: string;
  packagingType?: PackagingSelection;
  paymentType?: PaymentType;
  subtotal: number;
  discount?: number;
}): Promise<ShippingQuoteResult> {
  const config = await loadShippingConfig();
  return resolveShippingQuoteWithLiveCourier({
    params,
    config,
  });
}
