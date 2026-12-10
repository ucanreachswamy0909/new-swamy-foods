-- ============================================================================
-- SWAMY FOODS — CUSTOMER PERSONAL HUB & MULTILINGUAL AI ASSISTANT MIGRATION
-- Date: 2026-12-02
-- Strictly additive & idempotent. Does NOT drop or alter existing data.
-- ============================================================================

-- 1. Optional additive profile contact columns on sf_profiles
ALTER TABLE IF EXISTS public.sf_profiles
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- 2. Customer Wishlist & Stock/Price Alerts
CREATE TABLE IF NOT EXISTS public.sf_customer_wishlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  notify_back_in_stock BOOLEAN NOT NULL DEFAULT FALSE,
  notify_price_drop BOOLEAN NOT NULL DEFAULT FALSE,
  saved_price NUMERIC(12, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_customer_wishlist_user_product_unique UNIQUE (user_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_sf_customer_wishlist_user_created
  ON public.sf_customer_wishlist (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_customer_wishlist_product_alerts
  ON public.sf_customer_wishlist (product_id)
  WHERE notify_back_in_stock = TRUE OR notify_price_drop = TRUE;

-- 3. Customer Personalization & Notification Preferences
CREATE TABLE IF NOT EXISTS public.sf_customer_preferences (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  favorite_categories TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  favorite_halwa_types TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  preferred_weight_grams INTEGER,
  preferred_packaging TEXT NOT NULL DEFAULT 'regular'
    CHECK (preferred_packaging IN ('regular', 'gift')),
  personalization_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  notification_preferences JSONB NOT NULL DEFAULT '{
    "order_updates": true,
    "payment_updates": true,
    "shipping_updates": true,
    "refund_updates": true,
    "referral_rewards": true,
    "coupons_offers": true,
    "wishlist_alerts": true,
    "account_security": true,
    "support_replies": true
  }'::JSONB,
  gift_preferences JSONB NOT NULL DEFAULT '{
    "default_sender_name": "",
    "default_occasion": "Festival",
    "default_gift_note": ""
  }'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Saved Gift Recipients & Gift Packaging Profiles
CREATE TABLE IF NOT EXISTS public.sf_customer_gift_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Family Gift',
  recipient_name TEXT NOT NULL,
  recipient_mobile TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  pincode TEXT NOT NULL,
  default_gift_message TEXT NOT NULL DEFAULT '',
  preferred_packaging TEXT NOT NULL DEFAULT 'gift'
    CHECK (preferred_packaging IN ('regular', 'gift')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_customer_gift_profiles_user
  ON public.sf_customer_gift_profiles (user_id, updated_at DESC);

-- 5. Structured Customer Support Tickets
CREATE TABLE IF NOT EXISTS public.sf_support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id TEXT,
  category TEXT NOT NULL CHECK (
    category IN (
      'Order Issue',
      'Payment Issue',
      'Refund Issue',
      'Delivery Issue',
      'Product Issue',
      'Account Issue',
      'Referral Reward Issue',
      'Other'
    )
  ),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (
    status IN (
      'Open',
      'In Progress',
      'Waiting for Customer',
      'Resolved',
      'Closed'
    )
  ),
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK (
    priority IN ('Normal', 'High', 'Urgent')
  ),
  source TEXT NOT NULL DEFAULT 'customer_hub' CHECK (
    source IN ('customer_hub', 'ai_escalation', 'orders_page')
  ),
  admin_response TEXT,
  admin_responded_at TIMESTAMPTZ,
  ai_transcript JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_support_tickets_user_created
  ON public.sf_support_tickets (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_support_tickets_status
  ON public.sf_support_tickets (status, updated_at DESC);

-- 6. Support Ticket Messages (Customer & Admin Thread)
CREATE TABLE IF NOT EXISTS public.sf_support_ticket_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES public.sf_support_tickets(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer', 'admin')),
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_support_ticket_messages_ticket
  ON public.sf_support_ticket_messages (ticket_id, created_at ASC);

-- 7. Ensure sf_user_notifications exists for unified Customer Notifications Centre
CREATE TABLE IF NOT EXISTS public.sf_user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL DEFAULT 'general',
  category TEXT NOT NULL DEFAULT 'Order Updates',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS public.sf_user_notifications
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Order Updates';

CREATE INDEX IF NOT EXISTS idx_sf_user_notifications_user_created
  ON public.sf_user_notifications (user_id, created_at DESC);

-- ============================================================================
-- ROW LEVEL SECURITY (Strict Owner Isolation + Verified Active Admin Policies)
-- ============================================================================

ALTER TABLE public.sf_customer_wishlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf_customer_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf_customer_gift_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf_support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf_user_notifications ENABLE ROW LEVEL SECURITY;

-- Wishlist Policies
DROP POLICY IF EXISTS "sf_wishlist_owner_all" ON public.sf_customer_wishlist;
CREATE POLICY "sf_wishlist_owner_all"
  ON public.sf_customer_wishlist
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Preferences Policies
DROP POLICY IF EXISTS "sf_preferences_owner_all" ON public.sf_customer_preferences;
CREATE POLICY "sf_preferences_owner_all"
  ON public.sf_customer_preferences
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Gift Profiles Policies
DROP POLICY IF EXISTS "sf_gift_profiles_owner_all" ON public.sf_customer_gift_profiles;
CREATE POLICY "sf_gift_profiles_owner_all"
  ON public.sf_customer_gift_profiles
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Support Tickets Policies
DROP POLICY IF EXISTS "sf_support_tickets_owner_select" ON public.sf_support_tickets;
CREATE POLICY "sf_support_tickets_owner_select"
  ON public.sf_support_tickets
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_support_tickets_owner_insert" ON public.sf_support_tickets;
CREATE POLICY "sf_support_tickets_owner_insert"
  ON public.sf_support_tickets
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_support_tickets_owner_update" ON public.sf_support_tickets;
CREATE POLICY "sf_support_tickets_owner_update"
  ON public.sf_support_tickets
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_support_tickets_admin_all" ON public.sf_support_tickets;
CREATE POLICY "sf_support_tickets_admin_all"
  ON public.sf_support_tickets
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = TRUE
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = TRUE
    )
  );

-- Support Ticket Messages Policies
DROP POLICY IF EXISTS "sf_support_messages_owner_select" ON public.sf_support_ticket_messages;
CREATE POLICY "sf_support_messages_owner_select"
  ON public.sf_support_ticket_messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_support_tickets t
      WHERE t.id = ticket_id AND t.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "sf_support_messages_owner_insert" ON public.sf_support_ticket_messages;
CREATE POLICY "sf_support_messages_owner_insert"
  ON public.sf_support_ticket_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_user_id = auth.uid()
    AND sender_role = 'customer'
    AND EXISTS (
      SELECT 1 FROM public.sf_support_tickets t
      WHERE t.id = ticket_id AND t.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "sf_support_messages_admin_all" ON public.sf_support_ticket_messages;
CREATE POLICY "sf_support_messages_admin_all"
  ON public.sf_support_ticket_messages
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = TRUE
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = TRUE
    )
  );

-- User Notifications Policies
DROP POLICY IF EXISTS "sf_user_notifications_owner_all" ON public.sf_user_notifications;
CREATE POLICY "sf_user_notifications_owner_all"
  ON public.sf_user_notifications
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Explicit Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_customer_wishlist TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_customer_preferences TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_customer_gift_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.sf_support_tickets TO authenticated;
GRANT SELECT, INSERT ON public.sf_support_ticket_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_user_notifications TO authenticated;
