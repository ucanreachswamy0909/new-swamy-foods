import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { getRazorpayPublicStatus } from "@/lib/razorpay";
import { isShiprocketConfigured } from "@/lib/shiprocket";
import { getNotificationProviderStatus } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type StoreBusinessSettings = {
  id: string;
  business_name: string;
  legal_entity_name: string | null;
  gstin: string | null;
  fssai_license: string | null;
  support_email: string;
  support_phone: string;
  business_address: string;
  city: string;
  state: string;
  pincode: string;
  website_domain: string;
  invoice_footer_note: string | null;
  updated_at?: string | null;
};

const DEFAULT_SETTINGS: StoreBusinessSettings = {
  id: "default",
  business_name: "SWAMY FOODS — Madugula Halwa",
  legal_entity_name: null,
  gstin: null, // NEVER invent or fabricate a GSTIN; only display when verified & saved by Admin
  fssai_license: null,
  support_email: "support@swamyfoods.co.in",
  support_phone: "+91 83282 84650",
  business_address: "Madugula, Anakapalli District",
  city: "Madugula",
  state: "Andhra Pradesh",
  pincode: "531027",
  website_domain: "swamyfoods.co.in",
  invoice_footer_note:
    "Authentic Madugula Halwa crafted fresh to order. For order or refund help, contact Swamy Foods support.",
};

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

const PUBLIC_STORE_SETTINGS_COLUMNS =
  "business_name, legal_entity_name, gstin, fssai_license, support_email, support_phone, business_address, city, state, pincode, website_domain, invoice_footer_note";

const ADMIN_STORE_SETTINGS_COLUMNS = `id, ${PUBLIC_STORE_SETTINGS_COLUMNS}, updated_at`;

export type PublicStoreBusinessSettings = Omit<
  StoreBusinessSettings,
  "id" | "updated_at"
>;

function pickPublicStoreSettings(
  source: Partial<StoreBusinessSettings>
): PublicStoreBusinessSettings {
  return {
    business_name: String(
      source.business_name || DEFAULT_SETTINGS.business_name
    ),
    legal_entity_name: source.legal_entity_name
      ? String(source.legal_entity_name).trim()
      : null,
    gstin: source.gstin ? String(source.gstin).trim() : null,
    fssai_license: source.fssai_license
      ? String(source.fssai_license).trim()
      : null,
    support_email: String(
      source.support_email || DEFAULT_SETTINGS.support_email
    ),
    support_phone: String(
      source.support_phone || DEFAULT_SETTINGS.support_phone
    ),
    business_address: String(
      source.business_address || DEFAULT_SETTINGS.business_address
    ),
    city: String(source.city || DEFAULT_SETTINGS.city),
    state: String(source.state || DEFAULT_SETTINGS.state),
    pincode: String(source.pincode || DEFAULT_SETTINGS.pincode),
    website_domain: String(
      source.website_domain || DEFAULT_SETTINGS.website_domain
    ),
    invoice_footer_note: source.invoice_footer_note
      ? String(source.invoice_footer_note).trim()
      : DEFAULT_SETTINGS.invoice_footer_note,
  };
}

