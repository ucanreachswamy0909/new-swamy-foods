-- ============================================================================
-- SWAMY FOODS — ULTIMATE ADMIN COMMAND CENTER, PARTNER KYC DOCUMENT SECURITY,
-- IMMUTABLE PARTNER ACTIVITY LOGS & UNIFIED NOTIFICATION CENTER
-- ============================================================================
-- Migration: 20261129_ultimate_admin_kyc_audit_notifications.sql
-- Safety: Strictly additive & idempotent. Preserves all existing orders,
-- products, categories, profiles, partners (`grandmaa foods home foods`),
-- Razorpay payments, Shiprocket shipments, and settlements.
-- DO NOT run destructive DROP/TRUNCATE statements.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXTEND public.sf_partners WITH KYC, CONSENT, CORRECTION & APPROVAL MODE
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'sf_partners'
  ) THEN
    ALTER TABLE public.sf_partners
      ADD COLUMN IF NOT EXISTS allow_document_submission boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS approval_method text NOT NULL DEFAULT 'manual',
      ADD COLUMN IF NOT EXISTS kyc_consent_accepted boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS kyc_consent_at timestamptz,
      ADD COLUMN IF NOT EXISTS fssai_number text,
      ADD COLUMN IF NOT EXISTS gst_number text,
      ADD COLUMN IF NOT EXISTS rejection_reason text,
      ADD COLUMN IF NOT EXISTS correction_notes text,
      ADD COLUMN IF NOT EXISTS reviewed_by uuid,
      ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

    -- Widen status CHECK constraint safely to support full KYC lifecycle
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'sf_partners_status_check'
        AND conrelid = 'public.sf_partners'::regclass
    ) THEN
      ALTER TABLE public.sf_partners DROP CONSTRAINT sf_partners_status_check;
    END IF;

    ALTER TABLE public.sf_partners
      ADD CONSTRAINT sf_partners_status_check
      CHECK (
        status IN (
          'application_submitted',
          'documents_under_review',
          'correction_required',
          'pending_approval',
          'approved',
          'rejected',
          'suspended'
        )
      );

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'sf_partners_approval_method_check'
        AND conrelid = 'public.sf_partners'::regclass
    ) THEN
      ALTER TABLE public.sf_partners
        ADD CONSTRAINT sf_partners_approval_method_check
        CHECK (approval_method IN ('manual', 'auto'));
    END IF;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. PRIVATE KYC DOCUMENTS METADATA TABLE (public.sf_partner_documents)
