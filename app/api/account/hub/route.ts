import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { createInvoiceToken } from "@/lib/invoice-token";
import { getUserReferralDashboard } from "@/lib/referrals-store";
import {
  DEFAULT_CUSTOMER_PREFERENCES,
  isMissingTableOrColumnError,
  isProductOrderableLive,
  normalizeOrderFilterCategory,
  rankPersonalizedRecommendations,
  summarizeCustomerOrderMetrics,
  type CustomerPreferences,
  type LiveCatalogProduct,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildInvoiceUrl(orderId: string): string | null {
  if (!process.env.INVOICE_SECRET || !orderId) return null;
  try {
    return `/invoice/${encodeURIComponent(orderId)}?token=${encodeURIComponent(
      createInvoiceToken(orderId)
    )}`;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json(
      { success: false, error: "Sign in required." },
      { status: 401 }
    );
  }

  const user = verified.user;
  const url = new URL(request.url);
  const statusFilter = String(url.searchParams.get("status") || "All").trim();
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page") || 1)));
  const limit = Math.max(1, Math.min(25, Math.floor(Number(url.searchParams.get("limit") || 10))));

  const [ordersRes, productsRes, wishlistRes, ticketsRes, prefsRes, referralRes] =
    await Promise.all([
      supabaseAdmin
        .from("orders")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabaseAdmin
        .from("products")
        .select(
          "id,name,description,price,image_url,category,product_type,is_active,stock,owner_id,approval_status,min_order_qty,max_order_qty,sf_weight_grams,sf_packaging,sf_halwa_type,sf_variant_group,sf_mrp"
        )
        .eq("is_active", true)
        .limit(120),
      supabaseAdmin
        .from("sf_customer_wishlist")
        .select("id,product_id,notify_back_in_stock,notify_price_drop,saved_price,created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("sf_support_tickets")
        .select("id,status")
        .eq("user_id", user.id),
      supabaseAdmin
        .from("sf_customer_preferences")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle(),
      getUserReferralDashboard({
        userId: user.id,
        requestedMode: "customer",
      }).catch(() => null),
    ]);

  const rawOrders =
    !ordersRes.error && Array.isArray(ordersRes.data)
      ? (ordersRes.data as Array<Record<string, unknown>>)
      : [];

  const orderMetrics = summarizeCustomerOrderMetrics(
    rawOrders.map((o) => ({
      id: String(o.id),
      order_status: typeof o.order_status === "string" ? o.order_status : null,
      payment_status: typeof o.payment_status === "string" ? o.payment_status : null,
    }))
  );

  // Filter & paginate orders
  const filteredOrders =
    statusFilter === "All"
      ? rawOrders
      : rawOrders.filter(
          (o) =>
            normalizeOrderFilterCategory(
              typeof o.order_status === "string" ? o.order_status : null,
              typeof o.payment_status === "string" ? o.payment_status : null
            ) === statusFilter
        );

  const totalFilteredOrders = filteredOrders.length;
  const startIdx = (page - 1) * limit;
  const pageSlice = filteredOrders.slice(startIdx, startIdx + limit);

  // Attach seller_suborders for the current page only (no N+1)
  const pageOrderIds = pageSlice.map((o) => String(o.id)).filter(Boolean);
  const subordersByOrderId = new Map<string, Array<Record<string, unknown>>>();
  if (pageOrderIds.length > 0) {
    const subRes = await supabaseAdmin
      .from("sf_seller_suborders")
      .select("*")
      .in("order_id", pageOrderIds)
      .order("created_at", { ascending: true });
    if (!subRes.error && Array.isArray(subRes.data)) {
      for (const sub of subRes.data as Array<Record<string, unknown>>) {
        const oid = String(sub.order_id || "");
        if (!oid) continue;
        const list = subordersByOrderId.get(oid) || [];
        list.push(sub);
        subordersByOrderId.set(oid, list);
      }
    }
  }

  const orders = pageSlice.map((o) => {
    const id = String(o.id);
    return {
      ...o,
      invoice_url: buildInvoiceUrl(id),
      seller_suborders: subordersByOrderId.get(id) || [],
    };
  });

  // Live catalog products
  const rawProducts: LiveCatalogProduct[] =
    !productsRes.error && Array.isArray(productsRes.data)
      ? (productsRes.data as Array<Record<string, unknown>>).map((p) => ({
          id: String(p.id),
          name: String(p.name || ""),
          description: typeof p.description === "string" ? p.description : "",
          price: Number(p.price || 0),
          image_url: typeof p.image_url === "string" ? p.image_url : null,
          category: typeof p.category === "string" ? p.category : null,
          product_type: typeof p.product_type === "string" ? p.product_type : null,
          is_active: p.is_active === false ? false : true,
          stock: p.stock !== undefined && p.stock !== null ? Number(p.stock) : null,
          owner_id: typeof p.owner_id === "string" ? p.owner_id : null,
          approval_status: typeof p.approval_status === "string" ? p.approval_status : null,
          min_order_qty:
            p.min_order_qty !== undefined && p.min_order_qty !== null
              ? Number(p.min_order_qty)
              : null,
          max_order_qty:
            p.max_order_qty !== undefined && p.max_order_qty !== null
              ? Number(p.max_order_qty)
              : null,
          sf_weight_grams:
            p.sf_weight_grams !== undefined && p.sf_weight_grams !== null
              ? Number(p.sf_weight_grams)
              : null,
          sf_packaging: typeof p.sf_packaging === "string" ? p.sf_packaging : null,
          sf_halwa_type: typeof p.sf_halwa_type === "string" ? p.sf_halwa_type : null,
          sf_variant_group: typeof p.sf_variant_group === "string" ? p.sf_variant_group : null,
          sf_mrp: p.sf_mrp !== undefined && p.sf_mrp !== null ? Number(p.sf_mrp) : null,
        }))
      : [];

  const liveProductsById = new Map(rawProducts.map((p) => [p.id, p]));

  // Frequently bought derived strictly from customer's own real orders matched against live in-stock catalog
  const buyFrequency = new Map<string, number>();
  const orderedProductIds = new Set<string>();
  for (const order of rawOrders) {
    const items = Array.isArray(order.items) ? order.items : [];
    for (const rawItem of items as Array<Record<string, unknown>>) {
      const pid = rawItem?.id ? String(rawItem.id) : "";
      if (!pid) continue;
      orderedProductIds.add(pid);
      const qty = Math.max(1, Math.floor(Number(rawItem.quantity || 1)));
      buyFrequency.set(pid, (buyFrequency.get(pid) || 0) + qty);
    }
  }

  const frequentlyBought = Array.from(buyFrequency.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([pid, purchaseCount]) => {
      const product = liveProductsById.get(pid);
      if (!product || !isProductOrderableLive(product)) return null;
      return { ...product, purchaseCount };
    })
    .filter((entry): entry is LiveCatalogProduct & { purchaseCount: number } => entry !== null)
    .slice(0, 6);

  // Wishlist summary
  const wishlistRows =
    !wishlistRes.error && Array.isArray(wishlistRes.data)
      ? (wishlistRes.data as Array<{ product_id?: string | number | null }>)
      : [];
  const wishlistProductIds = new Set<string>(
    wishlistRows.map((w) => String(w.product_id ?? ""))
  );

  // Preferences
  const prefRow = !prefsRes.error && prefsRes.data ? (prefsRes.data as Record<string, unknown>) : null;
  const preferences: CustomerPreferences = prefRow
    ? {
        preferred_language: String(prefRow.preferred_language || "en"),
        favorite_categories: Array.isArray(prefRow.favorite_categories)
          ? prefRow.favorite_categories.map(String)
          : [],
        favorite_halwa_types: Array.isArray(prefRow.favorite_halwa_types)
          ? prefRow.favorite_halwa_types.map(String)
          : [],
        preferred_weight_grams:
          prefRow.preferred_weight_grams !== null && prefRow.preferred_weight_grams !== undefined
            ? Number(prefRow.preferred_weight_grams)
            : null,
        preferred_packaging: prefRow.preferred_packaging === "gift" ? "gift" : "regular",
        personalization_enabled: prefRow.personalization_enabled !== false,
        notification_preferences: {
          ...DEFAULT_CUSTOMER_PREFERENCES.notification_preferences,
          ...((prefRow.notification_preferences as Record<string, boolean>) || {}),
        },
        gift_preferences: {
          ...DEFAULT_CUSTOMER_PREFERENCES.gift_preferences,
          ...((prefRow.gift_preferences as Record<string, string>) || {}),
        },
      }
    : DEFAULT_CUSTOMER_PREFERENCES;

  const recommendedProducts = rankPersonalizedRecommendations({
    liveProducts: rawProducts,
    preferences,
    orderedProductIds,
    wishlistProductIds,
    limit: 8,
  });

  // Open Support Tickets
  const ticketRows =
    !ticketsRes.error && Array.isArray(ticketsRes.data)
      ? (ticketsRes.data as Array<{ status?: string | null }>)
      : [];
  const openSupportTickets = ticketRows.filter((t) => {
    const s = String(t.status || "");
    return s === "Open" || s === "In Progress" || s === "Waiting for Customer";
  }).length;

  const availableRewardsRupees = referralRes?.wallet?.spendableAvailableRupees ?? 0;
  const pendingRewardsRupees = referralRes?.wallet?.pendingRupees ?? 0;

  return NextResponse.json(
    {
      success: true,
      summary: {
        totalOrders: orderMetrics.totalOrders,
        activeOrders: orderMetrics.activeOrders,
        deliveredOrders: orderMetrics.deliveredOrders,
        pendingPayments: orderMetrics.pendingPayments,
        availableRewardsRupees,
        pendingRewardsRupees,
        wishlistCount: wishlistRows.length,
        openSupportTickets,
      },
      orders,
      pagination: {
        page,
        limit,
        total: totalFilteredOrders,
        totalPages: Math.max(1, Math.ceil(totalFilteredOrders / limit)),
      },
      frequentlyBought,
      recommendedProducts,
      catalogCount: rawProducts.filter(isProductOrderableLive).length,
      migrationsPending: {
        wishlist: isMissingTableOrColumnError(wishlistRes.error),
        tickets: isMissingTableOrColumnError(ticketsRes.error),
        preferences: isMissingTableOrColumnError(prefsRes.error),
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
