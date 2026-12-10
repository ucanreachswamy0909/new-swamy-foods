import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import {
  buildMarketplaceFinancialReport,
  type MarketplaceFinancialReportInputSettlement,
  type MarketplaceFinancialReportInputSuborder,
} from "@/lib/marketplace-commission";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function roundMoney(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * GET /api/admin/reports
 * Computes live, evidence-based business reports directly from Supabase tables:
 * daily & monthly sales, product & category breakdown, coupon & offer performance,
 * payment & refund reconciliation, shipping & cancellation metrics, low-stock alerts.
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
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  try {
    const [
      ordersRes,
      productsRes,
      couponsRes,
      offersRes,
      refundsRes,
      profilesRes,
      subordersRes,
      settlementsRes,
    ] = await Promise.all([
      supabaseAdmin
        .from("orders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(2000),
      supabaseAdmin
        .from("products")
        .select("id, name, category, price, stock, is_active, sf_weight_grams")
        .limit(1000),
      supabaseAdmin
        .from("sf_coupons")
        .select("*")
        .order("usage_count", { ascending: false })
        .limit(500),
      supabaseAdmin.from("sf_offers").select("*").limit(200),
      supabaseAdmin
        .from("sf_refunds")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("sf_profiles")
        .select("user_id, full_name, role, is_active, created_at")
        .limit(2000),
      supabaseAdmin
        .from("sf_seller_suborders")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(2000),
      supabaseAdmin
        .from("sf_partner_settlements")
        .select("status, net_payable")
        .limit(1000),
    ]);

    const orders = !ordersRes.error && Array.isArray(ordersRes.data) ? ordersRes.data : [];
    const products =
      !productsRes.error && Array.isArray(productsRes.data) ? productsRes.data : [];
    const coupons =
      !couponsRes.error && Array.isArray(couponsRes.data) ? couponsRes.data : [];
    const offers =
      !offersRes.error && Array.isArray(offersRes.data) ? offersRes.data : [];
    const refunds =
      !refundsRes.error && Array.isArray(refundsRes.data) ? refundsRes.data : [];
    const profiles =
      !profilesRes.error && Array.isArray(profilesRes.data) ? profilesRes.data : [];
    const suborders =
      !subordersRes.error && Array.isArray(subordersRes.data)
        ? (subordersRes.data as Array<Record<string, unknown>>)
        : [];
    const settlements =
      !settlementsRes.error && Array.isArray(settlementsRes.data)
        ? (settlementsRes.data as Array<Record<string, unknown>>)
        : [];

    const marketplaceFinancials = buildMarketplaceFinancialReport({
      suborders: suborders.map(
        (s): MarketplaceFinancialReportInputSuborder => ({
          is_first_party: Boolean(s.is_first_party),
          pricing_model: s.pricing_model ? String(s.pricing_model) : "commission",
          subtotal_amount: Number(s.subtotal_amount || 0),
          seller_funded_discount: Number(s.seller_funded_discount || 0),
          platform_funded_discount: Number(s.platform_funded_discount || 0),
          commission_amount: Number(s.commission_amount || 0),
          platform_margin_amount: Number(s.platform_margin_amount || 0),
          net_seller_payable: Number(s.net_seller_payable || 0),
          allocated_shipping_amount: Number(s.allocated_shipping_amount || 0),
          gateway_fee_amount: Number(s.gateway_fee_amount || 0),
          refund_adjustment_amount: Number(s.refund_adjustment_amount || 0),
          commission_refund_adjustment: Number(s.commission_refund_adjustment || 0),
          payment_status: String(s.payment_status || "paid"),
          fulfillment_status: String(s.fulfillment_status || "confirmed"),
          settlement_status: String(s.settlement_status || "pending"),
        })
      ),
      settlements: settlements.map(
        (st): MarketplaceFinancialReportInputSettlement => ({
          status: String(st.status || "pending"),
          net_payable: Number(st.net_payable || 0),
        })
      ),
    });

    const productCategoryById = new Map<string, string>();
    for (const p of products) {
      productCategoryById.set(
        String(p.id),
        String(p.category || "Madugula Halwa")
      );
    }

    const dailyMap = new Map<
      string,
      { date: string; orders: number; grossSales: number; discounts: number; shipping: number }
    >();
    const monthlyMap = new Map<
      string,
      { month: string; orders: number; grossSales: number; discounts: number; shipping: number }
    >();
    const productSalesMap = new Map<
      string,
      { productId: string; name: string; category: string; units: number; revenue: number; weightGrams: number }
    >();
    const categorySalesMap = new Map<
      string,
      { category: string; units: number; revenue: number }
    >();
    const customerOrderCount = new Map<string, number>();

    let totalPaidRevenue = 0;
    let totalDiscounts = 0;
    let totalShippingCollected = 0;
    let cancelledCount = 0;
    let shippedCount = 0;
    let deliveredCount = 0;
    let paidCount = 0;

    for (const order of orders) {
      const os = String(order.order_status || "").toLowerCase();
      const ps = String(order.payment_status || "").toLowerCase();
      const isCancelled = os === "cancelled" || os === "refunded";
      const isPaid =
        ps === "paid" ||
        ps === "partially_refunded" ||
        ps === "refunded" ||
        ps === "refund_pending";

      if (isCancelled) cancelledCount += 1;
      if (os === "shipped" || os === "out_for_delivery") shippedCount += 1;
      if (os === "delivered") deliveredCount += 1;

      if (order.user_id && isPaid && !isCancelled) {
        const uid = String(order.user_id);
        customerOrderCount.set(uid, (customerOrderCount.get(uid) || 0) + 1);
      }

      if (!isPaid || isCancelled) continue;

      paidCount += 1;
      const total = Number(order.total_amount || 0);
      const disc = Number(order.discount_amount || 0);
      const ship = Number(order.shipping_amount || 0);

      totalPaidRevenue += total;
      totalDiscounts += disc;
      totalShippingCollected += ship;

      const created = new Date(order.created_at || Date.now());
      const dayKey = created.toISOString().slice(0, 10);
      const monthKey = created.toISOString().slice(0, 7);

      const dRow = dailyMap.get(dayKey) || {
        date: dayKey,
        orders: 0,
        grossSales: 0,
        discounts: 0,
        shipping: 0,
      };
      dRow.orders += 1;
      dRow.grossSales = roundMoney(dRow.grossSales + total);
      dRow.discounts = roundMoney(dRow.discounts + disc);
      dRow.shipping = roundMoney(dRow.shipping + ship);
      dailyMap.set(dayKey, dRow);

      const mRow = monthlyMap.get(monthKey) || {
        month: monthKey,
        orders: 0,
        grossSales: 0,
        discounts: 0,
        shipping: 0,
      };
      mRow.orders += 1;
      mRow.grossSales = roundMoney(mRow.grossSales + total);
      mRow.discounts = roundMoney(mRow.discounts + disc);
      mRow.shipping = roundMoney(mRow.shipping + ship);
      monthlyMap.set(monthKey, mRow);

      const items = Array.isArray(order.items) ? order.items : [];
      for (const item of items) {
        const pid = String(item?.id || item?.name || "unknown");
        const name = String(item?.name || "Product");
        const qty = Math.max(0, Math.floor(Number(item?.quantity || 0)));
        const rev = roundMoney(Number(item?.price || 0) * qty);
        const cat = productCategoryById.get(pid) || "Madugula Halwa";
        const wt = Math.max(0, Number(item?.line_weight_grams || Number(item?.weight_grams || 0) * qty));

        const pRow = productSalesMap.get(pid) || {
          productId: pid,
          name,
          category: cat,
          units: 0,
          revenue: 0,
          weightGrams: 0,
        };
        pRow.units += qty;
        pRow.revenue = roundMoney(pRow.revenue + rev);
        pRow.weightGrams += wt;
        productSalesMap.set(pid, pRow);

        const cRow = categorySalesMap.get(cat) || {
          category: cat,
          units: 0,
          revenue: 0,
        };
        cRow.units += qty;
        cRow.revenue = roundMoney(cRow.revenue + rev);
        categorySalesMap.set(cat, cRow);
      }
    }

    const totalRefundedAmount = roundMoney(
      refunds
        .filter((r) => ["initiated", "processed"].includes(String(r.status || "").toLowerCase()))
        .reduce((sum, r) => sum + Number(r.amount_rupees || 0), 0)
    );
    const failedRefundsCount = refunds.filter(
      (r) => String(r.status || "").toLowerCase() === "failed"
    ).length;

    const lowStockProducts = products
      .filter((p) => p.is_active !== false && p.stock !== null && Number(p.stock) <= 10)
      .sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0));

    const repeatCustomers = [...customerOrderCount.values()].filter((c) => c >= 2).length;

    return NextResponse.json({
      success: true,
      generatedAt: new Date().toISOString(),
      summary: {
        totalOrders: orders.length,
        paidOrders: paidCount,
        cancelledOrders: cancelledCount,
        shippedOrders: shippedCount,
        deliveredOrders: deliveredCount,
        grossPaidRevenue: roundMoney(totalPaidRevenue),
        totalDiscountsGiven: roundMoney(totalDiscounts),
        totalShippingCollected: roundMoney(totalShippingCollected),
        totalRefundedAmount,
        refundCount: refunds.length,
        failedRefundsCount,
        totalCustomers: profiles.filter((p) => p.role === "customer").length,
        uniqueOrderingCustomers: customerOrderCount.size,
        repeatCustomers,
        lowStockCount: lowStockProducts.length,
      },
      dailySales: [...dailyMap.values()]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 30),
      monthlySales: [...monthlyMap.values()]
        .sort((a, b) => b.month.localeCompare(a.month))
        .slice(0, 12),
      productSales: [...productSalesMap.values()]
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 50),
      categorySales: [...categorySalesMap.values()].sort(
        (a, b) => b.revenue - a.revenue
      ),
      coupons: coupons.map((c) => ({
        id: c.id,
        code: c.code,
        display_name: c.display_name || c.code,
        campaign_type: c.campaign_type || "general",
        is_active: c.is_active,
        usage_count: Number(c.usage_count || 0),
        usage_limit: c.usage_limit,
        min_eligible_weight_grams: Number(c.min_eligible_weight_grams || 0),
      })),
      offers: offers.map((o) => ({
        id: o.id,
        title: o.title,
        scope: o.scope,
        is_active: o.is_active,
        usage_count: Number(o.usage_count || 0),
      })),
      lowStockProducts,
      marketplaceFinancials,
    },
    { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("ADMIN REPORTS ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Unable to generate reports." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
