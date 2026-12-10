/**
 * SWAMY FOODS — Real-Time Business Partner Order Alerts, Sound Loop & Timeout Escalation Engine
 *
 * Implements Modules B1–B5:
 * - B1: Isolated per-seller + Admin order alert generation (never notifies unrelated Sellers).
 * - B2: Audible notification state machine (stops immediately on accept/reject/cancel,
 *       prevents overlapping loops, ignores already-accepted orders, handles browser autoplay block).
 * - B3: Safe background Web Push payload builder (zero customer PII exposed in push body) &
 *       honest permission-denied / unsupported browser fallback classifier.
 * - B4: Configurable order acceptance timeout & Admin escalation detector (NEVER auto-accepts).
 * - B5: Deterministic idempotency keys preventing duplicate alerts from webhook retries.
 */

export type OrderAlertStatus =
  | "pending"
  | "viewed"
  | "acknowledged"
  | "stopped"
  | "escalated";

export type OrderAlertType =
  | "new_order"
  | "acceptance_timeout_escalation"
  | "order_rejected";

export type OrderAlertDraft = {
  idempotency_key: string;
  order_id: string;
  suborder_id: string | null;
  recipient_user_id: string | null;
  recipient_role: "partner" | "admin";
  alert_type: OrderAlertType;
  status: OrderAlertStatus;
  title: string;
  safe_summary: string;
  target_url: string;
  item_count: number;
  subtotal_amount: number;
  acceptance_deadline_at: string | null;
  reminder_count: number;
};

/**
 * Generates deterministic, idempotent new-order alerts strictly for:
 *  - Each Business Partner who has a suborder in this order (NEVER unrelated Sellers)
 *  - SWAMY FOODS Admin
 *
 * Safe summary strictly excludes unnecessary customer personal information (phone, address, email).
 */
export function buildNewOrderAlertDrafts(params: {
  orderId: string;
  suborders: Array<{
    id?: string | null;
    seller_user_id: string | null;
    seller_name: string;
    is_first_party: boolean;
    item_count: number;
    subtotal_amount: number;
  }>;
  acceptanceTimeoutMinutes?: number;
  nowMs?: number;
}): OrderAlertDraft[] {
  const orderId = String(params.orderId || "").trim();
  if (!orderId) return [];

  const timeoutMin = Math.max(5, Math.min(240, Math.round(params.acceptanceTimeoutMinutes ?? 15)));
  const nowMs = params.nowMs ?? Date.now();
  const deadlineIso = new Date(nowMs + timeoutMin * 60_000).toISOString();

  const drafts: OrderAlertDraft[] = [];
  const seenSellerIds = new Set<string>();

  for (const sub of params.suborders) {
    if (sub.is_first_party || !sub.seller_user_id) continue;
    const sellerId = String(sub.seller_user_id).trim();
    if (!sellerId || seenSellerIds.has(sellerId)) continue;
    seenSellerIds.add(sellerId);

    const shortOrderRef = orderId.slice(0, 8).toUpperCase();
    const qtyLabel = `${sub.item_count} item${sub.item_count === 1 ? "" : "s"}`;

    drafts.push({
      idempotency_key: `new_order:${orderId}:partner:${sellerId}`,
      order_id: orderId,
      suborder_id: sub.id || null,
      recipient_user_id: sellerId,
      recipient_role: "partner",
      alert_type: "new_order",
      status: "pending",
      title: `New Order #${shortOrderRef} — Action Required`,
      // Strictly no customer phone, email, or street address in notification text
      safe_summary: `You received a new paid order (${qtyLabel}) awaiting acceptance within ${timeoutMin} minutes.`,
      target_url: `/partner?tab=orders&order=${encodeURIComponent(orderId)}`,
      item_count: sub.item_count,
      subtotal_amount: Number(sub.subtotal_amount || 0),
      acceptance_deadline_at: deadlineIso,
      reminder_count: 0,
    });
  }

  // Always notify Admin with a single idempotent summary alert
  const totalItems = params.suborders.reduce((s, x) => s + Number(x.item_count || 0), 0);
  const totalSubtotal =
    Math.round(
      params.suborders.reduce((s, x) => s + Number(x.subtotal_amount || 0), 0) * 100
    ) / 100;
  const shortOrderRef = orderId.slice(0, 8).toUpperCase();

  drafts.push({
    idempotency_key: `new_order:${orderId}:admin`,
    order_id: orderId,
    suborder_id: null,
    recipient_user_id: null,
    recipient_role: "admin",
    alert_type: "new_order",
    status: "pending",
    title: `New Marketplace Order #${shortOrderRef}`,
    safe_summary: `Order #${shortOrderRef} placed (${totalItems} item${
      totalItems === 1 ? "" : "s"
    }, ${params.suborders.length} seller suborder${
      params.suborders.length === 1 ? "" : "s"
    }).`,
    target_url: `/admin/orders`,
    item_count: totalItems,
    subtotal_amount: totalSubtotal,
    acceptance_deadline_at: null,
    reminder_count: 0,
  });

  return drafts;
}

