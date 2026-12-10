import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  buildMarketplaceFinancialReport,
  calculatePartnerSettlement,
  DEFAULT_COMMISSION_SETTINGS,
  evaluateSuborderSettlementEligibility,
  fromPaise,
  resolveCommercialPricingModel,
  resolveHybridCommissionRate,
  toPaise,
  validateSettlementTransition,
  type CommissionOrderLineInput,
  type CommissionSettings,
  type MarketplaceFinancialReportInputSettlement,
  type MarketplaceFinancialReportInputSuborder,
  type PricingModelType,
} from "@/lib/marketplace-commission";
import { checkFeatureGate } from "@/lib/feature-controls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTableOrColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find")
  );
}

async function loadCommissionSettings(): Promise<{
  settings: CommissionSettings;
  migrationPending: boolean;
}> {
  const { data, error } = await supabaseAdmin
    .from("sf_commission_settings")
    .select("*")
    .eq("id", "default")
    .maybeSingle();

  if (error) {
    return {
      settings: DEFAULT_COMMISSION_SETTINGS,
      migrationPending: isMissingTableOrColumnError(error),
    };
  }
  if (!data) {
    return { settings: DEFAULT_COMMISSION_SETTINGS, migrationPending: false };
  }

  return {
    settings: {
      id: "default",
      default_commission_pct: Number(
        data.default_commission_pct ?? DEFAULT_COMMISSION_SETTINGS.default_commission_pct
      ),
      min_commission_amount:
        data.min_commission_amount !== null && data.min_commission_amount !== undefined
          ? Number(data.min_commission_amount)
          : null,
      max_commission_amount:
        data.max_commission_amount !== null && data.max_commission_amount !== undefined
          ? Number(data.max_commission_amount)
          : null,
      commission_on_shipping: data.commission_on_shipping === true,
      default_pricing_model: (String(data.default_pricing_model || "commission") ===
      "admin_final_price"
        ? "admin_final_price"
        : "commission") as PricingModelType,
      settlement_schedule: (["weekly", "biweekly", "monthly", "manual"].includes(
        String(data.settlement_schedule || "")
      )
        ? String(data.settlement_schedule)
        : "weekly") as CommissionSettings["settlement_schedule"],
      min_settlement_amount: Number(data.min_settlement_amount ?? 500),
      settlement_hold_days: Number(data.settlement_hold_days ?? 0),
      require_delivery_for_settlement: data.require_delivery_for_settlement !== false,
      allow_settlement_with_pending_refund:
        data.allow_settlement_with_pending_refund === true,
      deduct_refunds: data.deduct_refunds !== false,
      adjust_cancellations: data.adjust_cancellations !== false,
      updated_at: typeof data.updated_at === "string" ? data.updated_at : null,
    },
    migrationPending: false,
  };
}

async function recordCommissionAudit(params: {
  actorId: string;
  actorEmail: string | null;
  scopeType: "global" | "category" | "seller";
  scopeId: string;
  scopeLabel: string;
  oldValue: Record<string, unknown>;
  newValue: Record<string, unknown>;
  reason?: string | null;
}) {
  const nowIso = new Date().toISOString();
  await supabaseAdmin
    .from("sf_commission_history")
    .insert({
      scope_type: params.scopeType,
      scope_id: params.scopeId,
      scope_label: params.scopeLabel,
      actor_id: params.actorId,
      actor_email: params.actorEmail,
      old_value: params.oldValue,
      new_value: params.newValue,
      reason: params.reason || null,
      created_at: nowIso,
    })
    .then(() => {});

  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: params.actorId,
      event_type: `commission_${params.scopeType}_updated`,
      route: "/api/admin/settlements",
      details: {
        actor_email: params.actorEmail,
        scope_type: params.scopeType,
        scope_id: params.scopeId,
        scope_label: params.scopeLabel,
        old_value: params.oldValue,
        new_value: params.newValue,
        reason: params.reason || null,
        updated_at: nowIso,
      },
    })
    .then(() => {});
}

