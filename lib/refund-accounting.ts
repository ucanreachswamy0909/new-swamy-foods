/**
 * SWAMY FOODS — Idempotent Suborder Refund Accounting Synchronization
 *
 * When a full or partial refund is processed (via Admin Refund API or Razorpay webhook),
 * proportionally reverses seller net payable & platform commission/margin on every
 * `sf_seller_suborders` row for that parent order without duplicating reversals on retries.
 */

import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  calculateRefundAccountingAdjustment,
  fromPaise,
  toPaise,
} from "@/lib/marketplace-commission";

export async function applyIdempotentSuborderRefundAccounting(params: {
  orderId: string;
  refundReferenceKey: string;
  refundAmountRupees: number;
  isFullRefund: boolean;
}): Promise<{ applied: boolean; updatedSuborders: number; skippedDuplicate: boolean }> {
  if (!isSupabaseAdminConfigured || !params.orderId) {
    return { applied: false, updatedSuborders: 0, skippedDuplicate: false };
  }

  try {
    const { data: suborders, error } = await supabaseAdmin
      .from("sf_seller_suborders")
      .select("*")
      .eq("order_id", params.orderId);

    if (error || !Array.isArray(suborders) || suborders.length === 0) {
      return { applied: false, updatedSuborders: 0, skippedDuplicate: false };
    }

    const totalSuborderSubtotalPaise = suborders.reduce(
      (sum, row) => sum + Math.max(0, toPaise(Number(row.subtotal_amount || 0))),
      0
    );
    const totalRefundPaise = Math.max(0, toPaise(params.refundAmountRupees));
    let runningAllocatedPaise = 0;
    let updatedCount = 0;
    let allAlreadyProcessed = true;

    for (let i = 0; i < suborders.length; i++) {
      const row = suborders[i] as Record<string, unknown>;
      const snapshotJson =
        row.commission_snapshot_json &&
        typeof row.commission_snapshot_json === "object" &&
        !Array.isArray(row.commission_snapshot_json)
          ? ({ ...(row.commission_snapshot_json as Record<string, unknown>) } as Record<
              string,
              unknown
            >)
          : {};

      const appliedRefundKeys = Array.isArray(snapshotJson.applied_refund_keys)
        ? (snapshotJson.applied_refund_keys as string[])
        : [];

      if (appliedRefundKeys.includes(params.refundReferenceKey)) {
        continue;
      }
      allAlreadyProcessed = false;

      const subSubtotalPaise = Math.max(0, toPaise(Number(row.subtotal_amount || 0)));
      let subRefundSharePaise: number;
      if (i === suborders.length - 1) {
        subRefundSharePaise = Math.max(0, totalRefundPaise - runningAllocatedPaise);
      } else if (totalSuborderSubtotalPaise > 0) {
        subRefundSharePaise = Math.round(
          (totalRefundPaise * subSubtotalPaise) / totalSuborderSubtotalPaise
        );
      } else {
        subRefundSharePaise = Math.round(totalRefundPaise / suborders.length);
      }
      runningAllocatedPaise += subRefundSharePaise;

      const adjustment = calculateRefundAccountingAdjustment({
        suborderSubtotal: Number(row.subtotal_amount || 0),
        suborderCommissionAmount: Number(row.commission_amount || 0),
        suborderPlatformMarginAmount: Number(row.platform_margin_amount || 0),
        suborderNetSellerPayable: Number(row.net_seller_payable || 0),
        suborderAllocatedShipping: Number(row.allocated_shipping_amount || 0),
        alreadyRefundAdjustedAmount: Number(row.refund_adjustment_amount || 0),
        alreadyCommissionReversed: Number(row.commission_refund_adjustment || 0),
        refundAmountForSuborder: fromPaise(subRefundSharePaise),
        isFullOrderRefund: params.isFullRefund,
      });

      const updatedSnapshot = {
        ...snapshotJson,
        applied_refund_keys: [...appliedRefundKeys, params.refundReferenceKey],
        refund_adjustment_amount: adjustment.newTotalRefundAdjustment,
        commission_refund_adjustment: adjustment.newTotalCommissionReversal,
      };

      const patch: Record<string, unknown> = {
        refund_adjustment_amount: adjustment.newTotalRefundAdjustment,
        commission_refund_adjustment: adjustment.newTotalCommissionReversal,
        commission_snapshot_json: updatedSnapshot,
        payment_status: params.isFullRefund ? "refunded" : "partially_refunded",
        updated_at: new Date().toISOString(),
      };
      if (adjustment.newSettlementStatus) {
        patch.settlement_status = adjustment.newSettlementStatus;
      }
      if (params.isFullRefund) {
        patch.fulfillment_status = "cancelled";
        patch.acceptance_status = "cancelled";
      }

      const { error: updErr } = await supabaseAdmin
        .from("sf_seller_suborders")
        .update(patch)
        .eq("id", String(row.id));

      if (!updErr) {
        updatedCount += 1;
      }
    }

    // Also stop any pending partner alerts if full refund cancelled the order
    if (params.isFullRefund) {
      await supabaseAdmin
        .from("sf_partner_order_alerts")
        .update({
          status: "stopped",
          stopped_at: new Date().toISOString(),
        })
        .eq("order_id", params.orderId)
        .in("status", ["pending", "viewed"])
        .then(() => {});
    }

    return {
      applied: updatedCount > 0,
      updatedSuborders: updatedCount,
      skippedDuplicate: allAlreadyProcessed,
    };
  } catch {
    return { applied: false, updatedSuborders: 0, skippedDuplicate: false };
  }
}
