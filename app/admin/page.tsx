"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Bell,
  CheckCircle2,
  ClipboardList,
  Coins,
  Eye,
  Gift,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  TrendingUp,
  Users,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import AdminSecurityCentrePanel from "@/components/admin/AdminSecurityCentrePanel";

type EventRow = {
  id: number | string;
  user_id: string | null;
  event_type: string;
  route: string | null;
  ip_address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  created_at: string;
  details: Record<string, unknown>;
};

type ProductEvent = {
  id: number;
  user_id: string | null;
  event_type: string;
  product_id: string | null;
  product_name: string | null;
  search_term: string | null;
  route: string | null;
  created_at: string;
};

type Profile = {
  user_id: string;
  full_name: string | null;
  role: string;
  business_name: string | null;
  is_active: boolean;
  created_at: string;
};

type Order = {
  id: string | number;
  total_amount: number | string | null;
  order_status: string | null;
  payment_status: string | null;
  customer_name?: string | null;
  created_at: string;
};

type CommandCenterData = {
  kpis: {
    todaySales: number;
    monthlySales: number;
    totalRevenue: number;
    totalOrders: number;
    pendingOrders: number;
    shippedOrders: number;
    deliveredOrders: number;
    cancelledOrders: number;
    totalCustomers: number;
    totalBusinessPartners: number;
    pendingPartnerApprovals: number;
    approvedPartners: number;
    suspendedPartners: number;
    pendingProductApprovals: number;
    activeProducts: number;
    totalProducts?: number;
    outOfStockProducts: number;
    grossPlatformCommission: number;
    totalSellerPayables: number;
    pendingSettlementsAmount: number;
    pendingSettlementsCount: number;
    completedSettlementsAmount: number;
    completedSettlementsCount: number;
    refundCount: number;
    refundsValue: number;
    pendingRefundReviews?: number;
    couponUsageCount: number;
    couponDiscountTotal: number;
    activeCategoriesCount: number;
    failedPaymentCount: number;
    pendingKycDocuments: number;
    pendingPriceReviews: number;
    ordersAwaitingSellerAcceptance?: number;
    escalatedOrdersCount?: number;
    rejectedSubordersCount?: number;
    shippingExceptionsCount?: number;
    securityAlertsCount?: number;
  };
  financialContribution?: {
    grossProductSales: number;
    shippingCollectedSeparately: number;
    sellerFundedDiscounts: number;
    platformFundedDiscounts: number;
    grossCommissionAndMarginRevenue: number;
    commissionRevenue: number;
    adminPriceMarginRevenue: number;
    sellerPayableBalance: number;
    gatewayFees: number;
    refundAdjustments: number;
    commissionRefundReversals: number;
    platformContribution: number;
    platformContributionNote: string;
  };
  escalatedSuborders?: Array<{
    id: string;
    order_id: string;
    seller_name: string;
    acceptance_status: string;
    fulfillment_status: string;
    subtotal_amount: number;
    escalated_to_admin_at: string | null;
    rejection_reason: string | null;
    admin_resolution_status: string | null;
    created_at: string;
  }>;
  referralMetrics?: {
    available: boolean;
    totalReferrals: number;
    qualifiedReferrals: number;
    pendingRewardAmount: number;
    availableRewardAmount: number;
    redeemedRewardAmount: number;
  };
  notificationHealth?: {
    emailConfigured: boolean;
    webPushVapidConfigured: boolean;
    activePushSubscriptions: number;
    partnerAlertsTotal: number;
    partnerAlertsPending: number;
    partnerAlertsEscalated: number;
    emailsSent: number;
    emailsFailed: number;
    emailsSkippedUnconfigured: number;
  };
  orderStatusDistribution?: Array<{
    key: string;
    label: string;
    count: number;
    tone: string;
  }>;
  salesTrend14d: Array<{ key: string; label: string; sales: number; orders: number }>;
  categoryPerformance: Array<{ category: string; revenue: number; units: number; products: number }>;
  topProducts: Array<{
    name: string;
    category: string;
    units: number;
    revenue: number;
    views: number;
  }>;
  topBusinessPartners: Array<{
    seller_user_id: string;
    business_name: string;
    orders: number;
    gross_sales: number;
    commission: number;
    net_payable: number;
  }>;
  pendingTasks: Array<{
    key: string;
    label: string;
    count: number;
    href: string;
    severity: "critical" | "warning" | "info" | "normal";
  }>;
  securityAlerts: Array<{
    id: string;
    event_type: string;
    route: string | null;
    ip_address: string | null;
    created_at: string;
    details: Record<string, unknown>;
  }>;
  moduleDiagnostics?: {
    missingTables: string[];
    missingColumns?: string[];
    permissionErrors?: Array<{ object: string; code?: string | null; message: string }>;
    connectionErrors?: Array<{ object: string; code?: string | null; message: string }>;
    queryErrors: Array<{ table: string; code?: string | null; message: string }>;
    tableChecks?: Array<{
      object: string;
      kind: "table" | "column";
      status:
        | "installed"
        | "missing"
        | "column_mismatch"
        | "permission_error"
        | "connection_failure"
        | "query_error";
      code?: string | null;
      detail?: string | null;
    }>;
    databaseTarget?: {
      supabaseHost: string | null;
      projectRef?: string | null;
      expectedProjectRef?: string | null;
      wrongProjectMismatch?: boolean;
      serviceRoleConfigured: boolean;
      siteUrlConfigured?: boolean;
      invoiceSecretConfigured?: boolean;
      checkedAt: string;
    };
    allRequiredSchemaReady?: boolean;
  };
};