--    Documents are stored exclusively in private Supabase Storage bucket
--    `sf-partner-kyc-private` (never public URLs). Short-lived 60s signed URLs
--    are generated strictly server-side after DB-backed authorization.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid,
  partner_user_id uuid NOT NULL,
  document_type text NOT NULL CHECK (
    document_type IN (
      'aadhaar_card',
      'pan_card',
      'shop_licence',
      'fssai_licence',
      'gst_certificate'
    )
  ),
  is_mandatory boolean NOT NULL DEFAULT false,
  storage_bucket text NOT NULL DEFAULT 'sf-partner-kyc-private',
  storage_path text NOT NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/jpeg', 'image/png')
  ),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  masked_reference text,
  verification_status text NOT NULL DEFAULT 'uploaded' CHECK (
    verification_status IN (
      'not_uploaded',
      'uploaded',
      'under_review',
      'verified',
      'rejected'
    )
  ),
  admin_notes text,
  rejection_reason text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  retention_delete_after timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sf_partner_documents_user_doc_unique UNIQUE (partner_user_id, document_type)
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_documents_user
  ON public.sf_partner_documents (partner_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_documents_status
  ON public.sf_partner_documents (verification_status, updated_at DESC);

ALTER TABLE public.sf_partner_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_partner_documents_partner_read_own" ON public.sf_partner_documents;
CREATE POLICY "sf_partner_documents_partner_read_own"
  ON public.sf_partner_documents
  FOR SELECT
  TO authenticated
  USING (auth.uid() = partner_user_id);

DROP POLICY IF EXISTS "sf_partner_documents_admin_all" ON public.sf_partner_documents;
CREATE POLICY "sf_partner_documents_admin_all"
  ON public.sf_partner_documents
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

-- ----------------------------------------------------------------------------
-- 3. IMMUTABLE PARTNER & ADMIN ACTIVITY TIMELINE (public.sf_partner_activity_logs)
--    Append-only log. Partners CANNOT update or delete activity logs.
--    All secrets/tokens/passwords/raw Aadhaar numbers are redacted server-side.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id uuid NOT NULL,
  partner_id uuid,
  actor_user_id uuid,
  actor_role text NOT NULL DEFAULT 'business_partner',
  actor_email text,
  event_type text NOT NULL,
  entity_type text,
  entity_id text,
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_partner
  ON public.sf_partner_activity_logs (partner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_event
  ON public.sf_partner_activity_logs (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_created
  ON public.sf_partner_activity_logs (created_at DESC);

ALTER TABLE public.sf_partner_activity_logs ENABLE ROW LEVEL SECURITY;

-- Strict RLS: Only active Admins can SELECT. Zero UPDATE/DELETE policies for any non-service role.
DROP POLICY IF EXISTS "sf_partner_activity_logs_admin_select" ON public.sf_partner_activity_logs;
CREATE POLICY "sf_partner_activity_logs_admin_select"
  ON public.sf_partner_activity_logs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

-- ----------------------------------------------------------------------------
-- 4. UNIFIED ADMIN NOTIFICATION CENTER (public.sf_admin_notifications)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (
    category IN (
      'partner_application',
      'document_verification',
      'product_approval',
      'new_order',
      'seller_acceptance',
      'payment_failure',
      'refund_update',
      'shipping_exception',
      'settlement_request',
      'security_event',
      'system'
    )
  ),
  severity text NOT NULL DEFAULT 'info' CHECK (
    severity IN ('info', 'warning', 'critical', 'success')
  ),
  title text NOT NULL,
  message text NOT NULL,
  action_url text,
  entity_type text,
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_read boolean NOT NULL DEFAULT false,
  read_by uuid,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_admin_notifications_unread
  ON public.sf_admin_notifications (is_read, created_at DESC);

ALTER TABLE public.sf_admin_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_admin_notifications_admin_all" ON public.sf_admin_notifications;
CREATE POLICY "sf_admin_notifications_admin_all"
  ON public.sf_admin_notifications
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

-- ----------------------------------------------------------------------------
-- 5. PARTNER IN-APP NOTIFICATIONS (public.sf_partner_notifications)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id uuid NOT NULL,
  category text NOT NULL DEFAULT 'kyc_status',
  title text NOT NULL,
  message text NOT NULL,
  action_url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_notifications_user
  ON public.sf_partner_notifications (partner_user_id, is_read, created_at DESC);

ALTER TABLE public.sf_partner_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_partner_notifications_owner_read" ON public.sf_partner_notifications;
CREATE POLICY "sf_partner_notifications_owner_read"
  ON public.sf_partner_notifications
  FOR SELECT
  TO authenticated
  USING (auth.uid() = partner_user_id);

DROP POLICY IF EXISTS "sf_partner_notifications_owner_update" ON public.sf_partner_notifications;
CREATE POLICY "sf_partner_notifications_owner_update"
  ON public.sf_partner_notifications
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = partner_user_id)
  WITH CHECK (auth.uid() = partner_user_id);

DROP POLICY IF EXISTS "sf_partner_notifications_admin_all" ON public.sf_partner_notifications;
CREATE POLICY "sf_partner_notifications_admin_all"
  ON public.sf_partner_notifications
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = true
    )
  );

-- ----------------------------------------------------------------------------
-- 6. PRIVATE SUPABASE STORAGE BUCKET FOR PARTNER KYC DOCUMENTS
--    Strict private bucket (public = false). Zero public read policies.
--    Server routes use service_role to upload & mint 60-second signed URLs.
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'sf-partner-kyc-private',
  'sf-partner-kyc-private',
  false,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png'];

-- Explicitly remove any accidental public read policy on the private KYC bucket
DROP POLICY IF EXISTS "Public read sf-partner-kyc-private" ON storage.objects;

-- ----------------------------------------------------------------------------
-- 7. ENSURE sf_offers TABLE EXISTS IDEMPOTENTLY (Audit safeguard)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subtitle text,
  badge_text text,
  offer_type text NOT NULL DEFAULT 'banner',
  discount_type text,
  discount_value numeric(10, 2) DEFAULT 0,
  coupon_code text,
  cta_label text,
  cta_url text,
  placement text NOT NULL DEFAULT 'homepage_banner',
  priority integer NOT NULL DEFAULT 10,
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
