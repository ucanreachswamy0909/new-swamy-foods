/**
 * SWAMY FOODS — Client-Safe Feature Control Definitions & Types
 *
 * Pure constants, types, and default builders for all 46 Admin ON/OFF switches.
 * Strictly client-safe: MUST NEVER import `lib/supabase-admin.ts` or any server-only module.
 */

export type FeatureControlCategory =
  | "marketplace"
  | "storefront"
  | "payments_refunds"
  | "shipping"
  | "notifications";

export type FeatureControlUiGroup =
  | "marketplace"
  | "storefront"
  | "payments_finance"
  | "shipping"
  | "notifications"
  | "partner_kyc"
  | "pricing_commission"
  | "security_audit";

export type FeatureControlStorageMode =
  | "primary_table"
  | "audit_ledger"
  | "unconfigured";

export type FeatureControlKey =
  // Marketplace
  | "marketplace_enabled"
  | "partner_registration_enabled"
  | "partner_login_enabled"
  | "partner_product_submission_enabled"
  | "partner_product_approval_required"
  | "partner_product_sales_enabled"
  | "multi_seller_cart_enabled"
  | "bulk_quantity_buying_enabled"
  | "bulk_price_slabs_enabled"
  | "platform_commission_enabled"
  | "partner_auto_approval_enabled"
  | "partner_settlements_enabled"
  | "partner_notifications_enabled"
  // Storefront & Customer
  | "customer_registration_enabled"
  | "new_orders_enabled"
  | "gift_boxes_enabled"
  | "custom_gift_boxes_enabled"
  | "reviews_enabled"
  | "video_reviews_enabled"
  | "offers_enabled"
  | "coupons_enabled"
  | "referral_program_enabled"
  | "newsletter_enabled"
  // Payments & Refunds
  | "razorpay_enabled"
  | "cod_enabled"
  | "refund_automation_enabled"
  | "customer_cancellation_enabled"
  | "partial_refunds_enabled"
  | "refund_auto_retry_enabled"
  // Shipping
  | "shipping_module_enabled"
  | "shiprocket_enabled"
  | "gift_packaging_enabled"
  | "free_shipping_campaigns_enabled"
  | "shipping_fallback_enabled"
  // Notifications
  | "notifications_email_enabled"
  | "notifications_sms_enabled"
  | "notifications_whatsapp_enabled"
  | "notify_order_confirmation"
  | "notify_payment_confirmation"
  | "notify_payment_failure"
  | "notify_cancellation"
  | "notify_refund_updates"
  | "notify_shipment_updates"
  | "notify_awb_generation"
  | "notify_out_for_delivery"
  | "notify_delivery_confirmation";

export type FeatureControlDefinition = {
  control_key: FeatureControlKey;
  category: FeatureControlCategory;
  ui_group: FeatureControlUiGroup;
  label: string;
  description: string;
  enforced_in: string;
  default_enabled: boolean;
  public_exposed?: boolean;
  high_impact?: boolean;
  impact_warning?: string;
};

export type FeatureControlRecord = {
  control_key: FeatureControlKey;
  category: FeatureControlCategory;
  ui_group: FeatureControlUiGroup;
  label: string;
  description: string;
  enforced_in: string;
  is_enabled: boolean;
  high_impact: boolean;
  impact_warning: string | null;
  config_json: Record<string, unknown>;
  updated_by: string | null;
  updated_by_email: string | null;
  updated_at: string | null;
};

