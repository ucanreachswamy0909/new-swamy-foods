import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getRole, getVerifiedUser } from "@/lib/sf-admin-auth";
import { checkFeatureGate } from "@/lib/feature-controls";
import {
  calculatePartnerSettlement,
  DEFAULT_COMMISSION_SETTINGS,
  fromPaise,
  resolveCommercialPricingModel,
  resolveHybridCommissionRate,
  toPaise,
  type CommissionOrderLineInput,
  type CommissionSettings,
} from "@/lib/marketplace-commission";
import {
  SELLER_SAFE_SUBORDER_COLUMNS,
  SELLER_SAFE_SUBORDER_COLUMNS_LEGACY,
} from "@/lib/customer-privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingRelationOrColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204" ||
    String(error.message || "").toLowerCase().includes("does not exist")
  );
}

/**
 * GET /api/partner/dashboard
 * Strictly scoped to the authenticated Business Partner's own records ONLY.
 * Never returns another partner's products, orders, commissions, or settlements.
 * Uses immutable snapshots from `sf_seller_suborders` (gracefully falling back for pre-migration orders)
 * and provides product-wise sales, commission deductions, pending earnings, available settlement
 * balance, paid settlements, refund adjustments, and active commercial rule summary.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const gate = await checkFeatureGate(
    ["marketplace_enabled", "partner_login_enabled"],
    "The Business Partner Portal is currently paused by the administrator."
  );
  if (!gate.allowed) {
    return NextResponse.json(
      { success: false, error: gate.error, blockedBy: gate.blockedBy },
      { status: 403 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: verified.error || "Sign in required." },
      { status: 401 }
    );
  }

  const profile = await getRole(verified.user.id);
  if (!profile || !["business_partner", "admin"].includes(profile.role)) {
    return NextResponse.json(
      { success: false, error: "Business partner account required." },
      { status: 403 }
    );
  }

  const partnerUserId = verified.user.id;

  const [
    partnerRes,
    productsRes,
    subordersResInitial,
    settlementsRes,
    settingsRes,
    categoriesRes,
  ] = await Promise.all([
    supabaseAdmin
      .from("sf_partners")
      .select(
        "id, user_id, business_name, owner_name, email, status, approval_method, allow_login, allow_document_submission, allow_product_submission, allow_product_sales, allow_settlements, commission_rate_pct, commission_override_active, pricing_model, permitted_category_slugs, food_type, verification_details, created_at, updated_at"
      )
      .eq("user_id", partnerUserId)
      .maybeSingle(),
    supabaseAdmin
      .from("products")
      .select(
        "id, name, price, stock, category, image_url, is_active, approval_status, approval_notes, commission_rate_pct, pricing_model, agreed_seller_payout, created_at"
      )
      .eq("owner_id", partnerUserId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(300),
    supabaseAdmin
      .from("sf_seller_suborders")
      .select(SELLER_SAFE_SUBORDER_COLUMNS)
      .eq("seller_user_id", partnerUserId)
      .order("created_at", { ascending: false })
      .limit(300),
    supabaseAdmin
      .from("sf_partner_settlements")
      .select(
        "id, partner_user_id, period_start, period_end, eligible_orders_count, gross_sales, commission_amount, refund_deductions, cancellation_adjustments, net_payable, status, payout_reference, authorized_at, created_at, updated_at"
      )
      .eq("partner_user_id", partnerUserId)
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("sf_commission_settings")
      .select(
        "id, default_commission_pct, min_commission_amount, max_commission_amount, commission_on_shipping, default_pricing_model, settlement_schedule, min_settlement_amount, deduct_refunds, adjust_cancellations"
      )
      .eq("id", "default")
      .maybeSingle(),
    supabaseAdmin
      .from("categories")
      .select("slug, name, commission_rate_pct, commission_rule_active, pricing_model")
      .limit(200),
  ]);

  let subordersRes = subordersResInitial;
  if (
    subordersRes.error &&
    ["42703", "PGRST204"].includes(String(subordersRes.error.code || "").toUpperCase())
  ) {
    const legacySubs = await supabaseAdmin
      .from("sf_seller_suborders")
      .select(SELLER_SAFE_SUBORDER_COLUMNS_LEGACY)
      .eq("seller_user_id", partnerUserId)
      .order("created_at", { ascending: false })
      .limit(300);
    subordersRes = legacySubs as typeof subordersRes;
  }

  let partnerRecord: Record<string, unknown> | null =
    !partnerRes.error && partnerRes.data
      ? (partnerRes.data as unknown as Record<string, unknown>)
      : null;

  if (!partnerRecord && isMissingRelationOrColumnError(partnerRes.error)) {
    const legacyPartner = await supabaseAdmin
      .from("sf_partners")
      .select(
        "id, user_id, business_name, owner_name, email, status, allow_login, allow_product_submission, allow_product_sales, allow_settlements, commission_rate_pct, food_type, verification_details, created_at, updated_at"
      )
      .eq("user_id", partnerUserId)
      .maybeSingle();
    if (!legacyPartner.error && legacyPartner.data) {
      partnerRecord = legacyPartner.data as unknown as Record<string, unknown>;
    }
  }

  const url = new URL(request.url);
  const includeKycStatus = url.searchParams.get("include_kyc_status") === "1";

  if (profile.role !== "admin" && !partnerRecord) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Your Business Partner account record was not found or has not been approved yet.",
        partnerStatus: profile.is_active === false ? "suspended" : "missing",
      },
      { status: 403 }
    );
  }

  if (
    profile.role !== "admin" &&
    partnerRecord &&
    (partnerRecord.status !== "approved" || partnerRecord.allow_login === false)
  ) {
    if (
      includeKycStatus &&
      ["pending_approval", "application_submitted", "documents_under_review", "correction_required"].includes(
        String(partnerRecord.status || "")
      )
    ) {
      return NextResponse.json(
        {
          success: true,
          kycOnly: true,
          partner: partnerRecord,
          partnerStatus: partnerRecord.status,
          message:
            partnerRecord.status === "correction_required"
              ? "Admin requested KYC document corrections. Upload updated documents below to resubmit."
              : "Your Business Partner application is currently under Admin review. Product submission and sales remain locked until approval.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error:
          partnerRecord.status === "suspended"
            ? "Your Business Partner account is suspended by Admin."
            : partnerRecord.status === "correction_required"
              ? "Admin requested KYC document corrections. Please upload updated documents in your verification panel."
              : partnerRecord.status === "pending_approval" ||
                  partnerRecord.status === "application_submitted" ||
                  partnerRecord.status === "documents_under_review"
                ? "Your Business Partner application is still pending Admin approval."
                : "Your Business Partner portal access is currently disabled by Admin.",
        partnerStatus: partnerRecord.status,
      },
      { status: 403 }
    );
  }

  let ownProducts: Array<Record<string, unknown>> = [];
  if (!productsRes.error && Array.isArray(productsRes.data)) {
    ownProducts = productsRes.data as Array<Record<string, unknown>>;
  } else if (isMissingRelationOrColumnError(productsRes.error)) {
    const fallback = await supabaseAdmin
      .from("products")
      .select("id, name, price, stock, category, image_url, is_active, created_at")
      .eq("owner_id", partnerUserId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(300);
    if (!fallback.error && Array.isArray(fallback.data)) {
      ownProducts = (fallback.data as Array<Record<string, unknown>>).map((row) => ({
        ...row,
        approval_status: row.is_active === true ? "approved" : "pending_approval",
        approval_notes: null,
        commission_rate_pct: null,
      }));
    }
  }

  const ownProductMap = new Map<string, Record<string, unknown>>();
  for (const p of ownProducts) {
    ownProductMap.set(String(p.id), p);
  }

  const ownSuborders =
    !subordersRes.error && Array.isArray(subordersRes.data)
      ? (subordersRes.data as unknown as Array<Record<string, unknown>>)
      : [];

  // Scope legacy pre-migration orders fallback strictly when sf_seller_suborders is unavailable
  // and NEVER select customer PII (no customer_name, customer_mobile, address, email, or user_id).
  const ordersRes = isMissingRelationOrColumnError(subordersRes.error)
    ? await supabaseAdmin
        .from("orders")
        .select("id, items, payment_status, order_status, total_amount, created_at")
        .order("created_at", { ascending: false })
        .limit(200)
    : { data: null, error: null };

  // Scope refund reads strictly to orders that belong to this seller's own suborders
  const ownOrderIdsForRefunds = Array.from(
    new Set(ownSuborders.map((s) => String(s.order_id || "")).filter(Boolean))
  );
  const refundsRes =
    ownOrderIdsForRefunds.length > 0
      ? await supabaseAdmin
          .from("sf_refunds")
          .select("id, order_id, status, amount_rupees, amount_paise")
          .in("order_id", ownOrderIdsForRefunds)
          .limit(300)
      : { data: [], error: null };

  const refundsByOrderId = new Map<
    string,
    { refunded: number; hasPending: boolean; records: Array<Record<string, unknown>> }
  >();
  if (!refundsRes.error && Array.isArray(refundsRes.data)) {
    for (const r of refundsRes.data as Array<Record<string, unknown>>) {
      const oid = String(r.order_id || "");
      if (!oid) continue;
      const entry = refundsByOrderId.get(oid) || { refunded: 0, hasPending: false, records: [] };
      const st = String(r.status || "").toLowerCase();
      const amount =
        r.amount_rupees !== null && r.amount_rupees !== undefined
          ? Number(r.amount_rupees)
          : r.amount_paise !== null && r.amount_paise !== undefined
            ? Number(r.amount_paise) / 100
            : 0;
      if (st === "processed" || st === "completed") {
        entry.refunded += amount;
      } else if (st === "initiated" || st === "pending" || st === "retry_pending") {
        entry.hasPending = true;
      }
      entry.records.push(r);
      refundsByOrderId.set(oid, entry);
    }
  }

  const ownOrders: Array<{
    order_id: string;
    suborder_id: string | null;
    created_at: string | null;
    payment_status: string;
    order_status: string;
    acceptance_status: string;
    pricing_model: string;
    commission_rule_label: string | null;
    commission_amount: number;
    net_seller_payable: number;
    settlement_status: string;
    line_items: Array<{
      product_id: string;
      name: string;
      quantity: number;
      price: number;
      subtotal: number;
    }>;
    partner_order_subtotal: number;
    refund_status: string | null;
    refunded_amount: number;
  }> = [];

  const productSalesMap = new Map<
    string,
    { product_id: string; name: string; units_sold: number; gross_sales_paise: number; order_count: number }
  >();

  const commissionLines: CommissionOrderLineInput[] = [];
  const suborderOrderIds = new Set<string>();

  // 1. Primary path: read IMMUTABLE suborder snapshots strictly owned by `partnerUserId`
  for (const sub of ownSuborders) {
    const orderId = String(sub.order_id || "");
    suborderOrderIds.add(orderId);
    const paymentStatus = String(sub.payment_status || "paid");
    const orderStatus = String(sub.fulfillment_status || "confirmed");
    const isCancelled =
      orderStatus.toLowerCase() === "cancelled" || orderStatus.toLowerCase() === "rejected";
    const refundInfo = refundsByOrderId.get(orderId) || {
      refunded: 0,
      hasPending: false,
      records: [],
    };
    const subRefundAdj = Number(sub.refund_adjustment_amount ?? refundInfo.refunded ?? 0);
    const rawItems = Array.isArray(sub.items) ? sub.items : [];
    const lineItems = rawItems
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((item) => {
        const pid = String(item.product_id || item.id || "");
        const qty = Math.max(1, Number(item.quantity || 1));
        const unitPrice = Math.max(0, Number(item.unit_price ?? item.price ?? 0));
        const lineSub = Number(item.line_subtotal ?? unitPrice * qty);
        const name = String(item.name || "Product");

        if (!isCancelled && ["paid", "captured"].includes(paymentStatus.toLowerCase())) {
          const existingProd = productSalesMap.get(pid) || {
            product_id: pid,
            name,
            units_sold: 0,
            gross_sales_paise: 0,
            order_count: 0,
          };
          existingProd.units_sold += qty;
          existingProd.gross_sales_paise += toPaise(lineSub);
          existingProd.order_count += 1;
          productSalesMap.set(pid, existingProd);
        }

        return {
          product_id: pid,
          name,
          quantity: qty,
          price: unitPrice,
          subtotal: lineSub,
        };
      });

    const snapComm =
      sub.pricing_model === "admin_final_price"
        ? Number(sub.platform_margin_amount || 0)
        : Number(sub.commission_amount || 0);

    commissionLines.push({
      orderId,
      paymentStatus,
      orderStatus,
      lineSubtotal: Number(sub.subtotal_amount || 0),
      refundedAmount: subRefundAdj,
      isCancelled,
      hasPendingRefund: refundInfo.hasPending,
      snapshotCommissionAmount: snapComm,
      snapshotCommissionPct: Number(sub.commission_rate_pct || 0),
      snapshotSellerNetEarnings: Number(sub.net_seller_payable || 0),
      sellerFundedDiscount: Number(sub.seller_funded_discount || 0),
      platformFundedDiscount: Number(sub.platform_funded_discount || 0),
    });

    ownOrders.push({
      order_id: orderId,
      suborder_id: String(sub.id || ""),
      created_at: typeof sub.created_at === "string" ? sub.created_at : null,
      payment_status: paymentStatus,
      order_status: orderStatus,
      acceptance_status: String(sub.acceptance_status || "pending_acceptance"),
      pricing_model: String(sub.pricing_model || "commission"),
      commission_rule_label:
        typeof sub.commission_rule_label === "string" ? sub.commission_rule_label : null,
      commission_amount: snapComm,
      net_seller_payable: Number(sub.net_seller_payable || 0),
      settlement_status: String(sub.settlement_status || "pending"),
      line_items: lineItems,
      partner_order_subtotal: Number(sub.subtotal_amount || 0),
      refund_status: refundInfo.hasPending
        ? "pending"
        : subRefundAdj > 0
          ? "refunded"
          : null,
      refunded_amount: subRefundAdj,
    });
  }

  // 2. Legacy fallback for pre-migration orders without `sf_seller_suborders`
  if (!ordersRes.error && Array.isArray(ordersRes.data)) {
    for (const order of ordersRes.data as Array<Record<string, unknown>>) {
      const orderId = String(order.id || "");
      if (suborderOrderIds.has(orderId)) continue;
      const items = Array.isArray(order.items) ? order.items : [];
      const matchingItems: Array<{
        product_id: string;
        name: string;
        quantity: number;
        price: number;
        subtotal: number;
      }> = [];

      const paymentStatus = String(order.payment_status || "");
      const orderStatus = String(order.order_status || "");
      const isCancelled = orderStatus.toLowerCase().includes("cancel");
      const refundInfo = refundsByOrderId.get(orderId) || {
        refunded: 0,
        hasPending: false,
        records: [],
      };

      for (const rawItem of items) {
        if (!rawItem || typeof rawItem !== "object") continue;
        const item = rawItem as Record<string, unknown>;
        const pid = String(item.product_id || item.id || "");
        const ownedProd = ownProductMap.get(pid);
        if (!ownedProd) continue;

        const quantity = Math.max(1, Number(item.quantity || 1));
        const price = Math.max(0, Number(item.price || ownedProd.price || 0));
        const subtotal = price * quantity;
        const name = String(item.name || ownedProd.name || "Product");

        matchingItems.push({
          product_id: pid,
          name,
          quantity,
          price,
          subtotal,
        });

        if (!isCancelled && ["paid", "captured"].includes(paymentStatus.toLowerCase())) {
          const existingProd = productSalesMap.get(pid) || {
            product_id: pid,
            name,
            units_sold: 0,
            gross_sales_paise: 0,
            order_count: 0,
          };
          existingProd.units_sold += quantity;
          existingProd.gross_sales_paise += toPaise(subtotal);
          existingProd.order_count += 1;
          productSalesMap.set(pid, existingProd);
        }

        commissionLines.push({
          orderId,
          paymentStatus,
          orderStatus,
          lineSubtotal: subtotal,
          refundedAmount: refundInfo.refunded,
          isCancelled,
          hasPendingRefund: refundInfo.hasPending,
          productCommissionPct:
            ownedProd.commission_rate_pct !== null && ownedProd.commission_rate_pct !== undefined
              ? Number(ownedProd.commission_rate_pct)
              : null,
          partnerCommissionPct:
            partnerRecord?.commission_rate_pct !== null &&
            partnerRecord?.commission_rate_pct !== undefined
              ? Number(partnerRecord.commission_rate_pct)
              : null,
        });
      }

      if (matchingItems.length > 0) {
        ownOrders.push({
          order_id: orderId,
          suborder_id: null,
          created_at: typeof order.created_at === "string" ? order.created_at : null,
          payment_status: paymentStatus,
          order_status: orderStatus,
          acceptance_status: "accepted",
          pricing_model: "commission",
          commission_rule_label: null,
          commission_amount: 0,
          net_seller_payable: matchingItems.reduce((sum, i) => sum + i.subtotal, 0),
          settlement_status: "pending",
          line_items: matchingItems,
          partner_order_subtotal: matchingItems.reduce((sum, i) => sum + i.subtotal, 0),
          refund_status: refundInfo.hasPending
            ? "pending"
            : refundInfo.refunded > 0
              ? "refunded"
              : null,
          refunded_amount: refundInfo.refunded,
        });
      }
    }
  }

  const commissionSettings: CommissionSettings =
    !settingsRes.error && settingsRes.data
      ? {
          id: "default",
          default_commission_pct: Number(
            settingsRes.data.default_commission_pct ??
              DEFAULT_COMMISSION_SETTINGS.default_commission_pct
          ),
          min_commission_amount:
            settingsRes.data.min_commission_amount !== null &&
            settingsRes.data.min_commission_amount !== undefined
              ? Number(settingsRes.data.min_commission_amount)
              : null,
          max_commission_amount:
            settingsRes.data.max_commission_amount !== null &&
            settingsRes.data.max_commission_amount !== undefined
              ? Number(settingsRes.data.max_commission_amount)
              : null,
          commission_on_shipping: settingsRes.data.commission_on_shipping === true,
          default_pricing_model:
            String(settingsRes.data.default_pricing_model || "commission") === "admin_final_price"
              ? "admin_final_price"
              : "commission",
          settlement_schedule: String(settingsRes.data.settlement_schedule || "weekly") as
            | "weekly"
            | "biweekly"
            | "monthly"
            | "manual",
          min_settlement_amount: Number(settingsRes.data.min_settlement_amount ?? 500),
          deduct_refunds: settingsRes.data.deduct_refunds !== false,
          adjust_cancellations: settingsRes.data.adjust_cancellations !== false,
        }
      : DEFAULT_COMMISSION_SETTINGS;

  const earnings = calculatePartnerSettlement(commissionLines, commissionSettings);

  const settlementsList =
    !settlementsRes.error && Array.isArray(settlementsRes.data)
      ? (settlementsRes.data as Array<Record<string, unknown>>)
      : [];

  const paidSettlementPaise = settlementsList
    .filter((s) => {
      const st = String(s.status || "").toLowerCase();
      return st === "paid" || st === "completed" || st === "settled";
    })
    .reduce((sum, s) => sum + toPaise(Number(s.net_payable ?? 0)), 0);

  const completedSettlement = fromPaise(paidSettlementPaise);
  const availableSettlementBalance = fromPaise(
    Math.max(0, toPaise(earnings.netPartnerPayable) - paidSettlementPaise)
  );
  const pendingEarnings = earnings.ineligibleInProgressSales;

  // Determine the Seller's currently active commission rule & commercial pricing model
  const catList =
    !categoriesRes.error && Array.isArray(categoriesRes.data)
      ? (categoriesRes.data as Array<Record<string, unknown>>)
      : [];
  const permittedSlugs = Array.isArray(partnerRecord?.permitted_category_slugs)
    ? (partnerRecord.permitted_category_slugs as string[])
    : [];
  const primaryCat = catList.find(
    (c) =>
      permittedSlugs.includes(String(c.slug || "")) ||
      String(c.name || "").toLowerCase() === String(partnerRecord?.food_type || "").toLowerCase()
  );

  const activeCommissionRule = resolveHybridCommissionRate({
    sellerCommissionPct:
      partnerRecord?.commission_rate_pct !== null &&
      partnerRecord?.commission_rate_pct !== undefined
        ? Number(partnerRecord.commission_rate_pct)
        : null,
    sellerOverrideActive: partnerRecord?.commission_override_active !== false,
    categoryCommissionPct:
      primaryCat?.commission_rate_pct !== null && primaryCat?.commission_rate_pct !== undefined
        ? Number(primaryCat.commission_rate_pct)
        : null,
    categoryRuleActive: primaryCat?.commission_rule_active !== false,
    categoryName: primaryCat?.name ? String(primaryCat.name) : null,
    defaultCommissionPct: commissionSettings.default_commission_pct,
    globalMinCommission: commissionSettings.min_commission_amount,
    globalMaxCommission: commissionSettings.max_commission_amount,
  });

  const activePricingModel = resolveCommercialPricingModel({
    sellerPricingModel:
      typeof partnerRecord?.pricing_model === "string" ? partnerRecord.pricing_model : null,
    categoryPricingModel:
      typeof primaryCat?.pricing_model === "string" ? primaryCat.pricing_model : null,
    globalPricingModel: commissionSettings.default_pricing_model || "commission",
  });

  const productWiseSales = Array.from(productSalesMap.values())
    .map((p) => ({
      product_id: p.product_id,
      name: p.name,
      units_sold: p.units_sold,
      order_count: p.order_count,
      gross_sales: fromPaise(p.gross_sales_paise),
    }))
    .sort((a, b) => b.gross_sales - a.gross_sales);

  const overview = {
    totalProducts: ownProducts.length,
    activeProducts: ownProducts.filter(
      (p) =>
        p.is_active !== false &&
        String(p.approval_status || "approved").toLowerCase() === "approved" &&
        Number(p.stock ?? 0) > 0
    ).length,
    pendingApprovalProducts: ownProducts.filter(
      (p) => String(p.approval_status || "").toLowerCase() === "pending_approval"
    ).length,
    outOfStockProducts: ownProducts.filter((p) => Number(p.stock ?? 0) <= 0).length,
    totalOrders: ownOrders.length,
    newOrders: ownOrders.filter((o) =>
      ["pending_acceptance", "confirmed", "pending", "new"].includes(o.order_status.toLowerCase())
    ).length,
    processingOrders: ownOrders.filter((o) =>
      ["accepted", "preparing", "processing", "packed", "ready_to_ship"].includes(
        o.order_status.toLowerCase()
      )
    ).length,
    shippedOrders: ownOrders.filter((o) =>
      ["shipped", "out_for_delivery"].includes(o.order_status.toLowerCase())
    ).length,
    deliveredOrders: ownOrders.filter((o) => o.order_status.toLowerCase() === "delivered").length,
    cancelledOrders: ownOrders.filter((o) =>
      ["cancelled", "rejected"].includes(o.order_status.toLowerCase())
    ).length,
    grossSales: earnings.grossSales,
    commission: earnings.commissionAmount,
    netEarnings: earnings.netPartnerPayable,
    pendingEarnings,
    availableSettlementBalance,
    pendingSettlement: availableSettlementBalance,
    completedSettlement,
    refundAdjustments: earnings.refundDeductions,
  };

  return NextResponse.json(
    {
      success: true,
      partner: partnerRecord || {
        user_id: partnerUserId,
        business_name: profile.business_name || profile.full_name || "Business Partner",
        owner_name: profile.full_name || "",
        email: verified.user.email || "",
        status: profile.is_active ? "approved" : "pending_approval",
        allow_login: profile.is_active,
        allow_product_submission: profile.is_active,
        allow_product_sales: false,
        allow_settlements: false,
      },
      activeCommissionRule,
      activePricingModel,
      overview,
      productWiseSales,
      products: ownProducts,
      orders: ownOrders,
      cancellationsAndRefunds: ownOrders.filter(
        (o) =>
          o.order_status.toLowerCase().includes("cancel") ||
          o.order_status.toLowerCase() === "rejected" ||
          o.refund_status !== null ||
          o.refunded_amount > 0
      ),
      earnings,
      commissionSettings,
      settlements: settlementsList,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
