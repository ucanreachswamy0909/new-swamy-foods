import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205" || String(error.message || "").toLowerCase().includes("does not exist");
}

export type UnifiedAdminAlertItem = {
  id: string;
  source: "persisted" | "live_queue";
  category: string;
  severity: "info" | "warning" | "critical" | "success";
  title: string;
  message: string;
  action_url: string;
  is_read: boolean;
  created_at: string;
};

/**
 * GET /api/admin/notifications
 * Unified Admin Notification Center:
 * Combines persisted `sf_admin_notifications` with real-time database operational queues
 * (pending partner apps, pending KYC doc verification, pending partner products,
 * pending price reviews, payment/refund failures, shipping exceptions, settlement queues).
 * Zero mock/fake alerts — every count reflects real database state.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  const [
    persistedRes,
    partnersRes,
    docsRes,
    productsRes,
    priceSubsRes,
    ordersRes,
    refundsRes,
    subordersRes,
    settlementsRes,
  ] = await Promise.all([
    supabaseAdmin
      .from("sf_admin_notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(60),
    supabaseAdmin
      .from("sf_partners")
      .select("id, status, business_name, created_at")
      .in("status", ["pending_approval", "application_submitted", "documents_under_review", "correction_required"])
      .limit(100),
    supabaseAdmin
      .from("sf_partner_documents")
      .select("id, verification_status, document_type, updated_at")
      .in("verification_status", ["uploaded", "under_review"])
      .limit(100),
    supabaseAdmin
      .from("products")
      .select("id, name, approval_status, created_at")
      .eq("approval_status", "pending_approval")
      .is("deleted_at", null)
      .limit(100),
    supabaseAdmin
      .from("sf_seller_price_submissions")
      .select("id, status, updated_at")
      .in("status", ["submitted", "under_review"])
      .limit(100),
    supabaseAdmin
      .from("orders")
      .select("id, payment_status, order_status, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("sf_refunds")
      .select("id, status, created_at")
      .in("status", ["failed", "retry_pending", "pending", "initiated"])
      .limit(100),
    supabaseAdmin
      .from("sf_seller_suborders")
      .select("id, acceptance_status, fulfillment_status, created_at")
      .eq("acceptance_status", "pending_acceptance")
      .limit(100),
    supabaseAdmin
      .from("sf_partner_settlements")
      .select("id, status, created_at")
      .in("status", ["pending_approval", "draft", "on_hold"])
      .limit(100),
  ]);

  const migrationPending = isMissingRelationError(persistedRes.error);
  const persistedRows: UnifiedAdminAlertItem[] =
    !persistedRes.error && Array.isArray(persistedRes.data)
      ? persistedRes.data.map((row) => ({
          id: String(row.id),
          source: "persisted",
          category: String(row.category || "system"),
          severity: (["info", "warning", "critical", "success"].includes(String(row.severity))
            ? String(row.severity)
            : "info") as "info" | "warning" | "critical" | "success",
          title: String(row.title || "Notification"),
          message: String(row.message || ""),
          action_url: String(row.action_url || "/admin"),
          is_read: row.is_read === true,
          created_at: String(row.created_at || new Date().toISOString()),
        }))
      : [];

  const nowIso = new Date().toISOString();
  const pendingPartners = !partnersRes.error && Array.isArray(partnersRes.data) ? partnersRes.data : [];
  const pendingDocs = !docsRes.error && Array.isArray(docsRes.data) ? docsRes.data : [];
  const pendingProducts = !productsRes.error && Array.isArray(productsRes.data) ? productsRes.data : [];
  const pendingPrices = !priceSubsRes.error && Array.isArray(priceSubsRes.data) ? priceSubsRes.data : [];
  const recentOrders = !ordersRes.error && Array.isArray(ordersRes.data) ? ordersRes.data : [];
  const openRefunds = !refundsRes.error && Array.isArray(refundsRes.data) ? refundsRes.data : [];
  const pendingSuborders = !subordersRes.error && Array.isArray(subordersRes.data) ? subordersRes.data : [];
  const pendingSettlements = !settlementsRes.error && Array.isArray(settlementsRes.data) ? settlementsRes.data : [];

  const failedPayments = recentOrders.filter(
    (o) => String(o.payment_status || "").toLowerCase() === "failed"
  );
  const unshippedPaid = recentOrders.filter(
    (o) =>
      String(o.payment_status || "").toLowerCase() === "paid" &&
      ["confirmed", "pending", "processing"].includes(String(o.order_status || "").toLowerCase())
  );

  const liveQueues: UnifiedAdminAlertItem[] = [];

  if (pendingPartners.length > 0) {
    liveQueues.push({
      id: "live:pending_partners",
      source: "live_queue",
      category: "partner_application",
      severity: "warning",
      title: `${pendingPartners.length} Partner Application${pendingPartners.length > 1 ? "s" : ""} Awaiting Review`,
      message: "Review business details, verify private KYC documents, and approve or request corrections.",
      action_url: "/admin/partners",
      is_read: false,
      created_at: String(pendingPartners[0]?.created_at || nowIso),
    });
  }

  if (pendingDocs.length > 0) {
    liveQueues.push({
      id: "live:pending_kyc_docs",
      source: "live_queue",
      category: "document_verification",
      severity: "warning",
      title: `${pendingDocs.length} Partner KYC Document${pendingDocs.length > 1 ? "s" : ""} Pending Verification`,
      message: "Inspect uploaded Aadhaar, PAN, and Business Licences via secure 60-second signed previews.",
      action_url: "/admin/partners",
      is_read: false,
      created_at: String(pendingDocs[0]?.updated_at || nowIso),
    });
  }

  if (pendingProducts.length > 0) {
    liveQueues.push({
      id: "live:pending_products",
      source: "live_queue",
      category: "product_approval",
      severity: "info",
      title: `${pendingProducts.length} Partner Product${pendingProducts.length > 1 ? "s" : ""} Pending Approval`,
      message: "Approve or reject newly submitted partner catalog listings before storefront launch.",
      action_url: "/admin/partners",
      is_read: false,
      created_at: String(pendingProducts[0]?.created_at || nowIso),
    });
  }

  if (pendingPrices.length > 0) {
    liveQueues.push({
      id: "live:pending_price_reviews",
      source: "live_queue",
      category: "product_approval",
      severity: "info",
      title: `${pendingPrices.length} Seller Price Review${pendingPrices.length > 1 ? "s" : ""} Open`,
      message: "Review seller price submissions and check platform margin & minimum payout protection.",
      action_url: "/admin/pricing",
      is_read: false,
      created_at: String(pendingPrices[0]?.updated_at || nowIso),
    });
  }

  if (pendingSuborders.length > 0) {
    liveQueues.push({
      id: "live:pending_seller_acceptance",
      source: "live_queue",
      category: "seller_acceptance",
      severity: "warning",
      title: `${pendingSuborders.length} Seller Order${pendingSuborders.length > 1 ? "s" : ""} Awaiting Acceptance`,
      message: "Monitor seller acceptance SLA timers to prevent fulfillment delays.",
      action_url: "/admin/orders",
      is_read: false,
      created_at: String(pendingSuborders[0]?.created_at || nowIso),
    });
  }

  if (unshippedPaid.length > 0) {
    liveQueues.push({
      id: "live:unshipped_paid_orders",
      source: "live_queue",
      category: "new_order",
      severity: "info",
      title: `${unshippedPaid.length} Paid Order${unshippedPaid.length > 1 ? "s" : ""} Awaiting Dispatch`,
      message: "Confirm fulfillment and generate courier shipments for confirmed paid orders.",
      action_url: "/admin/orders",
      is_read: false,
      created_at: String(unshippedPaid[0]?.created_at || nowIso),
    });
  }

  if (openRefunds.length > 0) {
    const failedRefundCount = openRefunds.filter(
      (r) => String(r.status || "").toLowerCase() === "failed"
    ).length;
    liveQueues.push({
      id: "live:open_refunds",
      source: "live_queue",
      category: "refund_update",
      severity: failedRefundCount > 0 ? "critical" : "warning",
      title: `${openRefunds.length} Open Refund${openRefunds.length > 1 ? "s" : ""}${failedRefundCount > 0 ? ` (${failedRefundCount} Failed)` : ""}`,
      message: "Track refund execution status or retry failed Razorpay refunds safely.",
      action_url: "/admin/refunds",
      is_read: false,
      created_at: String(openRefunds[0]?.created_at || nowIso),
    });
  }

  if (failedPayments.length > 0) {
    liveQueues.push({
      id: "live:failed_payments",
      source: "live_queue",
      category: "payment_failure",
      severity: "critical",
      title: `${failedPayments.length} Failed Payment Attempt${failedPayments.length > 1 ? "s" : ""} Detected`,
      message: "Inspect recent payment failures in Order Management for reconciliation.",
      action_url: "/admin/orders",
      is_read: false,
      created_at: String(failedPayments[0]?.created_at || nowIso),
    });
  }

  if (pendingSettlements.length > 0) {
    liveQueues.push({
      id: "live:pending_settlements",
      source: "live_queue",
      category: "settlement_request",
      severity: "info",
      title: `${pendingSettlements.length} Partner Settlement${pendingSettlements.length > 1 ? "s" : ""} Pending`,
      message: "Review verified delivered sales and release settlements manually.",
      action_url: "/admin/partners",
      is_read: false,
      created_at: String(pendingSettlements[0]?.created_at || nowIso),
    });
  }

  const unreadPersisted = persistedRows.filter((n) => !n.is_read).length;

  return NextResponse.json(
    {
      success: true,
      unreadCount: unreadPersisted + liveQueues.length,
      counts: {
        pendingPartners: pendingPartners.length,
        pendingKycDocuments: pendingDocs.length,
        pendingProducts: pendingProducts.length,
        pendingPriceReviews: pendingPrices.length,
        pendingSellerAcceptance: pendingSuborders.length,
        unshippedPaidOrders: unshippedPaid.length,
        openRefunds: openRefunds.length,
        failedPayments: failedPayments.length,
        pendingSettlements: pendingSettlements.length,
        unreadPersisted,
      },
      liveQueues,
      notifications: persistedRows,
      migrationPending,
    },
    { headers: NO_STORE }
  );
}

/**
 * PATCH /api/admin/notifications
 * Marks persisted Admin notifications as read (single or `mark_all: true`).
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const nowIso = new Date().toISOString();

  if (body?.mark_all === true) {
    const { error } = await supabaseAdmin
      .from("sf_admin_notifications")
      .update({ is_read: true, read_by: auth.user.id, read_at: nowIso })
      .eq("is_read", false);

    if (error && !isMissingRelationError(error)) {
      return NextResponse.json(
        { success: false, error: "Unable to mark notifications read." },
        { status: 500, headers: NO_STORE }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  }

  const id = String(body?.id || "").trim();
  if (!id || id.startsWith("live:")) {
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  }

  await supabaseAdmin
    .from("sf_admin_notifications")
    .update({ is_read: true, read_by: auth.user.id, read_at: nowIso })
    .eq("id", id);

  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
