import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import {
  isMissingTableOrColumnError,
  isProductOrderableLive,
  type LiveCatalogProduct,
} from "@/lib/customer-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Wishlist service is not configured." },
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

  const { data: rows, error } = await supabaseAdmin
    .from("sf_customer_wishlist")
    .select("id,product_id,notify_back_in_stock,notify_price_drop,saved_price,created_at")
    .eq("user_id", verified.user.id)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingTableOrColumnError(error)) {
      return NextResponse.json(
        { success: true, items: [], migrationPending: true },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, error: "Could not load wishlist." },
      { status: 503 }
    );
  }

  const wishlistRows = Array.isArray(rows) ? rows : [];
  const productIds = wishlistRows.map((r) => String(r.product_id)).filter(Boolean);

  const productsById = new Map<string, LiveCatalogProduct>();
  if (productIds.length > 0) {
    const { data: prods } = await supabaseAdmin
      .from("products")
      .select(
        "id,name,description,price,image_url,category,product_type,is_active,stock,owner_id,approval_status,min_order_qty,max_order_qty,sf_weight_grams,sf_packaging,sf_halwa_type,sf_variant_group,sf_mrp"
      )
      .in("id", productIds);

    for (const p of (prods || []) as Array<Record<string, unknown>>) {
      productsById.set(String(p.id), {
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

  const items = wishlistRows.map((row) => {
    const product = productsById.get(String(row.product_id)) || null;
    const savedPrice = row.saved_price !== null && row.saved_price !== undefined ? Number(row.saved_price) : null;
    const priceDropped =
      product && savedPrice !== null && product.price > 0 && product.price < savedPrice;

    return {
      id: String(row.id),
      product_id: String(row.product_id),
      notify_back_in_stock: Boolean(row.notify_back_in_stock),
      notify_price_drop: Boolean(row.notify_price_drop),
      saved_price: savedPrice,
      price_dropped: Boolean(priceDropped),
      available_now: isProductOrderableLive(product),
      created_at: row.created_at,
      product,
    };
  });

  return NextResponse.json(
    { success: true, items, migrationPending: false },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const productId = String(body.product_id || body.productId || "").trim();
    if (!productId) {
      return NextResponse.json({ success: false, error: "product_id is required." }, { status: 400 });
    }

    const { data: prod } = await supabaseAdmin
      .from("products")
      .select("id,price")
      .eq("id", productId)
      .maybeSingle();

    if (!prod) {
      return NextResponse.json({ success: false, error: "Product not found." }, { status: 404 });
    }

    const { data, error } = await supabaseAdmin
      .from("sf_customer_wishlist")
      .upsert(
        {
          user_id: verified.user.id,
          product_id: productId,
          notify_back_in_stock: Boolean(body.notify_back_in_stock),
          notify_price_drop: Boolean(body.notify_price_drop),
          saved_price: Number(prod.price || 0) || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,product_id" }
      )
      .select("*")
      .single();

    if (error) {
      if (isMissingTableOrColumnError(error)) {
        return NextResponse.json(
          {
            success: false,
            migrationPending: true,
            error: "Wishlist table is not installed yet. Apply the Customer Hub SQL migration.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ success: false, error: "Could not save wishlist item." }, { status: 503 });
    }

    return NextResponse.json({ success: true, item: data }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid wishlist request." }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const productId = String(body.product_id || body.productId || "").trim();
    if (!productId) {
      return NextResponse.json({ success: false, error: "product_id is required." }, { status: 400 });
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.notify_back_in_stock !== undefined) {
      updates.notify_back_in_stock = Boolean(body.notify_back_in_stock);
    }
    if (body.notify_price_drop !== undefined) {
      updates.notify_price_drop = Boolean(body.notify_price_drop);
    }

    const { data, error } = await supabaseAdmin
      .from("sf_customer_wishlist")
      .update(updates)
      .eq("user_id", verified.user.id)
      .eq("product_id", productId)
      .select("*")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ success: false, error: "Unable to update alert setting." }, { status: 503 });
    }

    return NextResponse.json({ success: true, item: data });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
  }

  const verified = await getVerifiedUser(request);
  if (!verified.user) {
    return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const productId = String(body.product_id || body.productId || "").trim();
    if (!productId) {
      return NextResponse.json({ success: false, error: "product_id is required." }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("sf_customer_wishlist")
      .delete()
      .eq("user_id", verified.user.id)
      .eq("product_id", productId);

    if (error) {
      return NextResponse.json({ success: false, error: "Could not remove wishlist item." }, { status: 503 });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  }
}
