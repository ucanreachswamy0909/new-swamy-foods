import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRazorpayPublicStatus } from "@/lib/razorpay";
import {
  fetchVerifiedShiprocketQuote,
  isShiprocketConfigured,
  loadShippingConfig,
} from "@/lib/shipping-store";
import {
  computeChargeableWeightGrams,
  computeVolumetricWeightGrams,
  DEFAULT_VOLUMETRIC_DIVISOR,
  isValidIndianPincode,
  normalizePincodeList,
  roundDimensionCm,
  roundMoney,
  type PackageDimensions,
  type ServiceabilityMode,
} from "@/lib/shipping";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingShippingTableError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

function isMissingColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    (msg.includes("column") && msg.includes("does not exist")) ||
    msg.includes("could not find the")
  );
}

function migrationMissingResponse() {
  return NextResponse.json(
    {
      success: false,
      migrationRequired: true,
      error:
        "Shipping database tables are not installed yet. Run database/migrations/20261118_shipping_delivery_charges.sql in your Supabase SQL Editor first.",
    },
    { status: 503 }
  );
}

function getCourierProviderStatus() {
  const hasToken = Boolean(process.env.SHIPROCKET_API_TOKEN?.trim());
  const hasEmailPassword = Boolean(
    process.env.SHIPROCKET_EMAIL?.trim() &&
      process.env.SHIPROCKET_PASSWORD?.trim()
  );
  const configured = hasToken || hasEmailPassword;
  return {
    provider: "shiprocket",
    configured,
    authMethod: hasToken
      ? "api_token"
      : hasEmailPassword
        ? "email_password"
        : "none",
    missingEnvVars: configured
      ? []
      : ["SHIPROCKET_EMAIL + SHIPROCKET_PASSWORD (or SHIPROCKET_API_TOKEN)"],
  };
}

function parseOptionalDimensionInput(raw: unknown): number | null {
  if (raw === "" || raw === null || raw === undefined) return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : NaN;
}

