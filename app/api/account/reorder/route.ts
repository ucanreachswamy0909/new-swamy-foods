import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  reconcileSmartReorderItems,
  type LiveCatalogProduct,
  type ReorderLineSource,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/account/reorder
 *
 * Server-validates a customer's past order items against live product prices,
 * stock availability, active status, and partner approval status.
 * NEVER uses historical prices and NEVER creates paid orders directly —
 * returns validated live items for the client cart.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Reorder service is not configured." },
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

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const orderId = String(body.orderId || body.order_id || "").trim();
    if (!orderId) {
      return NextResponse.json(
        { success: false, error: "orderId is required." },
        { status: 400 }
      );
    }

    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("id,user_id,items")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json(
        { success: false, error: orderErr ? "Could not load order." : "Order not found." },
        { status: orderErr ? 503 : 404 }
      );
    }

    if (String(order.user_id || "") !== verified.user.id) {
      return NextResponse.json(
        { success: false, error: "Access denied for this order." },
        { status: 403 }
      );
    }

    const rawItems = Array.isArray(order.items) ? (order.items as ReorderLineSource[]) : [];
    if (rawItems.length === 0) {
      return NextResponse.json(
        { success: false, error: "This order does not contain reorderable line items." },
        { status: 400 }
      );
    }

    const productIds = Array.from(
      new Set(rawItems.map((i) => (i.id ? String(i.id).trim() : "")).filter(Boolean))
    );

    const liveProductsById = new Map<string, LiveCatalogProduct>();
    if (productIds.length > 0) {
      const { data: productRows, error: prodErr } = await supabaseAdmin
        .from("products")
        .select(
          "id,name,description,price,image_url,category,product_type,is_active,stock,owner_id,approval_status,min_order_qty,max_order_qty,sf_weight_grams,sf_packaging,sf_halwa_type,sf_variant_group,sf_mrp"
        )
        .in("id", productIds);

      if (prodErr) {
        return NextResponse.json(
          { success: false, error: "Unable to verify live product availability." },
          { status: 503 }
        );
      }

      for (const p of (productRows || []) as Array<Record<string, unknown>>) {
        liveProductsById.set(String(p.id), {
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
        });
      }
    }

    const reconciled = reconcileSmartReorderItems(rawItems, liveProductsById);

    return NextResponse.json(
      {
        success: true,
        orderId,
        eligibleItems: reconciled.eligibleItems,
        unavailableItems: reconciled.unavailableItems,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid reorder request." },
      { status: 400 }
    );
  }
}
