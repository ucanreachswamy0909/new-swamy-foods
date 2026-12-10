import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { getVerifiedUser } from "@/lib/sf-admin-auth";
import { getUserReferralDashboard } from "@/lib/referrals-store";
import {
  checkAssistantRateLimit,
  generateGroundedAssistantReply,
  type AssistantChatMessage,
  type GroundedAssistantContext,
} from "@/lib/ai-assistant";
import { isProductOrderableLive, type LiveCatalogProduct } from "@/lib/customer-hub";
import { extractTrustedClientIp } from "@/lib/security-ip";
import { checkRateLimit, UNVERIFIED_IP_SENTINEL } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
    const explicitLanguage =
      typeof body.language === "string" ? body.language.trim().toLowerCase() : "auto";
    const history: AssistantChatMessage[] = Array.isArray(body.history)
      ? (body.history as Array<Record<string, unknown>>)
          .filter(
            (m) =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string"
          )
          .slice(-6)
          .map((m) => ({
            role: m.role as "user" | "assistant",
            content: String(m.content).slice(0, 1200),
          }))
      : [];

    if (!rawMessage || rawMessage.length > 1500) {
      return NextResponse.json(
        {
          success: false,
          error: "Please enter a message between 1 and 1500 characters.",
        },
        { status: 400 }
      );
    }

    // Optional Bearer auth: authenticated customers get ONLY their own verified account records.
    // Guests get strictly public store catalogue, active coupons, and policies.
    let userId: string | null = null;
    let customerName: string | null = null;

    const authHeader = request.headers.get("authorization") || "";
    if (authHeader.startsWith("Bearer ") && isSupabaseAdminConfigured) {
      const verified = await getVerifiedUser(request);
      if (verified.user) {
        userId = verified.user.id;
        customerName =
          (typeof verified.user.user_metadata?.full_name === "string" &&
            verified.user.user_metadata.full_name.trim()) ||
          null;
      }
    }

    let rateCheck: { allowed: boolean; retryAfterSeconds: number };
    if (userId) {
      rateCheck = checkAssistantRateLimit(`user:${userId}`);
    } else {
      const trustedIp = extractTrustedClientIp(request).ip;
      if (trustedIp) {
        rateCheck = checkAssistantRateLimit(`ip:${trustedIp}`);
      } else {
        rateCheck = checkRateLimit({
          key: `assistant:${UNVERIFIED_IP_SENTINEL}`,
          limit: 18,
          windowMs: 60_000,
          unverifiedPolicy: "aggregate",
          request,
        });
      }
    }
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `You are sending messages too quickly. Please wait ${rateCheck.retryAfterSeconds} seconds.`,
        },
        { status: 429 }
      );
    }

    const context: GroundedAssistantContext = {
      authenticated: Boolean(userId),
      customerName,
      customerOrders: [],
      customerRefunds: [],
      customerWallet: null,
      customerTickets: [],
      savedAddressCount: 0,
      liveProducts: [],
      activeCoupons: [],
    };

    if (isSupabaseAdminConfigured) {
      // 1. Public live in-stock catalogue & active public coupons
      const [productsRes, couponsRes] = await Promise.all([
        supabaseAdmin
          .from("products")
          .select(
            "id,name,price,stock,is_active,owner_id,approval_status,sf_weight_grams,sf_packaging,sf_halwa_type,category"
          )
          .eq("is_active", true)
          .limit(60),
        supabaseAdmin
          .from("sf_coupons")
          .select("code,discount_type,discount_value,min_order_amount,is_active,expires_at")
          .eq("is_active", true)
          .limit(12),
      ]);

      if (!productsRes.error && Array.isArray(productsRes.data)) {
        const orderable = (productsRes.data as Array<Record<string, unknown>>)
          .map(
            (p): LiveCatalogProduct => ({
              id: String(p.id),
              name: String(p.name || ""),
              price: Number(p.price || 0),
              stock: p.stock !== undefined && p.stock !== null ? Number(p.stock) : null,
              is_active: p.is_active === false ? false : true,
              owner_id: typeof p.owner_id === "string" ? p.owner_id : null,
              approval_status:
                typeof p.approval_status === "string" ? p.approval_status : null,
              sf_weight_grams:
                p.sf_weight_grams !== undefined && p.sf_weight_grams !== null
                  ? Number(p.sf_weight_grams)
                  : null,
              sf_packaging: typeof p.sf_packaging === "string" ? p.sf_packaging : null,
              sf_halwa_type: typeof p.sf_halwa_type === "string" ? p.sf_halwa_type : null,
              category: typeof p.category === "string" ? p.category : null,
            })
          )
          .filter(isProductOrderableLive);

        context.liveProducts = orderable.slice(0, 30).map((p) => ({
          id: p.id,
          name: p.name,
          price: p.price,
          stock: p.stock ?? null,
          weight_grams: p.sf_weight_grams ?? null,
          packaging: p.sf_packaging ?? null,
          halwa_type: p.sf_halwa_type ?? null,
          category: p.category ?? null,
        }));
      }

      if (!couponsRes.error && Array.isArray(couponsRes.data)) {
        const now = Date.now();
        context.activeCoupons = (couponsRes.data as Array<Record<string, unknown>>)
          .filter((c) => !c.expires_at || new Date(String(c.expires_at)).getTime() > now)
          .map((c) => ({
            code: String(c.code || ""),
            discount_type: typeof c.discount_type === "string" ? c.discount_type : null,
            discount_value:
              c.discount_value !== undefined && c.discount_value !== null
                ? Number(c.discount_value)
                : null,
            min_order_amount:
              c.min_order_amount !== undefined && c.min_order_amount !== null
                ? Number(c.min_order_amount)
                : null,
          }));
      }

      // 2. Strictly scoped authenticated customer records ONLY (user_id === verified userId)
      if (userId) {
        const [profileRes, ordersRes, addressesRes, ticketsRes, referralData] =
          await Promise.all([
            supabaseAdmin
              .from("sf_profiles")
              .select("full_name")
              .eq("user_id", userId)
              .maybeSingle(),
            supabaseAdmin
              .from("orders")
              .select("id,order_status,payment_status,total_amount,created_at,items,shipping_details")
              .eq("user_id", userId)
              .order("created_at", { ascending: false })
              .limit(10),
            supabaseAdmin
              .from("sf_customer_addresses")
              .select("id")
              .eq("user_id", userId),
            supabaseAdmin
              .from("sf_support_tickets")
              .select("ticket_number,category,subject,status,admin_response")
              .eq("user_id", userId)
              .order("created_at", { ascending: false })
              .limit(8),
            getUserReferralDashboard({
              userId,
              requestedMode: "customer",
            }).catch(() => null),
          ]);

        if (!profileRes.error && typeof profileRes.data?.full_name === "string") {
          context.customerName = profileRes.data.full_name;
        }

        const ownOrders =
          !ordersRes.error && Array.isArray(ordersRes.data)
            ? (ordersRes.data as Array<Record<string, unknown>>)
            : [];

        const ownOrderIds = ownOrders.map((o) => String(o.id)).filter(Boolean);

        const [shipmentsRes, refundsRes] =
          ownOrderIds.length > 0
            ? await Promise.all([
                supabaseAdmin
                  .from("sf_shipments")
                  .select("order_id,awb_code,courier_name,tracking_url,status,updated_at,created_at")
                  .in("order_id", ownOrderIds)
                  .order("created_at", { ascending: false }),
                supabaseAdmin
                  .from("sf_refunds")
                  .select("order_id,amount_rupees,status,created_at")
                  .in("order_id", ownOrderIds)
                  .order("created_at", { ascending: false }),
              ])
            : [{ data: [], error: null }, { data: [], error: null }];

        const shipmentByOrder = new Map<string, Record<string, unknown>>();
        if (!shipmentsRes.error && Array.isArray(shipmentsRes.data)) {
          for (const s of shipmentsRes.data as Array<Record<string, unknown>>) {
            const oid = String(s.order_id || "");
            const st = String(s.status || "").trim().toLowerCase();
            if (!oid || st === "cancelled") continue;
            if (!shipmentByOrder.has(oid)) {
              shipmentByOrder.set(oid, s);
            }
          }
        }

        context.customerOrders = ownOrders.map((o) => {
          const oid = String(o.id);
          const ship = shipmentByOrder.get(oid);
          const details =
            o.shipping_details && typeof o.shipping_details === "object"
              ? (o.shipping_details as Record<string, unknown>)
              : {};
          const items = Array.isArray(o.items)
            ? (o.items as Array<Record<string, unknown>>).map((i) => ({
                name: String(i.name || "Item"),
                quantity: Number(i.quantity || 1),
                price: Number(i.price || 0),
              }))
            : [];
          return {
            id: oid,
            order_status: typeof o.order_status === "string" ? o.order_status : null,
            payment_status: typeof o.payment_status === "string" ? o.payment_status : null,
            total_amount:
              typeof o.total_amount === "number" || typeof o.total_amount === "string"
                ? o.total_amount
                : null,
            created_at: typeof o.created_at === "string" ? o.created_at : null,
            items,
            awb_code:
              (typeof ship?.awb_code === "string" && ship.awb_code) ||
              (typeof details.awb_code === "string" && details.awb_code) ||
              null,
            courier_name:
              (typeof ship?.courier_name === "string" && ship.courier_name) ||
              (typeof details.courier_name === "string" && details.courier_name) ||
              null,
            tracking_url:
              typeof ship?.tracking_url === "string" ? ship.tracking_url : null,
          };
        });

        if (!refundsRes.error && Array.isArray(refundsRes.data)) {
          context.customerRefunds = (refundsRes.data as Array<Record<string, unknown>>).map(
            (r) => ({
              order_id: String(r.order_id || ""),
              amount_rupees: Number(r.amount_rupees || 0),
              status: String(r.status || ""),
              created_at: typeof r.created_at === "string" ? r.created_at : null,
            })
          );
        }

        if (!addressesRes.error && Array.isArray(addressesRes.data)) {
          context.savedAddressCount = addressesRes.data.length;
        }

        if (!ticketsRes.error && Array.isArray(ticketsRes.data)) {
          context.customerTickets = (ticketsRes.data as Array<Record<string, unknown>>).map(
            (t) => ({
              ticket_number: String(t.ticket_number || ""),
              category: String(t.category || ""),
              subject: String(t.subject || ""),
              status: String(t.status || ""),
              admin_response:
                typeof t.admin_response === "string" ? t.admin_response : null,
            })
          );
        }

        if (referralData?.wallet) {
          context.customerWallet = {
            availableRupees: referralData.wallet.spendableAvailableRupees,
            pendingRupees: referralData.wallet.pendingRupees,
            totalRedeemedRupees: referralData.wallet.totalRedeemedRupees,
            referralCode: referralData.account?.referral_code || null,
          };
        }
      }
    }

    const result = await generateGroundedAssistantReply({
      message: rawMessage,
      history,
      explicitLanguage,
      context,
    });

    return NextResponse.json(
      {
        success: true,
        configured: result.configured,
        detectedLanguage: result.detectedLanguage,
        reply: result.reply,
        canEscalate: result.canEscalate,
        authenticated: Boolean(userId),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[SWAMY ASSISTANT ROUTE] Unexpected error:", err);
    return NextResponse.json(
      { success: false, error: "Invalid assistant chat request." },
      { status: 400 }
    );
  }
}