/**
 * GET /api/admin/settlements
 * Returns:
 * - Global commission policy & pricing defaults
 * - Category commission rules
 * - Seller-wise commission overrides with exact resolved active rule badge
 * - Immutable-snapshot-based Partner earnings, platform-funded coupon costs & refund adjustments
 * - Commission audit history (`sf_commission_history`)
 * - Manual settlement ledger (`sf_partner_settlements`) & Marketplace Financial Summary
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403 }
    );
  }

  try {
    const [
      { settings, migrationPending },
      partnersRes,
      productsRes,
      ordersRes,
      subordersRes,
      refundsRes,
      settlementsRes,
      categoriesRes,
      historyRes,
    ] = await Promise.all([
      loadCommissionSettings(),
      supabaseAdmin.from("sf_partners").select("*").order("business_name", { ascending: true }).limit(500),
      supabaseAdmin
        .from("products")
        .select("id, owner_id, category, commission_rate_pct")
        .limit(1000),
      supabaseAdmin
        .from("orders")
        .select("id, items, payment_status, order_status, created_at")
        .order("created_at", { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from("sf_seller_suborders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1500),
      supabaseAdmin
        .from("sf_refunds")
        .select("*")
        .limit(1000),
      supabaseAdmin
        .from("sf_partner_settlements")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(300),
      supabaseAdmin
        .from("categories")
        .select("*")
        .order("name", { ascending: true })
        .limit(200),
      supabaseAdmin
        .from("sf_commission_history")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    const partners =
      !partnersRes.error && Array.isArray(partnersRes.data)
        ? (partnersRes.data as Array<Record<string, unknown>>)
        : [];
    const categories =
      !categoriesRes.error && Array.isArray(categoriesRes.data)
        ? (categoriesRes.data as Array<Record<string, unknown>>)
        : [];
    const suborders =
      !subordersRes.error && Array.isArray(subordersRes.data)
        ? (subordersRes.data as Array<Record<string, unknown>>)
        : [];
    const settlements =
      !settlementsRes.error && Array.isArray(settlementsRes.data)
        ? (settlementsRes.data as Array<Record<string, unknown>>)
        : [];
    const commissionHistory =
      !historyRes.error && Array.isArray(historyRes.data)
        ? (historyRes.data as Array<Record<string, unknown>>)
        : [];

    const categoryMetaByKey = new Map<
      string,
      {
        name: string;
        rate: number | null;
        active: boolean;
        pricing_model: string | null;
        min_commission: number | null;
        max_commission: number | null;
      }
    >();
    for (const c of categories) {
      const rate =
        c.commission_rate_pct !== null && c.commission_rate_pct !== undefined
          ? Number(c.commission_rate_pct)
          : null;
      const entry = {
        name: String(c.name || ""),
        rate: rate !== null && Number.isFinite(rate) ? rate : null,
        active: c.commission_rule_active !== false,
        pricing_model: typeof c.pricing_model === "string" ? c.pricing_model : null,
        min_commission:
          c.min_commission_amount !== null && c.min_commission_amount !== undefined
            ? Number(c.min_commission_amount)
            : null,
        max_commission:
          c.max_commission_amount !== null && c.max_commission_amount !== undefined
            ? Number(c.max_commission_amount)
            : null,
      };
      if (c.slug) categoryMetaByKey.set(String(c.slug).toLowerCase(), entry);
      if (c.name) categoryMetaByKey.set(String(c.name).toLowerCase(), entry);
    }

    const refundsByOrderId = new Map<string, { refunded: number; hasPending: boolean }>();
    if (!refundsRes.error && Array.isArray(refundsRes.data)) {
      for (const r of refundsRes.data as Array<Record<string, unknown>>) {
        const oid = String(r.order_id || "");
        if (!oid) continue;
        const entry = refundsByOrderId.get(oid) || { refunded: 0, hasPending: false };
        const st = String(r.status || "").toLowerCase();
        const amt = Number(r.amount_rupees ?? r.amount ?? 0);
        if (st === "processed" || st === "completed") {
          entry.refunded += amt;
        } else if (st === "initiated" || st === "pending" || st === "retry_pending") {
          entry.hasPending = true;
        }
        refundsByOrderId.set(oid, entry);
      }
    }

    // Group immutable suborders per partner user ID
    const subordersByPartner = new Map<string, Array<Record<string, unknown>>>();
    const orderIdsWithSuborders = new Set<string>();
    for (const sub of suborders) {
      if (sub.order_id) orderIdsWithSuborders.add(String(sub.order_id));
      const uid = typeof sub.seller_user_id === "string" ? sub.seller_user_id : "";
      if (!uid || sub.is_first_party === true) continue;
      const list = subordersByPartner.get(uid) || [];
      list.push(sub);
      subordersByPartner.set(uid, list);
    }

    // Fallback for legacy pre-suborder orders only
    const productsById = new Map<
      string,
      { owner_id: string | null; category: string | null; commission_rate_pct: number | null }
    >();
    if (!productsRes.error && Array.isArray(productsRes.data)) {
      for (const row of productsRes.data as Array<Record<string, unknown>>) {
        productsById.set(String(row.id), {
          owner_id: row.owner_id ? String(row.owner_id) : null,
          category: row.category ? String(row.category) : null,
          commission_rate_pct:
            row.commission_rate_pct !== null && row.commission_rate_pct !== undefined
              ? Number(row.commission_rate_pct)
              : null,
        });
      }
    }

    const partnerByUserId = new Map<string, Record<string, unknown>>();
    for (const p of partners) {
      if (p.user_id) partnerByUserId.set(String(p.user_id), p);
    }

    const linesByPartnerUserId = new Map<string, CommissionOrderLineInput[]>();

    // 1. Primary path: read IMMUTABLE snapshots from `sf_seller_suborders`
    for (const [uid, partnerSubs] of subordersByPartner.entries()) {
      const list = linesByPartnerUserId.get(uid) || [];
      for (const sub of partnerSubs) {
        const oid = String(sub.order_id || "");
        const refundInfo = refundsByOrderId.get(oid) || { refunded: 0, hasPending: false };
        const ful = String(sub.fulfillment_status || "confirmed");
        const isCancelled = ful.toLowerCase() === "cancelled" || ful.toLowerCase() === "rejected";
        const snapComm =
          sub.pricing_model === "admin_final_price"
            ? Number(sub.platform_margin_amount || 0)
            : Number(sub.commission_amount || 0);
        const snapRefundAdj = Number(sub.refund_adjustment_amount ?? refundInfo.refunded ?? 0);

        list.push({
          orderId: oid,
          paymentStatus: String(sub.payment_status || "paid"),
          orderStatus: ful,
          lineSubtotal: Number(sub.subtotal_amount || 0),
          refundedAmount: snapRefundAdj,
          isCancelled,
          hasPendingRefund: refundInfo.hasPending,
          snapshotCommissionAmount: snapComm,
          snapshotCommissionPct: Number(sub.commission_rate_pct || 0),
          snapshotSellerNetEarnings: Number(sub.net_seller_payable || 0),
          sellerFundedDiscount: Number(sub.seller_funded_discount || 0),
          platformFundedDiscount: Number(sub.platform_funded_discount || 0),
        });
      }
      linesByPartnerUserId.set(uid, list);
    }

    // 2. Legacy fallback ONLY for historical orders without suborder rows
    if (!ordersRes.error && Array.isArray(ordersRes.data)) {
      for (const order of ordersRes.data as Array<Record<string, unknown>>) {
        const orderId = String(order.id || "");
        if (orderIdsWithSuborders.has(orderId)) continue;
        const items = Array.isArray(order.items) ? order.items : [];
        const refundInfo = refundsByOrderId.get(orderId) || { refunded: 0, hasPending: false };
        const orderStatus = String(order.order_status || "");
        const paymentStatus = String(order.payment_status || "");
        const isCancelled = orderStatus.toLowerCase().includes("cancel");

        for (const rawItem of items) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const item = rawItem as Record<string, unknown>;
          const pid = String(item.product_id || item.id || "");
          const prodMeta = productsById.get(pid);
          const ownerId = prodMeta?.owner_id || null;
          if (!ownerId || !partnerByUserId.has(ownerId)) continue;

          const qty = Math.max(1, Number(item.quantity || 1));
          const price = Math.max(0, Number(item.price || 0));
          const partnerRec = partnerByUserId.get(ownerId);
          const catKey = String(prodMeta?.category || item.category || "").toLowerCase();
          const catMeta = categoryMetaByKey.get(catKey);

          const list = linesByPartnerUserId.get(ownerId) || [];
          list.push({
            orderId,
            paymentStatus,
            orderStatus,
            lineSubtotal: price * qty,
            refundedAmount: refundInfo.refunded,
            isCancelled,
            hasPendingRefund: refundInfo.hasPending,
            productCommissionPct: prodMeta?.commission_rate_pct ?? null,
            partnerCommissionPct:
              partnerRec?.commission_override_active !== false &&
              partnerRec?.commission_rate_pct !== null &&
              partnerRec?.commission_rate_pct !== undefined
                ? Number(partnerRec.commission_rate_pct)
                : null,
            categoryCommissionPct: catMeta && catMeta.active ? catMeta.rate : null,
          });
          linesByPartnerUserId.set(ownerId, list);
        }
      }
    }

    const partnerSummaries = partners.map((partner) => {
      const uid = String(partner.user_id || "");
      const permittedCats = Array.isArray(partner.permitted_category_slugs)
        ? (partner.permitted_category_slugs as string[])
        : [];
      const primaryCatKey = String(permittedCats[0] || partner.food_type || "").toLowerCase();
      const primaryCat = categoryMetaByKey.get(primaryCatKey);

      const activeRule = resolveHybridCommissionRate({
        sellerCommissionPct:
          partner.commission_rate_pct !== null && partner.commission_rate_pct !== undefined
            ? Number(partner.commission_rate_pct)
            : null,
        sellerOverrideActive: partner.commission_override_active !== false,
        sellerMinCommission:
          partner.min_commission_amount !== null && partner.min_commission_amount !== undefined
            ? Number(partner.min_commission_amount)
            : null,
        sellerMaxCommission:
          partner.max_commission_amount !== null && partner.max_commission_amount !== undefined
            ? Number(partner.max_commission_amount)
            : null,
        categoryCommissionPct: primaryCat?.rate ?? null,
        categoryRuleActive: primaryCat?.active ?? true,
        categoryName: primaryCat?.name || null,
        defaultCommissionPct: settings.default_commission_pct,
        globalMinCommission: settings.min_commission_amount,
        globalMaxCommission: settings.max_commission_amount,
      });

      const activePricingModel = resolveCommercialPricingModel({
        sellerPricingModel:
          typeof partner.pricing_model === "string" ? partner.pricing_model : null,
        categoryPricingModel: primaryCat?.pricing_model || null,
        globalPricingModel: settings.default_pricing_model || "commission",
      });

      const calc = calculatePartnerSettlement(
        linesByPartnerUserId.get(uid) || [],
        settings
      );

      // Count suborders eligible right now for a new settlement batch
      const partnerSubs = subordersByPartner.get(uid) || [];
      const eligibleSuborderIds = partnerSubs
        .filter((sub) => {
          const oid = String(sub.order_id || "");
          const rInfo = refundsByOrderId.get(oid) || { refunded: 0, hasPending: false };
          return evaluateSuborderSettlementEligibility({
            paymentStatus: String(sub.payment_status || ""),
            fulfillmentStatus: String(sub.fulfillment_status || ""),
            settlementStatus: String(sub.settlement_status || "pending"),
            settlementId: sub.settlement_id ? String(sub.settlement_id) : null,
            hasPendingRefund: rInfo.hasPending,
            netPayableAmount: Number(sub.net_seller_payable || 0),
            deliveredAt: typeof sub.delivered_at === "string" ? sub.delivered_at : null,
            settings,
          }).eligible;
        })
        .map((sub) => String(sub.id));

      return {
        partner_id: partner.id,
        partner_user_id: uid || null,
        business_name: partner.business_name,
        owner_name: partner.owner_name,
        status: partner.status,
        allow_settlements: partner.allow_settlements === true,
        commission_rate_pct: partner.commission_rate_pct ?? null,
        commission_override_active: partner.commission_override_active !== false,
        pricing_model: partner.pricing_model ?? null,
        active_pricing_model: activePricingModel,
        active_commission_rule: activeRule,
        eligible_suborder_ids: eligibleSuborderIds,
        calculation: calc,
      };
    });

    const financialReport = buildMarketplaceFinancialReport({
      suborders: suborders as unknown as MarketplaceFinancialReportInputSuborder[],
      settlements: settlements.map((s) => ({
        status: String(s.status || "pending"),
        net_payable: Number(s.net_payable ?? s.amount ?? 0),
      })) as MarketplaceFinancialReportInputSettlement[],
    });

    return NextResponse.json(
      {
        success: true,
        settings,
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          is_active: c.is_active !== false,
          commission_rate_pct: c.commission_rate_pct ?? null,
          commission_rule_active: c.commission_rule_active !== false,
          min_commission_amount: c.min_commission_amount ?? null,
          max_commission_amount: c.max_commission_amount ?? null,
          pricing_model: c.pricing_model ?? null,
        })),
        partnerSummaries,
        settlements,
        commissionHistory,
        financialReport,
        migrationPending,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("ADMIN SETTLEMENTS GET ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to load settlement data." },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/admin/settlements
 * - `action: "update_settings"` — Save global commission policy (rate, min/max, shipping rule, hold days) with audit log.
 * - `action: "update_category_commission"` — Set/toggle category commission rate (requires `confirmed: true` when changing an existing rate).
 * - `action: "update_seller_commission"` — Set/toggle seller override commission rate (requires `confirmed: true`).
 * - `action: "create_settlement"` — Idempotently create a settlement batch locking eligible suborders (prevents duplicates).
 * - `action: "transition_settlement"` / `"authorize_settlement"` — Advance settlement lifecycle (`pending`, `eligible`, `processing`, `paid`, `failed`, `reversed`). Requires verified payout provider evidence before `paid`.
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json(
        { success: false, error: "Invalid request payload." },
        { status: 400 }
      );
    }

    const action = String(body.action || "update_settings").trim().toLowerCase();
    const nowIso = new Date().toISOString();

    // 1. Update Global Commission Settings
    if (action === "update_settings") {
      const { settings: before } = await loadCommissionSettings();
      const defaultPct = Number(body.default_commission_pct);
      const minAmount = Number(body.min_settlement_amount);
      const schedule = String(body.settlement_schedule || "weekly").trim().toLowerCase();

      if (!Number.isFinite(defaultPct) || defaultPct < 0 || defaultPct > 100) {
        return NextResponse.json(
          { success: false, error: "Default commission percentage must be between 0 and 100." },
          { status: 400 }
        );
      }
      if (!Number.isFinite(minAmount) || minAmount < 0 || minAmount > 1_000_000) {
        return NextResponse.json(
          { success: false, error: "Minimum settlement amount must be a valid positive number." },
          { status: 400 }
        );
      }
      if (!["weekly", "biweekly", "monthly", "manual"].includes(schedule)) {
        return NextResponse.json(
          { success: false, error: "Invalid settlement schedule." },
          { status: 400 }
        );
      }

      const minComm =
        body.min_commission_amount === "" ||
        body.min_commission_amount === null ||
        body.min_commission_amount === undefined
          ? null
          : Number(body.min_commission_amount);
      const maxComm =
        body.max_commission_amount === "" ||
        body.max_commission_amount === null ||
        body.max_commission_amount === undefined
          ? null
          : Number(body.max_commission_amount);

      if (minComm !== null && (!Number.isFinite(minComm) || minComm < 0)) {
        return NextResponse.json(
          { success: false, error: "Minimum commission limit cannot be negative." },
          { status: 400 }
        );
      }
      if (maxComm !== null && (!Number.isFinite(maxComm) || maxComm < 0)) {
        return NextResponse.json(
          { success: false, error: "Maximum commission limit cannot be negative." },
          { status: 400 }
        );
      }
      if (minComm !== null && maxComm !== null && maxComm < minComm) {
        return NextResponse.json(
          { success: false, error: "Maximum commission limit cannot be less than minimum commission." },
          { status: 400 }
        );
      }

      const holdDays = Math.max(
        0,
        Math.min(60, Math.floor(Number(body.settlement_hold_days ?? before.settlement_hold_days ?? 0)))
      );
      const defaultPricingModel =
        String(body.default_pricing_model || before.default_pricing_model || "commission") ===
        "admin_final_price"
          ? "admin_final_price"
          : "commission";

      const extendedPayload = {
        id: "default",
        default_commission_pct: Math.round(defaultPct * 100) / 100,
        min_commission_amount: minComm !== null ? fromPaise(toPaise(minComm)) : null,
        max_commission_amount: maxComm !== null ? fromPaise(toPaise(maxComm)) : null,
        commission_on_shipping: body.commission_on_shipping === true,
        default_pricing_model: defaultPricingModel,
        settlement_schedule: schedule,
        min_settlement_amount: fromPaise(toPaise(minAmount)),
        settlement_hold_days: holdDays,
        require_delivery_for_settlement: body.require_delivery_for_settlement !== false,
        allow_settlement_with_pending_refund:
          body.allow_settlement_with_pending_refund === true,
        deduct_refunds: body.deduct_refunds !== false,
        adjust_cancellations: body.adjust_cancellations !== false,
        updated_by: auth.user.id,
        updated_at: nowIso,
      };

      let { data, error } = await supabaseAdmin
        .from("sf_commission_settings")
        .upsert(extendedPayload, { onConflict: "id" })
        .select("*")
        .single();

      if (error && isMissingTableOrColumnError(error)) {
        const legacyPayload = {
          id: "default",
          default_commission_pct: extendedPayload.default_commission_pct,
          settlement_schedule: extendedPayload.settlement_schedule,
          min_settlement_amount: extendedPayload.min_settlement_amount,
          deduct_refunds: extendedPayload.deduct_refunds,
          adjust_cancellations: extendedPayload.adjust_cancellations,
          updated_by: auth.user.id,
          updated_at: nowIso,
        };
        const fb = await supabaseAdmin
          .from("sf_commission_settings")
          .upsert(legacyPayload, { onConflict: "id" })
          .select("*")
          .single();
        data = fb.data;
        error = fb.error;
      }

      if (error) {
        console.error("[ADMIN SETTLEMENTS PATCH] Commission settings save failed:", error.message);
        return NextResponse.json(
          { success: false, error: "Unable to save commission settings." },
          { status: 400 }
        );
      }

      await recordCommissionAudit({
        actorId: auth.user.id,
        actorEmail: auth.user.email ?? null,
        scopeType: "global",
        scopeId: "default",
        scopeLabel: "Global Default Commission Policy",
        oldValue: before as unknown as Record<string, unknown>,
        newValue: extendedPayload,
        reason: typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : null,
      });

      return NextResponse.json({ success: true, settings: data });
    }

    // 2. Update Category Commission Rule (with explicit confirmation & audit history)
    if (action === "update_category_commission") {
      const categoryId = String(body.category_id || "").trim();
      if (!categoryId) {
        return NextResponse.json(
          { success: false, error: "Category ID is required." },
          { status: 400 }
        );
      }
      if (body.confirmed !== true) {
        return NextResponse.json(
          {
            success: false,
            error: "Explicit Admin confirmation is required before changing a category commission rule.",
          },
          { status: 400 }
        );
      }

      const rawRate = body.commission_rate_pct;
      const nextRate =
        rawRate === "" || rawRate === null || rawRate === undefined ? null : Number(rawRate);
      if (nextRate !== null && (!Number.isFinite(nextRate) || nextRate < 0 || nextRate > 100)) {
        return NextResponse.json(
          { success: false, error: "Category commission percentage must be between 0 and 100." },
          { status: 400 }
        );
      }

      const { data: before } = await supabaseAdmin
        .from("categories")
        .select("*")
        .eq("id", categoryId)
        .maybeSingle();

      if (!before) {
        return NextResponse.json({ success: false, error: "Category not found." }, { status: 404 });
      }

      const patch: Record<string, unknown> = {
        commission_rate_pct: nextRate !== null ? Math.round(nextRate * 100) / 100 : null,
        commission_rule_active: body.commission_rule_active !== false,
      };
      if (body.pricing_model !== undefined) {
        patch.pricing_model =
          body.pricing_model === "commission" || body.pricing_model === "admin_final_price"
            ? body.pricing_model
            : null;
      }

      let { data, error } = await supabaseAdmin
        .from("categories")
        .update(patch)
        .eq("id", categoryId)
        .select("*")
        .single();

      if (error && isMissingTableOrColumnError(error)) {
        const fb = await supabaseAdmin
          .from("categories")
          .update({ commission_rate_pct: patch.commission_rate_pct })
          .eq("id", categoryId)
          .select("*")
          .single();
        data = fb.data;
        error = fb.error;
      }

      if (error) {
        console.error("[ADMIN SETTLEMENTS PATCH] Category commission update failed:", error.message);
        return NextResponse.json(
          { success: false, error: "Unable to update category commission." },
          { status: 400 }
        );
      }

      await recordCommissionAudit({
        actorId: auth.user.id,
        actorEmail: auth.user.email ?? null,
        scopeType: "category",
        scopeId: categoryId,
        scopeLabel: String(before.name || categoryId),
        oldValue: {
          commission_rate_pct: before.commission_rate_pct ?? null,
          commission_rule_active: before.commission_rule_active ?? true,
          pricing_model: before.pricing_model ?? null,
        },
        newValue: patch,
        reason: typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : null,
      });

      return NextResponse.json({ success: true, category: data });
    }

    // 3. Update Seller-Specific Commission Override (with explicit confirmation & audit history)
    if (action === "update_seller_commission") {
      const partnerId = String(body.partner_id || "").trim();
      if (!partnerId) {
        return NextResponse.json(
          { success: false, error: "Partner ID is required." },
          { status: 400 }
        );
      }
      if (body.confirmed !== true) {
        return NextResponse.json(
          {
            success: false,
            error: "Explicit Admin confirmation is required before modifying a Seller commission agreement.",
          },
          { status: 400 }
        );
      }

      const rawRate = body.commission_rate_pct;
      const nextRate =
        rawRate === "" || rawRate === null || rawRate === undefined ? null : Number(rawRate);
      if (nextRate !== null && (!Number.isFinite(nextRate) || nextRate < 0 || nextRate > 100)) {
        return NextResponse.json(
          { success: false, error: "Seller commission override must be between 0 and 100." },
          { status: 400 }
        );
      }

      const { data: before } = await supabaseAdmin
        .from("sf_partners")
        .select("*")
        .eq("id", partnerId)
        .maybeSingle();

      if (!before) {
        return NextResponse.json({ success: false, error: "Partner not found." }, { status: 404 });
      }

      const patch: Record<string, unknown> = {
        commission_rate_pct: nextRate !== null ? Math.round(nextRate * 100) / 100 : null,
        commission_override_active: body.commission_override_active !== false,
        updated_at: nowIso,
      };
      if (body.pricing_model !== undefined) {
        patch.pricing_model =
          body.pricing_model === "commission" || body.pricing_model === "admin_final_price"
            ? body.pricing_model
            : null;
      }

      let { data, error } = await supabaseAdmin
        .from("sf_partners")
        .update(patch)
        .eq("id", partnerId)
        .select("*")
        .single();

      if (error && isMissingTableOrColumnError(error)) {
        const fb = await supabaseAdmin
          .from("sf_partners")
          .update({
            commission_rate_pct: patch.commission_rate_pct,
            updated_at: nowIso,
          })
          .eq("id", partnerId)
          .select("*")
          .single();
        data = fb.data;
        error = fb.error;
      }

      if (error) {
        console.error("[ADMIN SETTLEMENTS PATCH] Seller commission update failed:", error.message);
        return NextResponse.json(
          { success: false, error: "Unable to update seller commission." },
          { status: 400 }
        );
      }

      await recordCommissionAudit({
        actorId: auth.user.id,
        actorEmail: auth.user.email ?? null,
        scopeType: "seller",
        scopeId: partnerId,
        scopeLabel: String(before.business_name || partnerId),
        oldValue: {
          commission_rate_pct: before.commission_rate_pct ?? null,
          commission_override_active: before.commission_override_active ?? true,
          pricing_model: before.pricing_model ?? null,
        },
        newValue: patch,
        reason: typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : null,
      });

      return NextResponse.json({ success: true, partner: data });
    }

    const gate = await checkFeatureGate(
      ["marketplace_enabled", "partner_settlements_enabled"],
      "Partner settlements are currently disabled in the Admin Control Center."
    );
    if (!gate.allowed) {
      return NextResponse.json({ success: false, error: gate.error }, { status: 403 });
    }

    // 4. Create Idempotent Settlement Batch (prevents duplicate settlements & locks suborders)
    if (action === "create_settlement" || action === "record_settlement") {
      const partnerUserId = String(body.partner_user_id || "").trim();
      const idempotencyKey = String(body.idempotency_key || "").trim();
      const requestedSuborderIds = Array.isArray(body.suborder_ids)
        ? (body.suborder_ids as unknown[]).map((v) => String(v || "").trim()).filter(Boolean)
        : [];

      if (!partnerUserId) {
        return NextResponse.json(
          { success: false, error: "partner_user_id is required to create a settlement." },
          { status: 400 }
        );
      }

      if (idempotencyKey) {
        const { data: existingByKey } = await supabaseAdmin
          .from("sf_partner_settlements")
          .select("*")
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();
        if (existingByKey) {
          return NextResponse.json({
            success: true,
            duplicate: true,
            settlement: existingByKey,
          });
        }
      }

      const { settings } = await loadCommissionSettings();
      let subQuery = supabaseAdmin
        .from("sf_seller_suborders")
        .select("*")
        .eq("seller_user_id", partnerUserId)
        .is("settlement_id", null);

      if (requestedSuborderIds.length > 0) {
        subQuery = subQuery.in("id", requestedSuborderIds);
      }

      const { data: candidateSuborders, error: subErr } = await subQuery;
      if (subErr) {
        return NextResponse.json(
          { success: false, error: "Unable to load eligible suborders for settlement." },
          { status: 503 }
        );
      }

      const eligibleSubs = (candidateSuborders || []).filter((sub) =>
        evaluateSuborderSettlementEligibility({
          paymentStatus: String(sub.payment_status || ""),
          fulfillmentStatus: String(sub.fulfillment_status || ""),
          settlementStatus: String(sub.settlement_status || "pending"),
          settlementId: sub.settlement_id ? String(sub.settlement_id) : null,
          netPayableAmount: Number(sub.net_seller_payable || 0),
          deliveredAt: typeof sub.delivered_at === "string" ? sub.delivered_at : null,
          settings,
        }).eligible
      );

      if (eligibleSubs.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error:
              "No eligible delivered, unsettled suborders found for this partner (already settled, pending delivery, or held for refund).",
          },
          { status: 400 }
        );
      }

      const lockedSuborderIds = eligibleSubs.map((s) => String(s.id));
      const grossSalesPaise = eligibleSubs.reduce(
        (sum, s) => sum + Math.max(0, toPaise(Number(s.subtotal_amount || 0))),
        0
      );
      const refundDeductionsPaise = eligibleSubs.reduce(
        (sum, s) => sum + Math.max(0, toPaise(Number(s.refund_adjustment_amount || 0))),
        0
      );
      const commPaise = eligibleSubs.reduce(
        (sum, s) =>
          sum +
          Math.max(
            0,
            toPaise(
              s.pricing_model === "admin_final_price"
                ? Number(s.platform_margin_amount || 0)
                : Number(s.commission_amount || 0)
            )
          ),
        0
      );
      const netPayablePaise = eligibleSubs.reduce(
        (sum, s) =>
          sum +
          Math.max(
            0,
            toPaise(Number(s.net_seller_payable || 0)) -
              Math.max(
                0,
                toPaise(Number(s.refund_adjustment_amount || 0)) -
                  toPaise(Number(s.commission_refund_adjustment || 0))
              )
          ),
        0
      );

      const settlementPayload = {
        partner_user_id: partnerUserId,
        status: "eligible",
        gross_sales: fromPaise(grossSalesPaise),
        refund_deductions: fromPaise(refundDeductionsPaise),
        commission_amount: fromPaise(commPaise),
        net_payable: fromPaise(netPayablePaise),
        idempotency_key:
          idempotencyKey ||
          `stl_${partnerUserId.slice(0, 8)}_${lockedSuborderIds.slice().sort().join("_").slice(0, 64)}`,
        suborder_ids: lockedSuborderIds,
        notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : null,
        authorized_by: auth.user.id,
        authorized_at: nowIso,
        updated_at: nowIso,
      };

      const { data: created, error: insErr } = await supabaseAdmin
        .from("sf_partner_settlements")
        .insert(settlementPayload)
        .select("*")
        .single();

      if (insErr) {
        if (insErr.code === "23505") {
          return NextResponse.json(
            {
              success: false,
              error: "Duplicate settlement prevented: these suborders already have an active settlement.",
            },
            { status: 409 }
          );
        }
        return NextResponse.json(
          { success: false, error: insErr.message || "Unable to create settlement." },
          { status: 400 }
        );
      }

      // Lock suborders in `sf_settlement_suborder_links` (UNIQUE suborder_id) & `sf_seller_suborders`
      const { error: linkErr } = await supabaseAdmin
        .from("sf_settlement_suborder_links")
        .insert(
          eligibleSubs.map((s) => ({
            settlement_id: created.id,
            suborder_id: s.id,
            partner_user_id: partnerUserId,
            locked_amount: Number(s.net_seller_payable || 0),
          }))
        );

      if (linkErr && linkErr.code === "23505") {
        await supabaseAdmin.from("sf_partner_settlements").delete().eq("id", created.id);
        return NextResponse.json(
          {
            success: false,
            error: "Duplicate settlement prevented: one or more suborders are already locked.",
          },
          { status: 409 }
        );
      }

      await supabaseAdmin
        .from("sf_seller_suborders")
        .update({
          settlement_id: created.id,
          settlement_status: "eligible",
          updated_at: nowIso,
        })
        .in("id", lockedSuborderIds);

      await supabaseAdmin
        .from("sf_audit_events")
        .insert({
          user_id: auth.user.id,
          event_type: "settlement_created",
          route: "/api/admin/settlements",
          details: {
            actor_email: auth.user.email ?? null,
            settlement_id: created.id,
            partner_user_id: partnerUserId,
            suborder_count: lockedSuborderIds.length,
            net_payable: created.net_payable,
          },
        })
        .then(() => {});

      return NextResponse.json({ success: true, settlement: created }, { status: 201 });
    }

    // 5. Transition Settlement Status (`pending | eligible | processing | paid | failed | reversed`)
    if (action === "authorize_settlement" || action === "transition_settlement") {
      const settlementId = String(body.settlement_id || "").trim();
      const nextStatus = String(body.status || "").trim().toLowerCase();
      const payoutProvider =
        typeof body.payout_provider === "string"
          ? body.payout_provider.trim().slice(0, 80)
          : null;
      const payoutReference =
        typeof body.payout_reference === "string"
          ? body.payout_reference.trim().slice(0, 120)
          : null;
      const providerEvidence =
        body.provider_evidence &&
        typeof body.provider_evidence === "object" &&
        !Array.isArray(body.provider_evidence)
          ? (body.provider_evidence as Record<string, unknown>)
          : null;
      const failureReason =
        typeof body.failure_reason === "string"
          ? body.failure_reason.trim().slice(0, 400)
          : null;
      const notes =
        typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : null;

      if (!settlementId) {
        return NextResponse.json(
          { success: false, error: "Settlement ID is required." },
          { status: 400 }
        );
      }

      const { data: currentSettlement, error: loadErr } = await supabaseAdmin
        .from("sf_partner_settlements")
        .select("*")
        .eq("id", settlementId)
        .maybeSingle();

      if (loadErr || !currentSettlement) {
        return NextResponse.json(
          { success: false, error: "Settlement record not found." },
          { status: loadErr ? 503 : 404 }
        );
      }

      const validation = validateSettlementTransition({
        currentStatus: String(currentSettlement.status || "pending"),
        nextStatus,
        payoutProvider: payoutProvider || (currentSettlement.payout_provider as string | null),
        payoutReference: payoutReference || (currentSettlement.payout_reference as string | null),
        providerEvidence:
          providerEvidence ||
          (currentSettlement.provider_evidence as Record<string, unknown> | null),
        failureReason,
      });

      if (!validation.allowed) {
        return NextResponse.json(
          { success: false, error: validation.error },
          { status: 400 }
        );
      }

      const updatePatch: Record<string, unknown> = {
        status: validation.nextStatus,
        authorized_by: auth.user.id,
        authorized_at: nowIso,
        payout_provider: payoutProvider || currentSettlement.payout_provider || null,
        payout_reference: payoutReference || currentSettlement.payout_reference || null,
        provider_evidence: providerEvidence || currentSettlement.provider_evidence || null,
        failure_reason: validation.nextStatus === "failed" ? failureReason : null,
        notes: notes ?? currentSettlement.notes ?? null,
        updated_at: nowIso,
      };

      const { data, error } = await supabaseAdmin
        .from("sf_partner_settlements")
        .update(updatePatch)
        .eq("id", settlementId)
        .select("*")
        .maybeSingle();

      if (error) {
        console.error("[ADMIN SETTLEMENTS PATCH] Settlement update failed:", error.message);
        return NextResponse.json(
          { success: false, error: "Unable to update settlement." },
          { status: 400 }
        );
      }

      // Sync linked suborders cleanly
      const subPatch: Record<string, unknown> = {
        settlement_status: validation.nextStatus,
        updated_at: nowIso,
      };
      if (validation.nextStatus === "paid") {
        subPatch.settled_at = nowIso;
      } else if (validation.nextStatus === "failed") {
        // Release suborder lock on failed payout so Admin can safely retry in a new settlement
        subPatch.settlement_id = null;
        await supabaseAdmin
          .from("sf_settlement_suborder_links")
          .delete()
          .eq("settlement_id", settlementId);
      }

      await supabaseAdmin
        .from("sf_seller_suborders")
        .update(subPatch)
        .eq("settlement_id", settlementId);

      await supabaseAdmin
        .from("sf_audit_events")
        .insert({
          user_id: auth.user.id,
          event_type: `settlement_${validation.nextStatus}`,
          route: "/api/admin/settlements",
          details: {
            actor_email: auth.user.email ?? null,
            settlement_id: settlementId,
            previous_status: currentSettlement.status,
            new_status: validation.nextStatus,
            payout_provider: updatePatch.payout_provider,
            payout_reference: updatePatch.payout_reference,
            failure_reason: failureReason,
            notes,
          },
        })
        .then(() => {});

      return NextResponse.json({ success: true, settlement: data });
    }

    return NextResponse.json(
      { success: false, error: "Unsupported settlement action." },
      { status: 400 }
    );
  } catch (err) {
    console.error("ADMIN SETTLEMENTS PATCH ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to process settlement request." },
      { status: 500 }
    );
  }
}
