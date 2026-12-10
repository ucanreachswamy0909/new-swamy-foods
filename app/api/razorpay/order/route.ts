import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { createRazorpayClient, resolveRazorpayConfig } from "@/lib/razorpay";
import {
  isValidIndianPincode,
  type PackagingSelection,
  type PaymentType,
} from "@/lib/shipping";
import { verifyShippingQuoteToken } from "@/lib/shipping-quote-token";
import {
  calculateServerShipping,
  verifyCouponDiscount,
  verifyProductsFromDatabase,
  type RawCartItem,
} from "@/lib/shipping-store";
import { checkRateLimit, getRequestClientKey } from "@/lib/rate-limit";
import {
  resolveDiscountStacking,
  selectHighestPriorityOffer,
  type OfferRecord,
} from "@/lib/offers";
import { getFeatureControls } from "@/lib/feature-controls";
import {
  appendRewardPaiseToQuoteMeta,
  evaluateCheckoutRewardsForUser,
  releaseWalletReservation,
  reserveWalletCreditForCheckout,
} from "@/lib/referrals-store";
import { paiseToRupees, rupeesToPaise } from "@/lib/referrals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        {
          success: false,
          error: "Database is not configured to create a payment order.",
        },
        { status: 503 }
      );
    }

    const clientKey = getRequestClientKey(request);
    const rate = checkRateLimit({
      key: `razorpay_order:${clientKey}`,
      limit: 40,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many requests. Please wait ${rate.retryAfterSeconds}s and try again.`,
        },
        { status: 429 }
      );
    }

    const body = await request.json();
    const items: RawCartItem[] = Array.isArray(body.items) ? body.items : [];
    const destinationPincode = String(
      body.destinationPincode ?? body.pincode ?? ""
    ).trim();
    const packagingType: PackagingSelection =
      body.packagingType === "gift" ? "gift" : "standard";
    const paymentType: PaymentType =
      body.paymentType === "cod" ? "cod" : "prepaid";
    const quoteToken =
      typeof body.quoteToken === "string" ? body.quoteToken.trim() : "";

    // Resolve optional authenticated user early so coupon eligibility (e.g. MADUGULA HALWA
    // new-customer & per-customer checks) is evaluated accurately during validate_coupon too.
    const token = getBearerToken(request);
    let authenticatedUserId: string | null = null;
    if (token) {
      const {
        data: { user: tokenUser },
        error: tokenUserError,
      } = await supabaseAdmin.auth.getUser(token);
      if (!tokenUserError && tokenUser?.id) {
        authenticatedUserId = tokenUser.id;
      }
    }

    const { map: controls } = await getFeatureControls();
    const isCouponValidationOnly = body.action === "validate_coupon";

    if (!isCouponValidationOnly) {
      if (!controls.new_orders_enabled) {
        return NextResponse.json(
          {
            success: false,
            error: "New orders are temporarily paused by the administrator. Please check back shortly.",
          },
          { status: 403 }
        );
      }
      if (paymentType === "prepaid" && !controls.razorpay_enabled) {
        return NextResponse.json(
          {
            success: false,
            error: "Online Razorpay payments are currently paused by the administrator.",
          },
          { status: 403 }
        );
      }
      if (paymentType === "cod" && !controls.cod_enabled) {
        return NextResponse.json(
          {
            success: false,
            error: "Cash on Delivery (COD) is currently disabled.",
          },
          { status: 403 }
        );
      }
      if (!controls.shipping_module_enabled) {
        return NextResponse.json(
          {
            success: false,
            error: "Shipping and order dispatch are temporarily paused by the administrator.",
          },
          { status: 403 }
        );
      }
    }

    if (packagingType === "gift" && !controls.gift_packaging_enabled) {
      return NextResponse.json(
        {
          success: false,
          error: "Gift packaging is currently disabled by the administrator.",
        },
        { status: 403 }
      );
    }

    const { subtotal, weightedInputs, snapshots } =
      await verifyProductsFromDatabase(items, { checkAvailability: true });

    const rawCouponCode =
      typeof body.couponCode === "string" ? body.couponCode.trim() : "";

    if (rawCouponCode && !controls.coupons_enabled) {
      return NextResponse.json(
        {
          success: false,
          error: "Coupons and promo codes are currently disabled by the administrator.",
        },
        { status: 403 }
      );
    }

    const coupon = controls.coupons_enabled
      ? await verifyCouponDiscount(rawCouponCode, subtotal, {
          userId: authenticatedUserId,
          items: snapshots,
        })
      : {
          couponId: null,
          couponCode: null,
          displayName: null,
          discount: 0,
          discountedSubtotal: subtotal,
          stackableWithOffers: false,
          discountType: null,
          discountValue: null,
        };

    // Customer optional coupon & offer policy:
    // Never silently auto-apply a coupon or promotional discount without customer consent.
    // Only evaluate promotional offer stacking when the customer explicitly applied a coupon
    // or explicitly opted into a promotional offer (applyOffer === true).
    const customerOptedIntoOffer = body.applyOffer === true;
    let activeOffers: OfferRecord[] = [];
    if (controls.offers_enabled && (Boolean(rawCouponCode) || customerOptedIntoOffer)) {
      const offersRes = await supabaseAdmin
        .from("sf_offers")
        .select("*")
        .eq("is_active", true)
        .order("priority", { ascending: true });
      if (!offersRes.error && Array.isArray(offersRes.data)) {
        activeOffers = offersRes.data as OfferRecord[];
      }
    }

    const bestOffer =
      activeOffers.length > 0
        ? selectHighestPriorityOffer({
            offers: activeOffers,
            items: snapshots.map((s) => ({
              id: s.id,
              name: s.name,
              price: s.price,
              quantity: s.quantity,
              weight_grams: s.weight_grams,
              category: s.category ?? null,
            })),
            subtotal,
          })
        : null;

    const stacking = resolveDiscountStacking({
      subtotal,
      offer: bestOffer,
      couponDiscount: coupon.discount,
      couponStackableWithOffers: coupon.stackableWithOffers,
      couponDisplayName: coupon.displayName,
    });

    const effectiveDiscount = stacking.finalDiscount;
    const effectiveCouponCode = stacking.couponKept ? coupon.couponCode : null;
    const effectiveCouponDisplayName = stacking.couponKept
      ? coupon.displayName
      : null;

    // Used by the Checkout page to check a coupon before payment.
    // This action does not create a Razorpay order.
    if (body.action === "validate_coupon") {
      if (coupon.couponId) {
        void supabaseAdmin
          .from("sf_coupon_events")
          .insert({
            coupon_id: coupon.couponId,
            coupon_code: coupon.couponCode,
            user_id: authenticatedUserId,
            event_type: "applied",
            metadata: { subtotal, discount: effectiveDiscount },
          })
          .then(() => {});
      }

      let quote = null;
      if (isValidIndianPincode(destinationPincode)) {
        quote = await calculateServerShipping({
          items: weightedInputs,
          destinationPincode,
          packagingType,
          paymentType,
          subtotal,
          discount: effectiveDiscount,
        });
      }

      return NextResponse.json({
        success: true,
        subtotal,
        discount: effectiveDiscount,
        offerDiscount: stacking.offerDiscount,
        couponDiscount: stacking.couponDiscount,
        appliedOfferTitle: stacking.appliedOffer?.title || null,
        stackingNote: stacking.customerNote,
        payableTotal: quote?.serviceable
          ? quote.payableTotal
          : Math.round((subtotal - effectiveDiscount) * 100) / 100,
        couponCode: effectiveCouponCode,
        couponDisplayName: effectiveCouponDisplayName,
        shippingCharge: quote?.serviceable ? quote.shippingCharge : null,
        packagingCharge: quote?.serviceable ? quote.packagingCharge : 0,
        codCharge: quote?.serviceable ? quote.codCharge : 0,
        quote,
      });
    }

    // Require an authenticated customer session before creating a live Razorpay payment order
    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: "Please sign in before proceeding to payment.",
        },
        { status: 401 }
      );
    }

    if (!authenticatedUserId) {
      return NextResponse.json(
        {
          success: false,
          error: "Your session has expired. Please sign in again.",
        },
        { status: 401 }
      );
    }

    const verifiedUserId = authenticatedUserId;

    if (paymentType === "cod") {
      return NextResponse.json(
        {
          success: false,
          error:
            "Cash on Delivery orders cannot create an online Razorpay payment. Please select Prepaid online payment.",
        },
        { status: 400 }
      );
    }

    // Verify Razorpay configuration (enforces Live keys in Production)
    const rzpConfig = resolveRazorpayConfig();
    if (!rzpConfig.ok) {
      return NextResponse.json(
        {
          success: false,
          code: "RAZORPAY_NOT_CONFIGURED",
          error: rzpConfig.error,
        },
        { status: 503 }
      );
    }

    if (!isValidIndianPincode(destinationPincode)) {
      throw new Error(
        "Please enter a valid 6-digit Indian delivery PIN code."
      );
    }

    // Explicit customer opt-in for SWAMY FOODS Rewards Wallet (never silently auto-applied)
    const useRewards = body.useRewards === true;
    const requestedRewardAmount =
      body.rewardAmount !== undefined &&
      body.rewardAmount !== null &&
      String(body.rewardAmount).trim() !== ""
        ? Number(body.rewardAmount)
        : null;

    let rewardDiscountPaise = 0;
    let rewardDiscountRupees = 0;

    if (useRewards) {
      const rewardEval = await evaluateCheckoutRewardsForUser({
        userId: verifiedUserId,
        useRewards: true,
        requestedRewardRupees: requestedRewardAmount,
        subtotalRupees: subtotal,
        couponAndOfferDiscountRupees: effectiveDiscount,
        items: snapshots.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category ?? null,
          price: s.price,
          quantity: s.quantity,
        })),
      });

      if (rewardEval.error || rewardEval.appliedPaise <= 0) {
        return NextResponse.json(
          {
            success: false,
            error:
              rewardEval.error ||
              "Unable to apply SWAMY FOODS Rewards credit for this order.",
          },
          { status: 400 }
        );
      }
      rewardDiscountPaise = rewardEval.appliedPaise;
      rewardDiscountRupees = rewardEval.appliedRupees;
    }

    const totalDiscountWithRewards = paiseToRupees(
      rupeesToPaise(effectiveDiscount) + rewardDiscountPaise
    );

    // Always recompute the live shipping quote server-side before creating Razorpay order
    const quote = await calculateServerShipping({
      items: weightedInputs,
      destinationPincode,
      packagingType,
      paymentType: "prepaid",
      subtotal,
      discount: totalDiscountWithRewards,
    });

    if (!quote.serviceable) {
      throw new Error(
        quote.error ||
          `Delivery is currently unavailable for PIN code ${destinationPincode}.`
      );
    }

    // Production policy: Shiprocket LIVE API ONLY with strictly positive shipping & courier name
    if (
      quote.rateSource !== "verified_courier_api" ||
      !String(quote.courierName || "").trim() ||
      !Number.isFinite(quote.shippingCharge) ||
      quote.shippingCharge <= 0
    ) {
      throw new Error(
        "Unable to verify a valid live Shiprocket shipping charge. Please retry before paying."
      );
    }

    if (quote.payableTotal <= 0) {
      throw new Error("Final payable amount must be greater than zero.");
    }

    // Require a valid, unexpired signed quoteToken from /api/shipping/quote
    // so items, quantities, weights, packaging, PIN, courier, and rate cannot be bypassed.
    if (!quoteToken) {
      return NextResponse.json(
        {
          success: false,
          quoteChanged: true,
          expired: false,
          error:
            "Please verify the live Shiprocket shipping quote before proceeding to payment.",
          quote,
        },
        { status: 409 }
      );
    }

    const tokenCheck = verifyShippingQuoteToken({
      token: quoteToken,
      currentQuote: quote,
      currentItems: weightedInputs,
    });

    if (!tokenCheck.ok) {
      return NextResponse.json(
        {
          success: false,
          quoteChanged: true,
          expired: Boolean(tokenCheck.expired),
          error: tokenCheck.reason,
          quote,
        },
        { status: 409 }
      );
    }

    const delivery =
      body.delivery && typeof body.delivery === "object"
        ? (body.delivery as Record<string, unknown>)
        : null;

    const cleanName = String(delivery?.customer_name || "").trim();
    const cleanMobile = String(delivery?.customer_mobile || "").trim();
    const cleanAddress = String(delivery?.address || "").trim();
    const cleanCity = String(delivery?.city || "").trim();
    const cleanState = String(delivery?.state || "").trim();

    if (
      !cleanName ||
      !/^[0-9]{10}$/.test(cleanMobile) ||
      !cleanAddress ||
      !cleanCity ||
      !cleanState
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Complete delivery details (name, 10-digit mobile, address, city, state) are required before creating a payment order.",
        },
        { status: 400 }
      );
    }

    const { razorpay, config } = createRazorpayClient();

    const zoneSummary = quote.zone
      ? `${quote.zone.code}:${quote.zone.name}`.slice(0, 80)
      : "live";

    const dimSummary = quote.dimensions
      ? `${quote.dimensions.lengthCm}x${quote.dimensions.breadthCm}x${quote.dimensions.heightCm}`
      : "none";

    // Keep Razorpay notes strictly within Razorpay's 15-key maximum.
    // Encode reward redemption paise inside `quote_meta` (`rw=<paise>`) so we never exceed 15 keys.
    const baseQuoteMeta = `pay=${quote.paymentType};fs=${quote.freeShippingApplied ? 1 : 0};sub=${quote.merchantShippingSubsidy};items=${snapshots.length};zone=${zoneSummary}`.slice(
      0,
      215
    );
    const quoteMetaWithRewards = appendRewardPaiseToQuoteMeta(
      baseQuoteMeta,
      rewardDiscountPaise
    );

    const order = await razorpay.orders.create({
      amount: Math.round(quote.payableTotal * 100),
      currency: "INR",
      receipt: `swamy_${Date.now()}`,
      notes: {
        user_id: verifiedUserId,
        payment_mode: config.mode,
        subtotal: String(subtotal),
        discount: String(totalDiscountWithRewards),
        coupon_code: effectiveCouponCode || "",
        shipping_amount: String(quote.shippingCharge),
        base_shipping_amount: String(quote.baseShippingCharge),
        packaging_charge: String(quote.packagingCharge),
        packaging_type: quote.packagingType,
        cod_charge: String(quote.codCharge),
        destination_pincode: quote.destinationPincode,
        rate_source: quote.rateSource,
        courier_name: (quote.courierName || "").slice(0, 120),
        weight_summary:
          `prod=${quote.productWeightGrams};pack=${quote.packagingWeightGrams};act=${quote.totalWeightGrams};vol=${quote.volumetricWeightGrams ?? 0};chg=${quote.chargeableWeightGrams};dim=${dimSummary};pick=${quote.pickupPincode}`.slice(
            0,
            240
          ),
        quote_meta: quoteMetaWithRewards,
      },
    });

    // Atomically reserve rewards wallet balance under row lock so concurrent checkouts cannot double-spend
    if (rewardDiscountPaise > 0) {
      const reserveRes = await reserveWalletCreditForCheckout({
        userId: verifiedUserId,
        razorpayOrderId: order.id,
        requestedRewardRupees: rewardDiscountRupees,
        subtotalRupees: subtotal,
        couponAndOfferDiscountRupees: effectiveDiscount,
        items: snapshots.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category ?? null,
          price: s.price,
          quantity: s.quantity,
        })),
      });

      if (!reserveRes.success || reserveRes.reservedPaise !== rewardDiscountPaise) {
        if (reserveRes.success) {
          await releaseWalletReservation({
            razorpayOrderId: order.id,
            reason: "Reserved reward amount differed from quoted amount",
          });
        }
        return NextResponse.json(
          {
            success: false,
            error:
              reserveRes.error ||
              "Your rewards wallet balance changed while preparing checkout. Please refresh and try again.",
          },
          { status: 409 }
        );
      }
    }

    // Persist server-verified payment intent for webhook reconciliation & POST /api/orders verification.
    const canonicalItems = snapshots.map((snap) => {
      const weightInfo = quote.itemWeights.find((w) => w.id === snap.id);
      const unitWeight = weightInfo?.unitWeightGrams ?? snap.weight_grams;
      const lineWeight =
        weightInfo?.lineWeightGrams ?? snap.line_weight_grams;
      return {
        id: snap.id,
        name: snap.name,
        price: snap.price,
        quantity: snap.quantity,
        image_url: snap.image_url,
        sf_weight_grams: snap.sf_weight_grams ?? unitWeight,
        weight_grams: unitWeight,
        line_weight_grams: lineWeight,
        weight: unitWeight ? `${unitWeight} g` : undefined,
        packaging: snap.sf_packaging || undefined,
      };
    });

    const { error: intentError } = await supabaseAdmin
      .from("sf_payment_intents")
      .upsert(
        {
          razorpay_order_id: order.id,
          user_id: verifiedUserId,
          payment_mode: config.mode,
          status: "created",
          customer_name: cleanName,
          customer_mobile: cleanMobile,
          address: cleanAddress,
          city: cleanCity,
          state: cleanState,
          pincode: quote.destinationPincode,
          items: canonicalItems,
          subtotal_amount: subtotal,
          discount_amount: totalDiscountWithRewards,
          coupon_code: effectiveCouponCode || null,
          shipping_amount: quote.shippingCharge,
          packaging_charge: quote.packagingCharge,
          packaging_type: quote.packagingType,
          total_amount: quote.payableTotal,
          product_weight_grams: quote.productWeightGrams,
          packaging_weight_grams: quote.packagingWeightGrams,
          total_weight_grams: quote.totalWeightGrams,
          pickup_pincode: quote.pickupPincode,
          destination_pincode: quote.destinationPincode,
          shipping_zone: quote.zone?.name || null,
          shipping_details: {
            rate_source: quote.rateSource,
            rate_source_label: quote.rateSourceLabel,
            courier_name: quote.courierName,
            fallback_notice: quote.fallbackNotice,
            pickup_pincode: quote.pickupPincode,
            destination_pincode: quote.destinationPincode,
            payment_type: quote.paymentType,
            product_weight_grams: quote.productWeightGrams,
            standard_packaging_weight_grams:
              quote.standardPackagingWeightGrams,
            additional_packaging_weight_grams:
              quote.additionalPackagingWeightGrams,
            gift_packaging_extra_grams: quote.giftPackagingExtraGrams,
            packaging_weight_grams: quote.packagingWeightGrams,
            total_weight_grams: quote.totalWeightGrams,
            dimensions: quote.dimensions,
            dimensions_source: quote.dimensionsSource,
            volumetric_divisor: quote.volumetricDivisor,
            volumetric_weight_grams: quote.volumetricWeightGrams,
            chargeable_weight_grams: quote.chargeableWeightGrams,
            billable_weight_grams: quote.billableWeightGrams,
            courier_charge_weight_grams: quote.courierChargeWeightGrams ?? null,
            shiprocket_request_params: quote.shiprocketRequestParams ?? null,
            packaging_type: quote.packagingType,
            packaging_charge: quote.packagingCharge,
            cod_charge: quote.codCharge,
            base_shipping_charge: quote.baseShippingCharge,
            shipping_charge: quote.shippingCharge,
            free_shipping_enabled: false,
            free_shipping_applied: false,
            free_shipping_threshold: null,
            merchant_shipping_subsidy: 0,
            estimated_days: quote.estimatedDays,
            zone_code: quote.zone?.code || null,
            zone_name: quote.zone?.name || null,
            slab_label: quote.slab?.label || null,
            quoted_at: quote.quotedAt || null,
            quote_expires_at: quote.quoteExpiresAt || null,
            reward_discount_paise: rewardDiscountPaise,
            reward_discount_rupees: rewardDiscountRupees,
            coupon_and_offer_discount_rupees: effectiveDiscount,
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "razorpay_order_id" }
      );

    if (
      intentError &&
      intentError.code !== "42P01" &&
      intentError.code !== "PGRST205"
    ) {
      if (rewardDiscountPaise > 0) {
        await releaseWalletReservation({
          razorpayOrderId: order.id,
          reason: "Payment intent persistence failed",
        });
      }
      console.error("PAYMENT INTENT PERSISTENCE FAILED:", intentError.message);
      return NextResponse.json(
        {
          success: false,
          error:
            "Unable to record server payment verification intent. Please retry in a moment.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      keyId: config.keyId,
      paymentMode: config.mode,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      serverTotal: subtotal,
      subtotal,
      discount: totalDiscountWithRewards,
      rewardDiscount: rewardDiscountRupees,
      offerDiscount: stacking.offerDiscount,
      couponDiscount: stacking.couponDiscount,
      appliedOfferTitle: stacking.appliedOffer?.title || null,
      stackingNote: stacking.customerNote,
      shippingCharge: quote.shippingCharge,
      packagingCharge: quote.packagingCharge,
      codCharge: quote.codCharge,
      payableTotal: quote.payableTotal,
      totalWeightGrams: quote.totalWeightGrams,
      volumetricWeightGrams: quote.volumetricWeightGrams,
      chargeableWeightGrams: quote.chargeableWeightGrams,
      billableWeightGrams: quote.billableWeightGrams,
      productWeightGrams: quote.productWeightGrams,
      packagingWeightGrams: quote.packagingWeightGrams,
      destinationPincode: quote.destinationPincode,
      pickupPincode: quote.pickupPincode,
      shippingZone: quote.zone?.name || null,
      slabLabel: quote.slab?.label || null,
      freeShippingApplied: quote.freeShippingApplied,
      couponCode: effectiveCouponCode,
      couponDisplayName: effectiveCouponDisplayName,
      quote,
      items: snapshots,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unable to create payment order.";

    console.error("RAZORPAY ORDER ERROR:", message);

    const clientErrors = [
      "Cart items are required.",
      "Cart contains an invalid product or quantity.",
      "Total quantity for a product cannot exceed 99.",
      "Some products are unavailable. Please refresh your cart.",
      "Not enough stock for",
      "Invalid price for",
      "Invalid cart total.",
      "Invalid coupon code.",
      "Duplicate coupon codes need to be corrected by the administrator.",
      "Unable to verify coupon right now.",
      "This coupon is not currently active.",
      "This coupon has expired.",
      "This coupon is no longer available.",
      "This coupon is not available for your account.",
      "This coupon has reached its usage limit.",
      "You have already used this coupon",
      "Please sign in ",
      "The MADUGULA HALWA",
      "MADUGULA HALWA requires",
      "Add eligible Madugula Halwa",
      "Your cart does not contain eligible products",
      "Minimum ",
      "Coupon discount configuration is invalid.",
      "Coupon percentage is invalid.",
      "Coupon maximum discount is invalid.",
      "This coupon uses an unsupported discount type.",
      "Final payable amount must be greater than zero.",
      "Please enter a valid 6-digit Indian delivery PIN code.",
      "Package dimensions (",
      "Cash on Delivery",
      "Delivery is currently",
      "Delivery zone is restricted.",
      "PIN code ",
      "No delivery zone configured",
      "No shipping weight slabs configured",
      "No live courier partners available",
      "No valid courier rates returned",
      "Live courier ",
      "Live Shiprocket ",
      "Courier rate lookup timed out",
      "Unable to fetch live courier rates",
      "Unable to verify a valid live Shiprocket shipping charge",
      "Order chargeable weight (",
      "Order weight (",
    ];

    const isClientError =
      clientErrors.some((prefix) => message.startsWith(prefix)) ||
      message.endsWith("is unavailable.") ||
      message.includes("requires at least");

    const isConfigError =
      message.includes("Razorpay") ||
      message.includes("rzp_live_") ||
      message.includes("RAZORPAY_");

    return NextResponse.json(
      {
        success: false,
        error:
          isClientError || isConfigError
            ? message
            : "Unable to create a payment order. Please try again or check payment configuration.",
      },
      { status: isClientError ? 400 : 503 }
    );
  }
}