type AuditLogItem = {
  id: string;
  user_id: string | null;
  actor_email: string | null;
  actor_role: string;
  event_type: string;
  route: string | null;
  ip_address: string | null;
  summary: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

type WorkspaceTab = "overview" | "operations" | "commerce" | "audit";

function formatINR(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  return `₹${Math.round(num).toLocaleString("en-IN")}`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

export default function AdminCommandCenterPage() {
  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [trendMetric, setTrendMetric] = useState<"sales" | "orders">("sales");
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [commerceSubTab, setCommerceSubTab] = useState<"orders" | "profiles" | "interest">("orders");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastSyncedAt, setLastSyncedAt] = useState<string>("");

  const [events, setEvents] = useState<EventRow[]>([]);
  const [productEvents, setProductEvents] = useState<ProductEvent[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [cc, setCc] = useState<CommandCenterData | null>(null);
  const [query, setQuery] = useState("");

  // Audit Log & Seller Activity tab state
  const [auditSource, setAuditSource] = useState<"audit" | "partner_activity">("audit");
  const [auditRows, setAuditRows] = useState<AuditLogItem[]>([]);
  const [auditEventTypes, setAuditEventTypes] = useState<string[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditRole, setAuditRole] = useState("all");
  const [auditEvent, setAuditEvent] = useState("all");
  const [auditPrivacyPreset, setAuditPrivacyPreset] = useState(false);
  const [auditFrom, setAuditFrom] = useState("");
  const [auditTo, setAuditTo] = useState("");
  const [auditQuery, setAuditQuery] = useState("");

  // Escalated Orders sweep & resolution state
  const [sweepBusy, setSweepBusy] = useState(false);
  const [resolveBusyId, setResolveBusyId] = useState<string | null>(null);
  const [escalationFeedback, setEscalationFeedback] = useState("");

  // Support deep linking via ?tab=audit / ?tab=operations / ?tab=commerce
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const params = new URLSearchParams(window.location.search);
        const requestedTab = params.get("tab");
        if (
          requestedTab === "audit" ||
          requestedTab === "operations" ||
          requestedTab === "commerce" ||
          requestedTab === "overview"
        ) {
          setTab(requestedTab);
        }
      } catch {
        // Ignore
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const getToken = useCallback(async () => {
    const { data, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !data.session?.access_token) {
      throw new Error("Admin session expired. Please sign in again.");
    }
    return data.session.access_token;
  }, []);

  const loadCommandCenter = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/analytics", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to load Command Center analytics.");
      }

      setEvents(Array.isArray(json.events) ? json.events : []);
      setProductEvents(Array.isArray(json.product_events) ? json.product_events : []);
      setProfiles(Array.isArray(json.profiles) ? json.profiles : []);
      setOrders(Array.isArray(json.orders) ? json.orders : []);
      setCc((json.commandCenter || null) as CommandCenterData | null);
      setLastSyncedAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin analytics.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    try {
      const token = await getToken();
      const qs = new URLSearchParams();
      qs.set("source", auditSource);
      if (auditRole !== "all") qs.set("role", auditRole);
      if (auditEvent !== "all") qs.set("event_type", auditEvent);
      else if (auditPrivacyPreset) qs.set("preset", "privacy_security");
      if (auditFrom) qs.set("from", auditFrom);
      if (auditTo) qs.set("to", auditTo);
      if (auditQuery.trim()) qs.set("q", auditQuery.trim());

      const res = await fetch(`/api/admin/audit?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setAuditRows(Array.isArray(json.events) ? json.events : []);
        if (Array.isArray(json.eventTypes)) setAuditEventTypes(json.eventTypes);
      }
    } catch {
      // Non-blocking
    } finally {
      setAuditLoading(false);
    }
  }, [getToken, auditSource, auditRole, auditEvent, auditPrivacyPreset, auditFrom, auditTo, auditQuery]);

  const runTimeoutEscalationSweep = useCallback(async () => {
    setSweepBusy(true);
    setEscalationFeedback("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/order-alerts", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Timeout sweep failed.");
      }
      setEscalationFeedback(
        `Timeout check complete: ${Number(json.escalatedCount || 0)} suborder(s) escalated (0 auto-cancelled, 0 auto-accepted).`
      );
      await loadCommandCenter();
    } catch (err) {
      setEscalationFeedback(
        err instanceof Error ? err.message : "Could not run escalation check."
      );
    } finally {
      setSweepBusy(false);
    }
  }, [getToken, loadCommandCenter]);

  const resolveEscalatedSuborder = useCallback(
    async (
      suborderId: string,
      resolutionStatus: "contacted_seller" | "manual_refund_review" | "resolved"
    ) => {
      setResolveBusyId(suborderId);
      setEscalationFeedback("");
      try {
        const token = await getToken();
        const res = await fetch("/api/admin/order-alerts", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            suborder_id: suborderId,
            resolution_status: resolutionStatus,
            resolution_notes: `Recorded from Admin Command Center (${resolutionStatus}).`,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "Could not record intervention.");
        }
        setEscalationFeedback(`Recorded "${resolutionStatus.replaceAll("_", " ")}" on suborder.`);
        await loadCommandCenter();
      } catch (err) {
        setEscalationFeedback(
          err instanceof Error ? err.message : "Could not update escalated suborder."
        );
      } finally {
        setResolveBusyId(null);
      }
    },
    [getToken, loadCommandCenter]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCommandCenter();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCommandCenter]);

  useEffect(() => {
    if (tab !== "audit") return;
    const timer = window.setTimeout(() => {
      void loadAuditLogs();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadAuditLogs]);

  const kpis = cc?.kpis;
  const trendData = useMemo(() => cc?.salesTrend14d || [], [cc]);
  const pendingTasks = useMemo(() => cc?.pendingTasks || [], [cc]);
  const securityAlerts = useMemo(() => cc?.securityAlerts || [], [cc]);
  const categoryPerformance = useMemo(() => cc?.categoryPerformance || [], [cc]);
  const topProducts = useMemo(() => cc?.topProducts || [], [cc]);
  const topPartners = useMemo(() => cc?.topBusinessPartners || [], [cc]);
  const statusDistribution = useMemo(() => cc?.orderStatusDistribution || [], [cc]);

  const totalOpenActions = useMemo(
    () => pendingTasks.reduce((sum, task) => sum + Number(task.count || 0), 0),
    [pendingTasks]
  );

  const filteredOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) =>
      [o.id, o.customer_name, o.order_status, o.payment_status]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [orders, query]);

  const filteredProfiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter((p) =>
      [p.full_name, p.business_name, p.role, p.user_id]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [profiles, query]);

  const filteredProductEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return productEvents;
    return productEvents.filter((e) =>
      [e.event_type, e.product_name, e.product_id, e.search_term, e.user_id]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [productEvents, query]);

  // SVG chart math for 14-day sales & order trend
  const chartStats = useMemo(() => {
    const values = trendData.map((d) => (trendMetric === "sales" ? d.sales : d.orders));
    const maxVal = Math.max(1, ...values);
    const totalPeriodVal = values.reduce((a, b) => a + b, 0);
    return { maxVal, totalPeriodVal };
  }, [trendData, trendMetric]);

  const activeDay =
    hoveredDayIdx !== null && trendData[hoveredDayIdx]
      ? trendData[hoveredDayIdx]
      : trendData[trendData.length - 1] || null;

  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Executive Hero Command Strip */}
      <section className="overflow-hidden rounded-2xl border border-emerald-950/20 bg-[#061e15] text-white dark:border-emerald-800/60">
        <div className="flex flex-col gap-5 p-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-semibold text-[#f4bd45]">
              SWAMY FOODS · Madugula Halwa Marketplace
            </p>
            <h1 className="swamy-serif mt-1 text-2xl font-bold tracking-tight text-[#fff7e6] sm:text-3xl">
              Executive Command Center
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-emerald-100/75 sm:text-sm">
              Real-time marketplace revenue, order fulfillment, Business Partner KYC compliance, commission payables, and platform security telemetry.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/control-center"
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#f4bd45] px-4 py-2 text-xs font-bold text-[#141006] transition hover:bg-[#ffd066]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              46 Feature Switches
            </Link>
            <Link
              href="/admin/partners"
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/20 bg-white/[0.07] px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/15"
            >
              <Store className="h-3.5 w-3.5" aria-hidden="true" />
              Partners &amp; KYC
            </Link>
            <button
              type="button"
              onClick={() => void loadCommandCenter()}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/20 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {lastSyncedAt ? `Synced ${lastSyncedAt}` : "Refresh"}
            </button>
          </div>
        </div>

        {/* Workspace View Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#051811] px-6 py-3">
          <div role="tablist" aria-label="Command Center sections" className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "overview", label: "Executive Overview", icon: BarChart3 },
                {
                  id: "operations",
                  label: `Operations Queues (${totalOpenActions})`,
                  icon: ClipboardList,
                },
                { id: "commerce", label: "Orders & Customers", icon: ShoppingBag },
                { id: "audit", label: "Audit & Security", icon: ShieldCheck },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-[#f4bd45] text-[#141006]"
                      : "text-emerald-100/80 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <p className="tabular-nums text-[11px] text-emerald-200/70">
            Active Categories: {kpis?.activeCategoriesCount ?? 0} · Failed Payments (30d):{" "}
            {kpis?.failedPaymentCount ?? 0}
          </p>
        </div>
      </section>

      {error && (
        <div className="mt-5 flex items-start gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Unable to load live Command Center metrics</p>
            <p className="mt-0.5 text-xs opacity-90">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadCommandCenter()}
            className="shrink-0 rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold hover:bg-red-100 dark:border-red-700 dark:hover:bg-red-900/50"
          >
            Retry
          </button>
        </div>
      )}

      {cc?.moduleDiagnostics &&
        (cc.moduleDiagnostics.missingTables.length > 0 ||
          (cc.moduleDiagnostics.missingColumns?.length ?? 0) > 0 ||
          (cc.moduleDiagnostics.permissionErrors?.length ?? 0) > 0 ||
          (cc.moduleDiagnostics.connectionErrors?.length ?? 0) > 0 ||
          cc.moduleDiagnostics.databaseTarget?.wrongProjectMismatch === true ||
          cc.moduleDiagnostics.queryErrors.length > 0) && (
          <div className="mt-5 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1.5">
              {cc.moduleDiagnostics.databaseTarget?.wrongProjectMismatch && (
                <p className="text-rose-800 dark:text-rose-300">
                  <span className="font-bold">Wrong Supabase Project Detected:</span> Connected
                  project ref{" "}
                  <code className="font-mono">
                    {cc.moduleDiagnostics.databaseTarget.projectRef || "unknown"}
                  </code>{" "}
                  does not match expected production project ref{" "}
                  <code className="font-mono">
                    {cc.moduleDiagnostics.databaseTarget.expectedProjectRef}
                  </code>
                  .
                </p>
              )}
              {(cc.moduleDiagnostics.connectionErrors?.length ?? 0) > 0 && (
                <p className="text-rose-800 dark:text-rose-300">
                  <span className="font-bold">Database Connection Failure:</span>{" "}
                  {cc.moduleDiagnostics.connectionErrors
                    ?.map((c) => `${c.object} (${c.code ? `${c.code}: ` : ""}${c.message})`)
                    .join("; ")}
                </p>
              )}
              {cc.moduleDiagnostics.missingTables.length > 0 && (
                <p>
                  <span className="font-bold">
                    Database Migration Pending ({cc.moduleDiagnostics.missingTables.length}{" "}
                    {cc.moduleDiagnostics.missingTables.length === 1 ? "table" : "tables"} not installed):
                  </span>{" "}
                  Counts for{" "}
                  <code className="font-mono">
                    {cc.moduleDiagnostics.missingTables.join(", ")}
                  </code>{" "}
                  cannot load until the ordered Supabase migrations are executed against this database.
                </p>
              )}
              {(cc.moduleDiagnostics.missingColumns?.length ?? 0) > 0 && (
                <p>
                  <span className="font-bold">
                    Missing Required Columns ({cc.moduleDiagnostics.missingColumns?.length}):
                  </span>{" "}
                  <code className="font-mono">
                    {cc.moduleDiagnostics.missingColumns?.join(", ")}
                  </code>{" "}
                  — apply the additive shipping and marketplace migrations to enable full order and shipment persistence.
                </p>
              )}
              {(cc.moduleDiagnostics.permissionErrors?.length ?? 0) > 0 && (
                <p className="text-rose-800 dark:text-rose-300">
                  <span className="font-bold">Database Permission / RLS Error:</span>{" "}
                  {cc.moduleDiagnostics.permissionErrors
                    ?.map((p) => `${p.object} (${p.code ? `${p.code}: ` : ""}${p.message})`)
                    .join("; ")}
                </p>
              )}
              {cc.moduleDiagnostics.queryErrors.length > 0 && (
                <p className="text-rose-800 dark:text-rose-300">
                  <span className="font-bold">Database Query Error:</span>{" "}
                  {cc.moduleDiagnostics.queryErrors
                    .map((q) => `${q.table} (${q.code ? `${q.code}: ` : ""}${q.message})`)
                    .join("; ")}
                </p>
              )}
              {cc.moduleDiagnostics.databaseTarget?.supabaseHost && (
                <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
                  Connected Supabase host:{" "}
                  <code className="font-mono">{cc.moduleDiagnostics.databaseTarget.supabaseHost}</code>
                  {cc.moduleDiagnostics.databaseTarget.projectRef
                    ? ` (ref: ${cc.moduleDiagnostics.databaseTarget.projectRef})`
                    : ""}
                  {cc.moduleDiagnostics.databaseTarget.serviceRoleConfigured
                    ? " · Server credentials active"
                    : " · Server admin credentials missing"}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void loadCommandCenter()}
              className="shrink-0 rounded-lg border border-amber-400 bg-white/80 px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/60"
            >
              Re-verify Schema
            </button>
          </div>
        )}

      {/* Loading Skeleton */}
      {loading && !cc ? (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-32 animate-pulse rounded-2xl border border-stone-200 bg-white dark:border-emerald-900/50 dark:bg-[#0b1f17]"
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="h-80 animate-pulse rounded-2xl border border-stone-200 bg-white lg:col-span-2 dark:border-emerald-900/50 dark:bg-[#0b1f17]" />
            <div className="h-80 animate-pulse rounded-2xl border border-stone-200 bg-white dark:border-emerald-900/50 dark:bg-[#0b1f17]" />
          </div>
        </div>
      ) : null}

      {/* TAB 1: EXECUTIVE OVERVIEW */}
      {tab === "overview" && cc && kpis && (
        <div className="mt-6 space-y-6">
          {/* Tier 1: 4 Primary Financial KPIs */}
          <section aria-label="Primary financial KPIs" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-500 dark:text-emerald-200/70">
                  Total Revenue
                </span>
                <TrendingUp className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              </div>
              <p className="tabular-nums mt-2 text-2xl font-bold text-[#064531] dark:text-[#fff3dc]">
                {formatINR(kpis.totalRevenue)}
              </p>
              <p className="tabular-nums mt-2 text-xs text-stone-500 dark:text-emerald-200/65">
                This month: {formatINR(kpis.monthlySales)} · {kpis.totalOrders} total orders
              </p>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-500 dark:text-emerald-200/70">
                  Today&apos;s Sales
                </span>
                <ShoppingBag className="h-4 w-4 text-[#064531] dark:text-[#f4bd45]" aria-hidden="true" />
              </div>
              <p className="tabular-nums mt-2 text-2xl font-bold text-[#064531] dark:text-[#fff3dc]">
                {formatINR(kpis.todaySales)}
              </p>
              <p className="tabular-nums mt-2 text-xs text-stone-500 dark:text-emerald-200/65">
                {kpis.monthlySales > 0
                  ? `${Math.round((kpis.todaySales / kpis.monthlySales) * 100)}% of current month sales`
                  : "Updated live from paid orders"}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-500 dark:text-emerald-200/70">
                  Platform Commission Revenue
                </span>
                <Coins className="h-4 w-4 text-amber-700 dark:text-[#f4bd45]" aria-hidden="true" />
              </div>
              <p className="tabular-nums mt-2 text-2xl font-bold text-[#064531] dark:text-[#fff3dc]">
                {formatINR(kpis.grossPlatformCommission)}
              </p>
              <p className="mt-2 text-[11px] text-stone-500 dark:text-emerald-200/65">
                Gross Commission Revenue (before gateway/operating costs — not net profit)
              </p>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-500 dark:text-emerald-200/70">
                  Seller Payables
                </span>
                <Store className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              </div>
              <p className="tabular-nums mt-2 text-2xl font-bold text-[#064531] dark:text-[#fff3dc]">
                {formatINR(kpis.totalSellerPayables)}
              </p>
              <p className="tabular-nums mt-2 text-xs text-stone-500 dark:text-emerald-200/65">
                Pending: {formatINR(kpis.pendingSettlementsAmount)} · Settled:{" "}
                {formatINR(kpis.completedSettlementsAmount)}
              </p>
            </div>
          </section>

          {/* Tier 2: 12 Compact Operational & Marketplace KPI Cells (Hairline Grid — Single Elevation) */}
          <section
            aria-label="Marketplace and operational metrics"
            className="grid grid-cols-2 divide-x divide-y divide-stone-200/80 overflow-hidden rounded-2xl border border-stone-200 bg-white sm:grid-cols-3 lg:grid-cols-6 dark:divide-emerald-900/50 dark:border-emerald-900/60 dark:bg-[#0b1f17]"
          >
            {[
              { label: "Total Orders", value: kpis.totalOrders, sub: `${kpis.deliveredOrders} delivered`, href: "/admin/orders" },
              { label: "Pending Orders", value: kpis.pendingOrders, sub: `${kpis.shippedOrders} in transit`, href: "/admin/orders", highlight: kpis.pendingOrders > 0 },
              { label: "Total Customers", value: kpis.totalCustomers, sub: "Registered buyers", href: "/admin" },
              { label: "Active Partners", value: kpis.approvedPartners, sub: `${kpis.totalBusinessPartners} total`, href: "/admin/partners" },
              { label: "Pending Partner Approvals", value: kpis.pendingPartnerApprovals, sub: `${kpis.pendingKycDocuments} KYC docs`, href: "/admin/partners", highlight: kpis.pendingPartnerApprovals > 0 },
              { label: "Pending Product Approvals", value: kpis.pendingProductApprovals, sub: "Partner catalog queue", href: "/admin/partners?tab=products", highlight: kpis.pendingProductApprovals > 0 },
              { label: "Total Products", value: kpis.totalProducts ?? kpis.activeProducts, sub: `${kpis.activeProducts} active`, href: "/admin/products" },
              { label: "Out of Stock", value: kpis.outOfStockProducts, sub: "Requires restock", href: "/admin/products", highlight: kpis.outOfStockProducts > 0 },
              { label: "Pending Settlements", value: formatINR(kpis.pendingSettlementsAmount), sub: `${kpis.pendingSettlementsCount} requests`, href: "/admin/partners?tab=settlements" },
              { label: "Completed Settlements", value: formatINR(kpis.completedSettlementsAmount), sub: `${kpis.completedSettlementsCount} payouts`, href: "/admin/partners?tab=settlements" },
              { label: "Refunds", value: formatINR(kpis.refundsValue), sub: `${kpis.refundCount} total records`, href: "/admin/refunds", highlight: (kpis.pendingRefundReviews ?? 0) > 0 },
              { label: "Security Alerts", value: kpis.securityAlertsCount ?? securityAlerts.length, sub: "Last 30 days", href: "/admin?tab=audit", highlight: (kpis.securityAlertsCount ?? securityAlerts.length) > 0 },
            ].map((cell) => (
              <Link
                key={cell.label}
                href={cell.href}
                className="group flex flex-col justify-between p-4 transition-colors hover:bg-stone-50/80 dark:hover:bg-white/[0.03]"
              >
                <span className="text-[11px] font-medium text-stone-500 dark:text-emerald-200/65">
                  {cell.label}
                </span>
                <span
                  className={`tabular-nums mt-1.5 text-lg font-bold ${
                    cell.highlight
                      ? "text-amber-700 dark:text-[#f4bd45]"
                      : "text-[#064531] dark:text-[#fff3dc]"
                  }`}
                >
                  {cell.value}
                </span>
                <span className="tabular-nums mt-1 text-[11px] text-stone-400 dark:text-emerald-200/50">
                  {cell.sub}
                </span>
              </Link>
            ))}
          </section>

          {/* Advanced Analytics Row: 14-Day Sales/Orders Chart + Order Status & Finance Breakdown */}
          <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            {/* 14-Day Sales & Order Trend Chart */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 xl:col-span-2 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                    14-Day Sales &amp; Order Trajectory
                  </h2>
                  <p className="tabular-nums mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                    {activeDay
                      ? `${activeDay.label}: ${formatINR(activeDay.sales)} · ${activeDay.orders} orders`
                      : "Derived strictly from verified order timestamps"}
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Chart metric"
                  className="inline-flex self-start rounded-lg border border-stone-200 bg-stone-50 p-0.5 dark:border-emerald-900/60 dark:bg-[#081711]"
                >
                  <button
                    type="button"
                    onClick={() => setTrendMetric("sales")}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      trendMetric === "sales"
                        ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                        : "text-stone-600 hover:text-[#064531] dark:text-emerald-200/70"
                    }`}
                  >
                    Revenue (₹)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrendMetric("orders")}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      trendMetric === "orders"
                        ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                        : "text-stone-600 hover:text-[#064531] dark:text-emerald-200/70"
                    }`}
                  >
                    Orders (#)
                  </button>
                </div>
              </div>

              {trendData.length === 0 ? (
                <div className="mt-6 rounded-xl border border-stone-200 bg-[#faf8f3] p-8 text-center text-xs text-stone-500 dark:border-emerald-900/50 dark:bg-[#081711] dark:text-emerald-200/65">
                  No order records yet for the 14-day window.
                </div>
              ) : (
                <div className="mt-5">
                  <div className="relative h-56 w-full">
                    <svg
                      viewBox="0 0 700 210"
                      className="h-full w-full overflow-visible"
                      role="img"
                      aria-label="14-day sales and order trend chart"
                    >
                      {/* Horizontal gridlines */}
                      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                        const y = 180 - ratio * 155;
                        return (
                          <g key={ratio}>
                            <line
                              x1="0"
                              y1={y}
                              x2="700"
                              y2={y}
                              stroke="currentColor"
                              className="text-stone-200 dark:text-emerald-900/60"
                              strokeDasharray="3 4"
                            />
                          </g>
                        );
                      })}

                      {/* Bars */}
                      {trendData.map((day, idx) => {
                        const val = trendMetric === "sales" ? day.sales : day.orders;
                        const barHeight = Math.max(4, (val / chartStats.maxVal) * 150);
                        const slotW = 700 / trendData.length;
                        const barW = Math.min(28, slotW * 0.56);
                        const x = idx * slotW + (slotW - barW) / 2;
                        const y = 180 - barHeight;
                        const isHovered = hoveredDayIdx === idx;

                        return (
                          <g
                            key={day.key}
                            onMouseEnter={() => setHoveredDayIdx(idx)}
                            onMouseLeave={() => setHoveredDayIdx(null)}
                            className="cursor-pointer"
                          >
                            <rect
                              x={x}
                              y={y}
                              width={barW}
                              height={barHeight}
                              rx={4}
                              className={
                                isHovered
                                  ? "fill-[#f4bd45] transition-colors"
                                  : "fill-[#064531] transition-colors dark:fill-emerald-500/80"
                              }
                            />
                            {idx % 2 === 0 && (
                              <text
                                x={x + barW / 2}
                                y={198}
                                textAnchor="middle"
                                className="fill-stone-500 text-[10px] dark:fill-emerald-200/60"
                              >
                                {day.label}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/80 pt-3 text-xs text-stone-500 dark:border-emerald-900/50 dark:text-emerald-200/65">
                    <span className="tabular-nums">
                      14-Day Total:{" "}
                      <strong className="font-semibold text-[#064531] dark:text-[#fff3dc]">
                        {trendMetric === "sales"
                          ? formatINR(chartStats.totalPeriodVal)
                          : `${chartStats.totalPeriodVal} orders`}
                      </strong>
                    </span>
                    <span className="tabular-nums">
                      Coupon Redemptions: {kpis.couponUsageCount} ({formatINR(kpis.couponDiscountTotal)} discount)
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Order Status Distribution + Commission & Payable Breakdown */}
            <div className="flex flex-col justify-between gap-6 rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div>
                <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                  Order Status Distribution
                </h2>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                  Across {kpis.totalOrders} recorded marketplace orders
                </p>

                {/* Stacked Bar */}
                {kpis.totalOrders > 0 ? (
                  <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-emerald-950">
                    {statusDistribution.map((item) => {
                      const pct = (item.count / Math.max(1, kpis.totalOrders)) * 100;
                      if (pct <= 0) return null;
                      const bg =
                        item.tone === "emerald"
                          ? "bg-emerald-600"
                          : item.tone === "sky"
                            ? "bg-sky-600"
                            : item.tone === "amber"
                              ? "bg-amber-500"
                              : item.tone === "rose"
                                ? "bg-rose-600"
                                : "bg-stone-400";
                      return (
                        <div
                          key={item.key}
                          style={{ width: `${pct}%` }}
                          className={bg}
                          title={`${item.label}: ${item.count}`}
                        />
                      );
                    })}
                  </div>
                ) : null}

                <div className="mt-4 divide-y divide-stone-100 text-xs dark:divide-emerald-900/40">
                  {statusDistribution.map((item) => {
                    const pct =
                      kpis.totalOrders > 0
                        ? Math.round((item.count / kpis.totalOrders) * 100)
                        : 0;
                    return (
                      <div key={item.key} className="flex items-center justify-between py-2">
                        <span className="text-stone-600 dark:text-emerald-100/80">
                          {item.label}
                        </span>
                        <span className="tabular-nums font-semibold text-[#11211a] dark:text-[#fff3dc]">
                          {item.count}{" "}
                          <span className="font-normal text-stone-400">({pct}%)</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-stone-200/80 pt-4 dark:border-emerald-900/50">
                <p className="text-xs font-bold text-[#064531] dark:text-[#fff3dc]">
                  Commission &amp; Platform Contribution (Not Net Profit)
                </p>
                <dl className="mt-2.5 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Gross Commission Revenue &amp; Admin Price Margin
                    </dt>
                    <dd className="tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatINR(
                        cc.financialContribution?.grossCommissionAndMarginRevenue ??
                          kpis.grossPlatformCommission
                      )}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Platform-Funded Discounts &amp; Gateway Fees
                    </dt>
                    <dd className="tabular-nums font-semibold text-rose-700 dark:text-rose-300">
                      −
                      {formatINR(
                        (cc.financialContribution?.platformFundedDiscounts ?? 0) +
                          (cc.financialContribution?.gatewayFees ?? 0) +
                          (cc.financialContribution?.commissionRefundReversals ?? 0)
                      )}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Platform Contribution (Before Overhead/Tax)
                    </dt>
                    <dd className="tabular-nums font-bold text-[#064531] dark:text-[#f4bd45]">
                      {formatINR(
                        cc.financialContribution?.platformContribution ??
                          kpis.grossPlatformCommission
                      )}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Shipping Collected (Separate Pass-Through)
                    </dt>
                    <dd className="tabular-nums font-semibold text-stone-700 dark:text-emerald-200">
                      {formatINR(cc.financialContribution?.shippingCollectedSeparately ?? 0)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Pending / Settled Seller Payouts
                    </dt>
                    <dd className="tabular-nums font-semibold text-amber-700 dark:text-[#f4bd45]">
                      {formatINR(kpis.pendingSettlementsAmount)} /{" "}
                      {formatINR(kpis.completedSettlementsAmount)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </section>

          {/* Escalated Orders (ADMIN ATTENTION REQUIRED) + Referral & Notification Health */}
          <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            {/* Escalated Orders / 15-Minute Acceptance Timeout Control */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 xl:col-span-2 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                    <AlertTriangle
                      className="h-4 w-4 text-rose-600 dark:text-rose-400"
                      aria-hidden="true"
                    />
                    Escalated Orders — Admin Attention Required
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                    Timed-out (15m) or Seller-rejected suborders are NEVER auto-cancelled. Intervene, reassign, or review manually.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={sweepBusy}
                  onClick={() => void runTimeoutEscalationSweep()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#064531] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#085c41] disabled:opacity-50 dark:bg-[#f4bd45] dark:text-[#141006]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${sweepBusy ? "animate-spin" : ""}`} />
                  {sweepBusy ? "Checking..." : "Run 15m Timeout Check"}
                </button>
              </div>

              {escalationFeedback && (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                  {escalationFeedback}
                </div>
              )}

              {!cc.escalatedSuborders || cc.escalatedSuborders.length === 0 ? (
                <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>No escalated or rejected Seller suborders require manual Admin intervention right now.</span>
                </div>
              ) : (
                <div className="mt-4 divide-y divide-stone-100 text-xs dark:divide-emerald-900/40">
                  {cc.escalatedSuborders.slice(0, 6).map((sub) => {
                    const busy = resolveBusyId === sub.id;
                    return (
                      <div
                        key={sub.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#11211a] dark:text-[#fff3dc]">
                            Order #{sub.order_id.slice(0, 8).toUpperCase()} · {sub.seller_name} ·{" "}
                            <span className="tabular-nums">{formatINR(sub.subtotal_amount)}</span>
                          </p>
                          <p className="mt-0.5 text-[11px] text-rose-700 dark:text-rose-300">
                            Status: {sub.acceptance_status.replaceAll("_", " ")}
                            {sub.rejection_reason ? ` · Reason: ${sub.rejection_reason}` : ""}
                            {sub.admin_resolution_status
                              ? ` · Admin: ${sub.admin_resolution_status.replaceAll("_", " ")}`
                              : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resolveEscalatedSuborder(sub.id, "contacted_seller")}
                            className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50 dark:border-emerald-800 dark:text-emerald-100"
                          >
                            Contacted Seller
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void resolveEscalatedSuborder(sub.id, "manual_refund_review")
                            }
                            className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                          >
                            Refund Review
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resolveEscalatedSuborder(sub.id, "resolved")}
                            className="rounded-lg bg-emerald-800 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                          >
                            Mark Resolved
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Referral Rewards & Notification Health Summary */}
            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-[#064531] dark:text-[#fff3dc]">
                    <Gift className="h-4 w-4 text-amber-600 dark:text-[#f4bd45]" aria-hidden="true" />
                    Referral Store Credit Wallet
                  </h2>
                  <Link
                    href="/admin/referrals"
                    className="text-xs font-semibold text-[#064531] hover:underline dark:text-[#f4bd45]"
                  >
                    Manage
                  </Link>
                </div>
                {cc.referralMetrics?.available ? (
                  <dl className="mt-3 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-stone-500 dark:text-emerald-200/65">
                        Total / Qualified Referrals
                      </dt>
                      <dd className="tabular-nums font-semibold">
                        {cc.referralMetrics.totalReferrals} / {cc.referralMetrics.qualifiedReferrals}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-stone-500 dark:text-emerald-200/65">
                        Pending / Available Credit
                      </dt>
                      <dd className="tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatINR(cc.referralMetrics.pendingRewardAmount)} /{" "}
                        {formatINR(cc.referralMetrics.availableRewardAmount)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-stone-500 dark:text-emerald-200/65">
                        Redeemed at Checkout
                      </dt>
                      <dd className="tabular-nums font-semibold">
                        {formatINR(cc.referralMetrics.redeemedRewardAmount)}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2 text-xs text-stone-500 dark:text-emerald-200/60">
                    Referral tables pending migration. Open Referrals workspace for setup details.
                  </p>
                )}
              </div>

              <div className="border-t border-stone-200/80 pt-4 dark:border-emerald-900/50">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#064531] dark:text-[#fff3dc]">
                  <Bell className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  Notification Delivery Health
                </h3>
                <dl className="mt-2.5 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">Email Provider</dt>
                    <dd className="font-semibold">
                      {cc.notificationHealth?.emailConfigured ? "Configured (Resend)" : "Not Configured"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Web Push Subscriptions
                    </dt>
                    <dd className="tabular-nums font-semibold">
                      {cc.notificationHealth?.activePushSubscriptions ?? 0}{" "}
                      {cc.notificationHealth?.webPushVapidConfigured ? "(VAPID ON)" : "(In-Tab Only)"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Partner Order Alerts (Pending / Escalated)
                    </dt>
                    <dd className="tabular-nums font-semibold">
                      {cc.notificationHealth?.partnerAlertsPending ?? 0} /{" "}
                      {cc.notificationHealth?.partnerAlertsEscalated ?? 0}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-stone-500 dark:text-emerald-200/65">
                      Email Logs (Sent / Failed)
                    </dt>
                    <dd className="tabular-nums font-semibold">
                      {cc.notificationHealth?.emailsSent ?? 0} /{" "}
                      {cc.notificationHealth?.emailsFailed ?? 0}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </section>

          {/* Operations Center Preview (All 9 Queues) */}
          <section className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                  Admin Operations Center
                </h2>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                  Live approval, compliance, fulfillment, refund, and settlement queues. Every queue links directly to its workspace.
                </p>
              </div>
              <span className="tabular-nums text-xs font-semibold text-[#064531] dark:text-[#f4bd45]">
                {totalOpenActions} open items across {pendingTasks.length} queues
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {pendingTasks.map((task) => {
                const countTone =
                  task.count === 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : task.severity === "critical"
                      ? "text-red-700 dark:text-red-400"
                      : task.severity === "warning"
                        ? "text-amber-700 dark:text-[#f4bd45]"
                        : "text-[#064531] dark:text-[#fff3dc]";

                return (
                  <Link
                    key={task.key}
                    href={task.href}
                    className="group flex items-center justify-between gap-3 rounded-xl border border-stone-200/90 bg-[#faf8f3]/70 px-4 py-3.5 transition hover:border-[#064531]/45 hover:bg-white dark:border-emerald-900/60 dark:bg-[#081711] dark:hover:border-[#f4bd45]/50 dark:hover:bg-[#0e251c]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#11211a] dark:text-[#fff3dc]">
                        {task.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-stone-500 dark:text-emerald-200/60">
                        {task.count === 0 ? "Queue clear" : "Action required"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`tabular-nums text-lg font-bold ${countTone}`}>
                        {task.count}
                      </span>
                      <ArrowUpRight
                        className="h-4 w-4 text-stone-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#064531] dark:group-hover:text-[#f4bd45]"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Leaderboards: Category Performance, Top Products & Top Business Partners */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Category Performance */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                Category Performance
              </h2>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                Revenue and catalog depth by category
              </p>

              {categoryPerformance.length === 0 ? (
                <p className="mt-5 text-xs text-stone-500 dark:text-emerald-200/60">
                  No category sales recorded yet.
                </p>
              ) : (
                <div className="mt-4 space-y-3.5">
                  {categoryPerformance.map((cat) => {
                    const topRev = Math.max(1, categoryPerformance[0]?.revenue || 1);
                    const pct = Math.max(4, Math.round((cat.revenue / topRev) * 100));
                    return (
                      <div key={cat.category}>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-[#11211a] dark:text-[#fff3dc]">
                            {cat.category}
                          </span>
                          <span className="tabular-nums shrink-0 font-semibold text-[#064531] dark:text-[#f4bd45]">
                            {formatINR(cat.revenue)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-emerald-950">
                          <div
                            style={{ width: `${pct}%` }}
                            className="h-full rounded-full bg-[#064531] dark:bg-emerald-500"
                          />
                        </div>
                        <p className="tabular-nums mt-1 text-[11px] text-stone-400">
                          {cat.units} units sold · {cat.products} active listings
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top-Selling Products */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                    Top-Selling Products
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                    Ranked by verified order revenue
                  </p>
                </div>
                <Link
                  href="/admin/products"
                  className="text-xs font-semibold text-[#064531] hover:underline dark:text-[#f4bd45]"
                >
                  All Products
                </Link>
              </div>

              {topProducts.length === 0 ? (
                <p className="mt-5 text-xs text-stone-500 dark:text-emerald-200/60">
                  No product order data recorded yet.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-stone-100 text-xs dark:divide-emerald-900/40">
                  {topProducts.map((prod, idx) => (
                    <div
                      key={`${prod.name}-${idx}`}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#11211a] dark:text-[#fff3dc]">
                          {prod.name}
                        </p>
                        <p className="tabular-nums text-[11px] text-stone-500 dark:text-emerald-200/60">
                          {prod.category} · {prod.units} sold · {prod.views} views
                        </p>
                      </div>
                      <span className="tabular-nums shrink-0 font-bold text-[#064531] dark:text-[#f4bd45]">
                        {formatINR(prod.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Top Business Partners */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                    Top Business Partners
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                    Gross partner sales &amp; net payables
                  </p>
                </div>
                <Link
                  href="/admin/partners"
                  className="text-xs font-semibold text-[#064531] hover:underline dark:text-[#f4bd45]"
                >
                  Manage
                </Link>
              </div>

              {topPartners.length === 0 ? (
                <p className="mt-5 text-xs text-stone-500 dark:text-emerald-200/60">
                  No Business Partner suborder sales recorded yet.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-stone-100 text-xs dark:divide-emerald-900/40">
                  {topPartners.map((partner) => (
                    <div
                      key={partner.seller_user_id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#11211a] dark:text-[#fff3dc]">
                          {partner.business_name}
                        </p>
                        <p className="tabular-nums text-[11px] text-stone-500 dark:text-emerald-200/60">
                          {partner.orders} suborders · Comm: {formatINR(partner.commission)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="tabular-nums font-bold text-[#064531] dark:text-[#f4bd45]">
                          {formatINR(partner.gross_sales)}
                        </p>
                        <p className="tabular-nums text-[11px] text-stone-400">
                          Payable {formatINR(partner.net_payable)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Live Activity & Security Center */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Security Alerts */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                  <ShieldAlert
                    className="h-4 w-4 text-amber-700 dark:text-[#f4bd45]"
                    aria-hidden="true"
                  />
                  Security &amp; Compliance Alerts
                </h2>
                <button
                  type="button"
                  onClick={() => setTab("audit")}
                  className="text-xs font-semibold text-[#064531] hover:underline dark:text-[#f4bd45]"
                >
                  Open Full Audit Log
                </button>
              </div>

              {securityAlerts.length === 0 ? (
                <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>No failed auth, blocked access, or critical security alerts in the last 30 days.</span>
                </div>
              ) : (
                <div className="mt-4 divide-y divide-stone-100 text-xs dark:divide-emerald-900/40">
                  {securityAlerts.slice(0, 8).map((alert) => (
                    <div key={alert.id} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="font-semibold text-red-700 dark:text-red-300">
                          {alert.event_type}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-stone-500 dark:text-emerald-200/60">
                          {alert.route || "/api"} {alert.ip_address ? `· ${alert.ip_address}` : ""}
                        </p>
                      </div>
                      <span className="tabular-nums shrink-0 text-[11px] text-stone-400">
                        {formatDateTime(alert.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Live Activity Feed */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                  <Activity
                    className="h-4 w-4 text-emerald-700 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  Live Platform Activity Stream
                </h2>
                <span className="tabular-nums text-[11px] text-stone-500 dark:text-emerald-200/60">
                  {events.length} events (30d)
                </span>
              </div>

              {events.length === 0 ? (
                <p className="mt-4 text-xs text-stone-500 dark:text-emerald-200/60">
                  No recent audit events recorded yet.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-stone-100 text-xs dark:divide-emerald-900/40">
                  {events.slice(0, 8).map((ev) => {
                    const summary =
                      typeof ev.details?.summary === "string"
                        ? ev.details.summary
                        : typeof ev.details?.label === "string"
                          ? `${ev.details.label} updated`
                          : ev.route || "Platform event";
                    return (
                      <div key={String(ev.id)} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#11211a] dark:text-[#fff3dc]">
                            {ev.event_type}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-stone-500 dark:text-emerald-200/60">
                            {summary}
                          </p>
                        </div>
                        <span className="tabular-nums shrink-0 text-[11px] text-stone-400">
                          {formatDateTime(ev.created_at)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: DEDICATED OPERATIONS QUEUES */}
      {tab === "operations" && cc && (
        <section className="mt-6 space-y-6">
          <div className="rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
            <h2 className="text-lg font-bold text-[#064531] dark:text-[#fff3dc]">
              All 9 Marketplace Operations Queues
            </h2>
            <p className="mt-1 text-xs text-stone-500 dark:text-emerald-200/65">
              Click any operational queue below to open its dedicated review, approval, or resolution workflow.
            </p>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pendingTasks.map((task) => (
                <Link
                  key={task.key}
                  href={task.href}
                  className="group flex flex-col justify-between rounded-xl border border-stone-200 bg-[#faf8f3]/70 p-5 transition hover:border-[#064531] hover:bg-white dark:border-emerald-900/60 dark:bg-[#081711] dark:hover:border-[#f4bd45]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#11211a] dark:text-[#fff3dc]">
                      {task.label}
                    </h3>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-stone-400 group-hover:text-[#064531] dark:group-hover:text-[#f4bd45]" />
                  </div>
                  <div className="mt-4 flex items-end justify-between">
                    <span className="tabular-nums text-3xl font-bold text-[#064531] dark:text-[#f4bd45]">
                      {task.count}
                    </span>
                    <span className="text-xs font-semibold text-stone-500 dark:text-emerald-200/70">
                      {task.count === 0 ? "All clear" : "Open queue ->"}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: ORDERS, CUSTOMERS & PRODUCT INTEREST */}
      {tab === "commerce" && (
        <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-1 dark:border-emerald-900/60 dark:bg-[#081711]">
              {(
                [
                  { id: "orders", label: `Orders (${orders.length})`, icon: ShoppingBag },
                  { id: "profiles", label: `Users & Partners (${profiles.length})`, icon: Users },
                  { id: "interest", label: `Product Interest (${productEvents.length})`, icon: Eye },
                ] as const
              ).map((sub) => {
                const Icon = sub.icon;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setCommerceSubTab(sub.id)}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      commerceSubTab === sub.id
                        ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                        : "text-stone-600 hover:text-[#064531] dark:text-emerald-200/70"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {sub.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter records..."
                className="h-10 w-full rounded-xl border border-stone-200 bg-white pl-9 pr-3 text-xs outline-none focus:border-[#064531] dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
              />
            </div>
          </div>

          {commerceSubTab === "orders" && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-semibold text-stone-500 dark:border-emerald-900/60 dark:text-emerald-200/65">
                    <th className="py-2.5 pr-4">Order ID</th>
                    <th className="py-2.5 pr-4">Customer</th>
                    <th className="py-2.5 pr-4">Payment</th>
                    <th className="py-2.5 pr-4">Fulfillment</th>
                    <th className="py-2.5 pr-4 text-right">Amount</th>
                    <th className="py-2.5 text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                  {filteredOrders.slice(0, 50).map((ord) => (
                    <tr key={String(ord.id)} className="hover:bg-stone-50/70 dark:hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-4 font-mono text-[11px] font-semibold">
                        {String(ord.id).slice(0, 12)}
                      </td>
                      <td className="py-2.5 pr-4">{ord.customer_name || "Customer"}</td>
                      <td className="py-2.5 pr-4 font-medium">{ord.payment_status || "—"}</td>
                      <td className="py-2.5 pr-4 font-medium">{ord.order_status || "—"}</td>
                      <td className="tabular-nums py-2.5 pr-4 text-right font-semibold">
                        {formatINR(ord.total_amount)}
                      </td>
                      <td className="tabular-nums py-2.5 text-right text-stone-500">
                        {formatDateTime(ord.created_at)}
                      </td>
                    </tr>
                  ))}
                  {filteredOrders.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-stone-500">
                        No orders match your filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {commerceSubTab === "profiles" && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-semibold text-stone-500 dark:border-emerald-900/60 dark:text-emerald-200/65">
                    <th className="py-2.5 pr-4">Name</th>
                    <th className="py-2.5 pr-4">Business</th>
                    <th className="py-2.5 pr-4">Role</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                  {filteredProfiles.slice(0, 50).map((p) => (
                    <tr key={p.user_id} className="hover:bg-stone-50/70 dark:hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-4 font-semibold">{p.full_name || "—"}</td>
                      <td className="py-2.5 pr-4">{p.business_name || "—"}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px]">{p.role}</td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={
                            p.is_active
                              ? "font-semibold text-emerald-700 dark:text-emerald-400"
                              : "font-semibold text-amber-700 dark:text-[#f4bd45]"
                          }
                        >
                          {p.is_active ? "Active" : "Pending / Inactive"}
                        </span>
                      </td>
                      <td className="tabular-nums py-2.5 text-right text-stone-500">
                        {formatDateTime(p.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {commerceSubTab === "interest" && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-semibold text-stone-500 dark:border-emerald-900/60 dark:text-emerald-200/65">
                    <th className="py-2.5 pr-4">Event</th>
                    <th className="py-2.5 pr-4">Product / Search</th>
                    <th className="py-2.5 pr-4">Route</th>
                    <th className="py-2.5 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                  {filteredProductEvents.slice(0, 50).map((ev) => (
                    <tr key={ev.id} className="hover:bg-stone-50/70 dark:hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-4 font-semibold">{ev.event_type}</td>
                      <td className="py-2.5 pr-4">
                        {ev.product_name || ev.search_term || ev.product_id || "—"}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-stone-500">
                        {ev.route || "—"}
                      </td>
                      <td className="tabular-nums py-2.5 text-right text-stone-500">
                        {formatDateTime(ev.created_at)}
                      </td>
                    </tr>
                  ))}
                  {filteredProductEvents.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-stone-500">
                        No product events recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: AUDIT & SECURITY LOGS */}
      {tab === "audit" && (
        <>
          <AdminSecurityCentrePanel getToken={getToken} />

          <section className="mt-6 rounded-2xl border border-stone-200 bg-white p-6 dark:border-emerald-900/60 dark:bg-[#0b1f17]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-[#064531] dark:text-[#fff3dc]">
                  {auditSource === "partner_activity" ? (
                    "Seller Activity Monitoring Timeline"
                  ) : (
                    <>Audit &amp; Security Event Ledger</>
                  )}
                </h2>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-emerald-200/65">
                  Backed by{" "}
                  <code className="font-mono">
                    {auditSource === "partner_activity"
                      ? "sf_partner_activity_logs"
                      : "sf_audit_events"}
                  </code>{" "}
                  with automatic redaction of tokens, passwords, and raw Aadhaar identifiers.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 dark:border-emerald-900/60 dark:bg-[#081711]">
                  <button
                    type="button"
                    onClick={() => {
                      setAuditSource("audit");
                      setAuditEvent("all");
                    }}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                      auditSource === "audit"
                        ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                        : "text-stone-600 dark:text-emerald-200/70"
                    }`}
                  >
                    Platform Audit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuditSource("partner_activity");
                      setAuditEvent("all");
                    }}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                      auditSource === "partner_activity"
                        ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#141006]"
                        : "text-stone-600 dark:text-emerald-200/70"
                    }`}
                  >
                    Seller Activity
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAuditPrivacyPreset((v) => !v);
                    setAuditEvent("all");
                  }}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    auditPrivacyPreset
                      ? "border-[#064531] bg-[#064531] text-white dark:border-[#f4bd45] dark:bg-[#f4bd45] dark:text-[#141006]"
                      : "border-stone-200 text-[#064531] hover:bg-stone-50 dark:border-emerald-800 dark:text-[#f4bd45]"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Privacy &amp; Security Only
                </button>
                <button
                  type="button"
                  onClick={() => void loadAuditLogs()}
                  disabled={auditLoading}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-[#064531] hover:bg-stone-50 dark:border-emerald-800 dark:text-[#f4bd45]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? "animate-spin" : ""}`} />
                  Refresh Logs
                </button>
              </div>
            </div>

          {/* Audit Filters */}
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <select
              value={auditRole}
              onChange={(e) => setAuditRole(e.target.value)}
              aria-label="Filter by actor role"
              className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="business_partner">Business Partner</option>
              <option value="system">System</option>
            </select>

            <select
              value={auditEvent}
              onChange={(e) => setAuditEvent(e.target.value)}
              aria-label="Filter by event type"
              className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
            >
              <option value="all">All Event Types</option>
              {auditEventTypes.map((evType) => (
                <option key={evType} value={evType}>
                  {evType}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={auditFrom}
              onChange={(e) => setAuditFrom(e.target.value)}
              aria-label="From date"
              className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
            />

            <input
              type="date"
              value={auditTo}
              onChange={(e) => setAuditTo(e.target.value)}
              aria-label="To date"
              className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
            />

            <input
              type="search"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              placeholder="Search route, email, event..."
              className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs dark:border-emerald-900/70 dark:bg-[#081711] dark:text-[#fff3dc]"
            />
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] font-semibold text-stone-500 dark:border-emerald-900/60 dark:text-emerald-200/65">
                  <th className="py-2.5 pr-4">Timestamp</th>
                  <th className="py-2.5 pr-4">Event</th>
                  <th className="py-2.5 pr-4">Actor</th>
                  <th className="py-2.5 pr-4">Route</th>
                  <th className="py-2.5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-emerald-900/40">
                {auditRows.map((row) => (
                  <tr key={row.id} className="hover:bg-stone-50/70 dark:hover:bg-white/[0.02]">
                    <td className="tabular-nums whitespace-nowrap py-2.5 pr-4 text-stone-500">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-[11px] font-semibold text-[#064531] dark:text-[#f4bd45]">
                      {row.event_type}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="font-medium">{row.actor_email || row.user_id?.slice(0, 8) || "System"}</span>
                      <span className="ml-1.5 text-[11px] text-stone-400">({row.actor_role})</span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-[11px] text-stone-500">
                      {row.route || "—"}
                    </td>
                    <td className="py-2.5 text-stone-600 dark:text-emerald-100/75">
                      {row.summary || "Recorded"}
                    </td>
                  </tr>
                ))}
                {!auditLoading && auditRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-stone-500">
                      No audit events match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </section>
        </>
      )}
    </main>
  );
}