export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status }
      );
    }

    const config = await loadShippingConfig();

    return NextResponse.json({
      success: true,
      ...config,
      verifiedCourierConfigured: isShiprocketConfigured(),
      courierProviderStatus: getCourierProviderStatus(),
      razorpayStatus: getRazorpayPublicStatus(),
    });
  } catch (error) {
    console.error("ADMIN SHIPPING GET ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Unable to load shipping configuration." },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status }
      );
    }

    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Supabase admin is not configured." },
        { status: 503 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;

    const pickupPincode = String(body.pickup_pincode || "").trim();
    if (!isValidIndianPincode(pickupPincode)) {
      return NextResponse.json(
        {
          success: false,
          error: "Pickup PIN code must be a valid 6-digit Indian PIN code.",
        },
        { status: 400 }
      );
    }

    const packagingWeightGrams = Number(body.packaging_weight_grams ?? 0);
    const additionalPackagingWeightGrams = Number(
      body.additional_packaging_weight_grams ?? 0
    );
    const giftPackagingExtraGrams = Number(body.gift_packaging_extra_grams ?? 0);
    const giftPackagingCharge = Number(body.gift_packaging_charge ?? 0);
    const codEnabled = body.cod_enabled === true;
    const codCharge = Number(body.cod_charge ?? 0);
    // Production policy: Shiprocket LIVE API ONLY — rate-table fallback & automatic free shipping are permanently disabled.
    const courierFallbackToRateTable = false;
    const defaultProductWeightGrams = Number(
      body.default_product_weight_grams ?? 500
    );

    const freeShippingEnabled = false;
    const freeShippingThreshold: number | null = null;

    const rawLengthCm = parseOptionalDimensionInput(body.default_package_length_cm);
    const rawBreadthCm = parseOptionalDimensionInput(body.default_package_breadth_cm);
    const rawHeightCm = parseOptionalDimensionInput(body.default_package_height_cm);
    const volumetricDivisor = Math.round(
      Number(body.volumetric_divisor ?? DEFAULT_VOLUMETRIC_DIVISOR)
    );
    const requireDimensionsForCheckout =
      body.require_dimensions_for_checkout === true;

    if (
      !Number.isInteger(packagingWeightGrams) ||
      packagingWeightGrams < 0 ||
      packagingWeightGrams > 10000
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Packaging weight must be between 0 and 10,000 grams.",
        },
        { status: 400 }
      );
    }

    if (
      !Number.isInteger(additionalPackagingWeightGrams) ||
      additionalPackagingWeightGrams < 0 ||
      additionalPackagingWeightGrams > 10000
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Additional packaging weight must be between 0 and 10,000 grams.",
        },
        { status: 400 }
      );
    }

    if (
      !Number.isInteger(giftPackagingExtraGrams) ||
      giftPackagingExtraGrams < 0 ||
      giftPackagingExtraGrams > 10000
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Gift packaging extra weight must be between 0 and 10,000 grams.",
        },
        { status: 400 }
      );
    }

    if (
      !Number.isFinite(giftPackagingCharge) ||
      giftPackagingCharge < 0 ||
      giftPackagingCharge > 10000
    ) {
      return NextResponse.json(
        { success: false, error: "Gift packaging fee must be ₹0 or more." },
        { status: 400 }
      );
    }

    if (!Number.isFinite(codCharge) || codCharge < 0 || codCharge > 10000) {
      return NextResponse.json(
        { success: false, error: "COD charge must be ₹0 or more." },
        { status: 400 }
      );
    }

    if (
      !Number.isInteger(defaultProductWeightGrams) ||
      defaultProductWeightGrams <= 0 ||
      defaultProductWeightGrams > 50000
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Default fallback product weight must be at least 1 gram.",
        },
        { status: 400 }
      );
    }

    // Automatic free shipping is disabled in production to prevent shipping losses.

    const someDimProvided =
      rawLengthCm !== null || rawBreadthCm !== null || rawHeightCm !== null;
    const allDimsProvided =
      rawLengthCm !== null && rawBreadthCm !== null && rawHeightCm !== null;

    if (someDimProvided && !allDimsProvided) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Enter all three default parcel dimensions (Length, Breadth, and Height in cm), or leave all three blank.",
        },
        { status: 400 }
      );
    }

    if (
      allDimsProvided &&
      (!Number.isFinite(rawLengthCm) ||
        !Number.isFinite(rawBreadthCm) ||
        !Number.isFinite(rawHeightCm) ||
        rawLengthCm <= 0 ||
        rawBreadthCm <= 0 ||
        rawHeightCm <= 0 ||
        rawLengthCm > 300 ||
        rawBreadthCm > 300 ||
        rawHeightCm > 300)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Parcel dimensions (Length, Breadth, Height) must be positive numbers up to 300 cm.",
        },
        { status: 400 }
      );
    }

    if (
      !Number.isInteger(volumetricDivisor) ||
      volumetricDivisor < 1000 ||
      volumetricDivisor > 10000
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Volumetric divisor must be an integer between 1000 and 10000 (Shiprocket domestic standard is 5000).",
        },
        { status: 400 }
      );
    }

    const mode = String(
      body.serviceability_mode || "all_indian_pincodes"
    ) as ServiceabilityMode;
    if (
      ![
        "all_indian_pincodes",
        "zone_whitelist",
        "whitelist_only",
        "blacklist_excluded",
      ].includes(mode)
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid serviceability mode." },
        { status: 400 }
      );
    }

    // Production policy enforces Shiprocket LIVE API ONLY for customer checkout.
    const useCourierApi = true;
    const shiprocketEnvWarning = !isShiprocketConfigured()
      ? "Settings saved. Configure SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD (or SHIPROCKET_API_TOKEN) in server environment variables before accepting live orders."
      : null;

    const basePayload = {
      id: "default",
      pickup_pincode: pickupPincode,
      packaging_weight_grams: packagingWeightGrams,
      gift_packaging_extra_grams: giftPackagingExtraGrams,
      gift_packaging_charge: roundMoney(giftPackagingCharge),
      free_shipping_threshold: freeShippingThreshold,
      free_shipping_applies_to_discounted:
        body.free_shipping_applies_to_discounted !== false,
      default_product_weight_grams: defaultProductWeightGrams,
      serviceability_mode: mode,
      serviceable_pincodes: normalizePincodeList(body.serviceable_pincodes).filter(
        (p) => isValidIndianPincode(p)
      ),
      blocked_pincodes: normalizePincodeList(body.blocked_pincodes).filter((p) =>
        isValidIndianPincode(p)
      ),
      use_verified_courier_api: useCourierApi,
      courier_provider: "shiprocket",
      updated_by: auth.user.id,
      updated_at: new Date().toISOString(),
    };

    const migration20261120Payload = {
      ...basePayload,
      additional_packaging_weight_grams: additionalPackagingWeightGrams,
      courier_fallback_to_rate_table: courierFallbackToRateTable,
      cod_enabled: codEnabled,
      cod_charge: roundMoney(codCharge),
    };

    const fullPayload = {
      ...migration20261120Payload,
      free_shipping_enabled: freeShippingEnabled,
      default_package_length_cm:
        allDimsProvided && rawLengthCm !== null
          ? roundDimensionCm(rawLengthCm)
          : null,
      default_package_breadth_cm:
        allDimsProvided && rawBreadthCm !== null
          ? roundDimensionCm(rawBreadthCm)
          : null,
      default_package_height_cm:
        allDimsProvided && rawHeightCm !== null
          ? roundDimensionCm(rawHeightCm)
          : null,
      volumetric_divisor: volumetricDivisor,
      require_dimensions_for_checkout: requireDimensionsForCheckout,
    };

    let { data, error } = await supabaseAdmin
      .from("sf_shipping_settings")
      .upsert(fullPayload, { onConflict: "id" })
      .select("*")
      .single();

    let migrationNotice: string | null = null;
    if (error && isMissingColumnError(error)) {
      const midRes = await supabaseAdmin
        .from("sf_shipping_settings")
        .upsert(migration20261120Payload, { onConflict: "id" })
        .select("*")
        .single();

      if (midRes.error && isMissingColumnError(midRes.error)) {
        const baseRes = await supabaseAdmin
          .from("sf_shipping_settings")
          .upsert(basePayload, { onConflict: "id" })
          .select("*")
          .single();
        data = baseRes.data;
        error = baseRes.error;
        migrationNotice =
          "Core shipping settings saved. Run database/migrations/20261120_live_payments_and_shipping_enhancements.sql and database/migrations/20261121_shiprocket_live_shipping_loss_prevention.sql in Supabase to persist all live shipping, dimension, and free-shipping policy fields.";
      } else {
        data = midRes.data;
        error = midRes.error;
        migrationNotice =
          "Shipping settings saved. Run database/migrations/20261121_shiprocket_live_shipping_loss_prevention.sql in Supabase to persist Free Shipping toggle, Parcel Dimensions (L/B/H), Volumetric Divisor, and Require Dimensions settings.";
      }
    }

    if (error) {
      if (isMissingShippingTableError(error)) {
        return migrationMissingResponse();
      }
      console.error("ADMIN SHIPPING SETTINGS SAVE ERROR:", error.message);
      return NextResponse.json(
        { success: false, error: "Unable to save shipping settings." },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      settings: data,
      migrationNotice,
      message:
        migrationNotice ||
        shiprocketEnvWarning ||
        "Shipping settings updated successfully (Shiprocket Live API Only).",
    });
  } catch (error) {
    console.error("ADMIN SHIPPING PUT ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid shipping settings payload." },
      { status: 400 }
    );
  }
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status }
      );
    }

    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Supabase admin is not configured." },
        { status: 503 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const entity = String(body.entity || "");

    if (entity === "test_courier") {
      const config = await loadShippingConfig();
      const pickupPincode = String(
        body.pickup_pincode || config.settings.pickup_pincode || "531027"
      ).trim();
      const destinationPincode = String(
        body.destination_pincode || "500001"
      ).trim();
      const totalWeightGrams = Math.max(
        100,
        Math.round(Number(body.total_weight_grams ?? 600))
      );
      const isCod = body.cod === true || body.payment_type === "cod";
      const declaredValue = Number(body.declared_value ?? 0);

      if (
        !isValidIndianPincode(pickupPincode) ||
        !isValidIndianPincode(destinationPincode)
      ) {
        return NextResponse.json(
          {
            success: false,
            error: "Valid 6-digit pickup and destination PIN codes are required.",
          },
          { status: 400 }
        );
      }

      const rawL = Number(
        body.length_cm ?? config.settings.default_package_length_cm ?? 0
      );
      const rawB = Number(
        body.breadth_cm ?? config.settings.default_package_breadth_cm ?? 0
      );
      const rawH = Number(
        body.height_cm ?? config.settings.default_package_height_cm ?? 0
      );

      const dimensions: PackageDimensions | null =
        Number.isFinite(rawL) &&
        Number.isFinite(rawB) &&
        Number.isFinite(rawH) &&
        rawL > 0 &&
        rawB > 0 &&
        rawH > 0
          ? {
              lengthCm: roundDimensionCm(rawL),
              breadthCm: roundDimensionCm(rawB),
              heightCm: roundDimensionCm(rawH),
            }
          : null;

      const volumetricWeightGrams = computeVolumetricWeightGrams(
        dimensions,
        config.settings.volumetric_divisor
      );
      const localChargeableWeightGrams = computeChargeableWeightGrams(
        totalWeightGrams,
        volumetricWeightGrams
      );

      const outcome = await fetchVerifiedShiprocketQuote({
        pickupPincode,
        destinationPincode,
        totalWeightGrams: localChargeableWeightGrams,
        dimensions,
        cod: isCod,
        declaredValue:
          Number.isFinite(declaredValue) && declaredValue > 0
            ? declaredValue
            : undefined,
      });

      const chargeableWeightGrams =
        outcome.status === "ok" && outcome.courierChargeWeightGrams
          ? Math.max(localChargeableWeightGrams, outcome.courierChargeWeightGrams)
          : localChargeableWeightGrams;

      return NextResponse.json({
        success: outcome.status === "ok",
        outcome,
        pickupPincode,
        destinationPincode,
        totalWeightGrams,
        dimensions,
        volumetricWeightGrams,
        chargeableWeightGrams,
        cod: isCod,
      });
    }

    if (entity === "zone") {
      const name = String(body.name || "").trim();
      const rawCode = String(body.code || name)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");

      if (!name || !rawCode) {
        return NextResponse.json(
          { success: false, error: "Zone name and code are required." },
          { status: 400 }
        );
      }

      const insertPayload = {
        code: rawCode,
        name,
        description: body.description ? String(body.description).trim() : null,
        pincode_prefixes: normalizePincodeList(body.pincode_prefixes),
        exact_pincodes: normalizePincodeList(body.exact_pincodes).filter((p) =>
          isValidIndianPincode(p)
        ),
        is_serviceable: body.is_serviceable !== false,
        estimated_days: body.estimated_days ? String(body.estimated_days).trim() : null,
        priority: Math.max(1, Math.round(Number(body.priority ?? 50))),
        is_default: Boolean(body.is_default),
        is_active: body.is_active !== false,
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await supabaseAdmin
        .from("sf_shipping_zones")
        .insert(insertPayload)
        .select("*")
        .single();

      if (error) {
        if (isMissingShippingTableError(error)) return migrationMissingResponse();
        if (error.code === "23505") {
          return NextResponse.json(
            { success: false, error: "A delivery zone with this code already exists." },
            { status: 409 }
          );
        }
        return NextResponse.json(
          { success: false, error: "Unable to create delivery zone." },
          { status: 503 }
        );
      }

      return NextResponse.json({ success: true, zone: data }, { status: 201 });
    }

    if (entity === "slab") {
      const zoneId = String(body.zone_id || "").trim();
      const label = String(body.label || "").trim();
      const minWeight = Number(body.min_weight_grams ?? 1);
      const maxWeight =
        body.max_weight_grams === "" ||
        body.max_weight_grams === null ||
        body.max_weight_grams === undefined
          ? null
          : Number(body.max_weight_grams);
      const rate = Number(body.rate ?? 0);
      const additionalPerKgRate = Number(body.additional_per_kg_rate ?? 0);

      if (!zoneId || !label) {
        return NextResponse.json(
          { success: false, error: "Zone and slab label are required." },
          { status: 400 }
        );
      }

      if (!Number.isInteger(minWeight) || minWeight < 0) {
        return NextResponse.json(
          { success: false, error: "Minimum weight must be 0 or more grams." },
          { status: 400 }
        );
      }

      if (maxWeight !== null && (!Number.isInteger(maxWeight) || maxWeight < minWeight)) {
        return NextResponse.json(
          { success: false, error: "Maximum weight must be greater than or equal to minimum weight." },
          { status: 400 }
        );
      }

      if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(additionalPerKgRate) || additionalPerKgRate < 0) {
        return NextResponse.json(
          { success: false, error: "Shipping rates cannot be negative." },
          { status: 400 }
        );
      }

      const { data, error } = await supabaseAdmin
        .from("sf_shipping_rate_slabs")
        .insert({
          zone_id: zoneId,
          label,
          min_weight_grams: minWeight,
          max_weight_grams: maxWeight,
          rate: roundMoney(rate),
          additional_per_kg_rate: roundMoney(additionalPerKgRate),
          is_active: body.is_active !== false,
          updated_at: new Date().toISOString(),
        })
        .select("*")
        .single();

      if (error) {
        if (isMissingShippingTableError(error)) return migrationMissingResponse();
        return NextResponse.json(
          { success: false, error: "Unable to create weight slab." },
          { status: 503 }
        );
      }

      return NextResponse.json({ success: true, slab: data }, { status: 201 });
    }

    return NextResponse.json(
      { success: false, error: "Specify entity: 'zone' or 'slab'." },
      { status: 400 }
    );
  } catch (error) {
    console.error("ADMIN SHIPPING POST ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid request." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status }
      );
    }

    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Supabase admin is not configured." },
        { status: 503 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const entity = String(body.entity || "");
    const id = String(body.id || "").trim();

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Record ID is required." },
        { status: 400 }
      );
    }

    if (entity === "zone") {
      const name = String(body.name || "").trim();
      if (!name) {
        return NextResponse.json(
          { success: false, error: "Zone name is required." },
          { status: 400 }
        );
      }

      const updatePayload = {
        name,
        description: body.description ? String(body.description).trim() : null,
        pincode_prefixes: normalizePincodeList(body.pincode_prefixes),
        exact_pincodes: normalizePincodeList(body.exact_pincodes).filter((p) =>
          isValidIndianPincode(p)
        ),
        is_serviceable: body.is_serviceable !== false,
        estimated_days: body.estimated_days ? String(body.estimated_days).trim() : null,
        priority: Math.max(1, Math.round(Number(body.priority ?? 100))),
        is_default: Boolean(body.is_default),
        is_active: body.is_active !== false,
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await supabaseAdmin
        .from("sf_shipping_zones")
        .update(updatePayload)
        .eq("id", id)
        .select("*")
        .maybeSingle();

      if (error) {
        if (isMissingShippingTableError(error)) return migrationMissingResponse();
        return NextResponse.json(
          { success: false, error: "Unable to update delivery zone." },
          { status: 503 }
        );
      }

      if (!data) {
        return NextResponse.json(
          { success: false, error: "Delivery zone not found." },
          { status: 404 }
        );
      }

      return NextResponse.json({ success: true, zone: data });
    }

    if (entity === "slab") {
      const label = String(body.label || "").trim();
      const minWeight = Number(body.min_weight_grams ?? 1);
      const maxWeight =
        body.max_weight_grams === "" ||
        body.max_weight_grams === null ||
        body.max_weight_grams === undefined
          ? null
          : Number(body.max_weight_grams);
      const rate = Number(body.rate ?? 0);
      const additionalPerKgRate = Number(body.additional_per_kg_rate ?? 0);

      if (!label) {
        return NextResponse.json(
          { success: false, error: "Slab label is required." },
          { status: 400 }
        );
      }

      if (!Number.isInteger(minWeight) || minWeight < 0) {
        return NextResponse.json(
          { success: false, error: "Minimum weight must be 0 or more grams." },
          { status: 400 }
        );
      }

      if (maxWeight !== null && (!Number.isInteger(maxWeight) || maxWeight < minWeight)) {
        return NextResponse.json(
          { success: false, error: "Maximum weight must be greater than or equal to minimum weight." },
          { status: 400 }
        );
      }

      if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(additionalPerKgRate) || additionalPerKgRate < 0) {
        return NextResponse.json(
          { success: false, error: "Shipping rates cannot be negative." },
          { status: 400 }
        );
      }

      const { data, error } = await supabaseAdmin
        .from("sf_shipping_rate_slabs")
        .update({
          label,
          min_weight_grams: minWeight,
          max_weight_grams: maxWeight,
          rate: roundMoney(rate),
          additional_per_kg_rate: roundMoney(additionalPerKgRate),
          is_active: body.is_active !== false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .select("*")
        .maybeSingle();

      if (error) {
        if (isMissingShippingTableError(error)) return migrationMissingResponse();
        return NextResponse.json(
          { success: false, error: "Unable to update rate slab." },
          { status: 503 }
        );
      }

      if (!data) {
        return NextResponse.json(
          { success: false, error: "Weight slab not found." },
          { status: 404 }
        );
      }

      return NextResponse.json({ success: true, slab: data });
    }

    return NextResponse.json(
      { success: false, error: "Specify entity: 'zone' or 'slab'." },
      { status: 400 }
    );
  } catch (error) {
    console.error("ADMIN SHIPPING PATCH ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid update request." },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);
    if (!auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Admin permission required." },
        { status: auth.status }
      );
    }

    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Supabase admin is not configured." },
        { status: 503 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const entity = String(body.entity || "");
    const id = String(body.id || "").trim();

    if (!id || (entity !== "zone" && entity !== "slab")) {
      return NextResponse.json(
        { success: false, error: "Valid entity and id are required." },
        { status: 400 }
      );
    }

    const table = entity === "zone" ? "sf_shipping_zones" : "sf_shipping_rate_slabs";
    const { error } = await supabaseAdmin.from(table).delete().eq("id", id);

    if (error) {
      if (isMissingShippingTableError(error)) return migrationMissingResponse();
      return NextResponse.json(
        { success: false, error: `Unable to delete ${entity}.` },
        { status: 503 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("ADMIN SHIPPING DELETE ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid delete request." },
      { status: 400 }
    );
  }
}
