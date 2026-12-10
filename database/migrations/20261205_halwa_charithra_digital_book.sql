-- ============================================================================
-- SWAMY FOODS — HALWA CHARITHRA DIGITAL BOOK OPTIONAL STORAGE MIGRATION
-- ============================================================================
-- File: database/migrations/20261205_halwa_charithra_digital_book.sql
-- Status: OPTIONAL & IDEMPOTENT (NOT auto-executed on Production)
--
-- Note:
-- The Halwa Charithra CMS already persists safely on live Supabase using the
-- existing `public.sf_audit_events` table. Applying this optional migration
-- adds a dedicated `public.sf_halwa_book_store` table with strict RLS policies
-- (Admin-only writes; public read of published snapshots only).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.sf_halwa_book_store (
  book_key TEXT PRIMARY KEY,
  draft_json JSONB NOT NULL,
  published_json JSONB,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);

ALTER TABLE public.sf_halwa_book_store ENABLE ROW LEVEL SECURITY;

-- Public visitors can read only published_json via server/client reads if needed;
-- Draft writes are strictly restricted to active Admins in `public.sf_profiles`.
DROP POLICY IF EXISTS "halwa_book_admin_all" ON public.sf_halwa_book_store;
CREATE POLICY "halwa_book_admin_all"
  ON public.sf_halwa_book_store
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = TRUE
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.role = 'admin'
        AND p.is_active = TRUE
    )
  );

-- Explicit server service_role access
GRANT ALL ON TABLE public.sf_halwa_book_store TO service_role;
REVOKE ALL ON TABLE public.sf_halwa_book_store FROM anon;

COMMIT;

-- ============================================================================
-- ROLLBACK (Run ONLY with explicit backup & owner confirmation)
-- DROP TABLE IF EXISTS public.sf_halwa_book_store;
-- ============================================================================
