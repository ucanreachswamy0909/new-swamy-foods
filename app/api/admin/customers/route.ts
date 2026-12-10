import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

type ProfileRow = {
  user_id: string;
  full_name: string | null;
  phone?: string | null;
  role: string | null;
  is_active: boolean | null;
  created_at: string | null;
};

type OrderRow = {
  id: string | number;
  user_id: string | null;
  customer_name: string | null;
  customer_mobile: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  total_amount: number | string | null;
  order_status: string | null;
  payment_status: string | null;
  created_at: string | null;
};

type AddressRow = {
  user_id: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
};

function isMissingTableOrColumn(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204"
  );
}

/**
 * GET /api/admin/customers
 * Strictly Admin-only directory of retail customers with order summaries and
 * lifetime spend aggregates.
 */
export async function GET(request: Request) {
  try {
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
        { status: auth.status, headers: NO_STORE }
      );
    }

    const url = new URL(request.url);
    const search = (url.searchParams.get("q") || "").trim().toLowerCase();
    const filter = (url.searchParams.get("filter") || "all").trim().toLowerCase();

    let profiles: ProfileRow[] = [];
    const primaryProfiles = await supabaseAdmin
      .from("sf_profiles")
      .select("user_id, full_name, phone, role, is_active, created_at")
      .order("created_at", { ascending: false })
      .limit(1000);

    if (primaryProfiles.error && isMissingTableOrColumn(primaryProfiles.error)) {
      const fallbackProfiles = await supabaseAdmin
        .from("sf_profiles")
        .select("user_id, full_name, role, is_active, created_at")
        .order("created_at", { ascending: false })
        .limit(1000);
      profiles = (fallbackProfiles.data || []) as ProfileRow[];
    } else if (!primaryProfiles.error) {
      profiles = (primaryProfiles.data || []) as ProfileRow[];
    }

    const [ordersRes, addressesRes] = await Promise.all([
      supabaseAdmin
        .from("orders")
        .select(
          "id, user_id, customer_name, customer_mobile, city, state, pincode, total_amount, order_status, payment_status, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(2000),
      supabaseAdmin
        .from("sf_customer_addresses")
        .select("user_id, city, state, pincode")
        .limit(2000),
    ]);

    const orders = (!ordersRes.error && Array.isArray(ordersRes.data)
      ? ordersRes.data
      : []) as OrderRow[];
    const addresses = (!addressesRes.error && Array.isArray(addressesRes.data)
      ? addressesRes.data
      : []) as AddressRow[];

    const addressCountByUser = new Map<string, number>();
    const latestAddrByUser = new Map<string, AddressRow>();
    for (const addr of addresses) {
      if (!addr.user_id) continue;
      addressCountByUser.set(
        addr.user_id,
        (addressCountByUser.get(addr.user_id) || 0) + 1
      );
      if (!latestAddrByUser.has(addr.user_id)) {
        latestAddrByUser.set(addr.user_id, addr);
      }
    }

    const ordersByUser = new Map<string, OrderRow[]>();
    for (const ord of orders) {
      if (!ord.user_id) continue;
      const list = ordersByUser.get(ord.user_id) || [];
      list.push(ord);
      ordersByUser.set(ord.user_id, list);
    }

    const customerProfiles = profiles.filter((p) => {
      const role = String(p.role || "retail").toLowerCase();
      return role !== "admin" && role !== "super_admin";
    });

    const customers = customerProfiles
      .map((prof) => {
        const userOrders = ordersByUser.get(prof.user_id) || [];
        const paidOrders = userOrders.filter(
          (o) =>
            String(o.payment_status || "").toLowerCase() === "paid" ||
            String(o.order_status || "").toLowerCase() === "delivered"
        );
        const lifetimeSpend = paidOrders.reduce(
          (sum, o) => sum + Number(o.total_amount || 0),
          0
        );
        const latestOrder = userOrders[0] || null;
        const fallbackAddr = latestAddrByUser.get(prof.user_id) || null;

        return {
          user_id: prof.user_id,
          full_name:
            prof.full_name?.trim() ||
            latestOrder?.customer_name?.trim() ||
            "Customer",
          phone:
            prof.phone?.trim() || latestOrder?.customer_mobile?.trim() || null,
          role: prof.role || "retail",
          is_active: prof.is_active !== false,
          created_at: prof.created_at,
          order_count: userOrders.length,
          paid_order_count: paidOrders.length,
          lifetime_spend: Math.round(lifetimeSpend * 100) / 100,
          saved_address_count: addressCountByUser.get(prof.user_id) || 0,
          last_order_at: latestOrder?.created_at || null,
          city: latestOrder?.city || fallbackAddr?.city || null,
          state: latestOrder?.state || fallbackAddr?.state || null,
          pincode: latestOrder?.pincode || fallbackAddr?.pincode || null,
          recent_orders: userOrders.slice(0, 5).map((o) => ({
            id: String(o.id),
            total_amount: Number(o.total_amount || 0),
            order_status: o.order_status || "confirmed",
            payment_status: o.payment_status || "paid",
            created_at: o.created_at,
          })),
        };
      })
      .filter((c) => {
        if (filter === "repeat" && c.order_count < 2) return false;
        if (filter === "ordered" && c.order_count < 1) return false;
        if (filter === "inactive" && c.is_active) return false;
        if (!search) return true;
        const hay = `${c.full_name} ${c.phone || ""} ${c.city || ""} ${c.state || ""} ${c.pincode || ""} ${c.user_id}`.toLowerCase();
        return hay.includes(search);
      });

    const summary = {
      totalCustomers: customerProfiles.length,
      activeCustomers: customerProfiles.filter((p) => p.is_active !== false)
        .length,
      orderingCustomers: customerProfiles.filter(
        (p) => (ordersByUser.get(p.user_id) || []).length > 0
      ).length,
      repeatBuyers: customerProfiles.filter(
        (p) => (ordersByUser.get(p.user_id) || []).length >= 2
      ).length,
      totalLifetimeValue:
        Math.round(
          customers.reduce((sum, c) => sum + c.lifetime_spend, 0) * 100
        ) / 100,
    };

    return NextResponse.json(
      {
        success: true,
        summary,
        customers,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error(
      "ADMIN CUSTOMERS GET ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Unable to load customer directory." },
      { status: 500, headers: NO_STORE }
    );
  }
}