/**
 * Pure sound alert state evaluator (Module B2).
 * Guarantees:
 * - Plays ONLY when sound is enabled by both Admin policy and Seller toggle, AND there is at
 *   least one suborder actively in `pending_acceptance`.
 * - Stops immediately once orders are accepted, rejected, or cancelled.
 * - Never plays for already-accepted orders.
 * - Prevents duplicate overlapping reminder timers.
 */
export function evaluatePartnerSoundAlertState(params: {
  adminSoundEnabled: boolean;
  partnerSoundEnabled: boolean;
  suborders: Array<{
    id: string;
    acceptance_status?: string | null;
    fulfillment_status?: string | null;
  }>;
  reminderFrequencySeconds?: number;
  activeLoopRunning?: boolean;
}): {
  pendingOrderIds: string[];
  escalatedOrderIds: string[];
  pendingCount: number;
  shouldPlay: boolean;
  shouldStartNewLoop: boolean;
  shouldStopLoop: boolean;
  intervalMs: number;
} {
  const escalatedOrderIds: string[] = [];
  const pendingOrderIds = params.suborders
    .filter((sub) => {
      const acc = String(sub.acceptance_status || "").toLowerCase();
      const ful = String(sub.fulfillment_status || "").toLowerCase();
      if (["accepted", "rejected", "cancelled", "expired"].includes(acc)) {
        return false;
      }
      if (
        [
          "accepted",
          "rejected",
          "preparing",
          "processing",
          "packed",
          "ready_to_ship",
          "shipped",
          "out_for_delivery",
          "delivered",
          "cancelled",
        ].includes(ful)
      ) {
        return false;
      }
      if (acc === "escalated") {
        escalatedOrderIds.push(sub.id);
        return true;
      }
      return acc === "pending_acceptance" || ful === "pending_acceptance" || ful === "confirmed";
    })
    .map((sub) => sub.id);

  const pendingCount = pendingOrderIds.length;
  const shouldPlay =
    params.adminSoundEnabled === true &&
    params.partnerSoundEnabled === true &&
    pendingCount > 0;

  const freqSeconds = Math.max(10, Math.min(300, Math.round(params.reminderFrequencySeconds ?? 30)));

  return {
    pendingOrderIds,
    escalatedOrderIds,
    pendingCount,
    shouldPlay,
    shouldStartNewLoop: shouldPlay && !params.activeLoopRunning,
    shouldStopLoop: !shouldPlay && Boolean(params.activeLoopRunning),
    intervalMs: freqSeconds * 1000,
  };
}

export type MultiTabSoundLease = {
  tabId: string;
  expiresAtMs: number;
};

/**
 * Pure multi-tab sound leader lease evaluator (prevents duplicate overlapping chimes
 * when a Seller opens 2+ Partner Dashboard tabs in the same browser).
 */