/**
 * GET /api/admin/settings
 * - With `?public=1`: returns ONLY allowlisted public storefront & invoice display info
 *   (zero internal IDs, zero integrations, zero notifications, zero secrets).
 * - Without `?public=1`: requires active Admin and also includes live Razorpay, Shiprocket,
 *   and Notification provider configuration status + recent notification delivery logs.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const isPublic = url.searchParams.get("public") === "1";

  let settings: StoreBusinessSettings = DEFAULT_SETTINGS;
  let migrationPending = false;
  let settingsQueryError: string | null = null;

  if (isSupabaseAdminConfigured) {
    const selectColumns: string = isPublic
      ? PUBLIC_STORE_SETTINGS_COLUMNS
      : ADMIN_STORE_SETTINGS_COLUMNS;
    const { data, error } = await supabaseAdmin
      .from("sf_store_settings")
      .select(selectColumns)
      .eq("id", "default")
      .maybeSingle();

    if (error && isMissingTableError(error)) {
      migrationPending = true;
    } else if (error) {
      console.error("[ADMIN SETTINGS GET] sf_store_settings query error:", error.message);
      settingsQueryError = "Unable to query store settings from the database right now.";
    } else if (data) {
      const row = data as Partial<StoreBusinessSettings>;
      settings = {
        ...DEFAULT_SETTINGS,
        ...pickPublicStoreSettings(row),
        id: "default",
        updated_at: !isPublic && row.updated_at ? String(row.updated_at) : undefined,
      };
    }
  }

  if (isPublic) {
    return NextResponse.json(
      { success: true, settings: pickPublicStoreSettings(settings) },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  if (settingsQueryError) {
    return NextResponse.json(
      { success: false, error: settingsQueryError },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  let recentNotifications: Record<string, unknown>[] = [];
  if (isSupabaseAdminConfigured) {
    const { data: notifRows, error: notifErr } = await supabaseAdmin
      .from("sf_notification_events")
      .select(
        "id, event_type, order_id, channel, recipient, subject, status, provider, error_message, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(40);
    if (!notifErr && Array.isArray(notifRows)) {
      recentNotifications = notifRows;
    }
  }

  return NextResponse.json(
    {
      success: true,
      settings,
      migrationPending,
      integrations: {
        razorpay: getRazorpayPublicStatus(),
        shiprocketConfigured: isShiprocketConfigured(),
        notifications: getNotificationProviderStatus(),
      },
      recentNotifications,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * PATCH /api/admin/settings
 * Updates verified store & invoice business settings (GSTIN validated if supplied).
 */
export async function PATCH(request: Request) {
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
    const body = (await request.json()) as Record<string, unknown>;
    const gstin = String(body.gstin || "").trim().toUpperCase();
    if (
      gstin &&
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "GSTIN must be a valid 15-character Indian GST Identification Number (or left blank if unregistered).",
        },
        { status: 400 }
      );
    }

    const payload = {
      id: "default",
      business_name:
        String(body.business_name || DEFAULT_SETTINGS.business_name)
          .trim()
          .slice(0, 140),
      legal_entity_name:
        String(body.legal_entity_name || "").trim().slice(0, 140) || null,
      gstin: gstin || null,
      fssai_license:
        String(body.fssai_license || "").trim().slice(0, 40) || null,
      support_email:
        String(body.support_email || DEFAULT_SETTINGS.support_email)
          .trim()
          .slice(0, 120),
      support_phone:
        String(body.support_phone || DEFAULT_SETTINGS.support_phone)
          .trim()
          .slice(0, 30),
      business_address:
        String(body.business_address || DEFAULT_SETTINGS.business_address)
          .trim()
          .slice(0, 240),
      city: String(body.city || DEFAULT_SETTINGS.city).trim().slice(0, 80),
      state: String(body.state || DEFAULT_SETTINGS.state).trim().slice(0, 80),
      pincode: String(body.pincode || DEFAULT_SETTINGS.pincode).trim().slice(0, 10),
      website_domain:
        String(body.website_domain || "swamyfoods.co.in")
          .trim()
          .slice(0, 120),
      invoice_footer_note:
        String(body.invoice_footer_note || "").trim().slice(0, 400) || null,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabaseAdmin
      .from("sf_store_settings")
      .upsert(payload, { onConflict: "id" })
      .select(ADMIN_STORE_SETTINGS_COLUMNS)
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Store settings table (sf_store_settings) is not installed yet. Run migration 20261123 first.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { success: false, error: "Unable to save store settings." },
        { status: 503 }
      );
    }

    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: auth.user.id,
        event_type: "admin_store_settings_updated",
        route: "/api/admin/settings",
        details: {
          has_gstin: Boolean(payload.gstin),
          has_fssai: Boolean(payload.fssai_license),
        },
      })
      .then(() => {});

    return NextResponse.json(
      { success: true, settings: data },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid settings payload." },
      { status: 400 }
    );
  }
}
