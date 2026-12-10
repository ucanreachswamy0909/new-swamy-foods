-- ============================================================================
-- SWAMY FOODS — Additive Migration: Homepage CMS, Customer Video Reviews,
-- Enhanced Product Reviews (Photo, Verified Purchase, Helpful Votes),
-- and Newsletter Subscriptions
--
-- Migration ID: 20261124_homepage_cms_video_reviews_newsletter.sql
-- Safe & Idempotent: Uses CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS,
-- and least-privilege grants. Does NOT modify or drop existing data.
-- ============================================================================

-- 1. Admin-Managed Homepage Sections CMS
CREATE TABLE IF NOT EXISTS public.sf_homepage_sections (
  section_key TEXT PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INTEGER NOT NULL DEFAULT 100,
  eyebrow TEXT NOT NULL DEFAULT '',
  heading TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  cta_label TEXT NOT NULL DEFAULT '',
  cta_url TEXT NOT NULL DEFAULT '/shop',
  image_url TEXT NOT NULL DEFAULT '',
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_homepage_sections_order
  ON public.sf_homepage_sections (display_order ASC);

ALTER TABLE public.sf_homepage_sections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read homepage sections" ON public.sf_homepage_sections;
CREATE POLICY "Public can read homepage sections"
  ON public.sf_homepage_sections
  FOR SELECT
  TO anon, authenticated
  USING (true);

REVOKE ALL ON public.sf_homepage_sections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sf_homepage_sections TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_homepage_sections TO service_role;

-- 2. Admin-Managed Customer Video Reviews
CREATE TABLE IF NOT EXISTS public.sf_video_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name TEXT NOT NULL CHECK (char_length(trim(customer_name)) BETWEEN 1 AND 80),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  video_url TEXT NOT NULL CHECK (char_length(trim(video_url)) BETWEEN 5 AND 1000),
  thumbnail_url TEXT NULL CHECK (thumbnail_url IS NULL OR char_length(thumbnail_url) <= 1000),
  product_id UUID NULL REFERENCES public.products(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 100,
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_video_reviews_public
  ON public.sf_video_reviews (status, is_published, display_order ASC, created_at DESC);

ALTER TABLE public.sf_video_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read approved published video reviews" ON public.sf_video_reviews;
CREATE POLICY "Public can read approved published video reviews"
  ON public.sf_video_reviews
  FOR SELECT
  TO anon, authenticated
  USING (status = 'approved' AND is_published = true);

REVOKE ALL ON public.sf_video_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sf_video_reviews TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_video_reviews TO service_role;

-- 3. Additive Enhancements to Existing sf_product_reviews Table
ALTER TABLE public.sf_product_reviews
  ADD COLUMN IF NOT EXISTS photo_url TEXT NULL;

ALTER TABLE public.sf_product_reviews
  ADD COLUMN IF NOT EXISTS is_verified_purchase BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.sf_product_reviews
  ADD COLUMN IF NOT EXISTS helpful_count INTEGER NOT NULL DEFAULT 0 CHECK (helpful_count >= 0);

-- 4. Anti-Duplicate Helpful Votes for Product Reviews
CREATE TABLE IF NOT EXISTS public.sf_review_helpful_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id UUID NOT NULL REFERENCES public.sf_product_reviews(id) ON DELETE CASCADE,
  voter_key TEXT NOT NULL CHECK (char_length(trim(voter_key)) BETWEEN 4 AND 128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (review_id, voter_key)
);

CREATE INDEX IF NOT EXISTS idx_sf_review_helpful_votes_review
  ON public.sf_review_helpful_votes (review_id);

ALTER TABLE public.sf_review_helpful_votes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sf_review_helpful_votes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.sf_review_helpful_votes TO service_role;

-- 5. Newsletter Subscribers Table
CREATE TABLE IF NOT EXISTS public.sf_newsletter_subscribers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE CHECK (char_length(trim(email)) BETWEEN 5 AND 254),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'te', 'hi')),
  source TEXT NOT NULL DEFAULT 'footer',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_newsletter_subscribers_created
  ON public.sf_newsletter_subscribers (created_at DESC);

ALTER TABLE public.sf_newsletter_subscribers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sf_newsletter_subscribers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_newsletter_subscribers TO service_role;