export function evaluateMultiTabSoundLease(params: {
  tabId: string;
  currentLease: MultiTabSoundLease | null;
  nowMs?: number;
  leaseDurationMs?: number;
}): {
  canPlaySound: boolean;
  nextLease: MultiTabSoundLease;
  reason: "acquired_empty" | "renewed_self" | "acquired_expired" | "held_by_other_tab";
} {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = Math.max(5_000, Math.min(120_000, Math.round(params.leaseDurationMs ?? 25_000)));
  const current = params.currentLease;

  if (!current || !current.tabId) {
    return {
      canPlaySound: true,
      nextLease: { tabId: params.tabId, expiresAtMs: nowMs + ttlMs },
      reason: "acquired_empty",
    };
  }

  if (current.tabId === params.tabId) {
    return {
      canPlaySound: true,
      nextLease: { tabId: params.tabId, expiresAtMs: nowMs + ttlMs },
      reason: "renewed_self",
    };
  }

  if (nowMs >= current.expiresAtMs) {
    return {
      canPlaySound: true,
      nextLease: { tabId: params.tabId, expiresAtMs: nowMs + ttlMs },
      reason: "acquired_expired",
    };
  }

  return {
    canPlaySound: false,
    nextLease: current,
    reason: "held_by_other_tab",
  };
}

/**
 * Evaluates browser audio & push notification fallback states honestly (Module B2 & B3).
 */
export function evaluateBrowserAlertFallbacks(params: {
  audioSupported: boolean;
  audioPlayBlocked: boolean;
  notificationSupported: boolean;
  notificationPermission: "granted" | "denied" | "default" | "unsupported";
  serviceWorkerSupported: boolean;
  pushManagerSupported: boolean;
}): {
  soundMode: "active" | "autoplay_blocked" | "unsupported";
  soundInstruction: string | null;
  pushMode: "ready" | "prompt_needed" | "denied_fallback" | "unsupported_fallback";
  pushInstruction: string | null;
} {
  let soundMode: "active" | "autoplay_blocked" | "unsupported" = "active";
  let soundInstruction: string | null = null;

  if (!params.audioSupported) {
    soundMode = "unsupported";
    soundInstruction =
      "Your browser does not support Web Audio chimes. Keep this Partner Dashboard open to see live visual badges for new orders.";
  } else if (params.audioPlayBlocked) {
    soundMode = "autoplay_blocked";
    soundInstruction =
      "Browser autoplay blocked the alert sound. Click 'Enable Sound Alerts' or interact with this page once to activate repeating new-order chimes.";
  }

  let pushMode: "ready" | "prompt_needed" | "denied_fallback" | "unsupported_fallback" =
    "unsupported_fallback";
  let pushInstruction: string | null = null;

  if (
    !params.notificationSupported ||
    !params.serviceWorkerSupported ||
    !params.pushManagerSupported ||
    params.notificationPermission === "unsupported"
  ) {
    pushMode = "unsupported_fallback";
    pushInstruction =
      "Background Web Push is not supported on this browser/device. Live dashboard badges and email alerts remain active; repeating custom sound works while this tab is open.";
  } else if (params.notificationPermission === "denied") {
    pushMode = "denied_fallback";
    pushInstruction =
      "Browser notification permission is blocked. Enable notifications in your browser site settings for background alerts, or keep this Partner Dashboard open for live visual & sound reminders.";
  } else if (params.notificationPermission === "default") {
    pushMode = "prompt_needed";
    pushInstruction =
      "Click 'Enable Browser Notifications' to receive background alerts when you are away from this tab (subject to OS/browser delivery policies).";
  } else {
    pushMode = "ready";
    pushInstruction = null;
  }

  return {
    soundMode,
    soundInstruction,
    pushMode,
    pushInstruction,
  };
}

export type CustomerDelayNotificationDraft = {
  idempotency_key: string;
  order_id: string;
  suborder_id: string;
  title: string;
  message: string;
};

/**
 * Evaluates pending suborders against the configurable Order Acceptance Timeout (Module B4).
 * CRITICAL RULES:
 * - NEVER automatically cancels a paid customer order.
 * - NEVER automatically accepts a suborder.
 * - Escalates timed-out suborders to Admin (`ADMIN ATTENTION REQUIRED`) and prepares an
 *   honest idempotent delay notice for the customer.
 */
