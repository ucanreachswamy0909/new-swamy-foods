import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { isValidIndianPincode } from "@/lib/shipping";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type SavedAddress = {
  id: string;
  label: string;
  customer_name: string;
  customer_mobile: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
  source: "saved" | "order_history";
};

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

export async function GET(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: true, addresses: [] },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json(
        { success: true, addresses: [] },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json(
        { success: true, addresses: [] },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const addresses: SavedAddress[] = [];
    const dedup = new Set<string>();

    const { data: savedRows, error: savedError } = await supabaseAdmin
      .from("sf_customer_addresses")
      .select("*")
      .eq("user_id", user.id)
      .order("is_default", { ascending: false })
      .order("updated_at", { ascending: false });

    if (!savedError && Array.isArray(savedRows)) {
      for (const row of savedRows) {
        const key = `${String(row.address || "").trim().toLowerCase()}|${String(row.pincode || "").trim()}`;
        dedup.add(key);
        addresses.push({
          id: String(row.id),
          label: String(row.label || "Saved Address"),
          customer_name: String(row.customer_name || ""),
          customer_mobile: String(row.customer_mobile || ""),
          address: String(row.address || ""),
          city: String(row.city || ""),
          state: String(row.state || ""),
          pincode: String(row.pincode || ""),
          is_default: Boolean(row.is_default),
          source: "saved",
        });
      }
    }

    // Read-only compatibility with Production's existing public.addresses table (never deletes or alters existing rows)
    try {
      const { data: legacyRows, error: legacyError } = await supabaseAdmin
        .from("addresses")
        .select("*")
        .eq("user_id", user.id)
        .limit(20);

      if (!legacyError && Array.isArray(legacyRows)) {
        for (const raw of legacyRows) {
          const row = raw as Record<string, unknown>;
          const line1 = String(
            row.address ??
              row.address_line1 ??
              row.address_line_1 ??
              row.street_address ??
              row.street ??
              ""
          ).trim();
          const line2 = String(
            row.address_line2 ?? row.address_line_2 ?? row.landmark ?? ""
          ).trim();
          const combinedAddress = [line1, line2].filter(Boolean).join(", ");
          const pincode = String(
            row.pincode ?? row.postal_code ?? row.zip_code ?? row.zip ?? ""
          ).trim();
          const city = String(row.city ?? row.district ?? "").trim();
          const state = String(row.state ?? "").trim();
          const customerName = String(
            row.customer_name ?? row.full_name ?? row.recipient_name ?? row.name ?? ""
          ).trim();
          const customerMobile = String(
            row.customer_mobile ?? row.phone ?? row.mobile ?? row.phone_number ?? ""
          )
            .replace(/\D/g, "")
            .slice(-10);

          if (!combinedAddress || !isValidIndianPincode(pincode)) continue;
          const key = `${combinedAddress.toLowerCase()}|${pincode}`;
          if (dedup.has(key)) continue;
          dedup.add(key);

          addresses.push({
            id: `legacy-${String(row.id ?? dedup.size)}`,
            label: String(row.label ?? row.address_type ?? "Saved Address").trim() || "Saved Address",
            customer_name: customerName,
            customer_mobile: customerMobile,
            address: combinedAddress,
            city,
            state,
            pincode,
            is_default: Boolean(row.is_default) && addresses.length === 0,
            source: "order_history",
          });
        }
      }
    } catch {
      // Ignore if legacy addresses table is absent or uses a different ownership schema
    }

    // Also include recent unique delivery addresses from the customer's past orders
    const { data: pastOrders, error: ordersError } = await supabaseAdmin
      .from("orders")
      .select(
        "id,customer_name,customer_mobile,customer_address,customer_city,customer_state,customer_pincode"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10);

    if (!ordersError && Array.isArray(pastOrders)) {
      for (const order of pastOrders) {
        const address = String(order.customer_address || "").trim();
        const pincode = String(order.customer_pincode || "").trim();
        const city = String(order.customer_city || "").trim();
        const state = String(order.customer_state || "").trim();
        const customerName = String(order.customer_name || "").trim();
        const customerMobile = String(order.customer_mobile || "").trim();

        if (!address || !pincode) continue;
        const key = `${address.toLowerCase()}|${pincode}`;
        if (dedup.has(key)) continue;
        dedup.add(key);

        addresses.push({
          id: `order-${String(order.id)}`,
          label: `Previous Order (${city || pincode})`,
          customer_name: customerName,
          customer_mobile: customerMobile,
          address,
          city,
          state,
          pincode,
          is_default: addresses.length === 0,
          source: "order_history",
        });
      }
    }

    return NextResponse.json(
      {
        success: true,
        addresses,
        savedTableAvailable: !isMissingTable(savedError),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("ADDRESSES GET ERROR:", error);
    return NextResponse.json(
      { success: true, addresses: [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Address storage requires Supabase configuration." },
        { status: 503 }
      );
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json(
        { success: false, error: "Please sign in to save addresses." },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: "Session expired. Please sign in again." },
        { status: 401 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const label = String(body.label || "Home").trim() || "Home";
    const customerName = String(body.customer_name || "").trim();
    const customerMobile = String(body.customer_mobile || "").trim();
    const address = String(body.address || "").trim();
    const city = String(body.city || "").trim();
    const state = String(body.state || "").trim();
    const pincode = String(body.pincode || "").trim();
    const isDefault = Boolean(body.is_default);

    if (!customerName || !address || !city || !state) {
      return NextResponse.json(
        { success: false, error: "All address fields are required." },
        { status: 400 }
      );
    }

    if (!/^[0-9]{10}$/.test(customerMobile)) {
      return NextResponse.json(
        { success: false, error: "Please enter a valid 10-digit mobile number." },
        { status: 400 }
      );
    }

    if (!isValidIndianPincode(pincode)) {
      return NextResponse.json(
        { success: false, error: "Please enter a valid 6-digit Indian PIN code." },
        { status: 400 }
      );
    }

    if (isDefault) {
      await supabaseAdmin
        .from("sf_customer_addresses")
        .update({ is_default: false })
        .eq("user_id", user.id);
    }

    const { data, error } = await supabaseAdmin
      .from("sf_customer_addresses")
      .insert({
        user_id: user.id,
        label,
        customer_name: customerName,
        customer_mobile: customerMobile,
        address,
        city,
        state,
        pincode,
        is_default: isDefault,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      if (isMissingTable(error)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Saved address table is not installed yet. Run the shipping SQL migration to save new addresses.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to save address." },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        address: {
          ...data,
          source: "saved",
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("ADDRESSES POST ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid address request." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json(
        { success: false, error: "Address storage requires Supabase configuration." },
        { status: 503 }
      );
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json(
        { success: false, error: "Please sign in to edit addresses." },
        { status: 401 }
      );
    }

    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: "Session expired. Please sign in again." },
        { status: 401 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Address ID is required." },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from("sf_customer_addresses")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchErr) {
      if (isMissingTable(fetchErr)) {
        return NextResponse.json(
          { success: false, error: "Saved address table is not installed yet." },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to verify address ownership." },
        { status: 503 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Saved address not found." },
        { status: 404 }
      );
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (body.label !== undefined) {
      const label = String(body.label || "").trim().slice(0, 60);
      if (!label) {
        return NextResponse.json({ success: false, error: "Address label cannot be empty." }, { status: 400 });
      }
      updates.label = label;
    }

    if (body.customer_name !== undefined) {
      const name = String(body.customer_name || "").trim().slice(0, 120);
      if (!name) {
        return NextResponse.json({ success: false, error: "Recipient name is required." }, { status: 400 });
      }
      updates.customer_name = name;
    }

    if (body.customer_mobile !== undefined) {
      const mobile = String(body.customer_mobile || "").replace(/\D/g, "").slice(-10);
      if (!/^[0-9]{10}$/.test(mobile)) {
        return NextResponse.json(
          { success: false, error: "Please enter a valid 10-digit mobile number." },
          { status: 400 }
        );
      }
      updates.customer_mobile = mobile;
    }

    if (body.address !== undefined) {
      const addr = String(body.address || "").trim().slice(0, 400);
      if (!addr) {
        return NextResponse.json({ success: false, error: "Address line is required." }, { status: 400 });
      }
      updates.address = addr;
    }

    if (body.city !== undefined) {
      const city = String(body.city || "").trim().slice(0, 80);
      if (!city) {
        return NextResponse.json({ success: false, error: "City is required." }, { status: 400 });
      }
      updates.city = city;
    }

    if (body.state !== undefined) {
      const state = String(body.state || "").trim().slice(0, 80);
      if (!state) {
        return NextResponse.json({ success: false, error: "State is required." }, { status: 400 });
      }
      updates.state = state;
    }

    if (body.pincode !== undefined) {
      const pin = String(body.pincode || "").trim();
      if (!isValidIndianPincode(pin)) {
        return NextResponse.json(
          { success: false, error: "Please enter a valid 6-digit Indian PIN code." },
          { status: 400 }
        );
      }
      updates.pincode = pin;
    }

    if (body.is_default !== undefined) {
      const makeDefault = Boolean(body.is_default);
      if (makeDefault) {
        await supabaseAdmin
          .from("sf_customer_addresses")
          .update({ is_default: false })
          .eq("user_id", user.id);
      }
      updates.is_default = makeDefault;
    }

    const { data, error } = await supabaseAdmin
      .from("sf_customer_addresses")
      .update(updates)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json(
        { success: false, error: "Unable to update address." },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        address: { ...data, source: "saved" },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("ADDRESSES PATCH ERROR:", error);
    return NextResponse.json(
      { success: false, error: "Invalid address update request." },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    if (!isSupabaseAdminConfigured) {
      return NextResponse.json({ success: false, error: "Not configured." }, { status: 503 });
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: "Sign in required." }, { status: 401 });
    }

    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Session expired." }, { status: 401 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json({ success: false, error: "Address ID required." }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("sf_customer_addresses")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (error) {
      return NextResponse.json({ success: false, error: "Unable to delete address." }, { status: 503 });
    }

    return NextResponse.json(
      { success: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("ADDRESSES DELETE ERROR:", error);
    return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  }
}