export const FEATURE_CONTROL_DEFINITIONS: readonly FeatureControlDefinition[] = [
  // A. Multi-Vendor Marketplace (6)
  {
    control_key: "marketplace_enabled",
    category: "marketplace",
    ui_group: "marketplace",
    label: "Multi-Vendor Marketplace Mode",
    description:
      "Master switch for the Business Partner marketplace across registration, login, submissions, and sales.",
    enforced_in: "Partner registration, login, product APIs & storefront marketplace gates",
    default_enabled: true,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Turning this OFF immediately pauses all multi-vendor partner registration, submissions, and partner storefront activity.",
  },
  {
    control_key: "partner_login_enabled",
    category: "marketplace",
    ui_group: "marketplace",
    label: "Partner Dashboard Login",
    description: "Allow approved Business Partners to access the Partner Portal.",
    enforced_in: "/partner-login & /api/partner/dashboard",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "partner_product_submission_enabled",
    category: "marketplace",
    ui_group: "marketplace",
    label: "Partner Product Submission",
    description: "Allow approved partners to submit products for Admin review.",
    enforced_in: "POST /api/products & Partner Dashboard",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "partner_product_sales_enabled",
    category: "marketplace",
    ui_group: "marketplace",
    label: "Partner Product Sales",
    description:
      "Allow approved partner products in LIVE categories to be purchased by customers.",
    enforced_in: "Checkout order validation & storefront catalog",
    default_enabled: false,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Enabling this allows customers to place real paid orders for approved Business Partner products in LIVE categories.",
  },
  {
    control_key: "multi_seller_cart_enabled",
    category: "marketplace",
    ui_group: "marketplace",
    label: "Multiple Seller Cart Checkout",
    description:
      "Allow customers to checkout items from multiple Business Partners in one order with isolated seller suborders.",
    enforced_in: "lib/multi-seller-orders.ts & /api/orders",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "bulk_quantity_buying_enabled",
    category: "marketplace",
    ui_group: "marketplace",
    label: "Bulk Quantity Buying",
    description:
      "Allow customers to order bulk quantities directly from SWAMY FOODS and approved Business Partners.",
    enforced_in: "Cart quantity validation & shipping calculator",
    default_enabled: true,
    public_exposed: true,
  },

  // F. Partner Approval & KYC (2)
  {
    control_key: "partner_registration_enabled",
    category: "marketplace",
    ui_group: "partner_kyc",
    label: "Partner Registration",
    description:
      "Allow new food makers & businesses to submit partner onboarding applications with KYC documents.",
    enforced_in: "/partner-register & POST /api/partner/register",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "partner_auto_approval_enabled",
    category: "marketplace",
    ui_group: "partner_kyc",
    label: "Partner Auto-Approval",
    description:
      "Recommended OFF. Keep manual Admin review required for new partner applications. Even when ON, live sales and settlements remain locked until Admin verification.",
    enforced_in: "POST /api/partner/register & evaluatePartnerApprovalDecision()",
    default_enabled: false,
    public_exposed: false,
    high_impact: true,
    impact_warning:
      "When ON, applicants who upload all 3 mandatory KYC documents and accept consent receive automatic portal onboarding (live customer sales & settlements remain strictly locked until manual Admin review).",
  },

  // G. Seller Pricing & Commission (2)
  {
    control_key: "bulk_price_slabs_enabled",
    category: "marketplace",
    ui_group: "pricing_commission",
    label: "Bulk Price Slabs & Quantity Discounts",
    description:
      "Apply server-verified bulk quantity slab pricing when configured on products.",
    enforced_in: "Order pricing engine & lib/shipping-store.ts",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "platform_commission_enabled",
    category: "marketplace",
    ui_group: "pricing_commission",
    label: "Platform Commission Calculation",
    description:
      "Compute and record platform commission on Business Partner orders according to configured global, category, or seller rules.",
    enforced_in: "POST /api/orders & suborder commission ledger",
    default_enabled: true,
    public_exposed: false,
    high_impact: true,
    impact_warning:
      "Turning this OFF disables platform commission computation on new Business Partner orders.",
  },

  // H. Security & Audit (2)
  {
    control_key: "partner_product_approval_required",
    category: "marketplace",
    ui_group: "security_audit",
    label: "Partner Product Approval Gate",
    description:
      "Require explicit Admin approval before newly submitted partner products become publicly visible.",
    enforced_in: "POST /api/products & public catalog queries",
    default_enabled: true,
    public_exposed: false,
    high_impact: true,
    impact_warning:
      "Turning this OFF weakens moderation by letting partner product submissions bypass the mandatory Admin approval queue.",
  },
  {
    control_key: "notify_payment_failure",
    category: "notifications",
    ui_group: "security_audit",
    label: "Payment / Order Save Failure Alerts",
    description:
      "Alert Admin immediately when a payment succeeds but order save fails or verification anomalies occur.",
    enforced_in: "Razorpay webhook & /api/orders payment reconciliation",
    default_enabled: true,
    public_exposed: false,
  },

  // B. Storefront & Customer Features (10)
  {
    control_key: "customer_registration_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Customer Registration",
    description: "Allow new customers (household and bulk buyers) to create accounts.",
    enforced_in: "/register & customer signup flow",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "new_orders_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Accept New Customer Orders",
    description: "Master switch for customer checkout and new order placement.",
    enforced_in: "Checkout UI & POST /api/orders + Razorpay create-order",
    default_enabled: true,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Turning this OFF blocks ALL new customer orders and checkouts across the entire storefront immediately.",
  },
  {
    control_key: "gift_boxes_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Gift Boxes Showcase",
    description: "Display Madugula Halwa festive gift boxes on storefront.",
    enforced_in: "Storefront homepage & gift collection",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "custom_gift_boxes_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Build Your Own Gift Box",
    description:
      "Enable custom gift box builder and authoritative server-side verification.",
    enforced_in: "GiftBoxBuilderSection & /api/orders validation",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "reviews_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Customer Reviews",
    description: "Display verified reviews and allow new customer reviews.",
    enforced_in: "Storefront review sections & /api/reviews",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "video_reviews_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Customer Video Reviews",
    description: "Display Admin-approved customer video reviews on the homepage.",
    enforced_in: "VideoReviewsSection & /api/admin/video-reviews",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "offers_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Special Offers & Festival Banners",
    description: "Apply and display active promotional offers configured by Admin.",
    enforced_in: "SpecialOffersSection & checkout pricing",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "coupons_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Coupons & Promo Codes",
    description:
      "Allow customers to validate and apply active coupons (e.g. MADUGULAHALWA) at checkout.",
    enforced_in: "POST /api/admin/coupons/validate & checkout UI",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "referral_program_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Referral Programmes",
    description:
      "Enable customer referral codes and reward tracking when configured by Admin.",
    enforced_in: "Customer account & checkout referral hooks",
    default_enabled: false,
    public_exposed: true,
  },
  {
    control_key: "newsletter_enabled",
    category: "storefront",
    ui_group: "storefront",
    label: "Newsletter Subscription",
    description:
      "Allow visitors to subscribe for fresh Madugula Halwa batch updates & festival offers.",
    enforced_in: "Footer newsletter form & /api/newsletter",
    default_enabled: true,
    public_exposed: true,
  },

  // C. Payments & Financial Controls (7)
  {
    control_key: "razorpay_enabled",
    category: "payments_refunds",
    ui_group: "payments_finance",
    label: "Razorpay Online Payments",
    description: "Accept prepaid customer payments via LIVE Razorpay Checkout.",
    enforced_in: "POST /api/razorpay/create-order & checkout payment options",
    default_enabled: true,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Turning OFF Razorpay immediately stops prepaid online checkout payments.",
  },
  {
    control_key: "cod_enabled",
    category: "payments_refunds",
    ui_group: "payments_finance",
    label: "Cash on Delivery (COD)",
    description:
      "Allow Cash on Delivery payment option when also enabled in shipping settings.",
    enforced_in: "Checkout payment selector & Shiprocket COD courier filter",
    default_enabled: false,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Enabling Cash on Delivery increases RTO risk on perishable sweets. Confirm Shiprocket COD limits first.",
  },
  {
    control_key: "refund_automation_enabled",
    category: "payments_refunds",
    ui_group: "payments_finance",
    label: "Automated Refund Initiation",
    description:
      "Automatically initiate Razorpay refunds for eligible pre-dispatch cancellations & failed saves. When OFF, refund obligations are still logged for manual Admin handling.",
    enforced_in: "lib/refunds.ts & cancellation/webhook handlers",
    default_enabled: true,
    public_exposed: false,
    high_impact: true,
    impact_warning:
      "Turning this OFF requires manual Admin action in Refunds for every cancelled paid order.",
  },
  {
    control_key: "customer_cancellation_enabled",
    category: "payments_refunds",
    ui_group: "payments_finance",
    label: "Customer Pre-Dispatch Cancellation",
    description:
      "Allow signed-in customers to cancel paid orders before dispatch.",
    enforced_in: "POST /api/orders/cancel & My Orders UI",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "partial_refunds_enabled",
    category: "payments_refunds",
    ui_group: "payments_finance",
    label: "Admin Partial Refunds",
    description: "Allow Admin to issue verified partial refunds via Razorpay.",
    enforced_in: "POST /api/admin/refunds",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "refund_auto_retry_enabled",
    category: "payments_refunds",
    ui_group: "payments_finance",
    label: "Failed Refund Retry Tool",
    description:
      "Allow Admin to retry failed Razorpay refunds safely using the original idempotency key.",
    enforced_in: "POST /api/admin/refunds retry handler",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "partner_settlements_enabled",
    category: "marketplace",
    ui_group: "payments_finance",
    label: "Partner Settlements Ledger",
    description:
      "Enable Admin commission & settlement ledger tracking (manual Admin release only).",
    enforced_in: "/api/admin/settlements & Partner earnings ledger",
    default_enabled: true,
    public_exposed: false,
  },

  // D. Shipping & Fulfillment (5)
  {
    control_key: "shipping_module_enabled",
    category: "shipping",
    ui_group: "shipping",
    label: "Shipping & PIN Code Quotes",
    description:
      "Enable live shipping calculation and PIN code serviceability verification.",
    enforced_in: "POST /api/shipping/quote & checkout",
    default_enabled: true,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Turning this OFF disables shipping quote calculation during customer checkout.",
  },
  {
    control_key: "shiprocket_enabled",
    category: "shipping",
    ui_group: "shipping",
    label: "Shiprocket Live Courier API",
    description:
      "Fetch real-time courier rates and shipment dispatch workflows from Shiprocket.",
    enforced_in: "lib/shiprocket.ts & /api/shipping/quote",
    default_enabled: true,
    public_exposed: false,
    high_impact: true,
    impact_warning:
      "Turning OFF Shiprocket prevents live courier pricing and AWB generation.",
  },
  {
    control_key: "gift_packaging_enabled",
    category: "shipping",
    ui_group: "shipping",
    label: "Gift Packaging Option",
    description:
      "Allow customers to choose festive gift box packaging at checkout.",
    enforced_in: "Checkout gift option & packed weight calculation",
    default_enabled: true,
    public_exposed: true,
  },
  {
    control_key: "free_shipping_campaigns_enabled",
    category: "shipping",
    ui_group: "shipping",
    label: "Free Shipping Campaigns",
    description:
      "Keep OFF by default for production loss prevention unless an explicit campaign is active.",
    enforced_in: "lib/shipping.ts quote calculator",
    default_enabled: false,
    public_exposed: true,
    high_impact: true,
    impact_warning:
      "Loss-prevention alert: enabling free shipping campaigns can absorb courier charges on heavy or distant orders.",
  },
  {
    control_key: "shipping_fallback_enabled",
    category: "shipping",
    ui_group: "shipping",
    label: "Shipping Rate Fallback",
    description:
      "Keep OFF in production so checkout uses verified live courier pricing only.",
    enforced_in: "lib/shipping.ts fallback guard",
    default_enabled: false,
    public_exposed: false,
    high_impact: true,
    impact_warning:
      "Loss-prevention alert: enabling fallback rates allows estimated rates if Shiprocket is unreachable.",
  },

  // E. Notifications & Alerts (12)
  {
    control_key: "notifications_email_enabled",
    category: "notifications",
    ui_group: "notifications",
    label: "Email Notifications Channel",
    description:
      "Dispatch transactional emails when RESEND_API_KEY and NOTIFICATION_FROM_EMAIL are configured.",
    enforced_in: "lib/notifications.ts email dispatcher",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notifications_sms_enabled",
    category: "notifications",
    ui_group: "notifications",
    label: "SMS Notifications Channel",
    description: "Enable SMS channel when an SMS provider is configured.",
    enforced_in: "lib/notifications.ts SMS dispatcher",
    default_enabled: false,
    public_exposed: false,
  },
  {
    control_key: "notifications_whatsapp_enabled",
    category: "notifications",
    ui_group: "notifications",
    label: "WhatsApp Notifications Channel (MSGINFO)",
    description:
      "Master switch for automated WhatsApp notifications via server-configured MSGINFO API. Disabled by default until enabled by Admin.",
    enforced_in: "lib/whatsapp-notifications.ts MSGINFO dispatcher",
    default_enabled: false,
    public_exposed: false,
  },
  {
    control_key: "partner_notifications_enabled",
    category: "marketplace",
    ui_group: "notifications",
    label: "Partner Notifications",
    description:
      "Send operational notifications to partners on KYC status, product approvals, and orders.",
    enforced_in: "lib/notifications.ts & partner lifecycle routes",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_order_confirmation",
    category: "notifications",
    ui_group: "notifications",
    label: "Order Confirmation Alerts",
    description: "Send notification when a paid order is confirmed.",
    enforced_in: "lib/notifications.ts order confirmation hook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_payment_confirmation",
    category: "notifications",
    ui_group: "notifications",
    label: "Payment Confirmation Alerts",
    description: "Send notification on verified payment capture.",
    enforced_in: "lib/notifications.ts payment verification hook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_cancellation",
    category: "notifications",
    ui_group: "notifications",
    label: "Order Cancellation Alerts",
    description: "Send notification when an order is cancelled.",
    enforced_in: "lib/notifications.ts cancellation hook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_refund_updates",
    category: "notifications",
    ui_group: "notifications",
    label: "Refund Status Alerts",
    description: "Send notification on refund initiation, processing, or failure.",
    enforced_in: "lib/notifications.ts refund status hook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_shipment_updates",
    category: "notifications",
    ui_group: "notifications",
    label: "Shipment & Tracking Alerts",
    description: "Send notification when an order is shipped or updated.",
    enforced_in: "lib/notifications.ts shipment hook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_awb_generation",
    category: "notifications",
    ui_group: "notifications",
    label: "AWB Generation Alerts",
    description: "Send notification when a courier AWB is assigned.",
    enforced_in: "lib/notifications.ts Shiprocket AWB hook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_out_for_delivery",
    category: "notifications",
    ui_group: "notifications",
    label: "Out for Delivery Alerts",
    description: "Send notification when shipment is out for delivery.",
    enforced_in: "lib/notifications.ts courier webhook",
    default_enabled: true,
    public_exposed: false,
  },
  {
    control_key: "notify_delivery_confirmation",
    category: "notifications",
    ui_group: "notifications",
    label: "Delivery Confirmation Alerts",
    description: "Send notification when an order is delivered.",
    enforced_in: "lib/notifications.ts delivery webhook",
    default_enabled: true,
    public_exposed: false,
  },
];

export const FEATURE_CONTROL_DEFINITION_MAP = new Map<
  FeatureControlKey,
  FeatureControlDefinition
>(FEATURE_CONTROL_DEFINITIONS.map((def) => [def.control_key, def]));

export function isValidFeatureControlKey(key: string): key is FeatureControlKey {
  return FEATURE_CONTROL_DEFINITION_MAP.has(key as FeatureControlKey);
}

export function getDefaultFeatureControlMap(): Record<FeatureControlKey, boolean> {
  const out = {} as Record<FeatureControlKey, boolean>;
  for (const def of FEATURE_CONTROL_DEFINITIONS) {
    out[def.control_key] = def.default_enabled;
  }
  return out;
}

export function buildDefaultFeatureControlRecords(): FeatureControlRecord[] {
  return FEATURE_CONTROL_DEFINITIONS.map((def) => ({
    control_key: def.control_key,
    category: def.category,
    ui_group: def.ui_group,
    label: def.label,
    description: def.description,
    enforced_in: def.enforced_in,
    is_enabled: def.default_enabled,
    high_impact: Boolean(def.high_impact),
    impact_warning: def.impact_warning ?? null,
    config_json: {},
    updated_by: null,
    updated_by_email: null,
    updated_at: null,
  }));
}
