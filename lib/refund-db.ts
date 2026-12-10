import { supabaseAdmin } from "@/lib/supabase-admin";
import type { RefundDbAdapter, RefundRecord } from "@/lib/refunds";

export function createSupabaseRefundAdapter(): RefundDbAdapter {
  return {
    findByIdempotencyKey: async (key) => {
      const { data, error } = await supabaseAdmin
        .from("sf_refunds")
        .select("*")
        .eq("idempotency_key", key)
        .maybeSingle();
      return {
        data: (data as RefundRecord | null) ?? null,
        error,
      };
    },
    listRefundsForPayment: async (paymentId) => {
      const { data, error } = await supabaseAdmin
        .from("sf_refunds")
        .select("*")
        .eq("razorpay_payment_id", paymentId)
        .order("created_at", { ascending: false });
      return {
        data: ((data as RefundRecord[] | null) ?? []),
        error,
      };
    },
    insertRefund: async (row) => {
      const { data, error } = await supabaseAdmin
        .from("sf_refunds")
        .insert(row)
        .select("*")
        .maybeSingle();
      return {
        data: (data as RefundRecord | null) ?? null,
        error,
      };
    },
    updateRefundByKey: async (idempotencyKey, patch) => {
      const { data, error } = await supabaseAdmin
        .from("sf_refunds")
        .update(patch)
        .eq("idempotency_key", idempotencyKey)
        .select("*")
        .maybeSingle();
      return {
        data: (data as RefundRecord | null) ?? null,
        error,
      };
    },
    updateOrderRefundStatus: async (orderId, patch) => {
      const { error } = await supabaseAdmin
        .from("orders")
        .update(patch)
        .eq("id", orderId);
      return { error };
    },
    recordOrderEvent: async (event) => {
      if (!event.order_id) return;
      await supabaseAdmin
        .from("sf_order_events")
        .insert({
          order_id: String(event.order_id),
          event_type: event.event_type,
          actor_id: event.actor_id || null,
          actor_role: event.actor_role || "system",
          message: event.message.slice(0, 1000),
          metadata: event.metadata || {},
        })
        .then(() => {});
    },
    recordAdminAlert: async (alert) => {
      await supabaseAdmin
        .from("sf_audit_events")
        .insert({
          user_id: alert.user_id || null,
          event_type: alert.event_type,
          route: "/api/refunds",
          details: alert.details,
        })
        .then(() => {});
    },
  };
}