export function evaluateAcceptanceTimeoutEscalations(params: {
  suborders: Array<{
    id: string;
    order_id: string;
    seller_user_id: string | null;
    seller_name: string;
    is_first_party?: boolean;
    acceptance_status?: string | null;
    fulfillment_status?: string | null;
    acceptance_deadline_at?: string | null;
    escalated_to_admin_at?: string | null;
    created_at?: string | null;
    item_count?: number;
    subtotal_amount?: number;
  }>;
  timeoutMinutes: number;
  escalationAlertsEnabled: boolean;
  nowMs?: number;
}): {
  timedOutSuborderIds: string[];
  escalationAlerts: OrderAlertDraft[];
  customerDelayDrafts: CustomerDelayNotificationDraft[];
  autoAcceptedCount: 0;
  autoCancelledCount: 0;
  adminAttentionRequired: boolean;
} {
  const nowMs = params.nowMs ?? Date.now();
  const timeoutMin = Math.max(5, Math.min(240, Math.round(params.timeoutMinutes || 15)));
  const timeoutMs = timeoutMin * 60_000;
  const timedOutSuborderIds: string[] = [];
  const escalationAlerts: OrderAlertDraft[] = [];
  const customerDelayDrafts: CustomerDelayNotificationDraft[] = [];

  for (const sub of params.suborders) {
    if (sub.is_first_party || !sub.seller_user_id) continue;
    if (sub.escalated_to_admin_at) continue;

    const acc = String(sub.acceptance_status || "").toLowerCase();
    const ful = String(sub.fulfillment_status || "").toLowerCase();
    const isPending =
      (acc === "pending_acceptance" || (!acc && (ful === "pending_acceptance" || ful === "confirmed"))) &&
      !["accepted", "rejected", "cancelled", "delivered", "shipped"].includes(ful);

    if (!isPending) continue;

    const deadlineMs = sub.acceptance_deadline_at
      ? Date.parse(sub.acceptance_deadline_at)
      : sub.created_at
        ? Date.parse(sub.created_at) + timeoutMs
        : Number.NaN;

    if (!Number.isFinite(deadlineMs) || nowMs < deadlineMs) continue;

    timedOutSuborderIds.push(sub.id);

    const shortOrderRef = String(sub.order_id || "").slice(0, 8).toUpperCase();

    customerDelayDrafts.push({
      idempotency_key: `customer_delay:${sub.id}`,
      order_id: sub.order_id,
      suborder_id: sub.id,
      title: `Order #${shortOrderRef} — Partner Confirmation Delayed`,
      message: `Your order #${shortOrderRef} is confirmed and paid. Seller confirmation is taking slightly longer than usual, and SWAMY FOODS support has been alerted to follow up immediately.`,
    });

    if (params.escalationAlertsEnabled) {
      escalationAlerts.push({
        idempotency_key: `escalation:${sub.id}`,
        order_id: sub.order_id,
        suborder_id: sub.id,
        recipient_user_id: null,
        recipient_role: "admin",
        alert_type: "acceptance_timeout_escalation",
        status: "escalated",
        title: `ADMIN ATTENTION REQUIRED — Order #${shortOrderRef}`,
        safe_summary: `Seller "${sub.seller_name}" did not respond within ${timeoutMin} minutes. Manual Admin intervention required (order was NOT auto-cancelled and NOT auto-accepted).`,
        target_url: `/admin/orders`,
        item_count: Number(sub.item_count || 0),
        subtotal_amount: Number(sub.subtotal_amount || 0),
        acceptance_deadline_at: new Date(deadlineMs).toISOString(),
        reminder_count: 0,
      });
    }
  }

  return {
    timedOutSuborderIds,
    escalationAlerts,
    customerDelayDrafts,
    autoAcceptedCount: 0,
    autoCancelledCount: 0,
    adminAttentionRequired: timedOutSuborderIds.length > 0,
  };
}
