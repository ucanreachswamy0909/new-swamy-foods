import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { sanitizeAuditDetails } from "@/lib/partner-kyc";
import {
  buildMarketplaceFinancialReport,
  type MarketplaceFinancialReportInputSettlement,
  type MarketplaceFinancialReportInputSuborder,
} from "@/lib/marketplace-commission";
import { getNotificationProviderStatus } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

type SchemaProbeStatus =
  | "installed"
  | "missing"
  | "column_mismatch"
  | "permission_error"
  | "connection_failure"
  | "query_error";

function getSafeSupabaseHost(): string | null {
  const raw = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  if (!raw) return null;
  try {
    return new URL(raw).host || null;
  } catch {
    return null;
  }
}

function getSafeSupabaseProjectRef(host: string | null): string | null {
  if (!host) return null;
  const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
  return match ? match[1] : null;
}

function classifySchemaProbeError(
  error: { code?: string; message?: string } | null | undefined,
  kind: "table" | "column"
): { status: SchemaProbeStatus; code: string | null; message: string | null } {
  if (!error) {
    return { status: "installed", code: null, message: null };
  }
  const code = String(error.code || "").trim().toUpperCase() || null;
  const msg = String(error.message || "Query error").trim();
  const lower = msg.toLowerCase();

  if (
    code === "42501" ||
    lower.includes("permission denied") ||
    lower.includes("row-level security")
  ) {
    return { status: "permission_error", code, message: msg };
  }

  if (
    (code && (code.startsWith("08") || code === "PGRST000")) ||
    lower.includes("fetch failed") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("network") ||
    lower.includes("connection") ||
    lower.includes("supabase admin environment variables are not configured")
  ) {
    return { status: "connection_failure", code, message: msg };
  }

  if (
    code === "42703" ||
    code === "PGRST204" ||
    /column\s+["'`]?[a-z0-9_."'`]+\s+does not exist/i.test(msg) ||
    /could not find the ['"`]?[a-z0-9_]+['"`]? column/i.test(msg)
  ) {
    return {
      status: kind === "column" ? "missing" : "column_mismatch",
      code,
      message: msg,
    };
  }

  if (
    code === "42P01" ||
    code === "PGRST205" ||
    /relation\s+["'`]?[a-z0-9_."'`]+\s+does not exist/i.test(msg) ||
    lower.includes("could not find the table")
  ) {
    return { status: "missing", code, message: msg };
  }

  return { status: "query_error", code, message: msg };
}

export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const auth = await requireAdmin(request);

    if (!auth.user) {
      return NextResponse.json(
        {
          success: false,
          error: auth.error || "Admin permission required",
        },
        { status: auth.status, headers: NO_STORE }
      );
    }

    const now = new Date();
    const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const [
      eventsRes,
      productEventsRes,
      profilesRes,
      ordersRes,
      partnersRes,
      productsRes,
      categoriesRes,
      subordersRes,
      settlementsRes,
      refundsRes,
      couponsRes,
      priceSubsRes,
      partnerDocsRes,
      shipmentsRes,
      referralsRes,
      rewardLedgerRes,
      partnerAlertsRes,
      notifLogsRes,
      pushSubsRes,
      ordersShippingDetailsProbeRes,
    ] = await Promise.all([
      supabaseAdmin
        .from("sf_audit_events")
        .select(
          "id,user_id,event_type,route,ip_address,user_agent,city,region,country,latitude,longitude,location_consent,created_at,details"
        )
        .gte("created_at", since30d)
        .order("created_at", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("sf_product_events")
        .select(
          "id,user_id,event_type,product_id,product_name,search_term,route,created_at"
        )
        .gte("created_at", since30d)
        .order("created_at", { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from("sf_profiles")
        .select("user_id,full_name,role,business_name,is_active,created_at")
        .order("created_at", { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from("orders")
        .select(
          "id,total_amount,discount_amount,coupon_code,order_status,payment_status,customer_name,items,created_at"
        )
        .order("created_at", { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from("sf_partners")
        .select("id,user_id,business_name,owner_name,status,state,district,created_at")
        .order("created_at", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("products")
        .select("id,name,price,stock,category,is_active,approval_status,owner_id,deleted_at")
        .is("deleted_at", null)
        .limit(1000),
      supabaseAdmin
        .from("categories")
        .select("id,name,slug,is_active")
        .limit(200),
      supabaseAdmin
        .from("sf_seller_suborders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from("sf_partner_settlements")
        .select("id,partner_user_id,status,net_payable,created_at")
        .limit(500),
      supabaseAdmin
        .from("sf_refunds")
        .select("id,order_id,amount_rupees,status,created_at")
        .limit(500),
      supabaseAdmin
        .from("sf_coupons")
        .select("id,code,is_active,usage_count")
        .limit(200),
      supabaseAdmin
        .from("sf_seller_price_submissions")
        .select("id,status")
        .in("status", ["submitted", "under_review"])
        .limit(200),
      supabaseAdmin
        .from("sf_partner_documents")
        .select("id,verification_status")
        .in("verification_status", ["uploaded", "under_review"])
        .limit(300),
      supabaseAdmin
        .from("sf_shipments")
        .select("id,status,current_tracking_status")
        .limit(500),
      supabaseAdmin
        .from("sf_referrals")
        .select("id,status,reward_amount_paise,created_at")
        .limit(500),
      supabaseAdmin
        .from("sf_reward_ledger")
        .select("id,entry_type,status,amount_rupees,amount_paise")
        .limit(500),
      supabaseAdmin
        .from("sf_partner_order_alerts")
        .select("id,alert_type,status,created_at")
        .order("created_at", { ascending: false })
        .limit(300),
      supabaseAdmin
        .from("sf_notification_events")
        .select("id,channel,status,created_at")
        .order("created_at", { ascending: false })
        .limit(300),
      supabaseAdmin
        .from("sf_push_subscriptions")
        .select("id,is_active")
        .eq("is_active", true)
        .limit(300),
      supabaseAdmin
        .from("orders")
        .select("shipping_details")
        .limit(1),
    ]);

    // Core 4 legacy tables must succeed; classify wrong-project vs connection vs permission failure honestly
    const coreChecks = [
      { table: "sf_audit_events", error: eventsRes.error },
      { table: "sf_product_events", error: productEventsRes.error },
      { table: "sf_profiles", error: profilesRes.error },
      { table: "orders", error: ordersRes.error },
    ];
    const coreErrors = coreChecks.filter((c) => Boolean(c.error));

    if (coreErrors.length > 0) {
      const supabaseHost = getSafeSupabaseHost();
      const projectRef = getSafeSupabaseProjectRef(supabaseHost);
      const classifiedCore = coreErrors.map((c) => ({
        table: c.table,
        ...classifySchemaProbeError(c.error, "table"),
      }));
      const hasMissingCoreTable = classifiedCore.some((c) => c.status === "missing");
      const hasConnectionFailure =
        !isSupabaseAdminConfigured ||
        classifiedCore.some((c) => c.status === "connection_failure");
      const hasPermissionFailure = classifiedCore.some((c) => c.status === "permission_error");

      const diagnosticType = hasConnectionFailure
        ? "connection_failure"
        : hasMissingCoreTable
          ? "wrong_supabase_project"
          : hasPermissionFailure
            ? "permission_denied"
            : "core_query_error";

      const friendlyError =
        diagnosticType === "connection_failure"
          ? "Database connection failed. Verify Supabase network connectivity and server credentials."
          : diagnosticType === "wrong_supabase_project"
            ? `Core Swamy Foods tables (${classifiedCore.filter((c) => c.status === "missing").map((c) => c.table).join(", ")}) were not found on ${supabaseHost || "the configured database"} — verify NEXT_PUBLIC_SUPABASE_URL points to the correct production Supabase project.`
            : diagnosticType === "permission_denied"
              ? "Database permission denied on core tables. Verify SUPABASE_SERVICE_ROLE_KEY and table grants."
              : "Admin authentication succeeded, but a core analytics query failed.";

      console.error(
        "[ADMIN ANALYTICS] Core database query errors:",
        classifiedCore.map((e) => ({ table: e.table, status: e.status, code: e.code }))
      );
      return NextResponse.json(
        {
          success: false,
          diagnosticType,
          error: friendlyError,
          databaseTarget: {
            supabaseHost,
            projectRef,
            serviceRoleConfigured: isSupabaseAdminConfigured,
            checkedAt: now.toISOString(),
          },
        },
        { status: 503, headers: NO_STORE }
      );
    }

    const events = (eventsRes.data ?? []).map((ev) => ({
      ...ev,
      details: sanitizeAuditDetails(ev.details || {}),
    }));
    const productEvents = productEventsRes.data ?? [];
    const profiles = profilesRes.data ?? [];
    const orders = (ordersRes.data ?? []) as Array<Record<string, unknown>>;
    const partners =
      !partnersRes.error && Array.isArray(partnersRes.data)
        ? (partnersRes.data as Array<Record<string, unknown>>)
        : [];
    const products =
      !productsRes.error && Array.isArray(productsRes.data)
        ? (productsRes.data as Array<Record<string, unknown>>)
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
    const refunds =
      !refundsRes.error && Array.isArray(refundsRes.data)
        ? (refundsRes.data as Array<Record<string, unknown>>)
        : [];
    const coupons =
      !couponsRes.error && Array.isArray(couponsRes.data)
        ? (couponsRes.data as Array<Record<string, unknown>>)
        : [];
    const pendingPriceReviews =
      !priceSubsRes.error && Array.isArray(priceSubsRes.data) ? priceSubsRes.data.length : 0;
    const pendingKycDocuments =
      !partnerDocsRes.error && Array.isArray(partnerDocsRes.data) ? partnerDocsRes.data.length : 0;

    // Honest diagnostics for required marketplace schema (distinguish missing tables vs
    // missing columns like orders.shipping_details vs RLS/permission errors vs query failures)
    const schemaProbes: Array<{
      object: string;
      kind: "table" | "column";
      error: { code?: string; message?: string } | null;
    }> = [
      { object: "sf_partners", kind: "table", error: partnersRes.error },
      { object: "sf_seller_suborders", kind: "table", error: subordersRes.error },
      { object: "sf_partner_settlements", kind: "table", error: settlementsRes.error },
      { object: "sf_refunds", kind: "table", error: refundsRes.error },
      { object: "sf_seller_price_submissions", kind: "table", error: priceSubsRes.error },
      { object: "sf_partner_documents", kind: "table", error: partnerDocsRes.error },
      { object: "sf_shipments", kind: "table", error: shipmentsRes.error },
      { object: "sf_referrals", kind: "table", error: referralsRes.error },
      { object: "sf_reward_ledger", kind: "table", error: rewardLedgerRes.error },
      { object: "sf_partner_order_alerts", kind: "table", error: partnerAlertsRes.error },
      { object: "sf_notification_events", kind: "table", error: notifLogsRes.error },
      { object: "sf_push_subscriptions", kind: "table", error: pushSubsRes.error },
      {
        object: "orders.shipping_details",
        kind: "column",
        error: ordersShippingDetailsProbeRes.error,
      },
    ];

    const missingTables: string[] = [];
    const missingColumns: string[] = [];
    const permissionErrors: Array<{ object: string; code: string | null; message: string }> = [];
    const connectionErrors: Array<{ object: string; code: string | null; message: string }> = [];
    const queryErrors: Array<{ table: string; code?: string | null; message: string }> = [];
    const tableChecks: Array<{
      object: string;
      kind: "table" | "column";
      status: SchemaProbeStatus;
      code: string | null;
      detail: string | null;
    }> = [];

    for (const probe of schemaProbes) {
      const classified = classifySchemaProbeError(probe.error, probe.kind);
      tableChecks.push({
        object: probe.object,
        kind: probe.kind,
        status: classified.status,
        code: classified.code,
        detail: classified.message,
      });

      if (classified.status === "installed") continue;

      if (classified.status === "missing") {
        if (probe.kind === "table") {
          missingTables.push(probe.object);
        } else {
          missingColumns.push(probe.object);
        }
      } else if (classified.status === "column_mismatch") {
        missingColumns.push(probe.object);
      } else if (classified.status === "permission_error") {
        permissionErrors.push({
          object: probe.object,
          code: classified.code,
          message: classified.message || "Permission denied",
        });
      } else if (classified.status === "connection_failure") {
        connectionErrors.push({
          object: probe.object,
          code: classified.code,
          message: classified.message || "Database connection failed",
        });
      } else {
        queryErrors.push({
          table: probe.object,
          code: classified.code,
          message: classified.message || "Query error",
        });
      }
    }

    const supabaseHost = getSafeSupabaseHost();
    const projectRef = getSafeSupabaseProjectRef(supabaseHost);
    const expectedProjectRef =
      String(process.env.EXPECTED_SUPABASE_PROJECT_REF || "").trim() || null;
    const wrongProjectMismatch = Boolean(
      expectedProjectRef &&
        projectRef &&
        expectedProjectRef.toLowerCase() !== projectRef.toLowerCase()
    );

    const databaseTarget = {
      supabaseHost,
      projectRef,
      expectedProjectRef,
      wrongProjectMismatch,
      serviceRoleConfigured: isSupabaseAdminConfigured,
      siteUrlConfigured: Boolean(String(process.env.NEXT_PUBLIC_SITE_URL || "").trim()),
      invoiceSecretConfigured: Boolean(String(process.env.INVOICE_SECRET || "").trim()),
      checkedAt: now.toISOString(),
    };

    const allRequiredSchemaReady =
      missingTables.length === 0 &&
      missingColumns.length === 0 &&
      permissionErrors.length === 0 &&
      connectionErrors.length === 0 &&
      queryErrors.length === 0 &&
      !wrongProjectMismatch;

    // -------------------------------------------------------------------------
    // Compute Real DB-Backed 20 KPIs & Enterprise Command Center Aggregations
    // -------------------------------------------------------------------------
    let todaySales = 0;
    let monthlySales = 0;
    let totalRevenue = 0;
    let pendingOrders = 0;
    let shippedOrders = 0;
    let deliveredOrders = 0;
    let cancelledOrders = 0;
    let couponUsageOrders = 0;
    let couponDiscountTotal = 0;
    let failedPaymentCount = 0;

    const productSalesMap = new Map<
      string,
      { name: string; category: string; units: number; revenue: number; views: number }
    >();
    const categoryPerfMap = new Map<
      string,
      { category: string; revenue: number; units: number; products: number }
    >();

    // Seed category counts from products table
    const productCategoryLookup = new Map<string, string>();
    for (const p of products) {
      const cat = String(p.category || "Uncategorized");
      productCategoryLookup.set(String(p.id), cat);
      const entry = categoryPerfMap.get(cat) || { category: cat, revenue: 0, units: 0, products: 0 };
      entry.products += 1;
      categoryPerfMap.set(cat, entry);
    }

    // 14-day Trend Buckets
    const trendDays = Array.from({ length: 14 }, (_, idx) => {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - (13 - idx));
      return {
        key: d.toDateString(),
        label: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        sales: 0,
        orders: 0,
      };
    });
    const trendDayMap = new Map(trendDays.map((d) => [d.key, d]));

    for (const order of orders) {
      const amt = Number(order.total_amount || 0);
      const paymentStatus = String(order.payment_status || "").toLowerCase();
      const orderStatus = String(order.order_status || "").toLowerCase();
      const createdAtMs = new Date(String(order.created_at || "")).getTime();
      const isPaid = paymentStatus === "paid" || paymentStatus === "captured";
      const isCancelled = orderStatus.includes("cancel");

      if (paymentStatus === "failed") failedPaymentCount += 1;

      if (isCancelled) {
        cancelledOrders += 1;
      } else if (orderStatus === "delivered") {
        deliveredOrders += 1;
      } else if (orderStatus === "shipped" || orderStatus === "out_for_delivery") {
        shippedOrders += 1;
      } else {
        pendingOrders += 1;
      }

      const dayBucket = trendDayMap.get(new Date(createdAtMs).toDateString());
      if (dayBucket) {
        dayBucket.orders += 1;
        if (isPaid && !isCancelled) dayBucket.sales = round2(dayBucket.sales + amt);
      }

      if (order.coupon_code && String(order.coupon_code).trim()) {
        couponUsageOrders += 1;
        couponDiscountTotal += Number(order.discount_amount || 0);
      }

      if (isPaid && !isCancelled) {
        totalRevenue += amt;
        if (createdAtMs >= startOfToday) todaySales += amt;
        if (createdAtMs >= startOfMonth) monthlySales += amt;

        const items = Array.isArray(order.items) ? order.items : [];
        for (const rawItem of items) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const item = rawItem as Record<string, unknown>;
          const pid = String(item.product_id || item.id || item.name || "item");
          const pname = String(item.name || "Product");
          const qty = Math.max(1, Number(item.quantity || 1));
          const lineRev = Number(item.subtotal ?? Number(item.price || 0) * qty);
          const cat =
            String(item.category || "") || productCategoryLookup.get(pid) || "Madugula Halwa";

          const pAgg = productSalesMap.get(pid) || {
            name: pname,
            category: cat,
            units: 0,
            revenue: 0,
            views: 0,
          };
          pAgg.units += qty;
          pAgg.revenue = round2(pAgg.revenue + lineRev);
          productSalesMap.set(pid, pAgg);

          const cAgg = categoryPerfMap.get(cat) || {
            category: cat,
            revenue: 0,
            units: 0,
            products: 0,
          };
          cAgg.revenue = round2(cAgg.revenue + lineRev);
          cAgg.units += qty;
          categoryPerfMap.set(cat, cAgg);
        }
      }
    }

    for (const ev of productEvents) {
      if (ev.event_type !== "view") continue;
      const pid = String(ev.product_id || ev.product_name || "");
      if (!pid) continue;
      const existing = productSalesMap.get(pid);
      if (existing) {
        existing.views += 1;
      } else {
        productSalesMap.set(pid, {
          name: ev.product_name || pid,
          category: productCategoryLookup.get(pid) || "Catalog",
          units: 0,
          revenue: 0,
          views: 1,
        });
      }
    }

    // Customers & Business Partners
    const totalCustomers = profiles.filter((p) =>
      ["retail", "customer"].includes(String(p.role || "").toLowerCase())
    ).length;

    const pendingPartnerStatuses = new Set([
      "pending_approval",
      "application_submitted",
      "documents_under_review",
      "correction_required",
    ]);
    const totalBusinessPartners = partners.length;
    const pendingPartnerApprovals = partners.filter((p) =>
      pendingPartnerStatuses.has(String(p.status || "").toLowerCase())
    ).length;
    const approvedPartners = partners.filter(
      (p) => String(p.status || "").toLowerCase() === "approved"
    ).length;
    const suspendedPartners = partners.filter(
      (p) => String(p.status || "").toLowerCase() === "suspended"
    ).length;

    // Products
    const pendingProductApprovals = products.filter(
      (p) => String(p.approval_status || "").toLowerCase() === "pending_approval"
    ).length;
    const activeProducts = products.filter(
      (p) =>
        p.is_active !== false &&
        String(p.approval_status || "approved").toLowerCase() === "approved" &&
        Number(p.stock ?? 0) > 0
    ).length;
    const outOfStockProducts = products.filter((p) => Number(p.stock ?? 0) <= 0).length;

    // Marketplace Commissions, Seller Payables, Escalated Orders & Top Business Partners
    let grossPlatformCommission = 0;
    let totalSellerPayables = 0;
    let pendingSellerAcceptance = 0;
    let escalatedOrdersCount = 0;
    let rejectedSubordersCount = 0;
    const escalatedSuborders: Array<{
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
    }> = [];

    const partnerPerfMap = new Map<
      string,
      {
        seller_user_id: string;
        business_name: string;
        orders: number;
        gross_sales: number;
        commission: number;
        net_payable: number;
      }
    >();

    for (const sub of suborders) {
      const st = String(sub.fulfillment_status || "").toLowerCase();
      const acc = String(sub.acceptance_status || "").toLowerCase();
      const paySt = String(sub.payment_status || "").toLowerCase();
      if (acc === "pending_acceptance") {
        pendingSellerAcceptance += 1;
      }
      if (acc === "escalated" || sub.admin_attention_required === true) {
        escalatedOrdersCount += 1;
      }
      if (acc === "rejected" || st === "rejected") {
        rejectedSubordersCount += 1;
      }
      if (
        acc === "escalated" ||
        acc === "rejected" ||
        st === "rejected" ||
        sub.admin_attention_required === true
      ) {
        if (escalatedSuborders.length < 15) {
          escalatedSuborders.push({
            id: String(sub.id),
            order_id: String(sub.order_id || ""),
            seller_name: String(sub.seller_name || "Business Partner"),
            acceptance_status: acc || "escalated",
            fulfillment_status: st || "pending_acceptance",
            subtotal_amount: Number(sub.subtotal_amount || 0),
            escalated_to_admin_at: sub.escalated_to_admin_at
              ? String(sub.escalated_to_admin_at)
              : null,
            rejection_reason: sub.rejection_reason ? String(sub.rejection_reason) : null,
            admin_resolution_status: sub.admin_resolution_status
              ? String(sub.admin_resolution_status)
              : null,
            created_at: String(sub.created_at || ""),
          });
        }
      }
      if (st === "cancelled" || st === "rejected") continue;
      if (!["paid", "captured"].includes(paySt)) continue;

      const gross = Number(sub.subtotal_amount || 0);
      const comm =
        sub.pricing_model === "admin_final_price"
          ? Number(sub.platform_margin_amount || 0)
          : Number(sub.commission_amount || 0);
      const payable = Number(sub.net_seller_payable || 0);

      grossPlatformCommission += comm;
      totalSellerPayables += payable;

      const uid = String(sub.seller_user_id || "");
      if (uid) {
        const curr = partnerPerfMap.get(uid) || {
          seller_user_id: uid,
          business_name: String(sub.seller_name || "Business Partner"),
          orders: 0,
          gross_sales: 0,
          commission: 0,
          net_payable: 0,
        };
        curr.orders += 1;
        curr.gross_sales = round2(curr.gross_sales + gross);
        curr.commission = round2(curr.commission + comm);
        curr.net_payable = round2(curr.net_payable + payable);
        partnerPerfMap.set(uid, curr);
      }
    }

    // Authoritative Platform Contribution & Financial Separation (NEVER labeled Net Profit)
    const financialContribution = buildMarketplaceFinancialReport({
      suborders: suborders.map((s) => ({
        subtotal_amount: Number(s.subtotal_amount || 0),
        allocated_shipping_amount: Number(s.allocated_shipping_amount || 0),
        seller_funded_discount: Number(s.seller_funded_discount || 0),
        platform_funded_discount: Number(s.platform_funded_discount || 0),
        commission_amount: Number(s.commission_amount || 0),
        platform_margin_amount: Number(s.platform_margin_amount || 0),
        net_seller_payable: Number(s.net_seller_payable || 0),
        gateway_fee_amount: Number(s.gateway_fee_amount || 0),
        refund_adjustment_amount: Number(s.refund_adjustment_amount || 0),
        commission_refund_adjustment: Number(s.commission_refund_adjustment || 0),
        pricing_model: s.pricing_model ? String(s.pricing_model) : "commission",
        is_first_party: Boolean(s.is_first_party),
        payment_status: s.payment_status ? String(s.payment_status) : "paid",
        settlement_status: s.settlement_status ? String(s.settlement_status) : "pending",
      })) as MarketplaceFinancialReportInputSuborder[],
      settlements: settlements.map((s) => ({
        status: String(s.status || "pending"),
        net_payable: Number(s.net_payable ?? s.amount ?? 0),
      })) as MarketplaceFinancialReportInputSettlement[],
    });

    // Referral Programme & Store Credit Rewards Metrics (real DB rows; graceful if migration pending)
    const referralRows =
      !referralsRes.error && Array.isArray(referralsRes.data)
        ? (referralsRes.data as Array<Record<string, unknown>>)
        : [];
    const rewardLedgerRows =
      !rewardLedgerRes.error && Array.isArray(rewardLedgerRes.data)
        ? (rewardLedgerRes.data as Array<Record<string, unknown>>)
        : [];
    let referralPendingAmount = 0;
    let referralAvailableAmount = 0;
    let referralRedeemedAmount = 0;
    for (const entry of rewardLedgerRows) {
      const et = String(entry.entry_type || "").toLowerCase();
      const st = String(entry.status || "").toLowerCase();
      const amt = Math.abs(
        Number(
          entry.amount_rupees ??
            (entry.amount_paise !== undefined && entry.amount_paise !== null
              ? Number(entry.amount_paise) / 100
              : 0)
        )
      );
      if (et === "checkout_redemption" || et === "redemption" || et === "redeemed" || st === "redeemed") {
        referralRedeemedAmount += amt;
      } else if (st === "available" || st === "released") {
        referralAvailableAmount += amt;
      } else if (st === "pending") {
        referralPendingAmount += amt;
      }
    }
    const referralMetrics = {
      available: !referralsRes.error,
      totalReferrals: referralRows.length,
      qualifiedReferrals: referralRows.filter((r) =>
        [
          "pending",
          "available",
          "redeemed",
          "pending_reward",
          "reward_available",
          "rewarded",
          "qualified",
        ].includes(String(r.status || "").toLowerCase())
      ).length,
      pendingRewardAmount: round2(referralPendingAmount),
      availableRewardAmount: round2(referralAvailableAmount),
      redeemedRewardAmount: round2(referralRedeemedAmount),
    };

    // Real Notification Health (zero fake metrics; honest provider config state)
    const partnerAlerts =
      !partnerAlertsRes.error && Array.isArray(partnerAlertsRes.data)
        ? (partnerAlertsRes.data as Array<Record<string, unknown>>)
        : [];
    const notifLogs =
      !notifLogsRes.error && Array.isArray(notifLogsRes.data)
        ? (notifLogsRes.data as Array<Record<string, unknown>>)
        : [];
    const activePushSubscriptions =
      !pushSubsRes.error && Array.isArray(pushSubsRes.data) ? pushSubsRes.data.length : 0;
    const channelConfig = getNotificationProviderStatus();
    const notificationHealth = {
      emailConfigured: channelConfig.emailConfigured,
      webPushVapidConfigured: Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
      activePushSubscriptions,
      partnerAlertsTotal: partnerAlerts.length,
      partnerAlertsPending: partnerAlerts.filter((a) =>
        ["pending", "viewed"].includes(String(a.status || "").toLowerCase())
      ).length,
      partnerAlertsEscalated: partnerAlerts.filter(
        (a) => String(a.status || "").toLowerCase() === "escalated"
      ).length,
      emailsSent: notifLogs.filter((l) => String(l.status || "").toLowerCase() === "sent").length,
      emailsFailed: notifLogs.filter((l) => String(l.status || "").toLowerCase() === "failed")
        .length,
      emailsSkippedUnconfigured: notifLogs.filter(
        (l) => String(l.status || "").toLowerCase() === "skipped_unconfigured"
      ).length,
    };

    // Settlements
    let completedSettlementsAmount = 0;
    let completedSettlementsCount = 0;
    let pendingSettlementsAmount = 0;
    let pendingSettlementsCount = 0;
    for (const s of settlements) {
      const st = String(s.status || "").toLowerCase();
      const amt = Number(s.net_payable ?? 0);
      if (st === "paid" || st === "completed" || st === "settled") {
        completedSettlementsAmount += amt;
        completedSettlementsCount += 1;
      } else if (
        st === "pending_approval" ||
        st === "draft" ||
        st === "on_hold" ||
        st === "pending" ||
        st === "requested"
      ) {
        pendingSettlementsAmount += amt;
        pendingSettlementsCount += 1;
      }
    }

    // Refunds & Shipping Exceptions
    let refundsValue = 0;
    let failedRefundsCount = 0;
    let pendingRefundReviews = 0;
    for (const r of refunds) {
      refundsValue += Number(r.amount_rupees ?? 0);
      const rs = String(r.status || "").toLowerCase();
      if (rs === "failed") failedRefundsCount += 1;
      if (rs === "failed" || rs === "pending" || rs === "initiated" || rs === "requested") {
        pendingRefundReviews += 1;
      }
    }

    const shipments =
      !shipmentsRes.error && Array.isArray(shipmentsRes.data)
        ? (shipmentsRes.data as Array<Record<string, unknown>>)
        : [];
    const shippingExceptionsCount = shipments.filter((s) =>
      /fail|exception|rto|ndr|delay|cancelled|stuck/i.test(
        `${String(s.status || "")} ${String(s.current_tracking_status || "")}`
      )
    ).length;

    const totalCouponRedemptions = Math.max(
      couponUsageOrders,
      coupons.reduce((sum, c) => sum + Number(c.usage_count || 0), 0)
    );

    // Security Alerts derived from real sf_audit_events + payment/refund failures
    const securityAlerts = events
      .filter((ev) =>
        /fail|denied|unauthorized|blocked|forbidden|suspend|reject|refund_failed/i.test(
          String(ev.event_type || "")
        )
      )
      .slice(0, 12)
      .map((ev) => ({
        id: String(ev.id),
        event_type: ev.event_type,
        route: ev.route,
        ip_address: ev.ip_address,
        created_at: ev.created_at,
        details: ev.details,
      }));

    // 9 Dedicated Operational Queues (every item links to its exact Admin page)
    const pendingTasks = [
      {
        key: "pending_partners",
        label: "Pending Partner Approvals",
        count: pendingPartnerApprovals,
        href: "/admin/partners",
        severity: pendingPartnerApprovals > 0 ? "warning" : "normal",
      },
      {
        key: "pending_kyc_docs",
        label: "Pending KYC Verification",
        count: pendingKycDocuments,
        href: "/admin/partners",
        severity: pendingKycDocuments > 0 ? "warning" : "normal",
      },
      {
        key: "pending_products",
        label: "Pending Product Approvals",
        count: pendingProductApprovals,
        href: "/admin/partners?tab=products",
        severity: pendingProductApprovals > 0 ? "info" : "normal",
      },
      {
        key: "pending_price_reviews",
        label: "Seller Price Reviews",
        count: pendingPriceReviews,
        href: "/admin/pricing",
        severity: pendingPriceReviews > 0 ? "info" : "normal",
      },
      {
        key: "pending_orders",
        label: "New Orders Awaiting Dispatch",
        count: pendingOrders,
        href: "/admin/orders",
        severity: pendingOrders > 0 ? "info" : "normal",
      },
      {
        key: "pending_seller_acceptance",
        label: "Orders Awaiting Seller Acceptance",
        count: pendingSellerAcceptance,
        href: "/admin/orders",
        severity: pendingSellerAcceptance > 0 ? "warning" : "normal",
      },
      {
        key: "escalated_orders",
        label: "Escalated Orders (Admin Attention)",
        count: escalatedOrdersCount + rejectedSubordersCount,
        href: "/admin/orders",
        severity: escalatedOrdersCount + rejectedSubordersCount > 0 ? "critical" : "normal",
      },
      {
        key: "pending_refunds",
        label: "Pending Refund Reviews",
        count: pendingRefundReviews,
        href: "/admin/refunds",
        severity: failedRefundsCount > 0 ? "critical" : pendingRefundReviews > 0 ? "warning" : "normal",
      },
      {
        key: "pending_settlements",
        label: "Settlement Requests",
        count: pendingSettlementsCount,
        href: "/admin/partners?tab=settlements",
        severity: pendingSettlementsCount > 0 ? "info" : "normal",
      },
      {
        key: "shipping_exceptions",
        label: "Shipping Exceptions",
        count: shippingExceptionsCount,
        href: "/admin/shipping",
        severity: shippingExceptionsCount > 0 ? "critical" : "normal",
      },
    ];

    const otherOrders = Math.max(
      0,
      orders.length - pendingOrders - shippedOrders - deliveredOrders - cancelledOrders
    );

    const orderStatusDistribution = [
      { key: "pending", label: "Pending / Processing", count: pendingOrders, tone: "amber" },
      { key: "shipped", label: "Shipped / In Transit", count: shippedOrders, tone: "sky" },
      { key: "delivered", label: "Delivered", count: deliveredOrders, tone: "emerald" },
      { key: "cancelled", label: "Cancelled / Refunded", count: cancelledOrders, tone: "rose" },
      ...(otherOrders > 0
        ? [{ key: "other", label: "Other Status", count: otherOrders, tone: "stone" }]
        : []),
    ];

    const commandCenter = {
      kpis: {
        todaySales: round2(todaySales),
        monthlySales: round2(monthlySales),
        totalRevenue: round2(totalRevenue),
        totalOrders: orders.length,
        pendingOrders,
        shippedOrders,
        deliveredOrders,
        cancelledOrders,
        totalCustomers,
        totalBusinessPartners,
        pendingPartnerApprovals,
        approvedPartners,
        suspendedPartners,
        pendingProductApprovals,
        activeProducts,
        totalProducts: products.length,
        outOfStockProducts,
        grossPlatformCommission: round2(grossPlatformCommission),
        totalSellerPayables: round2(totalSellerPayables),
        pendingSettlementsAmount: round2(pendingSettlementsAmount),
        pendingSettlementsCount,
        completedSettlementsAmount: round2(completedSettlementsAmount),
        completedSettlementsCount,
        refundCount: refunds.length,
        refundsValue: round2(refundsValue),
        pendingRefundReviews,
        couponUsageCount: totalCouponRedemptions,
        couponDiscountTotal: round2(couponDiscountTotal),
        activeCategoriesCount: categories.filter((c) => c.is_active !== false).length,
        failedPaymentCount,
        pendingKycDocuments,
        pendingPriceReviews,
        ordersAwaitingSellerAcceptance: pendingSellerAcceptance,
        escalatedOrdersCount,
        rejectedSubordersCount,
        shippingExceptionsCount,
        securityAlertsCount: securityAlerts.length,
      },
      financialContribution,
      escalatedSuborders,
      referralMetrics,
      notificationHealth,
      orderStatusDistribution,
      salesTrend14d: trendDays,
      categoryPerformance: Array.from(categoryPerfMap.values())
        .sort((a, b) => b.revenue - a.revenue || b.products - a.products)
        .slice(0, 8),
      topProducts: Array.from(productSalesMap.values())
        .sort((a, b) => b.revenue - a.revenue || b.units - a.units || b.views - a.views)
        .slice(0, 8),
      topBusinessPartners: Array.from(partnerPerfMap.values())
        .sort((a, b) => b.gross_sales - a.gross_sales)
        .slice(0, 6),
      pendingTasks,
      securityAlerts,
      moduleDiagnostics: {
        missingTables,
        missingColumns,
        permissionErrors,
        connectionErrors,
        queryErrors,
        tableChecks,
        databaseTarget,
        allRequiredSchemaReady,
      },
    };

    return NextResponse.json(
      {
        success: true,
        period_days: 30,
        events,
        product_events: productEvents,
        profiles,
        orders: orders.slice(0, 500),
        commandCenter,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error(
      "[ADMIN ANALYTICS] Unexpected server error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error: "Unexpected server error while loading admin command center.",
      },
      { status: 500, headers: NO_STORE }
    );
  }
}
