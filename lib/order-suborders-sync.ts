import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildSellerSuborders } from "@/lib/multi-seller-orders";
import {
  DEFAULT_COMMISSION_SETTINGS,
  type CommissionSettings,
  type PricingModelType,
} from "@/lib/marketplace-commission";
import { getFeatureControls } from "@/lib/feature-controls";
import { getMarketplacePolicies } from "@/lib/marketplace-policy-controls";
import { buildNewOrderAlertDrafts } from "@/lib/partner-order-alerts";

function isMissingRelationOrColumnError(
  error: { code?: string; message?: string } | null
): boolean {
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

function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export type PaidOrderItemLike = {
  id?: string | null;
  product_id?: string | null;
  name?: string | null;
  price?: number | null;
  base_unit_price?: number | null;
  applied_bulk_slab_label?: string | null;
  quantity?: number | null;
  image_url?: string | null;
  category?: string | null;
  weight_grams?: number | null;
  line_weight_grams?: number | null;
  owner_id?: string | null;
  seller_name?: string | null;
  commission_rate_pct?: number | null;
};

/**
 * Idempotently ensures `sf_seller_suborders` and `sf_partner_order_alerts` exist
 * for a verified paid order (used by Razorpay webhook recovery so webhook-recovered
 * orders are visible in Seller portals and eligible for settlements).
 *
 * Uses `ignoreDuplicates: true` on `(order_id, seller_key)` and `idempotency_key`
 * so already-created or already-accepted suborders are NEVER overwritten.
 */
export async function ensureSellerSubordersAndAlertsForPaidOrder(params: {
  orderId: string;
  items: PaidOrderItemLike[];
  shippingAmount: number;
  couponCode?: string | null;
  discountAmount?: number;
  rewardDiscountRupees?: number;
  gatewayFeeAmount?: number;
}): Promise<{
  createdCount: number;
  existingCount: number;
  alertCount: number;
}> {
  const orderId = String(params.orderId || "").trim();
  if (!orderId || !Array.isArray(params.items) || params.items.length === 0) {
    return { createdCount: 0, existingCount: 0, alertCount: 0 };
  }

  // Fast idempotency check: if suborders already exist for this order, do not duplicate
  const existingSubsRes = await supabaseAdmin
    .from("sf_seller_suborders")
    .select("id, seller_user_id")
    .eq("order_id", orderId);

  if (existingSubsRes.error && isMissingRelationOrColumnError(existingSubsRes.error)) {
    return { createdCount: 0, existingCount: 0, alertCount: 0 };
  }

  if (
    !existingSubsRes.error &&
    Array.isArray(existingSubsRes.data) &&
    existingSubsRes.data.length > 0
  ) {
    return {
      createdCount: 0,
      existingCount: existingSubsRes.data.length,
      alertCount: 0,
    };
  }

  const productIds = Array.from(
    new Set(
      params.items
        .map((it) => String(it?.id || it?.product_id || "").trim())
        .filter(Boolean)
    )
  );

  const [productsRes, commSettingsRes, categoriesRes, couponRes, controlsRes, policySummary] =
    await Promise.all([
      productIds.length > 0
        ? supabaseAdmin
            .from("products")
            .select(
              "id, name, category, owner_id, seller_name, commission_rate_pct, agreed_seller_payout, pricing_model, weight_grams, image_url"
            )
            .in("id", productIds)
        : Promise.resolve({ data: [], error: null }),
      supabaseAdmin
        .from("sf_commission_settings")
        .select("*")
        .eq("id", "default")
        .maybeSingle(),
      supabaseAdmin
        .from("categories")
        .select(
          "name, commission_rate_pct, commission_rule_active, min_commission_amount, max_commission_amount, pricing_model"
        )
        .limit(200),
      params.couponCode
        ? supabaseAdmin
            .from("sf_coupons")
            .select("code, funding_source")
            .eq("code", String(params.couponCode).trim().toUpperCase())
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      getFeatureControls().catch(() => ({
        map: { platform_commission_enabled: true } as Record<string, boolean>,
      })),
      getMarketplacePolicies()
        .then((res) => res.summary)
        .catch(() => ({
          orderAcceptanceTimeoutMinutes: 15,
          flags: {
            new_order_sound_enabled: true,
            web_push_notifications_enabled: true,
            admin_escalation_alerts_enabled: true,
          },
        })),
    ]);

  const productById = new Map<string, Record<string, unknown>>();
  if (!productsRes.error && Array.isArray(productsRes.data)) {
    for (const p of productsRes.data as Array<Record<string, unknown>>) {
      if (p.id) productById.set(String(p.id), p);
    }
  }

  const sellerUserIds = Array.from(
    new Set(
      params.items
        .map((it) => {
          const prod = productById.get(String(it?.id || it?.product_id || ""));
          const oid = prod?.owner_id ?? it?.owner_id;
          return oid ? String(oid).trim() : "";
        })
        .filter(Boolean)
    )
  );

  const partnersRes =
    sellerUserIds.length > 0
      ? await supabaseAdmin
          .from("sf_partners")
          .select(
            "user_id, business_name, commission_rate_pct, commission_override_active, min_commission_amount, max_commission_amount, pricing_model"
          )
          .in("user_id", sellerUserIds)
      : { data: [], error: null };

  const partnerByUserId = new Map<string, Record<string, unknown>>();
  if (!partnersRes.error && Array.isArray(partnersRes.data)) {
    for (const p of partnersRes.data as Array<Record<string, unknown>>) {
      if (p.user_id) partnerByUserId.set(String(p.user_id), p);
    }
  }

  const categoryByName = new Map<string, Record<string, unknown>>();
  if (!categoriesRes.error && Array.isArray(categoriesRes.data)) {
    for (const c of categoriesRes.data as Array<Record<string, unknown>>) {
      const key = String(c.name || "").trim().toLowerCase();
      if (key) categoryByName.set(key, c);
    }
  }

  const rawComm =
    !commSettingsRes.error && commSettingsRes.data
      ? (commSettingsRes.data as Record<string, unknown>)
      : null;

  const commissionSettings: CommissionSettings = rawComm
    ? {
        id: "default",
        default_commission_pct: Number(
          rawComm.default_commission_pct ??
            DEFAULT_COMMISSION_SETTINGS.default_commission_pct
        ),
        min_commission_amount:
          rawComm.min_commission_amount != null
            ? Number(rawComm.min_commission_amount)
            : null,
        max_commission_amount:
          rawComm.max_commission_amount != null
            ? Number(rawComm.max_commission_amount)
            : null,
        commission_on_shipping: rawComm.commission_on_shipping === true,
        settlement_schedule: String(
          rawComm.settlement_schedule || "weekly"
        ) as CommissionSettings["settlement_schedule"],
        settlement_hold_days: Number(rawComm.settlement_hold_days ?? 7),
        min_settlement_amount: Number(rawComm.min_settlement_amount ?? 500),
        deduct_refunds: rawComm.deduct_refunds !== false,
        adjust_cancellations: rawComm.adjust_cancellations !== false,
        default_pricing_model:
          rawComm.default_pricing_model === "admin_final_price"
            ? "admin_final_price"
            : "commission",
      }
    : DEFAULT_COMMISSION_SETTINGS;

  const couponFundingSource: "platform" | "seller" =
    !couponRes.error &&
    couponRes.data &&
    String(
      (couponRes.data as Record<string, unknown>).funding_source || ""
    ).toLowerCase() === "seller"
      ? "seller"
      : "platform";

  const suborderDrafts = buildSellerSuborders({
    parentOrderId: orderId,
    items: params.items.map((item) => {
      const pid = String(item?.id || item?.product_id || "").trim();
      const prod = productById.get(pid);
      const ownerId =
        typeof prod?.owner_id === "string"
          ? prod.owner_id
          : typeof item.owner_id === "string"
            ? item.owner_id
            : null;
      const partnerRow = ownerId ? partnerByUserId.get(ownerId) : undefined;
      const category =
        typeof prod?.category === "string"
          ? prod.category
          : typeof item.category === "string"
            ? item.category
            : null;
      const catRow = category
        ? categoryByName.get(category.trim().toLowerCase())
        : undefined;
      const qty = Math.max(1, Number(item.quantity || 1));
      const unitWeight = Number(prod?.weight_grams ?? item.weight_grams ?? 0) || 0;
      const lineWeight = Number(item.line_weight_grams ?? unitWeight * qty) || 0;

      const prodPricingModel: PricingModelType | null =
        prod?.pricing_model === "admin_final_price"
          ? "admin_final_price"
          : prod?.pricing_model === "commission"
            ? "commission"
            : null;

      return {
        id: pid || "unknown",
        name: String(item.name || prod?.name || "Product"),
        price: Number(item.price || 0),
        base_unit_price:
          item.base_unit_price != null ? Number(item.base_unit_price) : undefined,
        applied_bulk_slab_label: item.applied_bulk_slab_label ?? null,
        quantity: qty,
        image_url:
          (typeof item.image_url === "string" ? item.image_url : null) ||
          (typeof prod?.image_url === "string" ? prod.image_url : null),
        category,
        weight_grams: unitWeight,
        line_weight_grams: lineWeight,
        owner_id: ownerId,
        seller_name:
          (typeof partnerRow?.business_name === "string"
            ? partnerRow.business_name
            : null) ||
          (typeof prod?.seller_name === "string" ? prod.seller_name : null) ||
          (typeof item.seller_name === "string" ? item.seller_name : null),
        product_commission_pct:
          prod?.commission_rate_pct != null
            ? Number(prod.commission_rate_pct)
            : item.commission_rate_pct != null
              ? Number(item.commission_rate_pct)
              : null,
        partner_commission_pct:
          partnerRow && partnerRow.commission_rate_pct != null
            ? Number(partnerRow.commission_rate_pct)
            : null,
        partner_commission_override_active: partnerRow
          ? partnerRow.commission_override_active !== false
          : false,
        partner_min_commission:
          partnerRow && partnerRow.min_commission_amount != null
            ? Number(partnerRow.min_commission_amount)
            : null,
        partner_max_commission:
          partnerRow && partnerRow.max_commission_amount != null
            ? Number(partnerRow.max_commission_amount)
            : null,
        category_commission_pct:
          catRow && catRow.commission_rate_pct != null
            ? Number(catRow.commission_rate_pct)
            : null,
        category_rule_active: catRow
          ? catRow.commission_rule_active !== false
          : false,
        category_min_commission:
          catRow && catRow.min_commission_amount != null
            ? Number(catRow.min_commission_amount)
            : null,
        category_max_commission:
          catRow && catRow.max_commission_amount != null
            ? Number(catRow.max_commission_amount)
            : null,
        pricing_model: prodPricingModel,
        seller_pricing_model:
          partnerRow?.pricing_model === "admin_final_price"
            ? "admin_final_price"
            : partnerRow?.pricing_model === "commission"
              ? "commission"
              : null,
        category_pricing_model:
          catRow?.pricing_model === "admin_final_price"
            ? "admin_final_price"
            : catRow?.pricing_model === "commission"
              ? "commission"
              : null,
        agreed_seller_payout:
          prod?.agreed_seller_payout != null &&
          Number.isFinite(Number(prod.agreed_seller_payout))
            ? Number(prod.agreed_seller_payout)
            : null,
      };
    }),
    totalShippingAmount: Math.max(0, Number(params.shippingAmount || 0)),
    couponFundingSource,
    totalDiscountAmount: Math.max(0, Number(params.discountAmount || 0)),
    gatewayFeeAmount: Math.max(0, Number(params.gatewayFeeAmount || 0)),
    paymentStatus: "paid",
    fulfillmentStatus: "pending_acceptance",
    commissionSettings,
    platformCommissionEnabled:
      controlsRes.map.platform_commission_enabled !== false,
  });

  if (suborderDrafts.length === 0) {
    return { createdCount: 0, existingCount: 0, alertCount: 0 };
  }

  const timeoutMinutes = Number(
    policySummary.orderAcceptanceTimeoutMinutes ?? 15
  );
  const acceptanceDeadlineIso = new Date(
    Date.now() + Math.max(5, timeoutMinutes) * 60_000
  ).toISOString();

  const fullSuborderRows = suborderDrafts.map((sub) => ({
    order_id: sub.parent_order_id,
    seller_key: sub.seller_key,
    seller_user_id: sub.seller_user_id,
    seller_name: sub.seller_name,
    is_first_party: sub.is_first_party,
    items: sub.items,
    item_count: sub.item_count,
    total_weight_grams: sub.total_weight_grams,
    subtotal_amount: sub.subtotal_amount,
    allocated_shipping_amount: sub.allocated_shipping_amount,
    pricing_model: sub.pricing_model,
    agreed_seller_payout_total: sub.agreed_seller_payout_total,
    platform_margin_amount: sub.platform_margin_amount,
    seller_funded_discount: sub.seller_funded_discount,
    platform_funded_discount: sub.platform_funded_discount,
    eligible_commission_amount: sub.eligible_commission_amount,
    commission_rate_pct: sub.commission_rate_pct,
    commission_rule_source: sub.commission_rule_source,
    commission_rule_label: sub.commission_rule_label,
    commission_amount: sub.commission_amount,
    net_seller_payable: sub.net_seller_payable,
    gateway_fee_amount: sub.gateway_fee_amount,
    refund_adjustment_amount: sub.refund_adjustment_amount,
    commission_refund_adjustment: sub.commission_refund_adjustment,
    settlement_status: sub.settlement_status,
    commission_snapshot_json: sub.commission_snapshot_json,
    payment_status: sub.payment_status,
    fulfillment_status: sub.is_first_party
      ? "confirmed"
      : sub.fulfillment_status,
    acceptance_status: sub.is_first_party
      ? "accepted"
      : sub.acceptance_status,
    acceptance_deadline_at: sub.is_first_party ? null : acceptanceDeadlineIso,
  }));

  let insertedSuborders: Array<{ id?: string; seller_user_id?: string | null }> =
    [];

  const fullUpsert = await supabaseAdmin
    .from("sf_seller_suborders")
    .upsert(fullSuborderRows, {
      onConflict: "order_id,seller_key",
      ignoreDuplicates: true,
    })
    .select("id, seller_user_id");

  if (!fullUpsert.error && Array.isArray(fullUpsert.data)) {
    insertedSuborders = fullUpsert.data as Array<{
      id?: string;
      seller_user_id?: string | null;
    }>;
  } else if (fullUpsert.error && isMissingRelationOrColumnError(fullUpsert.error)) {
    const legacyUpsert = await supabaseAdmin
      .from("sf_seller_suborders")
      .upsert(
        suborderDrafts.map((sub) => ({
          order_id: sub.parent_order_id,
          seller_key: sub.seller_key,
          seller_user_id: sub.seller_user_id,
          seller_name: sub.seller_name,
          is_first_party: sub.is_first_party,
          items: sub.items,
          item_count: sub.item_count,
          total_weight_grams: sub.total_weight_grams,
          subtotal_amount: sub.subtotal_amount,
          allocated_shipping_amount: sub.allocated_shipping_amount,
          commission_rate_pct: sub.commission_rate_pct,
          commission_amount: sub.commission_amount,
          net_seller_payable: sub.net_seller_payable,
          payment_status: sub.payment_status,
          fulfillment_status: "confirmed",
        })),
        { onConflict: "order_id,seller_key", ignoreDuplicates: true }
      )
      .select("id, seller_user_id");
    if (!legacyUpsert.error && Array.isArray(legacyUpsert.data)) {
      insertedSuborders = legacyUpsert.data as Array<{
        id?: string;
        seller_user_id?: string | null;
      }>;
    }
  }

  // Persist parent order financial summary snapshot if newly created
  if (!fullUpsert.error && insertedSuborders.length > 0) {
    const totalSellerDisc = roundMoney(
      suborderDrafts.reduce((s, x) => s + x.seller_funded_discount, 0)
    );
    const totalPlatformDisc = roundMoney(
      suborderDrafts.reduce((s, x) => s + x.platform_funded_discount, 0) +
        Math.max(0, Number(params.rewardDiscountRupees || 0))
    );
    await supabaseAdmin
      .from("orders")
      .update({
        seller_funded_discount: totalSellerDisc,
        platform_funded_discount: totalPlatformDisc,
        gateway_fee_amount: Math.max(0, Number(params.gatewayFeeAmount || 0)),
        commission_snapshot: {
          captured_at: new Date().toISOString(),
          source: "webhook_recovery",
          coupon_funding_source: couponFundingSource,
          reward_discount_platform_funded: Math.max(
            0,
            Number(params.rewardDiscountRupees || 0)
          ),
          gateway_fee_amount: Math.max(0, Number(params.gatewayFeeAmount || 0)),
          suborder_count: suborderDrafts.length,
        },
      })
      .eq("id", orderId)
      .then(() => {});
  }

  let alertCount = 0;
  if (
    policySummary.flags.new_order_sound_enabled !== false ||
    policySummary.flags.web_push_notifications_enabled !== false ||
    policySummary.flags.admin_escalation_alerts_enabled !== false
  ) {
    const subIdBySeller = new Map<string, string>();
    for (const row of insertedSuborders) {
      if (row.seller_user_id && row.id) {
        subIdBySeller.set(String(row.seller_user_id), String(row.id));
      }
    }

    const alertDrafts = buildNewOrderAlertDrafts({
      orderId,
      suborders: suborderDrafts.map((sub) => ({
        id: sub.seller_user_id
          ? subIdBySeller.get(String(sub.seller_user_id)) || null
          : null,
        seller_user_id: sub.seller_user_id,
        seller_name: sub.seller_name,
        is_first_party: sub.is_first_party,
        item_count: sub.item_count,
        subtotal_amount: sub.subtotal_amount,
      })),
      acceptanceTimeoutMinutes: timeoutMinutes,
    });

    if (alertDrafts.length > 0) {
      const alertRes = await supabaseAdmin
        .from("sf_partner_order_alerts")
        .upsert(alertDrafts, {
          onConflict: "idempotency_key",
          ignoreDuplicates: true,
        });
      if (!alertRes.error) {
        alertCount = alertDrafts.length;
      }
    }
  }

  return {
    createdCount: insertedSuborders.length,
    existingCount: 0,
    alertCount,
  };
}

/**
 * Keeps `sf_seller_suborders` and `sf_partner_order_alerts` synchronized whenever
 * a parent order is cancelled (by customer or Admin) or marked delivered (by Admin).
 */
export async function syncSubordersAndAlertsOnOrderStatusChange(params: {
  orderId: string;
  targetStatus: "cancelled" | "delivered";
  reason?: string | null;
}): Promise<{ updatedSuborders: number; stoppedAlerts: number }> {
  const orderId = String(params.orderId || "").trim();
  if (!orderId) return { updatedSuborders: 0, stoppedAlerts: 0 };

  const nowIso = new Date().toISOString();
  let updatedSuborders = 0;
  let stoppedAlerts = 0;

  if (params.targetStatus === "cancelled") {
    // Update all non-delivered suborders to cancelled & reverse pending settlements
    const fullUpdate = await supabaseAdmin
      .from("sf_seller_suborders")
      .update({
        fulfillment_status: "cancelled",
        settlement_status: "reversed",
        updated_at: nowIso,
      })
      .eq("order_id", orderId)
      .neq("fulfillment_status", "delivered")
      .select("id");

    if (!fullUpdate.error && Array.isArray(fullUpdate.data)) {
      updatedSuborders = fullUpdate.data.length;
    } else if (fullUpdate.error && isMissingRelationOrColumnError(fullUpdate.error)) {
      const legacyUpdate = await supabaseAdmin
        .from("sf_seller_suborders")
        .update({
          fulfillment_status: "cancelled",
          updated_at: nowIso,
        })
        .eq("order_id", orderId)
        .neq("fulfillment_status", "delivered")
        .select("id");
      if (!legacyUpdate.error && Array.isArray(legacyUpdate.data)) {
        updatedSuborders = legacyUpdate.data.length;
      }
    }

    // Immediately stop any active/ringing seller or admin alerts for this cancelled order
    const alertRes = await supabaseAdmin
      .from("sf_partner_order_alerts")
      .update({
        status: "stopped",
        stopped_at: nowIso,
        updated_at: nowIso,
      })
      .eq("order_id", orderId)
      .in("status", ["pending", "viewed", "escalated"])
      .select("id");

    if (!alertRes.error && Array.isArray(alertRes.data)) {
      stoppedAlerts = alertRes.data.length;
    }
  } else if (params.targetStatus === "delivered") {
    // Load existing non-cancelled/non-rejected suborders so we preserve existing delivered_at & settlement_status
    const existingRes = await supabaseAdmin
      .from("sf_seller_suborders")
      .select("id, fulfillment_status, delivered_at, settlement_status")
      .eq("order_id", orderId);

    if (!existingRes.error && Array.isArray(existingRes.data)) {
      for (const row of existingRes.data as Array<Record<string, unknown>>) {
        const st = String(row.fulfillment_status || "").toLowerCase();
        if (st === "cancelled" || st === "rejected" || st === "returned") {
          continue;
        }
        const patch: Record<string, unknown> = {
          fulfillment_status: "delivered",
          delivered_at: row.delivered_at || nowIso,
          updated_at: nowIso,
        };
        const currentSettle = String(row.settlement_status || "pending").toLowerCase();
        if (currentSettle === "pending" || !row.settlement_status) {
          patch.settlement_status = "eligible";
        }
        const upd = await supabaseAdmin
          .from("sf_seller_suborders")
          .update(patch)
          .eq("id", String(row.id));
        if (!upd.error) {
          updatedSuborders += 1;
        }
      }
    }

    const alertRes = await supabaseAdmin
      .from("sf_partner_order_alerts")
      .update({
        status: "acknowledged",
        stopped_at: nowIso,
        updated_at: nowIso,
      })
      .eq("order_id", orderId)
      .in("status", ["pending", "viewed", "escalated"])
      .select("id");

    if (!alertRes.error && Array.isArray(alertRes.data)) {
      stoppedAlerts = alertRes.data.length;
    }
  }

  return { updatedSuborders, stoppedAlerts };
}
