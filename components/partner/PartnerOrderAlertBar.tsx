"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  evaluateBrowserAlertFallbacks,
  evaluateMultiTabSoundLease,
  evaluatePartnerSoundAlertState,
  type MultiTabSoundLease,
} from "@/lib/partner-order-alerts";

export type PartnerAlertSuborder = {
  id: string;
  order_id: string;
  item_count?: number;
  subtotal_amount?: number;
  fulfillment_status: string;
  acceptance_status?: string | null;
  acceptance_deadline_at?: string | null;
  created_at?: string;
};

type PartnerOrderAlertRow = {
  id: string;
  order_id: string;
  suborder_id: string | null;
  status: string;
  title: string;
  safe_summary: string;
  reminder_count: number;
  acceptance_deadline_at: string | null;
  created_at: string;
};

type PartnerAlertPolicy = {
  realtime_order_alerts_enabled: boolean;
  sound_alert_enabled: boolean;
  repeating_order_reminder_enabled: boolean;
  reminder_frequency_seconds: number;
  background_push_notifications_enabled: boolean;
  order_acceptance_timeout_minutes: number;
};

const DEFAULT_ALERT_POLICY: PartnerAlertPolicy = {
  realtime_order_alerts_enabled: true,
  sound_alert_enabled: true,
  repeating_order_reminder_enabled: true,
  reminder_frequency_seconds: 30,
  background_push_notifications_enabled: true,
  order_acceptance_timeout_minutes: 15,
};

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function PartnerOrderAlertBar({
  partnerUserId,
  accessToken,
  suborders,
  onOrdersChanged,
}: {
  partnerUserId: string;
  accessToken: string;
  suborders: PartnerAlertSuborder[];
  onOrdersChanged: () => Promise<void> | void;
}) {
  const [alerts, setAlerts] = useState<PartnerOrderAlertRow[]>([]);
  const [policy, setPolicy] = useState<PartnerAlertPolicy>(DEFAULT_ALERT_POLICY);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState("");
  const [notificationPermission, setNotificationPermission] = useState<
    "granted" | "denied" | "default" | "unsupported"
  >("default");
  const [pushSupported, setPushSupported] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string>("");
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PartnerAlertSuborder | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionMessage, setActionMessage] = useState("");

  const audioCtxRef = useRef<AudioContext | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isLoopRunningRef = useRef(false);
  const tabIdRef = useRef<string>("");
  const broadcastRef = useRef<BroadcastChannel | null>(null);

  const SOUND_LEASE_KEY = "sf_partner_sound_leader_v1";

  const getTabId = useCallback((): string => {
    if (!tabIdRef.current) {
      tabIdRef.current = `tab-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;
    }
    return tabIdRef.current;
  }, []);

  const tryAcquireMultiTabSoundLease = useCallback(
    (leaseDurationMs: number): boolean => {
      if (typeof window === "undefined") return true;
      try {
        const raw = window.localStorage.getItem(SOUND_LEASE_KEY);
        const parsed = raw ? (JSON.parse(raw) as MultiTabSoundLease) : null;
        const result = evaluateMultiTabSoundLease({
          tabId: getTabId(),
          currentLease: parsed,
          nowMs: Date.now(),
          leaseDurationMs,
        });
        if (result.canPlaySound) {
          window.localStorage.setItem(
            SOUND_LEASE_KEY,
            JSON.stringify(result.nextLease)
          );
          return true;
        }
        return false;
      } catch {
        return true;
      }
    },
    [getTabId]
  );

  const releaseMultiTabSoundLease = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(SOUND_LEASE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as MultiTabSoundLease;
      if (parsed?.tabId === getTabId()) {
        window.localStorage.removeItem(SOUND_LEASE_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
  }, [getTabId]);

  // Detect browser notification / Web Push support safely on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      const hasNotif = "Notification" in window;
      setNotificationPermission(
        hasNotif
          ? (window.Notification.permission as "granted" | "denied" | "default")
          : "unsupported"
      );
      setPushSupported(
        hasNotif && "serviceWorker" in navigator && "PushManager" in window
      );
      try {
        const savedPref = window.localStorage.getItem("sf_partner_sound_enabled");
        if (savedPref === "false") setSoundEnabled(false);
      } catch {
        // Ignore storage failures
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const loadAlerts = useCallback(async () => {
    if (!accessToken) return;
    try {
      const res = await fetch("/api/partner/alerts", {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setAlerts(Array.isArray(json.alerts) ? json.alerts : []);
        if (json.policy && typeof json.policy === "object") {
          const p = json.policy as Record<string, unknown>;
          setPolicy({
            realtime_order_alerts_enabled:
              p.realtime_order_alerts_enabled !== false &&
              p.realtimeOrderAlertsEnabled !== false,
            sound_alert_enabled:
              p.sound_alert_enabled !== false &&
              p.newOrderSoundEnabled !== false,
            repeating_order_reminder_enabled:
              p.repeating_order_reminder_enabled !== false &&
              p.repeatingOrderReminderEnabled !== false,
            reminder_frequency_seconds: Number(
              p.reminder_frequency_seconds ?? p.reminderFrequencySeconds ?? 30
            ),
            background_push_notifications_enabled:
              p.background_push_notifications_enabled !== false &&
              p.webPushEnabled !== false,
            order_acceptance_timeout_minutes: Number(
              p.order_acceptance_timeout_minutes ??
                p.orderAcceptanceTimeoutMinutes ??
                15
            ),
          });
        }
        setPushSubscribed(
          Boolean(json.pushSubscribed) ||
            Number(json.pushSubscriptionCount || 0) > 0
        );
        setVapidPublicKey(String(json.vapidPublicKey || ""));
      }
    } catch {
      // Non-blocking
    }
  }, [accessToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAlerts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAlerts]);

  // Play crisp 2-tone Web Audio alert chime and detect autoplay restriction honestly
  const playOrderChime = useCallback(async (isUserGesture = false) => {
    if (typeof window === "undefined") return false;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) {
        setAutoplayBlocked(true);
        return false;
      }

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;

      if (ctx.state === "suspended") {
        try {
          await ctx.resume();
        } catch {
          setAutoplayBlocked(true);
          return false;
        }
      }

      if (ctx.state !== "running") {
        setAutoplayBlocked(true);
        return false;
      }

      const now = ctx.currentTime;
      const playTone = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.24, now + startOffset + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      playTone(880, 0, 0.22);
      playTone(1174.66, 0.24, 0.34);

      if (isUserGesture) {
        setAutoplayBlocked(false);
      }
      return true;
    } catch {
      setAutoplayBlocked(true);
      return false;
    }
  }, []);

  // Subscribe to Supabase Realtime isolated strictly to THIS Partner's alerts
  useEffect(() => {
    if (!partnerUserId || !policy.realtime_order_alerts_enabled) return;
    const channel = supabase
      .channel(`partner-order-alerts-${partnerUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "sf_partner_order_alerts",
          filter: `recipient_user_id=eq.${partnerUserId}`,
        },
        (payload) => {
          void loadAlerts();
          void onOrdersChanged();
          if (payload.eventType === "INSERT") {
            const row = payload.new as { status?: string; title?: string; safe_summary?: string };
            if (row?.status === "pending") {
              if (soundEnabled && policy.sound_alert_enabled) {
                void playOrderChime(false);
              }
              if (
                typeof window !== "undefined" &&
                "Notification" in window &&
                window.Notification.permission === "granted"
              ) {
                try {
                  new window.Notification(
                    row.title || "SWAMY FOODS — New Order Received",
                    {
                      body:
                        row.safe_summary ||
                        "You have a new order awaiting acceptance.",
                      tag: `sf-order-${Date.now()}`,
                    }
                  );
                } catch {
                  // Browser blocked direct Notification constructor
                }
              }
            }
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [
    partnerUserId,
    policy.realtime_order_alerts_enabled,
    policy.sound_alert_enabled,
    soundEnabled,
    loadAlerts,
    onOrdersChanged,
    playOrderChime,
  ]);

  const pendingSuborders = useMemo(
    () =>
      suborders.filter((s) => {
        const acc = String(s.acceptance_status || "").toLowerCase();
        const ful = String(s.fulfillment_status || "").toLowerCase();
        if (["accepted", "rejected", "cancelled", "expired"].includes(acc)) return false;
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
        // Keep escalated (15-min timeout) orders visible and actionable for Seller too
        return (
          acc === "pending_acceptance" ||
          acc === "escalated" ||
          ful === "pending_acceptance"
        );
      }),
    [suborders]
  );

  // Authoritative sound alert loop state machine (single timer, immediate stop, multi-tab dedup)
  const soundState = useMemo(
    () =>
      evaluatePartnerSoundAlertState({
        adminSoundEnabled:
          policy.realtime_order_alerts_enabled && policy.sound_alert_enabled,
        partnerSoundEnabled: soundEnabled,
        suborders: suborders.map((s) => ({
          id: s.id,
          acceptance_status: s.acceptance_status,
          fulfillment_status: s.fulfillment_status,
        })),
        reminderFrequencySeconds: policy.reminder_frequency_seconds,
        activeLoopRunning: false,
      }),
    [policy, soundEnabled, suborders]
  );

  const stopAlertLoop = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    isLoopRunningRef.current = false;
    releaseMultiTabSoundLease();
  }, [releaseMultiTabSoundLease]);

  // Multi-tab BroadcastChannel listener: silence & refresh immediately when another tab accepts/rejects
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUnload = () => releaseMultiTabSoundLease();
    window.addEventListener("beforeunload", onUnload);

    let channel: BroadcastChannel | null = null;
    if ("BroadcastChannel" in window) {
      channel = new BroadcastChannel("sf-partner-order-sound");
      broadcastRef.current = channel;
      channel.onmessage = (event: MessageEvent) => {
        const msg = event.data as { type?: string } | null;
        if (msg?.type === "stop_sound_all_tabs") {
          stopAlertLoop();
          void loadAlerts();
          void onOrdersChanged();
        }
      };
    }

    return () => {
      window.removeEventListener("beforeunload", onUnload);
      releaseMultiTabSoundLease();
      if (channel) {
        channel.close();
        broadcastRef.current = null;
      }
    };
  }, [loadAlerts, onOrdersChanged, releaseMultiTabSoundLease, stopAlertLoop]);

  useEffect(() => {
    if (!soundState.shouldPlay) {
      stopAlertLoop();
      return;
    }

    const leaseDurationMs = Math.max(soundState.intervalMs + 8_000, 20_000);

    // Play immediately when pending orders first become active (only if this tab holds the multi-tab sound lease)
    if (!isLoopRunningRef.current && tryAcquireMultiTabSoundLease(leaseDurationMs)) {
      void playOrderChime(false);
    }

    if (!policy.repeating_order_reminder_enabled) {
      stopAlertLoop();
      return;
    }

    // Prevent overlapping loops: clear any previous interval before creating a new one
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    isLoopRunningRef.current = true;
    intervalRef.current = setInterval(() => {
      if (tryAcquireMultiTabSoundLease(leaseDurationMs)) {
        void playOrderChime(false);
      }
    }, soundState.intervalMs);

    return () => {
      stopAlertLoop();
    };
  }, [
    soundState.shouldPlay,
    soundState.intervalMs,
    policy.repeating_order_reminder_enabled,
    playOrderChime,
    stopAlertLoop,
    tryAcquireMultiTabSoundLease,
  ]);

  const fallbacks = useMemo(
    () =>
      evaluateBrowserAlertFallbacks({
        audioSupported:
          typeof window !== "undefined" &&
          Boolean(
            window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext })
                .webkitAudioContext
          ),
        audioPlayBlocked: autoplayBlocked,
        notificationSupported: typeof window !== "undefined" && "Notification" in window,
        notificationPermission,
        serviceWorkerSupported:
          typeof navigator !== "undefined" && "serviceWorker" in navigator,
        pushManagerSupported: pushSupported && Boolean(vapidPublicKey),
      }),
    [autoplayBlocked, notificationPermission, pushSupported, vapidPublicKey]
  );

  const toggleSound = async () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      window.localStorage.setItem("sf_partner_sound_enabled", String(next));
    } catch {
      // ignore
    }
    if (next) {
      await playOrderChime(true);
    } else {
      stopAlertLoop();
    }
  };

  const enableBrowserNotificationsAndPush = async () => {
    setPushBusy(true);
    setPushFeedback("");
    try {
      if (typeof window === "undefined" || !("Notification" in window)) {
        setNotificationPermission("unsupported");
        setPushFeedback(
          "This browser does not support desktop/background notifications. Keep the Partner Dashboard open for live alerts."
        );
        return;
      }

      const perm = await window.Notification.requestPermission();
      setNotificationPermission(perm);

      if (perm !== "granted") {
        setPushFeedback(
          "Notification permission was denied. Enable notifications in browser site settings for background alerts; in-dashboard alerts continue working."
        );
        return;
      }

      if (!pushSupported) {
        setPushFeedback(
          "Browser alerts enabled! Background Push Manager is not available on this device, so alerts work while this tab is open."
        );
        return;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      if (!vapidPublicKey) {
        setPushFeedback(
          "Desktop notifications enabled! Background Web Push requires the server VAPID public key to be configured."
        );
        return;
      }

      const existing = await reg.pushManager.getSubscription();
      const subscription =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        }));

      const jsonSub = subscription.toJSON();
      const res = await fetch("/api/partner/alerts", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "register_push",
          endpoint: jsonSub.endpoint,
          p256dh: jsonSub.keys?.p256dh,
          auth: jsonSub.keys?.auth,
          keys: jsonSub.keys,
          user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not register background push.");
      }

      setPushSubscribed(true);
      setPushFeedback("Background Web Push notifications are now active.");
    } catch (err) {
      setPushFeedback(
        err instanceof Error
          ? err.message
          : "Unable to enable background notifications."
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleAcceptOrReject = async (
    sub: PartnerAlertSuborder,
    decision: "accept" | "reject",
    reason?: string
  ) => {
    setActionBusyId(sub.id);
    setActionMessage("");
    try {
      const res = await fetch("/api/partner/orders", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          suborder_id: sub.id,
          action: decision,
          rejection_reason: decision === "reject" ? reason : undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `Unable to ${decision} order.`);
      }

      // Immediately silence loop locally AND broadcast silence to any other open tabs
      if (pendingSuborders.length <= 1) {
        stopAlertLoop();
      }
      broadcastRef.current?.postMessage({ type: "stop_sound_all_tabs" });
      setRejectTarget(null);
      setRejectReason("");
      setActionMessage(
        decision === "accept"
          ? `Order #${sub.order_id.slice(0, 8)} accepted. Sound reminder stopped.`
          : `Order #${sub.order_id.slice(0, 8)} rejected and escalated to SWAMY FOODS Admin.`
      );
      await Promise.all([loadAlerts(), onOrdersChanged()]);
    } catch (err) {
      setActionMessage(
        err instanceof Error ? err.message : "Unable to update order acceptance."
      );
    } finally {
      setActionBusyId(null);
    }
  };

  if (!policy.realtime_order_alerts_enabled) {
    return null;
  }

  return (
    <section
      aria-label="Real-Time Order Alerts"
      className={`mb-6 rounded-2xl border p-4 shadow-sm transition ${
        pendingSuborders.length > 0
          ? "border-amber-400 bg-amber-50/90"
          : "border-emerald-200 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
              pendingSuborders.length > 0
                ? "animate-pulse bg-amber-500 text-white"
                : "bg-emerald-900 text-amber-300"
            }`}
          >
            {pendingSuborders.length > 0 ? (
              <BellRing className="h-5 w-5" />
            ) : (
              <Bell className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-black text-emerald-950">
                Real-Time Order Alerts &amp; Sound Monitor
              </h2>
              <span
                className={`rounded-md px-2 py-0.5 text-xs font-black ${
                  pendingSuborders.length > 0
                    ? "bg-amber-500 text-white"
                    : "bg-emerald-100 text-emerald-900"
                }`}
              >
                {pendingSuborders.length} Pending Acceptance
              </span>
            </div>
            <p className="mt-0.5 text-xs text-stone-600">
              {pendingSuborders.length > 0
                ? `Sound alert repeats every ${policy.reminder_frequency_seconds}s until accepted or rejected. Acceptance SLA: ${policy.order_acceptance_timeout_minutes} min.`
                : "Live listening for your orders only. Sound chime plays automatically on new paid orders."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleSound()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              soundEnabled && policy.sound_alert_enabled
                ? "border-emerald-700 bg-emerald-800 text-white hover:bg-emerald-900"
                : "border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200"
            }`}
          >
            {soundEnabled && policy.sound_alert_enabled ? (
              <>
                <Volume2 className="h-3.5 w-3.5" />
                Sound ON
              </>
            ) : (
              <>
                <VolumeX className="h-3.5 w-3.5" />
                Sound OFF
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void playOrderChime(true)}
            className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-bold text-stone-800 hover:bg-stone-50"
          >
            Test Chime
          </button>

          {policy.background_push_notifications_enabled && (
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void enableBrowserNotificationsAndPush()}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-50 ${
                pushSubscribed || notificationPermission === "granted"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200"
              }`}
            >
              {notificationPermission === "denied" ? (
                <BellOff className="h-3.5 w-3.5" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              {pushSubscribed
                ? "Background Push ON"
                : notificationPermission === "granted"
                  ? "Browser Alerts ON"
                  : "Enable Browser Alerts"}
            </button>
          )}
        </div>
      </div>

      {/* Honest Browser Fallback Notices (Autoplay Blocked / Push Denied / Unsupported) */}
      {(fallbacks.soundInstruction || fallbacks.pushInstruction || pushFeedback) && (
        <div className="mt-3 space-y-2">
          {fallbacks.soundInstruction && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-100/80 px-3 py-2 text-xs font-semibold text-amber-950">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                {fallbacks.soundInstruction}
              </span>
              {fallbacks.soundMode === "autoplay_blocked" && (
                <button
                  type="button"
                  onClick={() => void playOrderChime(true)}
                  className="rounded-lg bg-amber-800 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-900"
                >
                  Unlock Sound Now
                </button>
              )}
            </div>
          )}
          {fallbacks.pushInstruction && (
            <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-700">
              {fallbacks.pushInstruction}
            </div>
          )}
          {pushFeedback && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
              {pushFeedback}
            </div>
          )}
        </div>
      )}

      {actionMessage && (
        <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
          {actionMessage}
        </div>
      )}

      {/* Pending Acceptance Quick Action Strip */}
      {pendingSuborders.length > 0 && (
        <div className="mt-4 space-y-2.5 border-t border-amber-300/70 pt-3">
          {pendingSuborders.map((sub) => {
            const busy = actionBusyId === sub.id;
            const matchedAlert = alerts.find(
              (a) => a.suborder_id === sub.id || a.order_id === sub.order_id
            );
            const isEscalated =
              String(sub.acceptance_status || "").toLowerCase() === "escalated";
            return (
              <div
                key={sub.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-3 ${
                  isEscalated ? "border-rose-400" : "border-amber-300"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-black text-emerald-950">
                      {isEscalated ? "Escalated Order" : "New Order"} #
                      {sub.order_id.slice(0, 8).toUpperCase()} ·{" "}
                      {sub.item_count || 1} item(s) · ₹
                      {Number(sub.subtotal_amount || 0).toFixed(2)}
                    </p>
                    {isEscalated && (
                      <span className="rounded bg-rose-700 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wide text-white">
                        ADMIN ATTENTION REQUIRED
                      </span>
                    )}
                  </div>
                  <p
                    className={`mt-0.5 flex items-center gap-1 text-[11px] ${
                      isEscalated ? "font-semibold text-rose-800" : "text-amber-800"
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {isEscalated
                      ? "15-minute acceptance SLA exceeded — Admin alerted (order NOT auto-cancelled). You may still Accept or Reject now."
                      : sub.acceptance_deadline_at || matchedAlert?.acceptance_deadline_at
                        ? `Accept before ${new Date(
                            String(
                              sub.acceptance_deadline_at ||
                                matchedAlert?.acceptance_deadline_at
                            )
                          ).toLocaleTimeString("en-IN")}`
                        : "Waiting for your immediate acceptance"}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAcceptOrReject(sub, "accept")}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-900 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {busy ? "Updating..." : "Accept Order"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectTarget(sub);
                      setRejectReason("");
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-extrabold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Rejection Reason Modal (NO window.prompt) */}
      {rejectTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-black text-rose-900">
              Reject Order #{rejectTarget.order_id.slice(0, 8).toUpperCase()}
            </h3>
            <p className="mt-1 text-xs text-stone-600">
              Rejecting immediately stops the sound alert and notifies SWAMY FOODS
              Admin so the customer can be refunded or re-assigned. Please enter a
              brief reason.
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Fresh batch temporarily unavailable today"
              className="mt-3 w-full rounded-xl border border-stone-300 p-3 text-xs outline-none focus:border-rose-500"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTarget(null);
                  setRejectReason("");
                }}
                className="rounded-xl border border-stone-300 px-3.5 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  actionBusyId === rejectTarget.id ||
                  rejectReason.trim().length < 3
                }
                onClick={() =>
                  void handleAcceptOrReject(
                    rejectTarget,
                    "reject",
                    rejectReason.trim()
                  )
                }
                className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
