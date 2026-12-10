/**
 * SWAMY FOODS — Complete Order Lifecycle & State Transition Validation
 *
 * Enforces valid order status transitions, pre-dispatch customer cancellation
 * rules, and shipping-info verification before marking orders as shipped.
 */

export const ORDER_STATUSES = [
  "pending_payment",
  "payment_failed",
  "paid",
  "confirmed",
  "processing",
  "packed",
  "ready_to_ship",
  "shipped",
  "out_for_delivery",
  "delivered",
  "cancellation_requested",
  "cancelled",
  "refund_pending",
  "partially_refunded",
  "refunded",
  "return_requested",
  "returned",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Statuses where a customer is permitted to cancel an order self-service
 * before dispatch and receive an automatic Razorpay refund.
 */
export const CUSTOMER_CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "paid",
  "confirmed",
  "processing",
  "packed",
  "ready_to_ship",
]);

/**
 * Statuses that indicate the shipment has already been handed over / dispatched.
 * Customer self-cancellation is strictly blocked here.
 */
export const POST_DISPATCH_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "shipped",
  "out_for_delivery",
  "delivered",
  "return_requested",
  "returned",
]);

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ["paid", "confirmed", "payment_failed", "cancelled"],
  payment_failed: ["cancelled", "refund_pending", "refunded"],
  paid: [
    "confirmed",
    "processing",
    "packed",
    "ready_to_ship",
    "cancellation_requested",
    "cancelled",
    "refund_pending",
    "partially_refunded",
    "refunded",
  ],
  confirmed: [
    "processing",
    "packed",
    "ready_to_ship",
    "shipped",
    "cancellation_requested",
    "cancelled",
    "refund_pending",
    "partially_refunded",
    "refunded",
  ],
  processing: [
    "packed",
    "ready_to_ship",
    "shipped",
    "cancellation_requested",
    "cancelled",
    "refund_pending",
    "partially_refunded",
    "refunded",
  ],
  packed: [
    "ready_to_ship",
    "shipped",
    "cancellation_requested",
    "cancelled",
    "refund_pending",
    "partially_refunded",
    "refunded",
  ],
  ready_to_ship: [
    "shipped",
    "cancellation_requested",
    "cancelled",
    "refund_pending",
    "partially_refunded",
    "refunded",
  ],
  shipped: [
    "out_for_delivery",
    "delivered",
    "return_requested",
    "returned",
    "partially_refunded",
    "refund_pending",
    "refunded",
  ],
  out_for_delivery: [
    "delivered",
    "return_requested",
    "returned",
    "partially_refunded",
    "refund_pending",
    "refunded",
  ],
  delivered: [
    "return_requested",
    "returned",
    "partially_refunded",
    "refund_pending",
    "refunded",
  ],
  cancellation_requested: [
    "cancelled",
    "refund_pending",
    "refunded",
    "processing",
  ],
  cancelled: ["refund_pending", "partially_refunded", "refunded"],
  refund_pending: ["partially_refunded", "refunded", "cancelled"],
  partially_refunded: ["refund_pending", "refunded", "delivered", "returned"],
  refunded: [],
  return_requested: ["returned", "delivered", "refund_pending", "refunded"],
  returned: ["refund_pending", "partially_refunded", "refunded"],
};

export function normalizeOrderStatus(raw: unknown): OrderStatus | null {
  const s = String(raw || "")
    .trim()
    .toLowerCase();
  if (s === "pending") return "pending_payment";
  if (s === "preparing") return "processing";
  if ((ORDER_STATUSES as readonly string[]).includes(s)) {
    return s as OrderStatus;
  }
  return null;
}

export function canTransitionOrderStatus(
  fromRaw: unknown,
  toRaw: unknown
): { ok: true } | { ok: false; reason: string } {
  const to = normalizeOrderStatus(toRaw);
  if (!to) {
    return { ok: false, reason: `Unsupported target order status "${String(toRaw)}".` };
  }

  const from = normalizeOrderStatus(fromRaw);
  if (!from) {
    return { ok: true };
  }

  if (from === to) {
    return { ok: true };
  }

  const allowed = ALLOWED_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      reason: `Cannot transition order from "${from}" to "${to}".`,
    };
  }

  return { ok: true };
}

export function isOrderCancellableByCustomer(params: {
  orderStatus: unknown;
  paymentStatus: unknown;
  hasDispatchedShipment?: boolean;
}): { allowed: true } | { allowed: false; reason: string } {
  const status = normalizeOrderStatus(params.orderStatus);
  const paymentStatus = String(params.paymentStatus || "")
    .trim()
    .toLowerCase();

  if (!status) {
    return {
      allowed: false,
      reason: "Order status could not be verified for cancellation.",
    };
  }

  if (
    status === "cancelled" ||
    status === "refunded" ||
    status === "refund_pending"
  ) {
    return {
      allowed: false,
      reason: "This order has already been cancelled or has a refund in progress.",
    };
  }

  if (POST_DISPATCH_STATUSES.has(status) || params.hasDispatchedShipment) {
    return {
      allowed: false,
      reason:
        "This order has already been dispatched/shipped and can no longer be self-cancelled. Please contact Swamy Foods support for assistance.",
    };
  }

  if (!CUSTOMER_CANCELLABLE_STATUSES.has(status)) {
    return {
      allowed: false,
      reason: `Orders in "${formatOrderStatusLabel(status)}" status cannot be cancelled online.`,
    };
  }

  if (paymentStatus === "refunded") {
    return {
      allowed: false,
      reason: "This order has already been refunded.",
    };
  }

  return { allowed: true };
}

export function requiresDispatchProofForStatus(targetStatus: OrderStatus): boolean {
  return targetStatus === "shipped" || targetStatus === "out_for_delivery";
}

export function formatOrderStatusLabel(raw: unknown): string {
  const status = normalizeOrderStatus(raw);
  if (!status) return String(raw || "Unknown");
  const labels: Record<OrderStatus, string> = {
    pending_payment: "Pending Payment",
    payment_failed: "Payment Failed",
    paid: "Paid",
    confirmed: "Confirmed",
    processing: "Processing",
    packed: "Packed",
    ready_to_ship: "Ready to Ship",
    shipped: "Shipped",
    out_for_delivery: "Out for Delivery",
    delivered: "Delivered",
    cancellation_requested: "Cancellation Requested",
    cancelled: "Cancelled",
    refund_pending: "Refund Pending",
    partially_refunded: "Partially Refunded",
    refunded: "Refunded",
    return_requested: "Return Requested",
    returned: "Returned",
  };
  return labels[status];
}

export const ORDER_STATUS_PROGRESSION: OrderStatus[] = [
  "confirmed",
  "processing",
  "packed",
  "ready_to_ship",
  "shipped",
  "out_for_delivery",
  "delivered",
];
